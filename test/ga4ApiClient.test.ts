import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReportResponse, matchGa4Property } from "../src/ga4/ga4ApiClient.js";

test("parseReportResponse: maps dimension/metric values, numbers parsed", () => {
  const rows = parseReportResponse({
    rows: [{ dimensionValues: [{ value: "(organic)" }, { value: "google" }], metricValues: [{ value: "429" }, { value: "0.5245" }] }],
  });
  assert.deepEqual(rows, [{ dims: ["(organic)", "google"], metrics: [429, 0.5245] }]);
});

test("parseReportResponse: empty report has no rows key", () => {
  assert.deepEqual(parseReportResponse({}), []);
  assert.deepEqual(parseReportResponse(null), []);
});

const props = [
  { id: "1", name: "Thrive", accountName: "A", siteUris: ["https://www.thriveretire.com"] },
  { id: "2", name: "Troncoso", accountName: "B", siteUris: ["https://troncosogroup.com"] },
];

test("matchGa4Property: matches by host regardless of www/scheme; never falls back to another client's property", () => {
  assert.equal(matchGa4Property(props, "https://thriveretire.com/blog"), "1");
  assert.equal(matchGa4Property(props, "troncosogroup.com"), "2");
  assert.equal(matchGa4Property(props, "https://unknown.com"), null);
  assert.equal(matchGa4Property(props, undefined), null);
});

import { mapWithConcurrency } from "../src/ga4/ga4ApiClient.js";

test("mapWithConcurrency: never exceeds the limit and keeps result order", async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16]);
  assert.ok(peak <= 3, `peak ${peak}`);
});
