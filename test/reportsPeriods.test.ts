import test from "node:test";
import assert from "node:assert/strict";
import { periodWindows, isPeriodKey, recentQuarters, formatRange } from "../src/reports/period.js";
import { buildMonthlyReport, type Collectors } from "../src/reports/build.js";
import { getDraft, saveDraft } from "../src/reports/drafts.js";
import type { Client } from "../src/clients/types.js";

const TODAY = "2026-10-01";

test("periodWindows: a quarter compares with the previous quarter and the same quarter last year", () => {
  const w = periodWindows("2026-Q3", TODAY);
  assert.equal(w.kind, "quarter");
  assert.deepEqual(w.current, { start: "2026-07-01", end: "2026-09-30" });
  assert.deepEqual(w.prior, { start: "2026-04-01", end: "2026-06-30" });
  assert.deepEqual(w.yoy, { start: "2025-07-01", end: "2025-09-30" });
  assert.equal(w.days, 92);
  assert.equal(w.priorLabel, "Q2 2026");
  assert.equal(w.yoyLabel, "Q3 2025");
});

test("periodWindows: Q1 rolls its prior quarter back to Q4 of the previous year", () => {
  const w = periodWindows("2026-Q1", TODAY);
  assert.deepEqual(w.current, { start: "2026-01-01", end: "2026-03-31" });
  assert.deepEqual(w.prior, { start: "2025-10-01", end: "2025-12-31" });
  assert.equal(w.priorLabel, "Q4 2025");
  assert.equal(w.days, 90);
});

test("periodWindows: last90 is the 90 complete days ending yesterday, with an equal prior stretch and the same dates last year", () => {
  const w = periodWindows("last90", TODAY);
  assert.equal(w.kind, "last90");
  assert.deepEqual(w.current, { start: "2026-07-03", end: "2026-09-30" });
  assert.equal(w.days, 90);
  assert.deepEqual(w.prior, { start: "2026-04-04", end: "2026-07-02" });
  assert.deepEqual(w.yoy, { start: "2025-07-03", end: "2025-09-30" });
  // Chips say "previous period"/"last year"; the exact dates live in the ranges (tooltip and footer).
  assert.equal(w.priorLabel, "previous period");
  assert.equal(w.yoyLabel, "last year");
  assert.equal(w.priorRange, "Apr 4 – Jul 2, 2026");
  assert.equal(w.yoyRange, "Jul 3 – Sep 30, 2025");
});

test("periodWindows: a custom range uses an equally long prior window and clamps a leap day for the year-over-year window", () => {
  const w = periodWindows("custom:2024-02-20_2024-02-29", "2026-10-01");
  assert.equal(w.days, 10);
  assert.deepEqual(w.prior, { start: "2024-02-10", end: "2024-02-19" });
  assert.deepEqual(w.yoy, { start: "2023-02-20", end: "2023-02-28" });
  assert.equal(w.label, "Feb 20 – Feb 29, 2024");
});

test("periodWindows: custom ranges that cross a year keep both years in the label", () => {
  assert.equal(formatRange({ start: "2025-12-03", end: "2026-02-04" }), "Dec 3, 2025 – Feb 4, 2026");
});

test("periodWindows: rejects impossible custom ranges", () => {
  assert.throws(() => periodWindows("custom:2026-09-10_2026-09-01", TODAY), /start date/i);
  assert.throws(() => periodWindows("custom:2026-09-01_2026-10-02", TODAY), /future/i);
  assert.throws(() => periodWindows("custom:2026-02-30_2026-03-05", TODAY), /exist/i);
  assert.throws(() => periodWindows("custom:2025-01-01_2026-03-05", TODAY), /at most/i);
  assert.throws(() => periodWindows("quarterly", TODAY), /month/i);
});

test("isPeriodKey and recentQuarters", () => {
  for (const ok of ["2026-09", "2026-Q4", "last90", "custom:2026-01-01_2026-01-31"]) assert.equal(isPeriodKey(ok), true, ok);
  for (const bad of ["2026-13", "2026-Q5", "last30", "custom:2026-01-01", "", 5, null]) assert.equal(isPeriodKey(bad), false, String(bad));
  assert.deepEqual(recentQuarters("2026-02-10", 3).map((q) => q.period), ["2026-Q1", "2025-Q4", "2025-Q3"]);
  assert.equal(recentQuarters("2026-02-10", 3)[0].partial, true);
});

const client = { id: "c1", name: "Acme", website: "https://acme.test", guidelines: [] } as unknown as Client;
const stub: Collectors = {
  traffic: async () => ({ id: "traffic", title: "Website traffic", available: true, metrics: [] }),
  search: async () => ({ id: "search", title: "Search performance", available: true, metrics: [] }),
  newsletter: async () => ({ id: "newsletter", title: "Newsletters", available: true, metrics: [] }),
  linkedin: async () => ({ id: "linkedin", title: "LinkedIn", available: true, metrics: [] }),
};

test("buildMonthlyReport: builds quarter, rolling and custom reports with their own labels and comparison names", async () => {
  const now = new Date("2026-10-01T12:00:00Z");
  const q = await buildMonthlyReport(client, "2026-Q2", stub, now);
  assert.equal(q.kind, "quarter");
  assert.equal(q.monthLabel, "Q2 2026 (Apr – Jun)");
  assert.deepEqual(q.compare, { priorLabel: "Q1 2026", yoyLabel: "Q2 2025" });
  assert.equal(q.monthToDate, false);

  const r = await buildMonthlyReport(client, "last90", stub, now);
  assert.equal(r.kind, "last90");
  assert.deepEqual(r.range, { start: "2026-07-03", end: "2026-09-30" });
  assert.equal(r.monthToDate, false);

  const c = await buildMonthlyReport(client, "custom:2026-09-15_2026-10-01", stub, now);
  assert.equal(c.kind, "custom");
  assert.equal(c.monthToDate, true, "a range that reaches today is still in progress");

  const current = await buildMonthlyReport(client, "2026-Q4", stub, now);
  assert.equal(current.monthToDate, true);
});

test("drafts: quarter, rolling and custom periods save separately and invalid keys are refused", async () => {
  process.env.REPORTS_STORE_PATH = `${process.env.TEMP ?? "/tmp"}/reports-periods-${process.pid}.json`;
  await saveDraft("c1", "2026-Q3", { hidden: [], callouts: {}, notes: { summary: "quarter" } });
  await saveDraft("c1", "last90", { hidden: [], callouts: {}, notes: { summary: "rolling" } });
  await saveDraft("c1", "custom:2026-07-01_2026-08-15", { hidden: [], callouts: {}, notes: { summary: "custom" } });
  assert.equal((await getDraft("c1", "2026-Q3")).notes.summary, "quarter");
  assert.equal((await getDraft("c1", "last90")).notes.summary, "rolling");
  assert.equal((await getDraft("c1", "custom:2026-07-01_2026-08-15")).notes.summary, "custom");
  assert.equal((await getDraft("c1", "2026-09")).notes.summary, undefined);
  await assert.rejects(() => getDraft("c1", "2026-Q9"), /month/i);
});
