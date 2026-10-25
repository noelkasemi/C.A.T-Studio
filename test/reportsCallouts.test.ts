import { test } from "node:test";
import assert from "node:assert/strict";
import { pctChange, fmtMetric, metricCallout, buildCallouts, pickHighlights, risingQueries } from "../src/reports/callouts.js";
import type { Metric, Section } from "../src/reports/types.js";

const m = (o: Partial<Metric> & Pick<Metric, "key" | "label" | "value">): Metric => ({ prior: null, yoy: null, format: "int", ...o });

test("pctChange: null when the baseline is missing or zero (no fabricated growth)", () => {
  assert.equal(pctChange(110, 100), 0.1);
  assert.equal(pctChange(5, 0), null);
  assert.equal(pctChange(5, null), null);
  assert.equal(pctChange(null, 5), null);
});

test("fmtMetric: each format, null renders a dash", () => {
  assert.equal(fmtMetric(1234567, "int"), "1,234,567");
  assert.equal(fmtMetric(0.0546, "pct"), "5.46%"); // two decimals under 10% so small rates keep their precision
  assert.equal(fmtMetric(0.0098, "pct"), "0.98%");
  assert.equal(fmtMetric(0.5074, "pct"), "50.7%");
  assert.equal(fmtMetric(10.94, "position"), "10.9");
  assert.equal(fmtMetric(125, "seconds"), "2:05");
  assert.equal(fmtMetric(null, "int"), "—");
});

test("metricCallout: threshold, wording and YoY suffix", () => {
  assert.equal(metricCallout("search", m({ key: "clicks", label: "Search clicks", value: 511, prior: 395 }))?.text, "Search clicks rose from 395 to 511 (up 29.4%).");
  assert.equal(metricCallout("search", m({ key: "clicks", label: "Search clicks", value: 102, prior: 100 })), null); // under 5%
  const y = metricCallout("search", m({ key: "impr", label: "Impressions", value: 200, prior: 100, yoy: 100 }))!;
  assert.equal(y.text, "Impressions rose from 100 to 200 (up 100%). Versus a year ago: 100 (up 100%).");
  assert.equal(y.tone, "up");
  assert.equal(metricCallout("search", m({ key: "clicks", label: "Clicks", value: 70, prior: 100 }))!.tone, "down");
});

test("metricCallout: for average position lower is better", () => {
  const c = metricCallout("search", m({ key: "position", label: "Average position", value: 8, prior: 10, format: "position" }))!;
  assert.equal(c.tone, "up");
  assert.match(c.text, /improved/i);
  assert.equal(metricCallout("search", m({ key: "position", label: "Average position", value: 12, prior: 10, format: "position" }))!.tone, "down");
});

test("metricCallout: no callout from zero/unknown priors or unknown values", () => {
  assert.equal(metricCallout("traffic", m({ key: "k", label: "Key events", value: 3, prior: 0 })), null);
  assert.equal(metricCallout("traffic", m({ key: "k", label: "Key events", value: null, prior: 3 })), null);
});

const section = (id: Section["id"], metrics: Metric[], available = true): Section => ({ id, title: id, available, metrics });

test("buildCallouts: capped at 3 per section, biggest movements first, unavailable sections skipped", () => {
  const metrics = [
    m({ key: "a", label: "A", value: 130, prior: 100 }), m({ key: "b", label: "B", value: 200, prior: 100 }),
    m({ key: "c", label: "C", value: 150, prior: 100 }), m({ key: "d", label: "D", value: 110, prior: 100 }),
  ];
  const out = buildCallouts([section("traffic", metrics), section("search", metrics, false)]);
  assert.deepEqual(out.map((c) => c.id), ["traffic:b", "traffic:c", "traffic:a"]);
});

test("pickHighlights: positive movements first, then by size, capped", () => {
  const cs = [
    { id: "1", section: "s", tone: "down" as const, text: "big drop", score: 3 },
    { id: "2", section: "s", tone: "up" as const, text: "small win", score: 0.1 },
    { id: "3", section: "s", tone: "up" as const, text: "big win", score: 2 },
  ];
  assert.deepEqual(pickHighlights(cs, 2).map((c) => c.text), ["big win", "small win"]);
});

test("risingQueries: biggest impression gains vs the prior month, new queries count from zero", () => {
  const cur = [
    { query: "a", impressions: 100, clicks: 1, position: 9 },
    { query: "b", impressions: 300, clicks: 0, position: 20 },
    { query: "c", impressions: 50, clicks: 5, position: 3 },
  ];
  const prior = [{ query: "a", impressions: 90, clicks: 1, position: 9 }, { query: "c", impressions: 80, clicks: 5, position: 3 }];
  const r = risingQueries(cur, prior, 5);
  assert.deepEqual(r.map((x) => [x.query, x.gain, x.priorImpressions]), [["b", 300, 0], ["a", 10, 90]]);
});

test("metricCallout: when the year-over-year direction differs, the year-ago change is bracketed the other way", () => {
  const c = metricCallout("traffic", m({ key: "e", label: "Engaged sessions", value: 530, prior: 328, yoy: 799 }))!;
  assert.equal(c.text, "Engaged sessions rose from 328 to 530 (up 61.6%). Versus a year ago: 799 (down 33.7%).");
});
