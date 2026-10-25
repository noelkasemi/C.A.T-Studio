import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compareAudits, createAuditHistory, type AuditPayload } from "../src/seo/auditHistory.js";

const tmp = async () => path.join(await mkdtemp(path.join(os.tmpdir(), "audits-")), "audit-history.json");
const issue = (id: string, pageCount: number) => ({ id, issue: id.replace(/_/g, " "), pageCount, severity: "warning", effort: "low", impact: "medium" });
const payload = (over: Partial<AuditPayload> = {}): AuditPayload => ({ healthScore: 80, errors: 3, warnings: 10, trafficValue: null, issues: [issue("missing_alt", 5), issue("slow_pages", 2)], ...over });
const T = (n: number) => Date.UTC(2026, 9, 1 + n, 10, 0);

test("save keeps the audit with its time; latest and list return it newest first", async () => {
  const h = createAuditHistory(await tmp());
  const a = await h.save("c1", payload({ healthScore: 70 }), T(0));
  const b = await h.save("c1", payload({ healthScore: 75 }), T(1));
  assert.equal(a.saved && b.saved, true);
  assert.equal((await h.latest("c1"))?.id, b.snapshot.id);
  assert.deepEqual((await h.list("c1")).map((s) => [s.healthScore, s.at]), [[75, new Date(T(1)).toISOString()], [70, new Date(T(0)).toISOString()]]);
  assert.equal((await h.get("c1", a.snapshot.id))?.payload.healthScore, 70);
  assert.deepEqual(await h.list("c2"), []);
});

test("an identical result (same crawl checked again) is not saved twice", async () => {
  const h = createAuditHistory(await tmp());
  const first = await h.save("c1", payload(), T(0));
  const again = await h.save("c1", payload({ issues: [issue("slow_pages", 2), issue("missing_alt", 5)] }), T(1)); // same content, different order
  assert.equal(again.saved, false);
  assert.equal(again.snapshot.id, first.snapshot.id);
  assert.equal((await h.list("c1")).length, 1);
});

test("a change in any count is a new audit; previous is the audit before it", async () => {
  const h = createAuditHistory(await tmp());
  const first = await h.save("c1", payload(), T(0));
  const second = await h.save("c1", payload({ issues: [issue("missing_alt", 4), issue("slow_pages", 2)] }), T(1));
  assert.equal(second.saved, true);
  assert.equal(second.previous?.id, first.snapshot.id);
  assert.equal(first.previous, undefined);
});

test("when the result is unchanged, previous is still the audit before the latest one", async () => {
  const h = createAuditHistory(await tmp());
  const a = await h.save("c1", payload({ healthScore: 70 }), T(0));
  await h.save("c1", payload({ healthScore: 80 }), T(1));
  const same = await h.save("c1", payload({ healthScore: 80 }), T(2));
  assert.equal(same.saved, false);
  assert.equal(same.previous?.id, a.snapshot.id);
});

test("only the newest 30 are kept: the 31st replaces the oldest", async () => {
  const h = createAuditHistory(await tmp());
  for (let i = 0; i < 31; i++) await h.save("c1", payload({ healthScore: i }), T(i));
  const list = await h.list("c1");
  assert.equal(list.length, 30);
  assert.equal(list[0].healthScore, 30); // newest
  assert.equal(list[29].healthScore, 1); // the audit with score 0 was dropped
});

test("audits are kept per client and survive a restart", async () => {
  const file = await tmp();
  const h1 = createAuditHistory(file);
  await h1.save("c1", payload({ healthScore: 61 }), T(0));
  await h1.save("c2", payload({ healthScore: 90 }), T(0));
  await h1.flush();
  const h2 = createAuditHistory(file);
  assert.equal((await h2.latest("c1"))?.payload.healthScore, 61);
  assert.equal((await h2.latest("c2"))?.payload.healthScore, 90);
});

test("a corrupt history file starts empty instead of failing", async () => {
  const file = await tmp();
  await (await import("node:fs/promises")).writeFile(file, "{not json");
  const h = createAuditHistory(file);
  assert.deepEqual(await h.list("c1"), []);
  assert.equal((await h.save("c1", payload(), T(0))).saved, true);
});

test("compareAudits: grew, fell, new, resolved and the deltas", async () => {
  const h = createAuditHistory(await tmp());
  const prev = (await h.save("c1", payload({ healthScore: 70, errors: 5, warnings: 10, issues: [issue("missing_alt", 5), issue("slow_pages", 2), issue("broken_links", 4)] }), T(0))).snapshot;
  const next = (await h.save("c1", payload({ healthScore: 78, errors: 3, warnings: 12, issues: [issue("missing_alt", 8), issue("slow_pages", 1), issue("new_thing", 2)] }), T(1))).snapshot;
  const c = compareAudits(prev, next);
  assert.equal(c.since, prev.at);
  assert.deepEqual([c.healthDelta, c.errorsDelta, c.warningsDelta], [8, -2, 2]);
  assert.deepEqual([c.issues.missing_alt.change, c.issues.missing_alt.delta, c.issues.missing_alt.was], ["grew", 3, 5]);
  assert.deepEqual([c.issues.slow_pages.change, c.issues.slow_pages.delta], ["fell", -1]);
  assert.deepEqual([c.issues.new_thing.change, c.issues.new_thing.was], ["new", null]);
  assert.deepEqual(c.resolved.map((r) => [r.id, r.was]), [["broken_links", 4]]);
});

test("compareAudits: an unchanged issue is 'same'; a missing score gives a null delta, not NaN", async () => {
  const h = createAuditHistory(await tmp());
  const prev = (await h.save("c1", payload({ healthScore: null }), T(0))).snapshot;
  const next = (await h.save("c1", payload({ healthScore: 80, warnings: 11 }), T(1))).snapshot;
  const c = compareAudits(prev, next);
  assert.equal(c.healthDelta, null);
  assert.equal(c.issues.missing_alt.change, "same");
});
