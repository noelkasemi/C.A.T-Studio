import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createArticleStore } from "../src/article/articleStore.js";
import { buildScore, collectGaps, combineScore, editorialScore } from "../src/article/scoring.js";
import { normalizeUrl } from "../src/article/ruleChecks.js";
import { parseSitemap, looksLikeBlogPost, pickLinkCandidates, postLinksFromIndex, selectPosts, siteOrigin } from "../src/article/blogCrawler.js";
import { articleBar, classify, type RankingArticle } from "../src/article/competitorArticles.js";

const tmpStore = async () => createArticleStore(path.join(await mkdtemp(path.join(os.tmpdir(), "art-")), "articles.json"));
const meta = { titleTag: "Client Acquisition Cost: How to Calculate and Lower It", metaDescription: "x".repeat(145), slug: "client-acquisition-cost", altText: [] };

test("store: briefs and articles are per client, versions append, deleting a brief removes its articles", async () => {
  const store = await tmpStore();
  const brief = await store.saveBrief("c1", { title: "T", primaryKeyword: "k", markdown: "# Brief", dossier: {}, competitorVerdict: "", keywordPool: [], aeoPrompts: [] });
  await store.saveBrief("c2", { title: "Other", primaryKeyword: "k", markdown: "# B", dossier: {}, competitorVerdict: "", keywordPool: [], aeoPrompts: [] });
  assert.equal((await store.listBriefs("c1")).length, 1);
  assert.equal((await store.listBriefs("c2")).length, 1);

  const art = await store.createArticle("c1", { briefId: brief.id, title: "T", primaryKeyword: "k" }, { kind: "write", meta, body: "# H", score: null });
  const v2 = await store.addVersion("c1", art.id, { kind: "revise", instruction: "shorter", meta, body: "# H2", score: null });
  const loaded = await store.getArticle("c1", art.id);
  assert.equal(loaded?.versions.length, 2);
  assert.equal(loaded?.versions[1].instruction, "shorter");
  assert.equal(await store.getArticle("c2", art.id), undefined);

  await store.deleteBrief("c1", brief.id);
  assert.equal((await store.listArticles("c1")).length, 0);
  assert.equal(v2.kind, "revise");
});

test("store: concurrent writes don't lose data", async () => {
  const store = await tmpStore();
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.saveBrief("c", { title: `T${i}`, primaryKeyword: "k", markdown: "", dossier: {}, competitorVerdict: "", keywordPool: [], aeoPrompts: [] })));
  assert.equal((await store.listBriefs("c")).length, 12);
});

test("combineScore weights and falls back without an editorial score", () => {
  assert.equal(combineScore(100, 100, 100), 100);
  assert.equal(combineScore(80, 60, null), 70);
  assert.equal(combineScore(100, 0, 0), 35);
  assert.equal(editorialScore([{ key: "a", label: "", score: 80, note: "" }, { key: "b", label: "", score: 60, note: "" }]), 70);
});

const goodBody = `# Client acquisition cost: what it is and how to cut it

By Jane Doe, CFP

Client acquisition cost is total sales and marketing spend divided by new clients won. According to the 2025 HubSpot report, 43% of firms track it monthly. [SEO basics](/blog/seo-basics) shows the first step.

## How to calculate client acquisition cost step by step

Add all spend for the period. Divide by new clients. Based on data from the Bureau of Labor Statistics, a typical firm spends $1,200 per new client.

1. Add spend
2. Count clients
3. Divide

## Frequently asked questions about client acquisition cost

### How often should I track client acquisition cost?

Monthly. Quarterly hides trends in a firm that closes 4 clients a month.

### What is a good client acquisition cost?

It depends on lifetime value. A 3 to 1 ratio is common.
`;

test("buildScore: structure, rules, gaps and comparison fit together", () => {
  const comp: RankingArticle = { position: 1, domain: "rival.com", url: "https://rival.com/a", title: "A", authority: 50, kind: "article", words: 1800, outline: ["a", "b", "c"], tables: 1, hasFaq: true, figures: 12, score: 70, components: [] };
  const score = buildScore({
    meta,
    body: goodBody,
    primaryKeyword: "client acquisition cost",
    siteUrl: "https://site.com",
    siteHost: "site.com",
    knownInternalUrls: new Set([normalizeUrl("/blog/seo-basics", "site.com")]),
    competitors: [comp, { ...comp, kind: "other", domain: "shop.com" }],
    editorial: null,
    today: "2026-10-06",
  });
  assert.ok(score.overall >= 0 && score.overall <= 100);
  assert.equal(score.parts.editorial, null);
  assert.equal(score.comparison?.competitors.length, 1, "only real articles are compared");
  assert.equal(score.comparison?.you.hasFaq, true);
  assert.equal(score.needsInput.length, 0);
  assert.ok(score.structure.components.some((c) => c.key === "schema" && c.value > 0), "Article + FAQ JSON-LD is detected");
  assert.ok(Array.isArray(collectGaps(score)));
});

test("buildScore surfaces banned language, NEEDS DATA and invented links as gaps", () => {
  const body = `# Client acquisition cost\n\nLet us delve into it. NEEDS DATA: average CAC. See [here](/blog/invented).\n\n## Another heading\n\nMore text — with a dash.`;
  const score = buildScore({ meta, body, primaryKeyword: "client acquisition cost", siteUrl: "https://site.com", siteHost: "site.com", knownInternalUrls: new Set(["site.com/blog/real"]), competitors: [], editorial: null, today: "2026-10-06" });
  assert.ok(score.aiPhrases.includes("delve"));
  assert.equal(score.needsInput.length, 1);
  const gaps = collectGaps(score);
  assert.ok(gaps.some((g) => g.source === "rules" && /AI-sounding/.test(g.issue)));
  assert.ok(gaps.some((g) => g.items?.some((i) => i.includes("/blog/invented"))));
  assert.equal(score.comparison, null);
});

test("blog crawler: sitemap parsing and blog-post detection", () => {
  const xml = `<urlset><url><loc>https://www.site.com/blog/a</loc><lastmod>2026-01-02</lastmod></url><url><loc>https://www.site.com/about</loc></url></urlset>`;
  const { urls } = parseSitemap(xml);
  assert.equal(urls.length, 2);
  assert.equal(urls[0].lastmod, "2026-01-02");
  assert.deepEqual(parseSitemap(`<sitemapindex><sitemap><loc>https://s.com/post-sitemap.xml</loc></sitemap></sitemapindex>`).sitemaps, ["https://s.com/post-sitemap.xml"]);
  assert.equal(looksLikeBlogPost("https://www.site.com/blog/a", "site.com"), true);
  assert.equal(looksLikeBlogPost("https://www.site.com/blog", "site.com"), false);
  assert.equal(looksLikeBlogPost("https://www.site.com/blog/tag/x", "site.com"), false);
  assert.equal(looksLikeBlogPost("https://other.com/blog/a", "site.com"), false);
  assert.equal(looksLikeBlogPost("https://www.site.com/marketing-for-advisors-blog/some-post", "site.com"), true, "blog word inside a longer segment");
  assert.equal(looksLikeBlogPost("https://www.site.com/marketing-for-advisors-blog", "site.com"), false, "the blog index itself");
  assert.equal(siteOrigin("www.site.com/path"), "https://www.site.com");
  assert.equal(siteOrigin("https://site.com/blog/"), "https://site.com");
});

test("blog crawler: selectPosts uses the blog path, else the biggest collection", () => {
  const u = (p: string) => ({ loc: "https://site.com" + p });
  const withBlog = [u("/about"), u("/blog/a"), u("/blog/b"), u("/blog/c"), u("/pricing")];
  assert.equal(selectPosts(withBlog, "site.com").length, 3);
  const noHint = [u("/about"), u("/ideas/a"), u("/ideas/b"), u("/ideas/c"), u("/ideas/d"), u("/team/x"), u("/team/y")];
  assert.deepEqual(selectPosts(noHint, "site.com").map((x) => x.loc.split("/")[3]), ["ideas", "ideas", "ideas", "ideas"]);
  assert.equal(selectPosts([u("/about"), u("/team/x")], "site.com").length, 0, "no collection large enough");
});

test("blog crawler: index page links and relevance ranking", () => {
  const html = `<a href="/blog/post-one">1</a><a href="/blog/post-two/">2</a><a href="/about">x</a><a href="/blog/tag/foo">t</a><a href="https://other.com/blog/x">o</a>`;
  assert.deepEqual(postLinksFromIndex(html, "https://site.com/blog", "site.com").sort(), ["https://site.com/blog/post-one", "https://site.com/blog/post-two"]);
  const pages = [
    { url: "https://site.com/blog/email-tips", title: "Email tips", description: "newsletters" },
    { url: "https://site.com/blog/client-acquisition-cost", title: "Client acquisition cost", description: "CAC explained" },
  ];
  assert.equal(pickLinkCandidates(pages, "how to lower client acquisition cost", 1)[0].url, "https://site.com/blog/client-acquisition-cost");
});

test("competitor articles: classification and the bar", () => {
  assert.equal(classify(false, 0, 0, "/x"), "unreadable");
  assert.equal(classify(true, 1500, 6, "/blog/x"), "article");
  assert.equal(classify(true, 1500, 6, "/"), "other");
  assert.equal(classify(true, 300, 1, "/pricing"), "other");
  const mk = (words: number, kind: RankingArticle["kind"], tables = 0): RankingArticle => ({ position: 1, domain: "d", url: "u", title: "", authority: null, kind, words, outline: ["a", "b"], tables, hasFaq: false, figures: 0, score: 50, components: [] });
  const bar = articleBar([mk(1000, "article"), mk(2000, "article", 1), mk(100, "other"), mk(0, "unreadable")]);
  assert.equal(bar.articles, 2);
  assert.equal(bar.checked, 4);
  assert.equal(bar.medianWords, 1500);
  assert.equal(bar.withTable, 1);
});
