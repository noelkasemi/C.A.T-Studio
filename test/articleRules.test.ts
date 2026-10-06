import { test } from "node:test";
import assert from "node:assert/strict";
import { findBannedLanguage, mentionsKeyword, normalizeUrl, proseSentences, rulesScore, runRuleChecks } from "../src/article/ruleChecks.js";

const meta = { titleTag: "Client Acquisition Cost: How to Calculate and Lower It", metaDescription: "x".repeat(145), slug: "client-acquisition-cost", altText: [] };
const known = new Set([normalizeUrl("/blog/seo-basics", "site.com"), normalizeUrl("/blog/email", "site.com"), normalizeUrl("/blog/ads", "site.com")]);
const base = { meta, primaryKeyword: "client acquisition cost", knownInternalUrls: known, siteHost: "site.com" };
const get = (checks: ReturnType<typeof runRuleChecks>, key: string) => checks.find((c) => c.key === key)!;

test("findBannedLanguage catches words, phrases and the not-just-but shape", () => {
  const hits = findBannedLanguage("Let us delve into this robust approach. It's not just fast but also cheap. When it comes to cost, it's worth noting a point.").map((h) => h.phrase);
  for (const p of ["delve", "robust", "when it comes to", "it's worth noting"]) assert.ok(hits.includes(p), p);
  assert.ok(hits.some((p) => p.startsWith("not just")));
});

test("findBannedLanguage does not flag substrings", () => {
  assert.equal(findBannedLanguage("The dynamics of the realms stay unflagged except realm.").map((h) => h.phrase).join(","), "realm");
});

test("clean article scores high on banned/dashes/links", () => {
  const body = `# Client acquisition cost: what it is and how to cut it\n\nClient acquisition cost is total sales and marketing spend divided by new clients won. [SEO basics](/blog/seo-basics) shows the first step.\n\n## How to calculate client acquisition cost step by step\n\nAdd all spend. Divide by new clients. [Email](/blog/email) and [ads](/blog/ads) cut it fast.`;
  const checks = runRuleChecks({ ...base, body });
  assert.equal(get(checks, "banned").value, 1);
  assert.equal(get(checks, "dashes").value, 1);
  assert.equal(get(checks, "links").value, 1);
  assert.equal(get(checks, "markers").value, 1);
});

test("dashes, markers, unknown links and weak anchors are penalised", () => {
  const body = `# T\n\nThis costs money — a lot. NEEDS DATA: average CAC. See [click here](/blog/nope) or [guide](/blog/seo-basics).`;
  const checks = runRuleChecks({ ...base, body });
  assert.ok(get(checks, "dashes").value < 1);
  assert.ok(get(checks, "markers").value < 1);
  assert.equal(get(checks, "markers").items.length, 1);
  assert.ok(get(checks, "links").value < 1);
  assert.ok(get(checks, "links").items.some((i) => i.includes("/blog/nope")));
  assert.ok(get(checks, "vague").value < 1);
});

test("heading length and hierarchy checks", () => {
  const good = runRuleChecks({ ...base, body: `# ${"A".repeat(55)}\n\n## ${"B".repeat(50)}\n\ntext text text.\n\n### ${"C".repeat(40)}\n\ntext.` });
  assert.equal(get(good, "heading_length").value, 1);
  assert.equal(get(good, "hierarchy").value, 1);
  const bad = runRuleChecks({ ...base, body: `# Short\n\n### Skips a level\n\ntext.` });
  assert.ok(get(bad, "heading_length").value < 1);
  assert.ok(get(bad, "hierarchy").value < 1);
});

test("keyword placement reports missing spots and stuffing", () => {
  const checks = runRuleChecks({ ...base, body: "# Something else\n\nNo keyword here at all.\n\n## Another heading" });
  assert.ok(get(checks, "keyword").detail.includes("missing from"));
  const stuffed = runRuleChecks({ ...base, body: `# client acquisition cost\n\n${"client acquisition cost is key. ".repeat(20)}` });
  assert.ok(get(stuffed, "keyword").detail.includes("stuffed"));
});

test("keyword mention accepts natural headings, not unrelated ones", () => {
  assert.equal(mentionsKeyword("What marketing metrics should a financial advisor track?", "marketing metrics for financial advisors"), true);
  assert.equal(mentionsKeyword("Marketing metrics for financial advisors: the 7 that matter", "marketing metrics for financial advisors"), true);
  assert.equal(mentionsKeyword("How to lower your email costs", "marketing metrics for financial advisors"), false);
  assert.equal(mentionsKeyword("anything", ""), true);
});

test("proseSentences ignores headings, table rows and the byline", () => {
  const md = "# A heading that is long enough\n\nBy The Team | Last updated: October 6, 2026\n\n| a | b |\n|---|---|\n| one two three | four five six |\n\nThis is a real sentence here. And another real one follows it.\n\n- A list item with enough words to count.";
  assert.deepEqual(proseSentences(md), ["This is a real sentence here.", "And another real one follows it.", "A list item with enough words to count."]);
});

test("anchor check flags whole-sentence anchors and credits short ones", () => {
  const bad = runRuleChecks({ ...base, body: "# T\n\nRead [advisor marketing metrics: lead-to-client conversion, client acquisition cost, and referral rate](/blog/email) now and [a short one](/blog/ads)." });
  const a = bad.find((c) => c.key === "anchors")!;
  assert.ok(a.value < 1);
  assert.equal(a.items.length, 1);
  const good = runRuleChecks({ ...base, body: "# T\n\nSee [email metrics](/blog/email) and [ad costs](/blog/ads)." });
  assert.equal(good.find((c) => c.key === "anchors")!.value, 1);
});

test("rulesScore is a weighted 0-100", () => {
  const checks = runRuleChecks({ ...base, body: "# T\n\nOk." });
  const s = rulesScore(checks);
  assert.ok(s >= 0 && s <= 100);
  assert.equal(rulesScore([{ key: "a", label: "", weight: 1, value: 1, detail: "", advice: "", items: [] }]), 100);
});

test("normalizeUrl strips protocol, www and trailing slash", () => {
  assert.equal(normalizeUrl("https://www.Site.com/Blog/A/", "site.com"), "site.com/blog/a");
  assert.equal(normalizeUrl("/blog/a", "site.com"), "site.com/blog/a");
});
