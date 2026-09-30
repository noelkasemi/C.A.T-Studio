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
