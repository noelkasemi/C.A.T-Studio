// The three Claude calls behind the Article Producer: write, revise, and the editorial judgement.
// Writing and revising use Sonnet 5.5 at high effort. Calls run one at a time (concurrent headless CLI
// runs against the same login have proved unreliable elsewhere in this app).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import type { SavedBrief } from "./articleStore.js";
import type { BlogPage } from "./blogCrawler.js";
import type { RankingArticle } from "./competitorArticles.js";
import { formatDraft, parseDraft, countWords, markdownToText, type ParsedDraft } from "./markdown.js";
import { unsupportedBlock } from "./briefClaims.js";
import { editorialScore, collectGaps, type ArticleScore, type Editorial, type SchemaFix } from "./scoring.js";

export const WRITER_MODEL = "claude-sonnet-5-5";
export const WRITER_EFFORT = "high" as const;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
// No web access: the brief and dossier already hold every fact the article may use.
const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

const DEFAULT_GUIDELINES = "This client has not set article guidelines. The universal article writing rules above are the complete standard; use the brand guidelines for voice and vocabulary.";
const DOSSIER_CAP = 24_000;
const BRIEF_CAP = 30_000;

export type AgentContext = {
  clientName: string;
  clientDomain: string;
  brandGuidelines: string;
  articleGuidelines: string;
  brief: SavedBrief;
  linkLibrary: BlogPage[];
  competitors: RankingArticle[];
  /** Verified extra facts and the needs with no public source (see gapResearch.extraFactsBlock). */
  extraFacts: string;
  /** Figures and sources the brief names that the research dossier does not hold (see briefClaims). */
  unsupportedClaims?: string[];
  /** Author-block quotes already used in this client's other articles, so a new one takes a different angle. */
  previousQuotes?: string[];
  today: string;
};

let queue: Promise<unknown> = Promise.resolve();
/** Runs Claude calls strictly one after another. */
export function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

const read = (name: string) => readFile(path.join(PROMPTS_DIR, name), "utf8");

export function internalLinksBlock(pages: BlogPage[]): string {
  if (!pages.length) return "The library is empty. Add no internal links and do not guess URLs.";
  return pages.map((p) => `- ${p.title || p.url}: ${p.url}${p.description ? ` (${p.description.slice(0, 140)})` : ""}`).join("\n");
}

export function competitorsBlock(articles: RankingArticle[], excerptChars = 2200): string {
  const real = articles.filter((a) => a.kind === "article");
  if (!real.length) return "No ranking articles could be read for this keyword. Rely on the brief's competitor findings.";
  return real
    .map((a, i) => {
      const lines = [
        `#${i + 1} ${a.domain} (position ${a.position ?? "?"}) "${a.title}"`,
        `${a.words} words, ${a.outline.length} H2/H3 headings, ${a.tables} table${a.tables === 1 ? "" : "s"}, ${a.hasFaq ? "has" : "no"} FAQ, ${a.figures} exact figures`,
        `Headings: ${a.outline.slice(0, 24).join(" | ")}`,
      ];
      if (a.excerpt) lines.push(`Opening text: ${a.excerpt.slice(0, excerptChars)}`);
      return lines.join("\n");
    })
    .join("\n\n");
}

/** The dossier as JSON for a prompt. Facts and dates come first, so a cap cuts the least useful parts (competitor notes, gaps), never the sources. */
export function dossierText(dossier: unknown, cap = DOSSIER_CAP): string {
  if (!dossier || typeof dossier !== "object") return "";
  const d = dossier as Record<string, unknown>;
  const order = ["facts", "recentChanges", "internalLinks", "entities", "searchIntent", "gaps", "competitors"];
  const ordered: Record<string, unknown> = {};
  for (const k of [...order, ...Object.keys(d)]) if (k in d && !(k in ordered)) ordered[k] = d[k];
  return JSON.stringify(ordered).slice(0, cap);
}

async function sharedValues(ctx: AgentContext): Promise<Record<string, string>> {
  const [articleRules, contentRules, banned] = await Promise.all([read("_shared/article-writing-rules.md"), read("_shared/seo-content-rules.md"), read("_shared/banned-language.md")]);
  const dossier = dossierText(ctx.brief.dossier);
  return {
    client_name: ctx.clientName,
    client_domain: ctx.clientDomain,
    today: ctx.today,
    client_guidelines: ctx.brandGuidelines || "No brand guidelines on file for this client.",
    article_guidelines: ctx.articleGuidelines.trim() || DEFAULT_GUIDELINES,
    article_rules: articleRules,
    content_rules: contentRules,
    banned_language: banned,
    brief: ctx.brief.markdown.slice(0, BRIEF_CAP),
    research_dossier: dossier || "No research dossier. Mark every fact that needs a source as NEEDS DATA; invent nothing.",
    internal_links: internalLinksBlock(ctx.linkLibrary),
    extra_facts: ctx.extraFacts,
    competitor_articles: competitorsBlock(ctx.competitors),
    primary_keyword: ctx.brief.primaryKeyword,
    unsupported_claims: unsupportedBlock(ctx.unsupportedClaims ?? []),
    previous_author_quotes: ctx.previousQuotes?.length ? ctx.previousQuotes.map((q) => `- "${q.slice(0, 320)}"`).join("\n") : "None yet. This is the first article with an author block.",
  };
}

function checkDraft(parsed: ParsedDraft, raw: string): ParsedDraft {
  const words = countWords(markdownToText(parsed.body));
  if (!parsed.body.startsWith("#") || words < 300) {
    throw new Error(`The model didn't return a finished article (${words} words). It said: ${raw.slice(0, 300)}`);
  }
  return parsed;
}

export async function writeArticle(ctx: AgentContext): Promise<ParsedDraft> {
  const template = await read("article-write.md");
  const prompt = fillTemplate(template, await sharedValues(ctx));
  const result = await runExclusive(() => runAgentCli(prompt, { model: WRITER_MODEL, effort: WRITER_EFFORT, disallowedTools: NO_TOOLS, timeoutMs: 1_200_000 }));
  return checkDraft(parseDraft(result.resultText), result.resultText);
}

export async function reviseArticle(ctx: AgentContext, current: ParsedDraft, score: ArticleScore, instruction: string): Promise<ParsedDraft> {
  const template = await read("article-revise.md");
  const gaps = collectGaps(score)
    .slice(0, 18)
    .map((g, i) => `${i + 1}. [${g.source}] ${g.issue}\n   Fix: ${g.fix}${g.items?.length ? `\n   Found: ${g.items.slice(0, 6).join(" ;; ")}` : ""}`)
    .join("\n");
  // Problems an earlier round tried to fix and the editor says are still there: say so, so this round doesn't repeat the same shallow attempt.
  const open = (score.editorial?.fixCheck ?? []).filter((f) => f.status !== "resolved");
  const passing = score.rules.filter((r) => r.value >= 0.8 && r.key !== "markers").map((r) => r.label);
  const keep = passing.length ? `\nCHECKS THAT PASS NOW (your revision must not make any of them fail): ${passing.join("; ")}.` : "";
  const stillOpen = open.length ? `\nSTILL OPEN FROM THE PREVIOUS ROUND (the last attempt did not fix these; fix them properly this time):\n${open.map((f) => `- ${f.issue} (${f.status}: ${f.note})`).join("\n")}` : "";
  const prompt = fillTemplate(template, {
    ...(await sharedValues(ctx)),
    gaps: (gaps || "No automatic problems were found. Improve the weakest dimensions of voice and depth without changing what works.") + stillOpen + keep,
    instruction: instruction.trim() || "None.",
    article: formatDraft(current.meta, current.body),
  });
  const result = await runExclusive(() => runAgentCli(prompt, { model: WRITER_MODEL, effort: WRITER_EFFORT, disallowedTools: NO_TOOLS, timeoutMs: 1_200_000 }));
  const revised = checkDraft(parseDraft(result.resultText), result.resultText);
  // The reviser sometimes drops the front matter; keep the previous metadata rather than losing it.
  if (!revised.meta.titleTag && !revised.meta.metaDescription && !revised.meta.slug) revised.meta = current.meta;
  return revised;
}

type JudgeJson = {
  dimensions?: { key?: string; score?: number; note?: string }[];
  strengths?: string[];
  gaps?: { issue?: string; where?: string; fix?: string; severity?: string }[];
  fix_check?: { issue?: string; status?: string; note?: string }[];
  vs_competitors?: string[];
  schema_fix?: { needed?: boolean; note?: string; jsonld?: unknown };
};

const DIMENSION_LABELS: Record<string, string> = {
  human_voice: "Human voice",
  brand_fit: "Brand and guideline fit",
  geo_fit: "AI-answer readiness",
  depth_and_originality: "Depth and originality",
  trust: "Trust and sourcing",
};

/** Claude's editorial read of the draft. Returns null (never throws) if the call or its JSON fails, so a score is still produced from the other two parts. */
export async function judgeArticle(ctx: AgentContext, draft: ParsedDraft, ruleSummary: string, previousGaps: string[] = [], schemaSummary = ""): Promise<Editorial | null> {
  try {
    const template = await read("article-judge.md");
    const prompt = fillTemplate(template, { ...(await sharedValues(ctx)), brief: ctx.brief.markdown.slice(0, 9000), rule_summary: ruleSummary, schema_block: schemaSummary || "No schema information.", previous_gaps: previousGaps.length ? previousGaps.map((g, i) => `${i + 1}. ${g}`).join("\n") : "None. This is the first version.", article: formatDraft(draft.meta, draft.body) });
    const result = await runExclusive(() => runAgentCli(prompt, { model: WRITER_MODEL, effort: "medium", disallowedTools: NO_TOOLS, timeoutMs: 420_000 }));
    return parseJudge(parseJsonLoose(result.resultText) as JudgeJson);
  } catch (err) {
    console.error("[article judge]", err instanceof Error ? err.message : err);
    return null;
  }
}

export function parseJudge(json: JudgeJson | null | undefined): Editorial | null {
  if (!json || !Array.isArray(json.dimensions)) return null;
  const dimensions = json.dimensions
    .filter((d) => d && typeof d.key === "string" && typeof d.score === "number" && d.key in DIMENSION_LABELS)
    .map((d) => ({ key: d.key!, label: DIMENSION_LABELS[d.key!], score: Math.max(0, Math.min(100, Math.round(d.score!))), note: String(d.note ?? "") }));
  if (!dimensions.length) return null;
  return {
    dimensions,
    strengths: (json.strengths ?? []).filter((s) => typeof s === "string" && s.trim()).slice(0, 5),
    gaps: (json.gaps ?? []).filter((g) => g && g.issue && g.fix).map((g) => ({ issue: String(g.issue), where: String(g.where ?? ""), fix: String(g.fix), severity: g.severity === "minor" ? ("minor" as const) : ("major" as const) })).slice(0, 5),
    fixCheck: (json.fix_check ?? [])
      .filter((f) => f && f.issue && (f.status === "resolved" || f.status === "partial" || f.status === "unresolved"))
      .map((f) => ({ issue: String(f.issue), status: f.status as "resolved" | "partial" | "unresolved", note: String(f.note ?? "") })),
    vsCompetitors: (json.vs_competitors ?? []).filter((s) => typeof s === "string" && s.trim()).slice(0, 5),
    ...parseSchemaFix(json.schema_fix),
    score: editorialScore(dimensions),
  };
}

/** A compact digest of the automatic checks for the judge, so it doesn't repeat them. */
export function ruleSummaryFor(score: Pick<ArticleScore, "rules">): string {
  return score.rules.map((r) => `- ${r.label}: ${Math.round(r.value * 100)}% (${r.detail})`).join("\n");
}

/** Claude's schema verdict. The corrected JSON-LD is only kept when it says a fix is needed and it is real JSON. */
function parseSchemaFix(f: JudgeJson["schema_fix"]): { schemaFix?: SchemaFix } {
  if (!f || typeof f !== "object") return {};
  const needed = f.needed === true;
  let jsonld = "";
  if (needed && f.jsonld != null) {
    try {
      const value = typeof f.jsonld === "string" ? JSON.parse(f.jsonld) : f.jsonld;
      jsonld = JSON.stringify(value, null, 2).slice(0, 20_000);
    } catch {
      jsonld = "";
    }
  }
  return { schemaFix: { needed, note: String(f.note ?? "").slice(0, 600), jsonld } };
}
