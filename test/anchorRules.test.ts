import { test } from "node:test";
import assert from "node:assert/strict";
import { anchorProblem, SIGNPOST_RE } from "../src/article/anchorRules.js";
import { briefLinkWarning, lintBriefLinks } from "../src/seo/briefLinkLint.js";
import { normalizeUrl, runRuleChecks } from "../src/article/ruleChecks.js";

// The exact internal-link line a brief produced for Troncoso, in the shape that prompted this rule.
const BAD_LINE =
  '- **Internal link:** Set up sentence: "A deeper breakdown of this distinction, including how the two structures can work together, is available in our explainer on how a family management company differs from a family office." Anchor: "how a family management company differs from a family office" → https://troncosogroup.com/news-articles/family-management-company-explained/';

const GOOD_LINE =
  '- **Internal link:** Anchor: "family management company" | Sentence: "Most families that outgrow a bookkeeper start by weighing a family management company against a full family office." | https://troncosogroup.com/news-articles/family-management-company-explained/';

test("anchorProblem: 3-7 words is fine; shorter, longer and generic anchors are not", () => {
  assert.equal(anchorProblem("family management company"), null);
  assert.equal(anchorProblem("family office investment management services"), null);
  assert.equal(anchorProblem("estate planning"), "too short");
  assert.equal(anchorProblem("how a family management company differs from a family office"), "too long");
  assert.equal(anchorProblem("Click here"), "generic anchor");
  assert.equal(anchorProblem("read more."), "generic anchor");
});

test("SIGNPOST_RE catches pointing at a link, not ordinary prose", () => {
  for (const s of ["is available in our explainer on trusts", "see our guide to RMDs", "click here for details", "Check out our post", "a deeper breakdown follows", "read our article"]) {
    assert.ok(SIGNPOST_RE.test(s), s);
  }
  for (const s of ["Most families that outgrow a bookkeeper weigh a family management company.", "The guide rate is set by the plan sponsor.", "You can see the difference in tax brackets."]) {
    assert.equal(SIGNPOST_RE.test(s), false, s);
  }
});

test("lintBriefLinks flags the screenshot's line twice: a 10-word anchor and 'available in our explainer'", () => {
  const md = `# Brief: Family offices\n\n### H2 | Family management company vs. family office | 43\n- **Keyword(s):** family office service\n${BAD_LINE}\n`;
  const issues = lintBriefLinks(md);
  assert.equal(issues.length, 2);
  assert.ok(issues.every((i) => i.heading.startsWith("H2 | Family management company")));
  assert.ok(issues.some((i) => /words \(use 3-7\)/.test(i.problem)));
  assert.ok(issues.some((i) => /signposting/.test(i.problem)));
});

test("lintBriefLinks passes a compliant line and an explicit 'none'", () => {
  const md = `### H2 | One | 20\n${GOOD_LINE}\n### H2 | Two | 20\n- **Internal link:** none in this section\n`;
  assert.deepEqual(lintBriefLinks(md), []);
  assert.equal(briefLinkWarning(md), "");
});

test("briefLinkWarning names each problem and where it is", () => {
  const w = briefLinkWarning(`### H2 | Where the link sits | 30\n${BAD_LINE}\n`);
  assert.match(w, /^\*\*Link check:\*\* 2 internal link problems/);
  assert.match(w, /Where the link sits/);
  assert.match(w, /3-7 word keyword phrases/);
});

test("lintBriefLinks reads curly and stray quotes around the anchor", () => {
  // a stray closing quote opening the anchor (as the screenshot's model output did), with the anchor parsed correctly
  const short = lintBriefLinks("### H2 | A | 1\n- **Internal link:** Sentence: “Estate taxes matter.” Anchor: ”estate taxes” → https://x.test/a");
  assert.equal(short.length, 1);
  assert.equal(short[0].anchor, "estate taxes");
  assert.match(short[0].problem, /only 2 words/);
  // and a compliant anchor in the same quote style is accepted
  assert.equal(lintBriefLinks("### H2 | A | 1\n- **Internal link:** Anchor: ”family office taxes” → https://x.test/a").length, 0);
});

// The article scorer applies the same rule to the finished article.
const meta = { titleTag: "Client Acquisition Cost: How to Calculate and Lower It", metaDescription: "x".repeat(145), slug: "client-acquisition-cost", altText: [] };
const known = new Set([normalizeUrl("/blog/email", "site.com")]);
const base = { meta, primaryKeyword: "client acquisition cost", knownInternalUrls: known, siteHost: "site.com" };

test("article scorer: a short anchor introduced as something to read is penalised, a self-standing sentence is not", () => {
  const signposted = runRuleChecks({ ...base, body: "# T\n\nA deeper breakdown is available in our explainer on [email acquisition costs](/blog/email)." }).find((c) => c.key === "anchors")!;
  assert.ok(signposted.value < 1);
  assert.ok(signposted.items.some((i) => i.startsWith("Signposted")));
  const clean = runRuleChecks({ ...base, body: "# T\n\nPaid email lists lower the cost of winning each new client because [email acquisition costs](/blog/email) stay flat as volume grows." }).find((c) => c.key === "anchors")!;
  assert.equal(clean.value, 1);
});
