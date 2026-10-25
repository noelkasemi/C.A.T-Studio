import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSchema, extractJsonLd } from "../src/article/schemaCheck.js";
import { extractArticle, normalizeAuditUrl } from "../src/article/pageExtract.js";
import { combineScore, WEIGHTS } from "../src/article/scoring.js";
import { parseJudge } from "../src/article/articleAgent.js";

const ld = (o: unknown) => `<script type="application/ld+json">${typeof o === "string" ? o : JSON.stringify(o)}</script>`;
const GOOD = { "@context": "https://schema.org", "@type": "Article", headline: "How Roth conversions work", author: { "@type": "Person", name: "Jane Doe" }, datePublished: "2026-01-02", dateModified: "2026-02-03", image: "https://s.com/i.jpg", publisher: { "@type": "Organization", name: "S" }, description: "d", mainEntityOfPage: "https://s.com/roth" };
const run = (html: string, h1 = "How Roth conversions work", faqOnPage = false) => {
  const f = extractJsonLd(html);
  return checkSchema({ nodes: f.nodes, parseErrors: f.errors, h1, faqOnPage });
};

test("a complete Article block scores 100 with no issues", () => {
  const r = run(ld(GOOD));
  assert.equal(r.score, 100);
  assert.deepEqual(r.issues, []);
});

test("no JSON-LD scores 0; broken JSON is reported, not thrown", () => {
  assert.equal(run("<html></html>").score, 0);
  const r = run(ld("{ nope"));
  assert.equal(r.score, 0);
  assert.ok(r.issues.some((i) => /not valid JSON/.test(i.message)));
});

test("@graph is unfolded and inherits @context; missing author is a fixable error", () => {
  const { author: _a, ...noAuthor } = GOOD;
  const { "@context": _c, ...rest } = noAuthor;
  const r = run(ld({ "@context": "https://schema.org", "@graph": [rest] }));
  assert.ok(!r.issues.some((i) => /@context/.test(i.message)));
  const issue = r.issues.find((i) => /no author/.test(i.message));
  assert.equal(issue?.severity, "error");
  assert.equal(issue?.fixable, true);
});

test("date order, headline mismatch and FAQ visibility are checked", () => {
  const r = run(ld({ ...GOOD, headline: "Something else entirely", dateModified: "2025-01-01" }));
  assert.ok(r.issues.some((i) => /earlier than datePublished/.test(i.message)));
  assert.ok(r.issues.some((i) => /differs from the page H1/.test(i.message)));
  const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Q?", acceptedAnswer: { "@type": "Answer", text: "A" } }] };
  assert.ok(run(ld(GOOD) + ld(faq), undefined, false).issues.some((i) => /no visible FAQ/.test(i.message)));
  assert.ok(run(ld(GOOD), undefined, true).issues.some((i) => /no FAQPage schema/.test(i.message)));
  assert.ok(!run(ld(GOOD) + ld(faq), undefined, true).issues.length);
});

test("score weights sum to 1 and missing parts hand their weight on", () => {
  assert.ok(Math.abs(Object.values(WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.equal(combineScore(100, 100, 100, 100), 100);
  assert.equal(combineScore(100, 0, 0, 0), 30);
  assert.equal(combineScore(80, 60, null, 100), Math.round((80 * 0.3 + 60 * 0.3 + 100 * 0.15) / 0.75));
  assert.equal(combineScore(100, 0, 0), 35); // old score without schema keeps the old weights
});

test("parseJudge keeps the schema fix only when one is needed and valid", () => {
  const base = { dimensions: [{ key: "trust", score: 80 }] };
  assert.equal(parseJudge({ ...base, schema_fix: { needed: false, note: "fine", jsonld: [{ a: 1 }] } })?.schemaFix?.jsonld, "");
  assert.match(parseJudge({ ...base, schema_fix: { needed: true, note: "n", jsonld: [{ a: 1 }] } })?.schemaFix?.jsonld ?? "", /"a": 1/);
  assert.equal(parseJudge({ ...base, schema_fix: { needed: true, note: "n", jsonld: "{bad" } })?.schemaFix?.jsonld, "");
  assert.equal(parseJudge(base)?.schemaFix, undefined);
});

const para = "Roth conversions move money from a pre-tax account to a Roth account and you pay income tax on the amount converted that year. ".repeat(3);
const article = (extra = "") => `<html><head><title>Roth guide</title><meta name="description" content="desc">${ld(GOOD)}</head><body><nav>menu</nav><article><h1>How Roth conversions work</h1>${Array.from({ length: 8 }, (_, i) => `<h2>Step ${i}</h2><p>${para} <a href="/blog/x">a link</a> <strong>key</strong></p>`).join("")}${extra}</article><footer>f</footer></body></html>`;

test("an article page becomes markdown with metadata", () => {
  const r = extractArticle(article(), "https://s.com/blog/roth", "https://s.com/blog/roth");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.page.h1, "How Roth conversions work");
  assert.equal(r.page.meta.slug, "roth");
  assert.equal(r.page.meta.metaDescription, "desc");
  assert.match(r.page.body, /^# How Roth conversions work/);
  assert.match(r.page.body, /\[a link\]\(https:\/\/s\.com\/blog\/x\)/);
  assert.match(r.page.body, /\*\*key\*\*/);
  assert.ok(!r.page.body.includes("menu"));
});

test("pages that can't be audited come back as a named reason, never as a score", () => {
  const code = (html: string, final = "https://s.com/a", req = "https://s.com/a") => {
    const r = extractArticle(html, final, req);
    return r.ok ? "ok" : r.blocked.code;
  };
  assert.equal(code("<html><body><div id='root'></div></body></html>"), "too_thin");
  assert.equal(code("<html><title>Just a moment...</title><body>Checking</body></html>"), "blocked");
  assert.equal(code("<html><body><form><input type='password'></form><p>Sign in</p></body></html>"), "login");
  assert.equal(code(article(), "https://s.com/wp-login.php?redirect_to=a", "https://s.com/a"), "login");
});

test("audit URLs are normalised and non-web addresses refused", () => {
  assert.equal(normalizeAuditUrl("s.com/blog/a#top"), "https://s.com/blog/a");
  assert.equal(normalizeAuditUrl("ftp://s.com/a"), null);
  assert.equal(normalizeAuditUrl("localhost"), null);
  assert.equal(normalizeAuditUrl("   "), null);
});
