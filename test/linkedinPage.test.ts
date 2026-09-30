import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePageSheets } from "../src/linkedin/pageExport.js";

const mHead = ["Date", "Impressions (organic)", "Impressions (sponsored)", "Impressions (total)", "Unique impressions (organic)", "Clicks (organic)", "Clicks (sponsored)", "Clicks (total)", "Reactions (organic)", "Reactions (sponsored)", "Reactions (total)", "Comments (organic)", "Comments (sponsored)", "Comments (total)", "Reposts (organic)", "Reposts (sponsored)", "Reposts (total)", "Engagement rate (organic)", "Engagement rate (sponsored)", "Engagement rate (total)"];
const pHead = ["Post title", "Post link", "Post type", "Campaign name", "Posted by", "Created date", "Campaign start date", "Campaign end date", "Audience", "Impressions", "Views", "Offsite Views", "Clicks", "Click through rate (CTR)", "Likes", "Comments", "Reposts", "Follows", "Engagement rate", "Content Type"];
const sheets = {
  Metrics: [["Aggregated engagement metrics…"], mHead, ["09/01/2026", "54", "0", "54", "28", "1", "0", "1", "2", "0", "2", "0", "0", "0", "0", "0", "0", "0.0185", "0", "0.0185"]],
  "All posts": [["Engagement metrics for individual posts…"], pHead, ["Hello world", "https://li/p1", "Organic", "", "Someone", "09/15/2026", "", "", "All followers", "56", "125", "", "4", "0.0714", "3", "1", "0", "2", "0.107", "Article"], ["No views post", "https://li/p2", "Organic", "", "Someone", "09/23/2026", "", "", "All followers", "8", "", "", "0", "0", "0", "0", "0", "", "0", ""]],
};

test("parsePageSheets: daily metrics by header name", () => {
  const p = parsePageSheets(sheets)!;
  assert.deepEqual(p.daily["2026-09-01"], { impressionsTotal: 54, impressionsOrganic: 54, uniqueImpressions: 28, clicks: 1, reactions: 2, comments: 0, reposts: 0, engagementRate: 0.0185 });
});

test("parsePageSheets: posts, blanks become null", () => {
  const p = parsePageSheets(sheets)!;
  assert.equal(p.posts.length, 2);
  const a = p.posts.find((x) => x.link === "https://li/p1")!;
  assert.equal(a.createdAt, "2026-09-15");
  assert.equal(a.views, 125);
  assert.equal(a.ctr, 0.0714);
  assert.equal(a.contentType, "Article");
  const b = p.posts.find((x) => x.link === "https://li/p2")!;
  assert.equal(b.views, null);
  assert.equal(b.follows, null);
});

test("parsePageSheets: not a page export → null", () => {
  assert.equal(parsePageSheets({ DISCOVERY: [] }), null);
});
