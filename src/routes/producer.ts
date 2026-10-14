// Article Producer API: saved briefs, article guidelines, the blog link library, and background jobs that
// write, revise and score articles. A job reports its real stage so the UI can show true progress, and its
// result is saved to disk, so a page reload doesn't lose a 5-minute write.
import { jobs as sharedJobs, type Job as SharedJob } from "../jobs/jobs.js";
import { Router } from "express";
import { getActiveClient, latestArticleGuidelines, saveArticleGuidelines } from "../clients/clientStore.js";
import type { Client } from "../clients/types.js";
import { articleStore, type ArticleVersion, type SavedBrief } from "../article/articleStore.js";
import { getCachedBlogIndex, pickLinkCandidates, refreshBlogIndex, siteOrigin, type BlogIndex } from "../article/blogCrawler.js";
import { fetchRankingArticles, type RankingArticle } from "../article/competitorArticles.js";
import { buildScore, collectGaps, prepareDraft, LEGACY_WEIGHTS, WEIGHTS, type ArticleScore } from "../article/scoring.js";
import { buildReport } from "../article/revisionReport.js";
import { judgeArticle, reviseArticle, ruleSummaryFor, writeArticle, WRITER_EFFORT, WRITER_MODEL, type AgentContext } from "../article/articleAgent.js";
import { formatDraft, markdownToHtml, parseDraft, type ArticleMeta, type ParsedDraft } from "../article/markdown.js";
import { htmlToMarkdown } from "../article/htmlToMarkdown.js";
import { dossierText } from "../article/articleAgent.js";
import { findUnsupportedClaims } from "../article/briefClaims.js";
import { extractAuthorQuote } from "../article/markdown.js";
import { extractNeeds, extraFactsBlock, researchGaps } from "../article/gapResearch.js";
import { normalizeUrl } from "../article/ruleChecks.js";
import { loadArticlePage, type ExtractedPage } from "../article/pageExtract.js";
import { schemaSummaryFor } from "../article/schemaCheck.js";
import { getOwnDomain } from "./seo.js";

export const producerRouter = Router();

const bad = (res: import("express").Response, msg: string, status = 400) => res.status(status).json({ ok: false, error: msg });
const hostOf = (domain: string) => domain.replace(/^www\./, "").toLowerCase();

// ---------------- jobs ----------------

// The Producer's jobs live on the shared tracker (src/jobs/jobs.ts), so the cat paw shows them and a reload stops them like any other job.
type Kind = "write" | "revise" | "score";
type ArticleRef = { articleId: string; versionId: string };
const JOB_LABEL: Record<Kind, string> = { write: "Writing the article", revise: "Revising the article", score: "Scoring the article" };

function startJob(req: import("express").Request, clientId: string, kind: Kind, stages: string[], run: (advance: (stage: number) => void) => Promise<ArticleRef>): SharedJob {
  const owner = (typeof req.headers["x-cat-page"] === "string" && req.headers["x-cat-page"]) || "anonymous";
  return sharedJobs.start({ clientId, owner, tool: "seo", tab: "producer", kind: `producer.${kind}`, label: JOB_LABEL[kind], stages }, async ({ advance }) => {
    try {
      return await run(advance);
    } catch (err) {
      console.error(`[producer ${kind}]`, err);
      throw err;
    }
  });
}

/** The shape the Producer page polls: the tracker's states other than running/done are all "error" here, with the reason. */
const publicJob = (j: SharedJob) => {
  const ref = (j.result ?? {}) as Partial<ArticleRef>;
  return {
    id: j.id,
    kind: j.kind.replace("producer.", ""),
    stages: j.stages ?? [],
    stage: j.stage,
    status: j.status === "running" ? "running" : j.status === "done" ? "done" : "error",
    error: j.error,
    articleId: ref.articleId,
    versionId: ref.versionId,
    elapsedMs: (j.finishedAt ?? Date.now()) - j.startedAt,
  };
};

// ---------------- context ----------------

async function linkIndex(client: Client): Promise<BlogIndex | null> {
  const cached = await getCachedBlogIndex(client.id);
  if (cached && cached.pages.length) return cached; // an empty result is retried: the crawler or the site may have changed
  if (!client.website) return null;
  try {
    return await refreshBlogIndex(client.id, client.website);
  } catch (err) {
    console.error("[producer blog index]", err);
    return null;
  }
}

async function topCompetitors(keyword: string, ownDomain: string, withExcerpt: boolean): Promise<RankingArticle[]> {
  try {
    return await fetchRankingArticles(keyword, { limit: 3, ownDomain, withExcerpt, onlyArticles: true });
  } catch (err) {
    console.error("[producer competitors]", err instanceof Error ? err.message : err);
    return [];
  }
}

type Built = { ctx: AgentContext; siteUrl: string; siteHost: string; known: Set<string>; ownDomain: string };

async function buildContext(client: Client, brief: SavedBrief, advance?: (n: number) => void, stages?: { index: number; competitors: number }, selfArticleId?: string): Promise<Built> {
  const ownDomain = client.website ? hostOf(client.website.replace(/^https?:\/\//, "").replace(/\/.*$/, "")) : await getOwnDomain();
  const siteUrl = client.website ? siteOrigin(client.website) : `https://${ownDomain}`;
  advance?.(stages?.index ?? 0);
  const index = await linkIndex(client);
  const pages = index?.pages ?? [];
  const query = `${brief.title} ${brief.primaryKeyword} ${brief.keywordPool.slice(0, 6).map((k) => k.keyword).join(" ")}`;
  advance?.(stages?.competitors ?? 0);
  const competitors = await topCompetitors(brief.primaryKeyword, ownDomain, true);
  // Author-block quotes already used in this client's other articles, newest first, so a new quote takes its own angle.
  const others = (await articleStore.listArticles(client.id)).filter((a) => a.id !== selfArticleId);
  const previousQuotes = others.map((a) => extractAuthorQuote(a.versions.at(-1)?.body ?? "")).filter(Boolean).slice(-8);
  const built: Built = {
    ctx: {
      clientName: client.name,
      clientDomain: ownDomain,
      brandGuidelines: client.guidelines.at(-1)?.content?.trim() ?? "",
      articleGuidelines: latestArticleGuidelines(client),
      brief,
      linkLibrary: pickLinkCandidates(pages, query, 30),
      competitors,
      extraFacts: extraFactsBlock(brief.gapFacts ?? [], brief.unavailable ?? []),
      previousQuotes,
      today: new Date().toISOString().slice(0, 10),
    },
    siteUrl,
    siteHost: ownDomain,
    known: new Set(pages.map((p) => normalizeUrl(p.url, ownDomain))),
    ownDomain,
  };
  refreshUnsupported(built);
  return built;
}

/** Brief claims the writer can't source: figures not in the dossier or in the verified extra facts. */
function refreshUnsupported(b: Built) {
  b.ctx.unsupportedClaims = findUnsupportedClaims(b.ctx.brief.markdown, `${dossierText(b.ctx.brief.dossier, 1_000_000)}\n${b.ctx.extraFacts}`);
}

/**
 * Searches the web for the brief's NEEDS DATA requests that haven't been resolved yet, keeps only figures confirmed on their
 * source page, and remembers the outcome on the brief. A failed search never stops the job: the writer just gets what is known.
 */
async function fillGaps(client: Client, built: Built, extraText = "", advance?: (n: number) => void, searchStage = 0, extraNeeds: string[] = []): Promise<{ found: number; missing: number }> {
  const brief = built.ctx.brief;
  const resolved = new Set([...(brief.gapFacts ?? []).map((f) => f.need), ...(brief.unavailable ?? []).map((u) => u.need)].map((s) => s.toLowerCase()));
  const asked = new Set<string>();
  const needs = [...extractNeeds(`${brief.markdown}\n${extraText}`).researchable, ...(built.ctx.unsupportedClaims ?? []), ...extraNeeds]
    .filter((n) => {
      const key = n.toLowerCase();
      return !resolved.has(key) && !asked.has(key) && asked.add(key);
    })
    .slice(0, 12);
  let found = 0;
  let missing = 0;
  if (needs.length) {
    advance?.(searchStage);
    try {
      const avoid = [built.ownDomain, ...built.ctx.competitors.map((c) => c.domain)];
      const result = await researchGaps({ clientName: client.name, keyword: brief.primaryKeyword, needs, avoidDomains: avoid, model: WRITER_MODEL });
      found = result.facts.length;
      missing = result.unavailable.length;
      const updated = await articleStore.addBriefGaps(client.id, brief.id, result);
      if (updated) built.ctx.brief = updated;
    } catch (err) {
      console.error("[producer gap research]", err instanceof Error ? err.message : err);
    }
  }
  built.ctx.extraFacts = extraFactsBlock(built.ctx.brief.gapFacts ?? [], built.ctx.brief.unavailable ?? []);
  refreshUnsupported(built);
  return { found, missing };
}

/** Rule + structure score, then the editorial judgement, then the final combined score. */
/**
 * What the editor is asked to verify next time: the editor's own major problems from the previous version. Rule and structure
 * problems are measured exactly by the revision report, so the editor isn't asked about them (that would count them twice).
 */
function flaggedProblems(prev: ArticleScore | null | undefined): string[] {
  if (!prev) return [];
  return collectGaps(prev).filter((g) => g.source === "editorial").map((g) => `${g.issue}. Wanted: ${g.fix}`);
}

async function scoreDraft(b: Built, draft: ParsedDraft, advance?: (n: number) => void, stages?: { rules: number; editorial: number; final: number }, previous?: ArticleScore | null, page?: { html: string; url: string }): Promise<ArticleScore> {
  const input = { page, meta: draft.meta, body: draft.body, primaryKeyword: b.ctx.brief.primaryKeyword, siteUrl: b.siteUrl, siteHost: b.siteHost, knownInternalUrls: b.known, competitors: b.ctx.competitors };
  advance?.(stages?.rules ?? 0);
  const prelim = buildScore({ ...input, editorial: null });
  advance?.(stages?.editorial ?? 0);
  const editorial = await judgeArticle(b.ctx, draft, ruleSummaryFor(prelim), flaggedProblems(previous), schemaSummaryFor(prelim.schema));
  advance?.(stages?.final ?? 0);
  return buildScore({ ...input, editorial });
}

const draftOf = (v: ArticleVersion): ParsedDraft => ({ meta: v.meta, body: v.body });

// ---------------- state ----------------

producerRouter.get("/api/producer/state", async (_req, res) => {
  try {
    const client = await getActiveClient();
    const [briefs, articles, index] = await Promise.all([articleStore.listBriefs(client.id), articleStore.listArticles(client.id), getCachedBlogIndex(client.id)]);
    const guidelines = client.articleGuidelines ?? [];
    res.json({
      ok: true,
      client: { id: client.id, name: client.name, website: client.website ?? "" },
      model: { name: WRITER_MODEL, effort: WRITER_EFFORT },
      weights: { current: WEIGHTS, legacy: LEGACY_WEIGHTS },
      briefs: briefs.filter((b) => b.kind !== "audit").map((b) => ({ id: b.id, title: b.title, primaryKeyword: b.primaryKeyword, createdAt: b.createdAt, editedAt: b.editedAt ?? null, articleCount: articles.filter((a) => a.briefId === b.id).length })),
      articles: articles.map((a) => {
        const last = a.versions[a.versions.length - 1];
        return { id: a.id, briefId: a.briefId, title: a.title, primaryKeyword: a.primaryKeyword, sourceUrl: a.sourceUrl ?? null, createdAt: a.createdAt, versions: a.versions.length, score: last?.score?.overall ?? null, updatedAt: last?.createdAt ?? a.createdAt };
      }),
      articleGuidelines: { content: latestArticleGuidelines(client), versions: guidelines.length, updatedAt: guidelines.at(-1)?.createdAt ?? null },
      blogIndex: index ? { crawledAt: index.crawledAt, source: index.source, count: index.pages.length } : null,
    });
  } catch (err) {
    console.error("[producer state]", err);
    bad(res, err instanceof Error ? err.message : "Unknown error", 500);
  }
});

// ---------------- briefs ----------------

producerRouter.post("/api/producer/briefs", async (req, res) => {
  const b = req.body ?? {};
  if (typeof b.markdown !== "string" || !b.markdown.trim() || typeof b.title !== "string") return bad(res, "title and markdown are required");
  const client = await getActiveClient();
  const pool = Array.isArray(b.keywordPool) ? b.keywordPool.slice(0, 30).map((k: any) => ({ keyword: String(k.keyword ?? ""), volume: typeof k.volume === "number" ? k.volume : null, isFallback: Boolean(k.isFallback) })) : [];
  const saved = await articleStore.saveBrief(client.id, {
    title: b.title,
    primaryKeyword: typeof b.primaryKeyword === "string" && b.primaryKeyword ? b.primaryKeyword : b.title,
    markdown: b.markdown,
    dossier: b.dossier && typeof b.dossier === "object" ? b.dossier : null,
    competitorVerdict: typeof b.competitorVerdict === "string" ? b.competitorVerdict : "",
    keywordPool: pool,
    aeoPrompts: Array.isArray(b.aeoPrompts) ? b.aeoPrompts.map(String).slice(0, 40) : [],
  });
  res.json({ ok: true, briefId: saved.id });
});

producerRouter.get("/api/producer/briefs/:id", async (req, res) => {
  const client = await getActiveClient();
  const brief = await articleStore.getBrief(client.id, req.params.id);
  if (!brief) return bad(res, "Brief not found", 404);
  res.json({ ok: true, brief: { id: brief.id, title: brief.title, primaryKeyword: brief.primaryKeyword, markdown: brief.markdown, html: markdownToHtml(brief.markdown), edited: brief.originalMarkdown !== undefined, editedAt: brief.editedAt ?? null, createdAt: brief.createdAt, gapFacts: brief.gapFacts ?? [], unavailable: brief.unavailable ?? [] } });
});

const MAX_BRIEF_CHARS = 100_000;

// The brief text is the writer's source of truth, so a person's edit here is what the article gets written from. Figures they add are
// checked like any other: the write job flags brief figures that aren't in the research and searches for them (see refreshUnsupported).
// The editor works on the formatted brief, so it sends HTML; the stored brief stays markdown.
producerRouter.put("/api/producer/briefs/:id", async (req, res) => {
  const b = req.body ?? {};
  let change: { markdown: string } | { revert: true };
  if (b.revert === true) change = { revert: true };
  else if (typeof b.html === "string" && b.html.length <= MAX_BRIEF_CHARS * 3) {
    const markdown = htmlToMarkdown(b.html);
    if (!markdown.trim()) return bad(res, "A brief can't be empty.");
    if (markdown.length > MAX_BRIEF_CHARS) return bad(res, `The brief is too long (${MAX_BRIEF_CHARS.toLocaleString("en-US")} characters max).`);
    change = { markdown };
  } else return bad(res, "html or revert is required");
  const client = await getActiveClient();
  const saved = await articleStore.updateBriefText(client.id, req.params.id, change);
  if (!saved) return bad(res, "Brief not found", 404);
  res.json({ ok: true, markdown: saved.markdown, edited: Boolean(saved.originalMarkdown !== undefined), editedAt: saved.editedAt ?? null });
});

producerRouter.delete("/api/producer/briefs/:id", async (req, res) => {
  const client = await getActiveClient();
  await articleStore.deleteBrief(client.id, req.params.id);
  res.json({ ok: true });
});

// ---------------- article guidelines + blog library ----------------

producerRouter.put("/api/producer/article-guidelines", async (req, res) => {
  const content = typeof req.body?.content === "string" ? req.body.content : null;
  if (content === null) return bad(res, "content is required");
  if (content.length > 20_000) return bad(res, "Article guidelines are too long (20,000 characters max).");
  const client = await getActiveClient();
  const saved = await saveArticleGuidelines(client.id, content);
  res.json({ ok: true, articleGuidelines: { content: latestArticleGuidelines(saved), versions: saved.articleGuidelines?.length ?? 0, updatedAt: saved.articleGuidelines?.at(-1)?.createdAt ?? null } });
});

producerRouter.get("/api/producer/blog-index", async (_req, res) => {
  const client = await getActiveClient();
  const index = await getCachedBlogIndex(client.id);
  res.json({ ok: true, index });
});

producerRouter.post("/api/producer/blog-index/refresh", async (_req, res) => {
  const client = await getActiveClient();
  if (!client.website) return bad(res, "This client has no website on file. Add it on the Profile page so the blog can be crawled.");
  try {
    res.json({ ok: true, index: await refreshBlogIndex(client.id, client.website) });
  } catch (err) {
    bad(res, err instanceof Error ? err.message : "Crawl failed", 500);
  }
});

// ---------------- write / revise / score jobs ----------------

const WRITE_STAGES = ["Reading the brief and guidelines", "Checking the blog for internal links", "Reading the top-ranking articles", "Finding the facts the brief is missing", "Writing the article", "Running the rule checks", "Editorial review", "Final score"];
const REVISE_STAGES = ["Collecting what needs fixing", "Checking the blog for internal links", "Reading the top-ranking articles", "Finding sources for the open problems", "Rewriting the article", "Running the rule checks", "Editorial review", "Final score"];
const FIND_STAGES = ["Reading what is missing", "Searching the web for sources", "Confirming each figure on its source page", "Rewriting with the verified facts", "Running the rule checks", "Editorial review", "Final score"];
const SCORE_STAGES = ["Checking the blog for internal links", "Reading the top-ranking articles", "Running the rule checks", "Editorial review", "Final score"];

producerRouter.post("/api/producer/write", async (req, res) => {
  const briefId = typeof req.body?.briefId === "string" ? req.body.briefId : "";
  const client = await getActiveClient();
  const brief = await articleStore.getBrief(client.id, briefId);
  if (!brief) return bad(res, "Brief not found", 404);
  const job = startJob(req, client.id, "write", WRITE_STAGES, async (advance) => {
    const built = await buildContext(client, brief, advance, { index: 1, competitors: 2 });
    advance(3);
    await fillGaps(client, built, "", advance, 3);
    advance(4);
    const draft = await writeArticle(built.ctx);
    const score = await scoreDraft(built, draft, advance, { rules: 5, editorial: 6, final: 7 });
    const article = await articleStore.createArticle(client.id, { briefId: brief.id, title: brief.title, primaryKeyword: brief.primaryKeyword }, { kind: "write", meta: draft.meta, body: draft.body, score });
    return { articleId: article.id, versionId: article.versions[0].id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

producerRouter.post("/api/producer/articles/:id/revise", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article) return bad(res, "Article not found", 404);
  const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
  if (instruction.length > 500) return bad(res, "Keep the instruction short: 500 characters at most.");
  const base = article.versions.find((v) => v.id === req.body?.versionId) ?? article.versions[article.versions.length - 1];
  const brief = await articleStore.getBrief(client.id, article.briefId);
  if (!brief) return bad(res, "The brief this article was written from was deleted.", 404);
  const job = startJob(req, client.id, "revise", REVISE_STAGES, async (advance) => {
    advance(0);
    const built = await buildContext(client, brief, advance, { index: 1, competitors: 2 }, article.id);
    // The reviser needs the current gaps; a version saved without a score (or after a failed judge) is re-scored first.
    const current = base.score ?? buildScore({ meta: base.meta, body: base.body, primaryKeyword: brief.primaryKeyword, siteUrl: built.siteUrl, siteHost: built.siteHost, knownInternalUrls: built.known, competitors: built.ctx.competitors, editorial: null });
    // A problem that needs a better source ("cite the IRS, not a think tank") can't be fixed by the writer, who has no web:
    // search for it first, keep only what is seen on the source page, and let the writer use that or remove the claim.
    const sourcing = collectGaps(current).filter((g) => g.source === "editorial" && /(sourc|cite|citation|primary|secondary|figure|statistic|IRS|regulat)/i.test(`${g.issue} ${g.fix}`)).slice(0, 3).map((g) => `Find the primary published source and exact figure for: ${g.issue.replace(/\s+/g, " ").slice(0, 180)}`);
    await fillGaps(client, built, "", advance, 3, sourcing);
    advance(4);
    const draft = await reviseArticle(built.ctx, draftOf(base), current, instruction);
    const score = await scoreDraft(built, draft, advance, { rules: 5, editorial: 6, final: 7 }, current);
    const v = await articleStore.addVersion(client.id, article.id, { kind: "revise", instruction: instruction || undefined, meta: draft.meta, body: draft.body, score, report: buildReport(current, score) });
    return { articleId: article.id, versionId: v.id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

/** Save the reader's own edits as a new version and score it. */
producerRouter.post("/api/producer/articles/:id/edit", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article) return bad(res, "Article not found", 404);
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  if (text.trim().length < 200) return bad(res, "That's too short to be an article.");
  const brief = await articleStore.getBrief(client.id, article.briefId);
  if (!brief) return bad(res, "The brief this article was written from was deleted.", 404);
  const draft = parseDraft(text);
  const prev = article.versions[article.versions.length - 1];
  if (!draft.meta.titleTag && !draft.meta.metaDescription && !draft.meta.slug) draft.meta = prev.meta;
  const job = startJob(req, client.id, "score", SCORE_STAGES, async (advance) => {
    const built = await buildContext(client, brief, advance, { index: 0, competitors: 1 });
    const score = await scoreDraft(built, draft, advance, { rules: 2, editorial: 3, final: 4 }, prev.score);
    const v = await articleStore.addVersion(client.id, article.id, { kind: "edit", meta: draft.meta, body: draft.body, score, ...(prev.score ? { report: buildReport(prev.score, score) } : {}) });
    return { articleId: article.id, versionId: v.id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

/** Re-run the scorer on an existing version (e.g. after the blog library was refreshed). */
producerRouter.post("/api/producer/articles/:id/rescore", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article) return bad(res, "Article not found", 404);
  const version = article.versions.find((v) => v.id === req.body?.versionId) ?? article.versions[article.versions.length - 1];
  const brief = await articleStore.getBrief(client.id, article.briefId);
  if (!brief) return bad(res, "The brief this article was written from was deleted.", 404);
  const job = startJob(req, client.id, "score", SCORE_STAGES, async (advance) => {
    const built = await buildContext(client, brief, advance, { index: 0, competitors: 1 });
    const score = await scoreDraft(built, draftOf(version), advance, { rules: 2, editorial: 3, final: 4 });
    await articleStore.setVersionScore(client.id, article.id, version.id, score);
    return { articleId: article.id, versionId: version.id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

/**
 * For an article that still has NEEDS DATA markers: search the web for those figures, confirm each on its source page,
 * then revise so every marker is either replaced by a verified fact or written around.
 */
producerRouter.post("/api/producer/articles/:id/find-facts", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article) return bad(res, "Article not found", 404);
  const base = article.versions.find((v) => v.id === req.body?.versionId) ?? article.versions[article.versions.length - 1];
  const brief = await articleStore.getBrief(client.id, article.briefId);
  if (!brief) return bad(res, "The brief this article was written from was deleted.", 404);
  const job = startJob(req, client.id, "revise", FIND_STAGES, async (advance) => {
    advance(0);
    const built = await buildContext(client, brief, undefined);
    // Searching again for something already searched is wasted time: forget earlier "not found" results so this run retries them.
    built.ctx.brief = { ...built.ctx.brief, unavailable: [] };
    await fillGaps(client, built, base.body, advance, 1);
    advance(3);
    const current = base.score ?? buildScore({ meta: base.meta, body: base.body, primaryKeyword: brief.primaryKeyword, siteUrl: built.siteUrl, siteHost: built.siteHost, knownInternalUrls: built.known, competitors: built.ctx.competitors, editorial: null });
    const instruction = "Resolve every NEEDS DATA marker: use a verified extra fact (name its source and scope in the sentence) where one covers it, otherwise remove the marker and write around it. Keep a marker only for something the client must supply.";
    const draft = await reviseArticle(built.ctx, draftOf(base), current, instruction);
    const score = await scoreDraft(built, draft, advance, { rules: 4, editorial: 5, final: 6 }, current);
    const v = await articleStore.addVersion(client.id, article.id, { kind: "revise", instruction: "Found the missing facts on the web and rewrote with them", meta: draft.meta, body: draft.body, score, report: buildReport(current, score) });
    return { articleId: article.id, versionId: v.id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

// ---------------- audit a published article ----------------

const AUDIT_STAGES = ["Checking the blog for internal links", "Reading the top-ranking articles", "Running the rule checks and schema validator", "Editorial review", "Final score"];

const auditBriefMarkdown = (url: string, keyword: string) =>
  `This is an AUDIT of an article already published at ${url}. It was not written from a brief. Revise it in place: keep its topic, argument, facts and their sources, and whatever structure already works. Fix only what the problem list asks for, and keep every existing figure that has a source. Target keyword: ${keyword}.`;

/**
 * Reads the live page FIRST, inside the request itself. If it cannot be read (login, bot block, 404, JavaScript-only page...)
 * the answer is a `blocked` explanation and nothing else runs: no job, no competitor search, no Claude call.
 */
producerRouter.post("/api/producer/audit", async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url : "";
  const loaded = await loadArticlePage(url);
  if (!loaded.ok) return res.json({ ok: true, blocked: loaded.blocked });
  const page = loaded.page;
  const client = await getActiveClient();
  const keyword = (typeof req.body?.keyword === "string" ? req.body.keyword.trim().slice(0, 120) : "") || page.h1;
  const stand: SavedBrief = { id: "audit", title: page.h1, primaryKeyword: keyword, markdown: auditBriefMarkdown(page.url, keyword), dossier: null, competitorVerdict: "", keywordPool: [], aeoPrompts: [], kind: "audit", createdAt: new Date().toISOString() };
  const job = startJob(req, client.id, "score", AUDIT_STAGES, async (advance) => {
    const built = await buildContext(client, stand, advance, { index: 0, competitors: 1 });
    const score = await scoreDraft(built, { meta: page.meta, body: page.body }, advance, { rules: 2, editorial: 3, final: 4 }, null, { html: page.html, url: page.url });
    const { id: _id, createdAt: _at, ...rest } = stand;
    const brief = await articleStore.saveBrief(client.id, rest);
    const article = await articleStore.createArticle(client.id, { briefId: brief.id, title: page.h1, primaryKeyword: keyword, sourceUrl: page.url }, { kind: "audit", meta: page.meta, body: page.body, score });
    return { articleId: article.id, versionId: article.versions[0].id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

/** Audit the live page again (after the changes were published) and add the result as a new version. */
producerRouter.post("/api/producer/articles/:id/reaudit", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article?.sourceUrl) return bad(res, "This article was not audited from a live page.", 404);
  const brief = await articleStore.getBrief(client.id, article.briefId);
  if (!brief) return bad(res, "The audit record was deleted.", 404);
  const loaded = await loadArticlePage(article.sourceUrl);
  if (!loaded.ok) return res.json({ ok: true, blocked: loaded.blocked });
  const page: ExtractedPage = loaded.page;
  const prev = article.versions[article.versions.length - 1];
  const job = startJob(req, client.id, "score", AUDIT_STAGES, async (advance) => {
    const built = await buildContext(client, brief, advance, { index: 0, competitors: 1 });
    const score = await scoreDraft(built, { meta: page.meta, body: page.body }, advance, { rules: 2, editorial: 3, final: 4 }, prev.score, { html: page.html, url: page.url });
    const v = await articleStore.addVersion(client.id, article.id, { kind: "audit", meta: page.meta, body: page.body, score, ...(prev.score ? { report: buildReport(prev.score, score) } : {}) });
    return { articleId: article.id, versionId: v.id };
  });
  res.json({ ok: true, job: publicJob(job) });
});

producerRouter.get("/api/producer/jobs/:id", (req, res) => {
  const job = sharedJobs.get(req.params.id);
  if (!job) return bad(res, "Job not found (the server may have restarted).", 404);
  res.json({ ok: true, job: publicJob(job) });
});

// ---------------- articles ----------------

producerRouter.get("/api/producer/articles/:id", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  if (!article) return bad(res, "Article not found", 404);
  res.json({ ok: true, article });
});

producerRouter.delete("/api/producer/articles/:id", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  // An audit owns its stand-in brief: removing the brief removes the article with it.
  const brief = article ? await articleStore.getBrief(client.id, article.briefId) : undefined;
  if (brief?.kind === "audit") await articleStore.deleteBrief(client.id, brief.id);
  else await articleStore.deleteArticle(client.id, req.params.id);
  res.json({ ok: true });
});

/** Everything needed to publish a version: markdown, full HTML, and the JSON-LD blocks. */
producerRouter.get("/api/producer/articles/:id/export/:versionId", async (req, res) => {
  const client = await getActiveClient();
  const article = await articleStore.getArticle(client.id, req.params.id);
  const version = article?.versions.find((v) => v.id === req.params.versionId);
  if (!article || !version) return bad(res, "Version not found", 404);
  const siteUrl = client.website ? siteOrigin(client.website) : `https://${await getOwnDomain()}`;
  const prepared = prepareDraft(version.meta, version.body, { siteUrl, today: version.createdAt.slice(0, 10) });
  res.json({
    ok: true,
    markdown: formatDraft(version.meta, version.body),
    html: markdownToHtml(version.body),
    jsonLd: prepared.jsonLd,
    meta: version.meta as ArticleMeta,
  });
});

