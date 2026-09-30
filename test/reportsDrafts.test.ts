import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getDraft, saveDraft, sanitizeDraft } from "../src/reports/drafts.js";

async function tmpStore() {
  const dir = await mkdtemp(path.join(tmpdir(), "rp-"));
  process.env.REPORTS_STORE_PATH = path.join(dir, "reports.json");
  return process.env.REPORTS_STORE_PATH;
}

test("sanitizeDraft: keeps known sections and capped strings, drops everything else", () => {
  const d = sanitizeDraft({
    hidden: ["traffic", "bogus", "traffic"],
    callouts: { "search:clicks": "Edited text", [`x${"y".repeat(200)}`]: "too long a key", "ok": 5 },
    notes: { linkedin: "A note", nope: "unknown section", search: "x".repeat(6000) },
  });
  assert.deepEqual(d.hidden, ["traffic"]);
  assert.deepEqual(d.callouts, { "search:clicks": "Edited text" });
  assert.equal(d.notes.linkedin, "A note");
  assert.equal("nope" in d.notes, false);
  assert.equal(d.notes.search.length, 5000);
  assert.deepEqual(sanitizeDraft(null), { hidden: [], callouts: {}, notes: {}, updatedAt: d.updatedAt.length ? sanitizeDraft(null).updatedAt : "" });
});

test("drafts: round trip, per client and month isolation, empty by default", async () => {
  await tmpStore();
  assert.deepEqual((await getDraft("c1", "2026-09")).hidden, []);
  await saveDraft("c1", "2026-09", { hidden: ["search"], callouts: { "traffic:sessions": "Mine" }, notes: {} });
  assert.deepEqual((await getDraft("c1", "2026-09")).hidden, ["search"]);
  assert.deepEqual((await getDraft("c2", "2026-09")).hidden, []);
  assert.deepEqual((await getDraft("c1", "2026-08")).hidden, []);
  assert.equal((await getDraft("c1", "2026-09")).callouts["traffic:sessions"], "Mine");
  delete process.env.REPORTS_STORE_PATH;
});

test("drafts: a corrupt store throws instead of silently discarding the user's edits", async () => {
  const file = await tmpStore();
  await writeFile(file, "{ broken");
  await assert.rejects(() => getDraft("c1", "2026-09"));
  await assert.rejects(() => saveDraft("c1", "2026-09", { hidden: [], callouts: {}, notes: {} }));
  delete process.env.REPORTS_STORE_PATH;
});

test("drafts: month must be YYYY-MM", async () => {
  await tmpStore();
  await assert.rejects(() => getDraft("c1", "September"), /month/i);
  delete process.env.REPORTS_STORE_PATH;
});

test("drafts: overlapping saves are serialised — none is lost and none corrupts the file", async () => {
  await tmpStore();
  const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);
  await Promise.all(months.map((m, i) => saveDraft(i % 2 ? "c1" : "c2", m, { hidden: [], callouts: {}, notes: { summary: `note ${m}` } })));
  for (const [i, m] of months.entries()) assert.equal((await getDraft(i % 2 ? "c1" : "c2", m)).notes.summary, `note ${m}`);
  delete process.env.REPORTS_STORE_PATH;
});
