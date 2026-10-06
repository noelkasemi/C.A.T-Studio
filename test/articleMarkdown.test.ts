import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJsonLd, extractFaq, extractHeadings, extractLinks, findByline, formatDraft, markdownToHtml, markdownToText, parseDraft } from "../src/article/markdown.js";

const RAW = `Sure, here is the article.

---
title_tag: How to Cut Client Acquisition Cost in 2026
meta_description: A practical guide.
slug: client-acquisition-cost
alt: A chart of CAC by channel
alt: Team reviewing metrics
---

# Client acquisition cost

By Jane Doe, CFP

## What is it?

It is the **total spend** divided by new clients.

## FAQ

### How often should I track it?

Monthly. Quarterly hides trends.

### What is a good number?

It depends on lifetime value.
`;

test("parseDraft reads front matter, repeatable alt, and drops chatter", () => {
  const d = parseDraft(RAW);
  assert.equal(d.meta.titleTag, "How to Cut Client Acquisition Cost in 2026");
  assert.equal(d.meta.slug, "client-acquisition-cost");
  assert.deepEqual(d.meta.altText, ["A chart of CAC by channel", "Team reviewing metrics"]);
  assert.ok(d.body.startsWith("# Client acquisition cost"));
});

test("parseDraft without front matter drops text before the H1", () => {
  const d = parseDraft("Here you go:\n# Title\n\nBody text here.");
  assert.equal(d.body.startsWith("# Title"), true);
  assert.equal(d.meta.slug, "");
});

test("formatDraft round-trips through parseDraft", () => {
  const d = parseDraft(RAW);
  const again = parseDraft(formatDraft(d.meta, d.body));
  assert.deepEqual(again.meta, d.meta);
  assert.equal(again.body, d.body);
});

test("markdownToHtml renders headings, lists, tables, bold and links", () => {
  const html = markdownToHtml("# T\n\nA **b** [x](/y)\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
  assert.match(html, /<h1>T<\/h1>/);
  assert.match(html, /<strong>b<\/strong>/);
  assert.match(html, /<a href="\/y">x<\/a>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<table><thead><tr><th>a<\/th><th>b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
});

test("markdownToHtml escapes raw html", () => {
  assert.equal(markdownToHtml("<script>x</script>"), "<p>&lt;script&gt;x&lt;/script&gt;</p>");
});

test("headings, links, FAQ and byline extraction", () => {
  const body = parseDraft(RAW).body;
  assert.deepEqual(extractHeadings(body).map((h) => h.level), [1, 2, 2, 3, 3]);
  assert.deepEqual(extractLinks("see [guide](/blog/a) and [x](https://e.com)").map((l) => l.href), ["/blog/a", "https://e.com"]);
  assert.equal(extractFaq(body).length, 2);
  assert.equal(extractFaq(body)[0].question, "How often should I track it?");
  assert.equal(findByline(body), "Jane Doe");
});

test("findByline reads a plain or a linked name", () => {
  assert.equal(findByline("# H\n\nBy Jane Doe, CFP | Last updated"), "Jane Doe");
  assert.equal(findByline("# H\n\nBy [Jane Doe, CFP®](https://linkedin.com/in/x) | Last updated"), "Jane Doe");
  assert.equal(findByline("# H\n\nNo byline here"), "");
});

test("buildJsonLd adds FAQPage only when there is a FAQ", () => {
  const body = parseDraft(RAW).body;
  const withFaq = buildJsonLd({ headline: "H", description: "D", author: "Jane Doe", siteUrl: "https://x.com", slug: "s", body, today: "2026-10-06" });
  assert.equal(withFaq.length, 2);
  const none = buildJsonLd({ headline: "H", description: "D", author: "", siteUrl: "https://x.com", slug: "s", body: "# H\n\ntext", today: "2026-10-06" });
  assert.equal(none.length, 1);
});

test("markdownToText strips syntax", () => {
  assert.equal(markdownToText("## Hi\n\n- a **b** [c](/d)"), "Hi a b c");
});
