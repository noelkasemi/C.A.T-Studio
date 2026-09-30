import { test } from "node:test";
import assert from "node:assert/strict";
import { computeKpis, deltaOf, rangeDates } from "../src/ga4/ga4Data.js";

test("computeKpis: engagement rate is engaged/sessions and null with zero sessions", () => {
  const k = computeKpis([{ dims: [], metrics: [200, 90, 5, 40] }]); // sessions, engagedSessions, keyEvents, averageSessionDuration
  assert.equal(k.sessions, 200);
  assert.equal(k.engagementRate, 0.45);
  assert.equal(k.avgSessionSeconds, 40);
  assert.equal(computeKpis([]).engagementRate, null);
});

test("deltaOf: signed difference, null when either side is null", () => {
  assert.equal(deltaOf(10, 4), 6);
  assert.equal(deltaOf(null, 0.4), null);
  assert.equal(deltaOf(0.5, null), null);
});

test("rangeDates: current and prior windows are adjacent, equal length", () => {
  const r = rangeDates("7d", new Date("2026-09-30T12:00:00Z"));
  assert.deepEqual(r.current, { startDate: "2026-09-23", endDate: "2026-09-29" });
  assert.deepEqual(r.prior, { startDate: "2026-09-16", endDate: "2026-09-22" });
});
