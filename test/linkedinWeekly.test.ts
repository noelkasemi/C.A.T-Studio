import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveWeekLabels, parseWeeklyTables } from "../src/linkedin/weeklyTracker.js";

test("resolveWeekLabels: years roll at Dec→Jan and anchor to the last table", () => {
  const r = resolveWeekLabels(["Week_of_April_21", "Week_of_December_22", "Week_of_January_5", "Week_of_September_28"], "2026-09-30");
  assert.equal(r[3].resolved, "2026-09-28");
  assert.equal(r[2].resolved, "2026-01-05");
  assert.equal(r[1].resolved, "2025-12-22");
  assert.equal(r[0].resolved, "2025-04-21");
});

test("resolveWeekLabels: irregular real names parse", () => {
  const r = resolveWeekLabels(["Week_of_1_September", "week_of_22_september", "Week_June_16", "September_21"], "2026-09-30");
  assert.deepEqual(r.map((x) => x.resolved?.slice(5)), ["09-01", "09-22", "06-16", "09-21"]);
});

test("resolveWeekLabels: mislabeled / unnamed tables are flagged with a suggestion", () => {
  const r = resolveWeekLabels(["Week_of_May_19", "Week_of_April_26", "Week_of_June_2", "Table1", "Week_of_June_16"], "2024-06-30");
  assert.ok(r[1].flags.includes("out_of_order"));
  assert.equal(r[1].suggested, "2024-05-26");
  assert.equal(r[1].weekStart, "2024-05-26");
  assert.ok(r[3].flags.includes("unreadable"));
  assert.equal(r[3].resolved, null);
  assert.equal(r[3].suggested, "2024-06-09");
  assert.deepEqual(r[0].flags, []);
});

const rows: (string | number)[][] = [
  ["Name", "Person Linkedin Url", "Title", "Accepted "],
  ["Ann", "http://li/ann", "Owner", "Yes"],
  ["Bob", "http://li/bob", "CEO", "Yes"],
  ["Cy", "http://li/cy", "Dev", ""],
  ["TOTAL SENT", "TOTAL ACCEPTED", "% ACCEPTED", ""],
  [200, 14, 0.07, ""],
  ["", "", "", ""],
  ["Name", "Person Linkedin Url", "Title", "Accepted "],
  ["Dee", "http://li/dee", "Boss", "Yes"],
];

test("parseWeeklyTables: totals row wins; accepters are the 'Yes' rows; missing totals warn", () => {
  const { batches, warnings } = parseWeeklyTables(
    [{ name: "Week_of_September_21", ref: "A1:D6" }, { name: "Week_of_September_28", ref: "A8:D9" }],
    rows,
    "2026-09-30",
  );
  assert.equal(batches[0].sent, 200);
  assert.equal(batches[0].accepted, 14);
  assert.deepEqual(batches[0].accepters.map((a) => a.name), ["Ann", "Bob"]);
  assert.equal(batches[0].weekStart, "2026-09-21");
  assert.equal(batches[1].sent, 0);
  assert.equal(batches[1].accepted, 1);
  assert.ok(warnings.some((w) => /Week_of_September_28/.test(w)));
});

test("resolveWeekLabels: two tables on the same date — the duplicate is flagged", () => {
  const r = resolveWeekLabels(["Week_June_16", "Week_June_16", "Week_June_23"], "2024-06-30");
  assert.deepEqual(r.map((x) => x.flags.includes("out_of_order")), [false, true, false]);
});
