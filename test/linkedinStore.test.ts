import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyClient, applyUpload } from "../src/linkedin/store.js";
import type { ParsedUpload } from "../src/linkedin/types.js";

const people = [{ id: "tony", name: "Tony", aliases: ["Tony"] }];
const waalaxy = (sent: number): ParsedUpload => ({ kind: "waalaxy", outreachDaily: { "2026-09-01": { sent, accepted: 1 }, "2026-09-02": { sent: 5, accepted: 0 } } });

test("re-uploading the same file changes nothing; a revised day counts as updated", () => {
  const cd = emptyClient(people);
  assert.deepEqual(applyUpload(cd, waalaxy(10), { personId: "tony", fileName: "a.csv" }), { added: 2, updated: 0, unchanged: 0 });
  assert.deepEqual(applyUpload(cd, waalaxy(10), { personId: "tony", fileName: "a.csv" }), { added: 0, updated: 0, unchanged: 2 });
  assert.deepEqual(applyUpload(cd, waalaxy(12), { personId: "tony", fileName: "a.csv" }), { added: 0, updated: 1, unchanged: 1 });
  assert.equal(cd.persons["tony"].outreachDaily["2026-09-01"].sent, 12);
  assert.equal(cd.imports.length, 3);
});

test("person-scoped uploads require a known person", () => {
  const cd = emptyClient(people);
  assert.throws(() => applyUpload(cd, waalaxy(1), { fileName: "a.csv" }), /person/i);
  assert.throws(() => applyUpload(cd, waalaxy(1), { personId: "nobody", fileName: "a.csv" }), /person/i);
});

test("profile post fields merge instead of overwrite", () => {
  const cd = emptyClient(people);
  const base = { kind: "profile" as const, nameHint: null, from: "2026-09-01", to: "2026-09-30", daily: {}, newFollowers: {}, followerTotal: null, discovery: null, demographics: [] };
  applyUpload(cd, { ...base, posts: [{ url: "u", publishedAt: "2026-09-10", engagements: 3, asOf: "2026-09-30" }] }, { personId: "tony", fileName: "p.xlsx" });
  applyUpload(cd, { ...base, posts: [{ url: "u", publishedAt: "2026-09-10", impressions: 85, asOf: "2026-09-30" }] }, { personId: "tony", fileName: "p.xlsx" });
  assert.deepEqual(cd.persons["tony"].posts["u"], { url: "u", publishedAt: "2026-09-10", engagements: 3, impressions: 85, asOf: "2026-09-30" });
});

test("weekly batches: confirmed dates are required and applied", () => {
  const cd = emptyClient(people);
  const weekly: ParsedUpload = { kind: "weekly", warnings: [], batches: [{ label: "Table1", weekStart: null, suggested: null, flags: ["unreadable"], sent: 200, accepted: 5, accepters: [] }] };
  assert.throws(() => applyUpload(cd, weekly, { personId: "tony", fileName: "w.xlsx" }), /date/i);
  const res = applyUpload(cd, weekly, { personId: "tony", fileName: "w.xlsx", weekDates: { Table1: "2026-06-09" } });
  assert.equal(res.added, 1);
  assert.equal(cd.persons["tony"].outreachBatches["2026-06-09"].accepted, 5);
});

test("a failed week check never leaves a half-applied import", () => {
  const cd = emptyClient(people);
  const weekly: ParsedUpload = { kind: "weekly", warnings: [], batches: [
    { label: "ok", weekStart: "2026-06-01", suggested: null, flags: [], sent: 1, accepted: 1, accepters: [] },
    { label: "bad", weekStart: null, suggested: null, flags: ["unreadable"], sent: 1, accepted: 0, accepters: [] },
  ] };
  assert.throws(() => applyUpload(cd, weekly, { personId: "tony", fileName: "w.xlsx" }), /date/i);
  assert.deepEqual(cd.persons["tony"]?.outreachBatches ?? {}, {});
  assert.equal(cd.imports.length, 0);
});

import { mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadStore, saveStore } from "../src/linkedin/store.js";

test("loadStore: missing file is empty, but a corrupt file throws instead of silently resetting history", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lk-"));
  process.env.LINKEDIN_STORE_PATH = path.join(dir, "linkedin.json");
  assert.deepEqual(await loadStore(), {});
  await writeFile(process.env.LINKEDIN_STORE_PATH, "{ this is not json");
  await assert.rejects(() => loadStore());
  await saveStore({ c: emptyClient(people) });
  assert.equal(Object.keys(await loadStore()).length, 1);
  assert.ok((await readFile(process.env.LINKEDIN_STORE_PATH, "utf-8")).startsWith("{"));
  delete process.env.LINKEDIN_STORE_PATH;
});

test("weekly batches: duplicate or implausible dates are rejected before anything is applied", () => {
  const b = (label: string, weekStart: string | null) => ({ label, weekStart, suggested: null, flags: [], sent: 1, accepted: 1, accepters: [] });
  const cd = emptyClient(people);
  const dupe: ParsedUpload = { kind: "weekly", warnings: [], batches: [b("a", "2026-06-01"), b("b", "2026-06-01")] };
  assert.throws(() => applyUpload(cd, dupe, { personId: "tony", fileName: "w.xlsx" }), /same date|duplicate/i);
  for (const bad of ["garbage", "9999-12-31", "0001-01-01", "2026-13-40"]) {
    const w: ParsedUpload = { kind: "weekly", warnings: [], batches: [b("a", "2026-06-01")] };
    assert.throws(() => applyUpload(cd, w, { personId: "tony", fileName: "w.xlsx", weekDates: { a: bad } }), /date/i, bad);
  }
  assert.deepEqual(cd.persons["tony"]?.outreachBatches ?? {}, {});
});

test("demographics: same export twice is unchanged; a revised export for the same range replaces it", () => {
  const cd = emptyClient(people);
  const rows = (pct: number) => [{ category: "Company", value: "A", pct }];
  const up = (pct: number, to = "2026-09-30"): ParsedUpload => ({ kind: "profile", nameHint: null, from: "2026-09-03", to, daily: {}, newFollowers: {}, followerTotal: null, discovery: null, posts: [], demographics: rows(pct) });
  applyUpload(cd, up(5), { personId: "tony", fileName: "p.xlsx" });
  assert.deepEqual(applyUpload(cd, up(5), { personId: "tony", fileName: "p.xlsx" }), { added: 0, updated: 0, unchanged: 1 });
  assert.deepEqual(applyUpload(cd, up(7), { personId: "tony", fileName: "p.xlsx" }), { added: 0, updated: 1, unchanged: 0 });
  applyUpload(cd, up(5), { personId: "tony", fileName: "p.xlsx" });
  assert.equal(cd.persons["tony"].demographics.length, 1);
  applyUpload(cd, up(5, "2026-10-31"), { personId: "tony", fileName: "p.xlsx" });
  assert.equal(cd.persons["tony"].demographics.length, 2);
});
