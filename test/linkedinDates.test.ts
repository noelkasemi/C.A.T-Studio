import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLinkedinDate, addDays, weekday, daysBetween } from "../src/linkedin/dates.js";

test("parseLinkedinDate: all real export formats", () => {
  assert.equal(parseLinkedinDate("08/30/2026"), "2026-08-30");
  assert.equal(parseLinkedinDate("9/3/2026"), "2026-09-03");
  assert.equal(parseLinkedinDate("Mon Aug 31 2026"), "2026-08-31");
  assert.equal(parseLinkedinDate("2026-09-30"), "2026-09-30");
});

test("parseLinkedinDate: rejects garbage and impossible dates", () => {
  for (const bad of ["", "Total", "13/40/2026", "Mon Foo 31 2026", "2026-02-31"]) assert.equal(parseLinkedinDate(bad), null, bad);
});

test("addDays / weekday / daysBetween are UTC-safe", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(weekday("2026-04-26"), 0);
  assert.equal(daysBetween("2026-09-01", "2026-09-30"), 29);
});
