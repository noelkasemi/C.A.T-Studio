import test from "node:test";
import assert from "node:assert/strict";
import { findUnsupportedClaims } from "../src/article/briefClaims.js";
import { extractAuthorQuote, markdownToHtml } from "../src/article/markdown.js";

const brief = `## Outline
- **Must include:** 40 percent top rate, Tax Foundation
- **Must include:** $13,990,000 exemption, IRS Rev. Proc. 2025-32
## Sources to cite
| Exact figure | Publisher |
|---|---|
| 40% top estate rate | Tax Foundation, 2026 |
`;

test("flags brief figures the dossier does not hold", () => {
  const claims = findUnsupportedClaims(brief, 'IRS says exemption is $13,990,000 in 2026');
  assert.equal(claims.length, 2);
  assert.ok(claims.every((c) => c.includes("40")));
});

test("nothing flagged when the evidence holds every figure", () => {
  assert.deepEqual(findUnsupportedClaims(brief, "40 percent and 40% and 13990000 and $13,990,000"), []);
});

test("author block quote is extracted and renders as separate paragraphs", () => {
  const md = '> **Jane Doe, CFP®**\n>\n> *"I see it weekly. Owners wait too long. - Jane Doe, CFP®"*';
  assert.match(extractAuthorQuote(md), /^I see it weekly/);
  assert.equal((markdownToHtml(md).match(/<p>/g) ?? []).length, 2);
});
