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
