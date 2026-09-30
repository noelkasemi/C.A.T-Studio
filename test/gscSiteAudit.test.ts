import { test } from "node:test";
import assert from "node:assert/strict";
import { currentWindow, priorWindow, summarize, getStrikingDistance, getIndexCoverage, computeFixList } from "../src/gsc/gscSiteAudit.js";
import { matchGscSite } from "../src/gsc/gscApiClient.js";
import type { Client } from "../src/clients/types.js";

test("windows: current ends on latest day, prior is the adjacent equal-length span", () => {
  assert.deepEqual(currentWindow(7, "2026-09-10"), { startDate: "2026-09-04", endDate: "2026-09-10" });
  assert.deepEqual(priorWindow(7, "2026-09-10"), { startDate: "2026-08-28", endDate: "2026-09-03" });
});

test("summarize: impression-weighted position, null ctr/position when no impressions", () => {
  const s = summarize([
    { clicks: 10, impressions: 100, position: 5 },
    { clicks: 0, impressions: 300, position: 9 },
  ]);
  assert.equal(s.clicks, 10);
  assert.equal(s.ctr, 10 / 400);
  assert.equal(s.position, (5 * 100 + 9 * 300) / 400);
  const empty = summarize([]);
  assert.equal(empty.ctr, null);
  assert.equal(empty.position, null);
});

test("matchGscSite: matches by host across sc-domain/url forms, null otherwise", () => {
  const sites = ["sc-domain:thriveretire.com", "https://other.com/"];
  assert.equal(matchGscSite(sites, "https://www.thriveretire.com/blog"), sites[0]);
  assert.equal(matchGscSite(sites, "https://nomatch.com"), null);
  assert.equal(matchGscSite(sites, undefined), null);
});

test("getStrikingDistance: filters by position/CTR, matches gaps, computes extra clicks", () => {
  const rows = getStrikingDistance(
    [
      { query: "roth conversion strategy", clicks: 1, impressions: 1000, ctr: 0.001, position: 8 },
      { query: "already good", clicks: 300, impressions: 1000, ctr: 0.3, position: 5 },
      { query: "too deep", clicks: 0, impressions: 500, ctr: 0, position: 40 },
    ],
    ["roth conversion strategy guide"],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].matchedGap, "roth conversion strategy guide");
  assert.equal(rows[0].extraClicks, Math.round((0.08 - 0.001) * 1000));
});

test("getIndexCoverage: uninspected urls are not counted as excluded", () => {
  const client = {
    id: "t",
    gscIndexInspectionCache: {
      results: {
        "https://a/": { verdict: "indexed", inspectedAt: new Date().toISOString() },
        "https://b/": { verdict: "excluded", reason: "Noindex", inspectedAt: new Date().toISOString() },
      },
    },
  } as unknown as Client;
  const r = getIndexCoverage(client, ["https://a/", "https://b/", "https://c/"]);
  assert.deepEqual([r.indexed, r.excluded, r.uninspected, r.total], [1, 1, 1, 3]);
  assert.equal(r.exclusionReasons[0].reason, "Noindex");
});

test("computeFixList: indexing-blocking issues outrank matched queries, ranks are sequential", () => {
  const coverage = { indexed: 0, excluded: 1, uninspected: 0, total: 1, exclusionReasons: [{ reason: "x", count: 1, urls: ["u"] }], runState: {} } as any;
  const issues = [{ name: "Broken links", pageCount: 2, severity: "error", impact: "high", effort: "easy" }] as any;
  const striking = [{ query: "q", clicks: 0, impressions: 500, ctr: 0, position: 9, matchedGap: "g", extraClicks: 5 }];
  const list = computeFixList(issues, coverage, striking, 1);
  assert.deepEqual(list.map((r) => r.rank), [1, 2]);
  assert.match(list[0].title, /Broken links/);
  assert.deepEqual(list[0].sourceTags, ["Technical", "Search Console"]);
});
