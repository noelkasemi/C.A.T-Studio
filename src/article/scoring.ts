// Combines the three parts of an article score:
//  1. structure: the shared GEO analyzer run on the rendered draft (the same method used on competitor pages),
//  2. rules: deterministic checks against the SEO content rules and banned language,
//  3. editorial: Claude's judgement of voice, brand fit and GEO fit (optional; absent if that call failed).
import { analyzeHtml, scoreSignals, bandOf, type ScoreComponent } from "../geo/pageSignals.js";
import { buildJsonLd, countWords, escapeHtml, findByline, markdownToHtml, markdownToText, type ArticleMeta, extractHeadings } from "./markdown.js";
import { findBannedLanguage, rulesScore, runRuleChecks, type RuleCheck } from "./ruleChecks.js";
import type { RankingArticle } from "./competitorArticles.js";
import { checkSchema, extractJsonLd, type SchemaResult } from "./schemaCheck.js";

export type EditorialDimension = { key: string; label: string; score: number; note: string };
/** major = would hurt rankings, trust, accuracy or the brand if published; minor = polish. Older stored scores have no severity and count as major. */
export type EditorialGap = { issue: string; where: string; fix: string; severity?: "major" | "minor" };
/** The editor's verdict on a problem flagged on the previous version. */
export type FixCheckItem = { issue: string; status: "resolved" | "partial" | "unresolved"; note: string };
/** The editor's verdict on the structured data: whether it is worth fixing and, when it is, the corrected JSON-LD. */
export type SchemaFix = { needed: boolean; note: string; jsonld: string };
export type Editorial = { dimensions: EditorialDimension[]; strengths: string[]; gaps: EditorialGap[]; fixCheck?: FixCheckItem[]; vsCompetitors: string[]; schemaFix?: SchemaFix; score: number };

export type ComparisonRow = { label: string; url?: string; words: number; outline: number; tables: number; hasFaq: boolean; figures: number; score: number };

export type ArticleScore = {
  overall: number;
  band: "high" | "medium" | "low";
  /** schema is absent on scores saved before the schema validator existed. */
  parts: { structure: number; rules: number; editorial: number | null; schema?: number | null };
  structure: { components: ScoreComponent[]; strengths: ScoreComponent[]; gaps: ScoreComponent[]; warning?: string };
  rules: RuleCheck[];
  editorial: Editorial | null;
  schema?: SchemaResult;
  comparison: { you: ComparisonRow; competitors: ComparisonRow[] } | null;
  /** Banned/AI-sounding phrases found, for highlighting in the reader. */
  aiPhrases: string[];
  /** Facts the writer couldn't source: the human has to supply or cut them before publishing. */
  needsInput: string[];
  words: number;
  scoredAt: string;
};

export const WEIGHTS = { structure: 0.3, rules: 0.3, editorial: 0.25, schema: 0.15 };
/** What scores saved before the schema validator were weighted with. */
export const LEGACY_WEIGHTS = { structure: 0.35, rules: 0.35, editorial: 0.3 };

/** schema undefined = an old score without the schema part (legacy weights); null = the part is unavailable. A missing part hands its weight to the others. */
export function combineScore(structure: number, rules: number, editorial: number | null, schema?: number | null): number {
  const base: Record<string, number> = schema === undefined ? LEGACY_WEIGHTS : WEIGHTS;
  const vals: Record<string, number | null | undefined> = { structure, rules, editorial, schema };
  const live = Object.keys(base).filter((k) => vals[k] != null);
  const total = live.reduce((sum, k) => sum + base[k], 0);
  return Math.round(live.reduce((sum, k) => sum + (vals[k] as number) * base[k], 0) / total);
}

export function editorialScore(dimensions: EditorialDimension[]): number {
  return dimensions.length ? Math.round(dimensions.reduce((s, d) => s + Math.max(0, Math.min(100, d.score)), 0) / dimensions.length) : 0;
}

export type PreparedDraft = { html: string; jsonLd: object[]; byline: string; words: number };

/** The page the draft would become: article HTML + JSON-LD, so the shared analyzer reads it like any other page. */
export function prepareDraft(meta: ArticleMeta, body: string, opts: { siteUrl: string; today: string }): PreparedDraft {
  const h1 = extractHeadings(body).find((h) => h.level === 1)?.text ?? meta.titleTag;
  const byline = findByline(body);
  const jsonLd = buildJsonLd({ headline: h1, description: meta.metaDescription, author: byline, siteUrl: opts.siteUrl, slug: meta.slug, body, today: opts.today });
  const html = `<!doctype html><html><head><title>${escapeHtml(meta.titleTag || h1)}</title><meta name="description" content="${escapeHtml(meta.metaDescription)}">${jsonLd
    .map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`)
    .join("")}</head><body><article>${markdownToHtml(body)}</article></body></html>`;
  return { html, jsonLd, byline, words: countWords(markdownToText(body)) };
}

export function comparisonRowFromComponents(label: string, words: number, outline: number, tables: number, hasFaq: boolean, components: ScoreComponent[], score: number): ComparisonRow {
  const figures = Number(/(\d+) exact figures/.exec(components.find((c) => c.key === "data")?.detail ?? "")?.[1] ?? 0);
  return { label, words, outline, tables, hasFaq, figures, score };
}

export type ScoreInput = {
  meta: ArticleMeta;
  body: string;
  primaryKeyword: string;
  siteUrl: string;
  siteHost: string;
  knownInternalUrls: Set<string>;
  competitors: RankingArticle[];
  editorial: Editorial | null;
  today?: string;
  /** An audit scores the live page itself: its real HTML (and so its real JSON-LD) instead of the page the draft would become. */
  page?: { html: string; url: string };
};

export function buildScore(input: ScoreInput): ArticleScore {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const prepared = prepareDraft(input.meta, input.body, { siteUrl: input.siteUrl, today });
  const sig = input.page ? analyzeHtml(input.page.html, input.page.url, null) : analyzeHtml(prepared.html, `${input.siteUrl.replace(/\/$/, "")}/${input.meta.slug}`, null);
  const scored = scoreSignals({ ...sig, fetched: true });
  const rules = runRuleChecks({ body: input.body, meta: input.meta, primaryKeyword: input.primaryKeyword, knownInternalUrls: input.knownInternalUrls, siteHost: input.siteHost });
  const rScore = rulesScore(rules);
  const found = input.page ? extractJsonLd(input.page.html) : { nodes: prepared.jsonLd as Record<string, any>[], errors: [] as string[] };
  const allHeadings = extractHeadings(input.body);
  const schema = checkSchema({ nodes: found.nodes, parseErrors: found.errors, h1: allHeadings.find((h) => h.level === 1)?.text ?? input.meta.titleTag, faqOnPage: allHeadings.some((h) => /faq|frequently asked/i.test(h.text)) });
  const parts = { structure: scored.contentScore, rules: rScore, editorial: input.editorial ? input.editorial.score : null, schema: schema.score };
  const overall = combineScore(parts.structure, parts.rules, parts.editorial, parts.schema);
  const headings = allHeadings.filter((h) => h.level >= 2 && h.level <= 3);
  const tables = (input.body.match(/^\|.*\|\s*$/gm) ?? []).length > 1 ? 1 : 0;
  const you = comparisonRowFromComponents("Your article", prepared.words, headings.length, tables, /faq|frequently asked/i.test(input.body), scored.components, scored.contentScore);
  const comps = input.competitors.filter((c) => c.kind === "article").map((c) => ({ label: c.domain, url: c.url, words: c.words, outline: c.outline.length, tables: c.tables, hasFaq: c.hasFaq, figures: c.figures, score: c.score }));
  const text = markdownToText(input.body);
  const aiPhrases = [...new Set(findBannedLanguage(text).map((h) => h.phrase))];
  const needsInput = [...new Map([...input.body.matchAll(/(NEEDS DATA|VERIFY)[^\n.|)]{0,160}/g)].map((m) => [m[0].trim().toLowerCase(), m[0].trim()])).values()];
  return {
    overall,
    band: bandOf(overall),
    parts,
    // "Search strength" measures how well a live page already ranks, which a draft can't have: it never counts as a strength or a gap.
    structure: { components: scored.components, strengths: scored.strengths.filter((c) => c.key !== "search"), gaps: scored.gaps.filter((c) => c.key !== "search"), warning: scored.warning },
    rules,
    editorial: input.editorial,
    schema,
    comparison: comps.length ? { you, competitors: comps } : null,
    aiPhrases,
    needsInput,
    words: prepared.words,
    scoredAt: new Date().toISOString(),
  };
}

/**
 * A flat, prioritised list of what the reviser can fix: rule failures, structure gaps and editorial gaps.
 * Unfinished facts (NEEDS DATA) are not in it: they need a person to supply a sourced figure, so they live in "needs your input".
 */
export function collectGaps(score: ArticleScore): { source: "rules" | "structure" | "editorial" | "schema"; issue: string; fix: string; items?: string[] }[] {
  const out: { source: "rules" | "structure" | "editorial" | "schema"; issue: string; fix: string; items?: string[]; weight: number }[] = [];
  for (const i of (score.schema?.issues ?? []).filter((x) => x.fixable)) out.push({ source: "schema", issue: `Structured data: ${i.message}`, fix: i.fix, weight: i.severity === "error" ? 6 : 2 });
  for (const r of score.rules) if (r.value < 0.8 && r.key !== "markers") out.push({ source: "rules", issue: `${r.label}: ${r.detail}`, fix: r.advice, items: r.items, weight: r.weight * (1 - r.value) });
  for (const c of score.structure.gaps.filter((x) => x.key !== "search")) out.push({ source: "structure", issue: `${c.label}: ${c.detail}`, fix: c.advice, weight: c.weight * (1 - c.value) });
  for (const g of (score.editorial?.gaps ?? []).filter((x) => x.severity !== "minor")) out.push({ source: "editorial", issue: `${g.issue}${g.where ? ` (${g.where})` : ""}`, fix: g.fix, weight: 10 });
  return out.sort((a, b) => b.weight - a.weight).map(({ weight: _w, ...rest }) => rest);
}
