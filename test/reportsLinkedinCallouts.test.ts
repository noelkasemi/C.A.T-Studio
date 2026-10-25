import test from "node:test";
import assert from "node:assert/strict";
import { buildCallouts, metricCallout } from "../src/reports/callouts.js";
import type { Metric, Section } from "../src/reports/types.js";

const m = (key: string, label: string, value: number, prior: number | null): Metric => ({ key, label, value, prior, yoy: null, format: "int" });
const linkedin = (metrics: Metric[]): Section => ({ id: "linkedin", title: "LinkedIn", available: true, metrics });

test("a tenfold-plus rise is worded as a jump, not an absurd percentage", () => {
  const c = metricCallout("linkedin", m("tony:impressions", "Tony — impressions", 2571, 26))!;
  assert.equal(c.text, "Tony — impressions jumped from 26 to 2,571.");
  assert.equal(c.tone, "up");
  // ordinary changes keep the percentage wording
  assert.equal(metricCallout("search", m("clicks", "Search clicks", 150, 100))!.text, "Search clicks rose from 100 to 150 (up 50%).");
});

test("LinkedIn: each person's and the page's best call-out is kept, so one huge mover can't crowd the others out", () => {
  const out = buildCallouts([
    linkedin([
      m("tony:impressions", "Tony — impressions", 2571, 26), // score capped at the top
      m("tony:followers", "Tony — followers", 2263, 2099),
      m("tony:newFollowers", "Tony — new followers", 90, 184),
      m("page:clicks", "Company page clicks", 21, 28),
      m("mike:followers", "Mike — followers", 1319, 1135),
      m("mike:newFollowers", "Mike — new followers", 184, 105),
    ]),
  ]);
  const ids = out.map((c) => c.id);
  assert.ok(ids.includes("linkedin:mike:newFollowers") || ids.includes("linkedin:mike:followers"), "Mike has a call-out");
  assert.ok(ids.includes("linkedin:tony:impressions"), "Tony's biggest mover is kept");
  assert.ok(ids.includes("linkedin:page:clicks"), "the company page is represented");
  assert.ok(out.length <= 4);
});

test("other sections still cap at three", () => {
  const metrics = ["a", "b", "c", "d", "e"].map((k, i) => m(k, k.toUpperCase(), 100 + 20 * (i + 1), 100));
  const out = buildCallouts([{ id: "traffic", title: "Traffic", available: true, metrics }]);
  assert.equal(out.length, 3);
});
