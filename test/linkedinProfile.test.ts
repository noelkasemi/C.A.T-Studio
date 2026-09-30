import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProfileSheets, nameHintFromFileName, parsePct } from "../src/linkedin/profileExport.js";

const sheets = {
  DISCOVERY: [["Overall Performance", "9/3/2026 - 9/30/2026"], ["Impressions", "666"], ["Members reached", "299"]],
  ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["9/3/2026", "10", "1"], ["9/4/2026", "20", "0"]],
  "TOP POSTS": [
    ["Maximum of 50 posts available to include in this list", "", "", "", "", "", ""],
    ["", "", "", "", "", "", ""],
    ["Post URL", "Post Publish Date", "Engagements", "", "Post URL", "Post Publish Date", "Impressions"],
    ["https://li/a", "9/22/2026", "3", "", "https://li/b", "9/10/2026", "85"],
    ["https://li/b", "9/10/2026", "2", "", "https://li/a", "9/22/2026", "40"],
  ],
  FOLLOWERS: [["Total followers on 9/30/2026", "2261"], [], ["Date", "New followers"], ["9/3/2026", "4"], ["9/4/2026", "0"]],
  DEMOGRAPHICS: [["Top Demographics", "Value", "Percentage"], ["Company", "Acme", "5%"], ["Location", "Tampa", "< 1%"]],
};

test("parseProfileSheets: every section", () => {
  const p = parseProfileSheets(sheets, "AggregateAnalytics_Anthony Watson, CFA_2026-09-03_2026-09-30.xlsx")!;
  assert.equal(p.from, "2026-09-03");
  assert.equal(p.to, "2026-09-30");
  assert.deepEqual(p.daily["2026-09-03"], { impressions: 10, engagements: 1 });
  assert.deepEqual(p.newFollowers, { "2026-09-03": 4, "2026-09-04": 0 });
  assert.deepEqual(p.followerTotal, { date: "2026-09-30", total: 2261 });
  assert.deepEqual(p.discovery, { from: "2026-09-03", to: "2026-09-30", impressions: 666, membersReached: 299 });
  const a = p.posts.find((x) => x.url === "https://li/a")!;
  assert.equal(a.engagements, 3);
  assert.equal(a.impressions, 40);
  assert.equal(a.publishedAt, "2026-09-22");
  assert.deepEqual(p.demographics, [{ category: "Company", value: "Acme", pct: 5 }, { category: "Location", value: "Tampa", pct: 0.5 }]);
});

test("nameHintFromFileName and parsePct", () => {
  assert.equal(nameHintFromFileName("AggregateAnalytics_Michael S_ Nemick, CFP®_2026-09-03_2026-09-30 (1).xlsx"), "Michael S_ Nemick, CFP®");
  assert.equal(nameHintFromFileName("random.xlsx"), null);
  assert.equal(parsePct("17%"), 17);
  assert.equal(parsePct("< 1%"), 0.5);
});

test("parseProfileSheets: wrong workbook → null", () => {
  assert.equal(parseProfileSheets({ Metrics: [] }, "x.xlsx"), null);
});
