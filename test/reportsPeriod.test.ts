import { test } from "node:test";
import assert from "node:assert/strict";
import { monthWindows, recentMonths, isPartial } from "../src/reports/period.js";

test("monthWindows: current, prior and same-month-last-year windows", () => {
  const w = monthWindows("2026-09");
  assert.equal(w.label, "September 2026");
  assert.deepEqual(w.current, { start: "2026-09-01", end: "2026-09-30" });
  assert.deepEqual(w.prior, { start: "2026-08-01", end: "2026-08-31", month: "2026-08" });
  assert.deepEqual(w.yoy, { start: "2025-09-01", end: "2025-09-30", month: "2025-09" });
  assert.equal(w.days, 30);
});

test("monthWindows: January rolls the prior month back a year", () => {
  const w = monthWindows("2026-01");
  assert.equal(w.prior.month, "2025-12");
  assert.deepEqual(w.prior, { start: "2025-12-01", end: "2025-12-31", month: "2025-12" });
});

test("monthWindows: leap February and its year-over-year window", () => {
  const w = monthWindows("2024-02");
  assert.equal(w.current.end, "2024-02-29");
  assert.equal(w.days, 29);
  assert.equal(w.yoy.end, "2023-02-28");
  assert.equal(monthWindows("2025-03").prior.end, "2025-02-28");
});

test("monthWindows rejects malformed months", () => {
  for (const bad of ["2026-13", "2026-9", "September", ""]) assert.throws(() => monthWindows(bad), /month/i, bad);
});

test("recentMonths: newest first, starting with the current (partial) month", () => {
  const r = recentMonths("2026-01-15", 3);
  assert.deepEqual(r.map((m) => m.month), ["2026-01", "2025-12", "2025-11"]);
  assert.equal(r[0].partial, true);
  assert.equal(r[1].partial, false);
});

test("isPartial: a window ending inside the source's lag is partial", () => {
  assert.equal(isPartial("2026-09-30", "2026-10-02", 3), true);
  assert.equal(isPartial("2026-09-30", "2026-10-03", 3), false);
  assert.equal(isPartial("2026-09-30", "2026-09-15", 3), true);
});
