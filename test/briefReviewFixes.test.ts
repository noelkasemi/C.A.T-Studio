import { test } from "node:test";
import assert from "node:assert/strict";
import { correctCounts, type ArticleBar } from "../src/article/competitorArticles.js";
import { briefHeadingLengthWarning } from "../src/seo/briefLinkLint.js";
import { findOverlap, overlapNote, overlapPromptBlock } from "../src/article/overlap.js";

const bar: ArticleBar = { articles: 5, checked: 10, medianWords: 1800, avgOutline: 9, withTable: 0, withFaq: 3, medianScore: 60 };

test("correctCounts: FAQ and table counts come from the bar, mixed sentences are left alone", () => {
  assert.equal(correctCounts("Thin FAQ coverage (only 2 of 5 have one)", bar), "Thin FAQ coverage (only 3 of 5 have one)");
  assert.equal(correctCounts("No tables: just 1 of the 5 use a table", bar), "No tables: just 0 of 5 use a table");
  assert.equal(correctCounts("2 of 5 skip sources", bar), "2 of 5 skip sources");
  assert.equal(correctCounts("2 of 5 have a FAQ or a table", bar), "2 of 5 have a FAQ or a table");
});

test("briefHeadingLengthWarning: H1 must be 50-60 by real length; claimed counts are ignored", () => {
  const short = "### H1 | Family Management Company: Setup Guide | 55"; // really 38
  assert.match(briefHeadingLengthWarning(short), /H1 .* is 38 characters \(target 50-60\)/);
  const ok = "### H1 | Family Management Company: How to Set One Up Right | 3";
  assert.equal(briefHeadingLengthWarning(ok), "");
  assert.match(briefHeadingLengthWarning("### H2 | Too short | 40"), /H2 "Too short" is 9 characters/);
});

const pages = [
  { url: "https://x.com/blog/family-management-company-guide", title: "Family Management Company Guide", description: "" },
  { url: "https://x.com/blog/401k-limits", title: "401k limits for 2026", description: "How much family members can save" },
];

test("findOverlap: same-topic page is strong, unrelated is ignored, a lone word never matches", () => {
  const m = findOverlap(["family management company"], pages);
  assert.deepEqual(m.map((x) => [x.url, x.level]), [["https://x.com/blog/family-management-company-guide", "strong"]]);
  assert.deepEqual(findOverlap(["retirement"], pages), []);
});

test("overlap note and prompt: handle no crawl, no match and match", () => {
  const idx = { crawledAt: "", source: "sitemap" as const, pages };
  assert.match(overlapNote(null, []), /skipped/);
  assert.match(overlapNote(idx, []), /none of the 2 existing/);
  const m = findOverlap(["family management company"], pages);
  assert.match(overlapNote(idx, m), /Overlap with existing content/);
  assert.match(overlapPromptBlock(idx, m), /SAME TOPIC/);
  assert.match(overlapPromptBlock(null, []), /Do not claim there is none/);
});
