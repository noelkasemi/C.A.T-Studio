import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSummary, reconstructFollowers, windowFor } from "../src/linkedin/summary.js";
import { emptyClient, emptyPerson } from "../src/linkedin/store.js";

test("windowFor: ends at the latest data date; prior is adjacent and equal length", () => {
  const w = windowFor(["2026-09-01", "2026-09-30"], "7d")!;
  assert.deepEqual([w.from, w.to, w.priorFrom, w.priorTo], ["2026-09-24", "2026-09-30", "2026-09-17", "2026-09-23"]);
  assert.equal(windowFor(["2026-09-01", "2026-09-30"], "all")!.priorFrom, null);
  assert.equal(windowFor([], "28d"), null);
});

test("reconstructFollowers: derives from the nearest snapshot, null outside coverage", () => {
  const r = reconstructFollowers({ "2026-09-05": 100 }, { "2026-09-04": 2, "2026-09-05": 3, "2026-09-06": 4 }, "2026-09-03", "2026-09-07");
  const t = Object.fromEntries(r.map((x) => [x.date, x.total]));
  assert.equal(t["2026-09-05"], 100);
  assert.equal(t["2026-09-04"], 97);
  assert.equal(t["2026-09-06"], 104);
  assert.equal(t["2026-09-07"], null); // no new-follower data for 9/7: never invented
  assert.equal(reconstructFollowers({}, { "2026-09-04": 2 }, "2026-09-03", "2026-09-04")[0].total, null);
});

test("buildSummary: KPIs, null rates for zero sends, weekly-mode fallback", () => {
  const cd = emptyClient([{ id: "john", name: "John", aliases: ["John"] }]);
  const pd = (cd.persons["john"] = emptyPerson());
  pd.daily = { "2026-09-29": { impressions: 10, engagements: 1 }, "2026-09-30": { impressions: 20, engagements: 2 }, "2026-09-25": { impressions: 5, engagements: 0 } };
  pd.outreachBatches = { "2026-09-28": { weekStart: "2026-09-28", sent: 200, accepted: 14, accepters: [{ name: "A", url: "", title: "Owner | Acme" }, { name: "B", url: "", title: "Owner, Foo" }, { name: "C", url: "", title: "—" }, { name: "D", url: "", title: "(role not listed)" }] } };
  const s = buildSummary(cd, "7d").profile["john"];
  assert.equal(s.kpis.impressions.value, 35);
  assert.equal(s.kpis.impressions.prior, null); // no daily data in the prior window: unknown, not zero
  assert.equal(s.outreach.mode, "weekly");
  assert.equal(s.kpis.sent.value, 200);
  assert.equal(s.kpis.acceptanceRate.value, 0.07);
  assert.deepEqual(s.outreach.topTitles, [{ title: "Owner", count: 2 }]);
  const empty = buildSummary(emptyClient([{ id: "x", name: "X", aliases: [] }]), "28d").profile["x"];
  assert.equal(empty.hasData, false);
  assert.equal(empty.kpis.acceptanceRate.value, null);
  assert.equal(empty.kpis.impressions.value, null);
});

test("buildSummary: zero sends gives a null rate, not NaN", () => {
  const cd = emptyClient([{ id: "p", name: "P", aliases: [] }]);
  cd.persons["p"] = { ...emptyPerson(), outreachDaily: { "2026-09-01": { sent: 0, accepted: 0 } } };
  const k = buildSummary(cd, "28d").profile["p"].kpis;
  assert.equal(k.sent.value, 0);
  assert.equal(k.acceptanceRate.value, null);
});

test("buildSummary: demographics grouped and sorted; top posts ranked", () => {
  const cd = emptyClient([{ id: "p", name: "P", aliases: [] }]);
  const pd = (cd.persons["p"] = emptyPerson());
  pd.demographics = [{ asOf: "2026-09-30", from: "2026-09-03", to: "2026-09-30", rows: [{ category: "Company", value: "A", pct: 1 }, { category: "Location", value: "X", pct: 3 }, { category: "Company", value: "B", pct: 5 }] }];
  pd.posts = { a: { url: "a", publishedAt: null, engagements: 1, impressions: 50, asOf: "2026-09-30" }, b: { url: "b", publishedAt: null, engagements: 9, asOf: "2026-09-30" } };
  const s = buildSummary(cd, "all").profile["p"];
  assert.deepEqual(s.demographics!.categories.map((c) => c.category), ["Company", "Location"]);
  assert.deepEqual(s.demographics!.categories[0].rows.map((r) => r.value), ["B", "A"]);
  assert.deepEqual(s.topPosts.byEngagements.map((p) => p.url), ["b", "a"]);
  assert.deepEqual(s.topPosts.byImpressions.map((p) => p.url), ["a"]);
});

test("buildSummary: page KPIs and best post", () => {
  const cd = emptyClient([]);
  cd.page.daily = { "2026-09-01": { impressionsTotal: 10, impressionsOrganic: 10, uniqueImpressions: 5, clicks: 1, reactions: 0, comments: 0, reposts: 0, engagementRate: 0.1 } };
  const post = (link: string, impressions: number) => ({ link, title: link, type: "Organic", postedBy: "", createdAt: null, audience: "", impressions, views: null, clicks: null, ctr: null, likes: null, comments: null, reposts: null, follows: null, engagementRate: null, contentType: "" });
  cd.page.posts = { a: post("a", 5), b: post("b", 50) };
  const p = buildSummary(cd, "all").page;
  assert.equal(p.kpis.impressions.value, 10);
  assert.equal(p.best?.link, "b");
  assert.equal(p.hasData, true);
  assert.equal(buildSummary(emptyClient([]), "all").page.hasData, false);
});

test("prior values are null (not 0) for 'all' and for windows with no data", () => {
  const cd = emptyClient([{ id: "p", name: "P", aliases: [] }]);
  cd.persons["p"] = { ...emptyPerson(), daily: { "2026-09-01": { impressions: 10, engagements: 1 } } };
  const all = buildSummary(cd, "all").profile["p"].kpis;
  assert.deepEqual(all.impressions, { value: 10, prior: null });
  assert.equal(buildSummary(cd, "28d").profile["p"].kpis.impressions.prior, null);
});

import { buildLinkedinForWindow } from "../src/linkedin/summary.js";

test("buildLinkedinForWindow: an explicit window gives the same numbers as the range it equals; empty windows are null", () => {
  const cd = emptyClient([{ id: "john", name: "John", aliases: [] }]);
  cd.persons["john"] = { ...emptyPerson(), daily: { "2026-09-29": { impressions: 10, engagements: 1 }, "2026-09-30": { impressions: 20, engagements: 2 } } };
  cd.page.daily = { "2026-09-30": { impressionsTotal: 7, impressionsOrganic: 7, uniqueImpressions: 3, clicks: 1, reactions: 0, comments: 0, reposts: 0, engagementRate: 0.1 } };
  const viaRange = buildSummary(cd, "7d");
  const win = { from: "2026-09-24", to: "2026-09-30", priorFrom: "2026-09-17", priorTo: "2026-09-23" };
  const viaWindow = buildLinkedinForWindow(cd, win);
  assert.deepEqual(viaWindow.profile["john"].kpis, viaRange.profile["john"].kpis);
  assert.deepEqual(viaWindow.page.kpis, viaRange.page.kpis);
  const empty = buildLinkedinForWindow(cd, { from: "2026-01-01", to: "2026-01-31", priorFrom: "2025-12-01", priorTo: "2025-12-31" });
  assert.equal(empty.profile["john"].kpis.impressions.value, null);
  assert.equal(empty.page.kpis.impressions.value, null);
});

test("prior values need real coverage: data that only starts inside the prior window doesn't produce a comparison", () => {
  const cd = emptyClient([{ id: "p", name: "P", aliases: [] }]);
  const day = (impressionsTotal: number) => ({ impressionsTotal, impressionsOrganic: impressionsTotal, uniqueImpressions: 1, clicks: 0, reactions: 0, comments: 0, reposts: 0, engagementRate: null });
  cd.page.daily = { "2026-08-30": day(15), "2026-08-31": day(16), "2026-09-10": day(500) };
  cd.persons["p"] = { ...emptyPerson(), daily: { "2026-08-31": { impressions: 3, engagements: 0 }, "2026-09-10": { impressions: 40, engagements: 2 } } };
  const win = { from: "2026-09-01", to: "2026-09-30", priorFrom: "2026-08-01", priorTo: "2026-08-31" };
  const s = buildLinkedinForWindow(cd, win);
  assert.deepEqual(s.page.kpis.impressions, { value: 500, prior: null });
  assert.deepEqual(s.profile["p"].kpis.impressions, { value: 40, prior: null });
  // when the prior month is genuinely covered, the comparison is kept
  cd.page.daily["2026-08-02"] = day(100);
  assert.equal(buildLinkedinForWindow(cd, win).page.kpis.impressions.prior, 131);
});

test("strict windows (reports): partly-covered months show no totals, and top posts are limited to the month", () => {
  const cd = emptyClient([{ id: "p", name: "P", aliases: [] }]);
  const day = (n: number) => ({ impressionsTotal: n, impressionsOrganic: n, uniqueImpressions: 1, clicks: 0, reactions: 0, comments: 0, reposts: 0, engagementRate: 0.1 });
  const post = (link: string, createdAt: string | null, impressions: number) => ({ link, title: link, type: "", postedBy: "", createdAt, audience: "", impressions, views: null, clicks: null, ctr: null, likes: null, comments: null, reposts: null, follows: null, engagementRate: null, contentType: "" });
  cd.page.daily = { "2026-09-10": day(5), "2026-09-20": day(7) };
  cd.page.posts = { a: post("a", "2026-09-05", 10), b: post("b", "2026-06-01", 999), c: post("c", null, 500) };
  cd.persons["p"] = { ...emptyPerson(), daily: { "2026-09-10": { impressions: 5, engagements: 0 } }, posts: { x: { url: "x", publishedAt: "2026-09-02", impressions: 5, asOf: "2026-09-30" }, y: { url: "y", publishedAt: "2026-01-02", impressions: 900, asOf: "2026-09-30" } } };
  const loose = { from: "2026-09-01", to: "2026-09-30", priorFrom: "2026-08-01", priorTo: "2026-08-31" };
  const relaxed = buildLinkedinForWindow(cd, loose);
  assert.equal(relaxed.page.kpis.impressions.value, 12); // the LinkedIn view keeps partial sums
  const strict = buildLinkedinForWindow(cd, { ...loose, strict: true });
  assert.equal(strict.page.kpis.impressions.value, null); // data covers only Sep 10–20 of September
  assert.equal(strict.profile["p"].kpis.impressions.value, null);
  assert.equal(strict.page.best?.link, "a");
  assert.deepEqual(strict.profile["p"].topPosts.byImpressions.map((x) => x.url), ["x"]);
  // fully covered month → totals appear
  cd.page.daily["2026-09-01"] = day(1);
  cd.page.daily["2026-09-30"] = day(1);
  assert.equal(buildLinkedinForWindow(cd, { ...loose, strict: true }).page.kpis.impressions.value, 14);
});
