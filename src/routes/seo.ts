import { Router } from "express";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli, type RunAgentCliOptions } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import {
  fetchMatchKeywords,
  fetchKeywordOverview,
  fetchIndustryPrompts,
  fetchDomainOverview,
  UbersuggestQuotaExhaustedError,
  type MatchKeywordResult,
} from "../seo/ubersuggestCli.js";
import { fetchAutocompleteKeywords } from "../seo/autocompleteSources.js";
import { isKeywordFallbackActive } from "../seo/keywordFallbackState.js";
import {
  startSiteAudit,
  getSiteAuditStatus,
  getSiteAuditIssuePages,
  getPageSpeedAudit,
  getCompetitors,
  getTrafficValue,
  getDomainKeywords,
  type SiteAuditReport,
} from "../seo/siteAuditCli.js";
import { getLastSiteAuditRun, recordSiteAuditRun, recordLastAuditIssues, isPartnerDomain } from "../seo/siteAuditState.js";
import { getActiveClient } from "../clients/clientStore.js";
import { articleBar, correctCounts, fetchRankingArticles } from "../article/competitorArticles.js";
import { briefHeadingLengthWarning, briefLinkWarning } from "../seo/briefLinkLint.js";
import { legacyJobRoute } from "./jobs.js";
import { auditHistory, compareAudits, type AuditSnapshot } from "../seo/auditHistory.js";
import { detachFromSignal } from "../jobs/jobs.js";
import { findOverlap, overlapNote, overlapPromptBlock } from "../article/overlap.js";
import { getCachedBlogIndex } from "../article/blogCrawler.js";
import { dossierText } from "../article/articleAgent.js";
import { findUnsupportedClaims } from "../article/briefClaims.js";

export const seoRouter = Router();

// Run from the OS temp dir, not the project root: the headless CLI auto-loads the nearest CLAUDE.md, which holds
// one client's (Thrive's) facts and would leak into every other client's SEO output.
const runSeoAgent = (prompt: string, options: RunAgentCliOptions = {}) => runAgentCli(prompt, { cwd: os.tmpdir(), ...options });

const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
const FALLBACK_DOMAIN = "example.com";
const FALLBACK_OWN_AUTHORITY = 18;

/** The active client's own site, bare hostname — falls back to a placeholder if no website is on file. */
export async function getOwnDomain(): Promise<string> {
  const client = await getActiveClient();
  if (!client.website) return FALLBACK_DOMAIN;
  return client.website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

const GUIDELINES_PROMPT_CAP = 8000;

/** The active client's website + latest guidelines, as the {{client_website}} / {{client_guidelines}} prompt values every SEO prompt shares. */
export function clientPromptContext(client: Awaited<ReturnType<typeof getActiveClient>>): { client_website: string; client_guidelines: string } {
  const guidelines = client.guidelines.at(-1)?.content?.trim() ?? "";
  return {
    client_website: client.website?.trim() || "not on file",
    client_guidelines: guidelines ? guidelines.slice(0, GUIDELINES_PROMPT_CAP) : "No guidelines on file for this client.",
  };
}

// Placeholder topic for the generator's input, written from the active client's own guidelines so it fits their niche.
// Cached per client + guidelines version so switching back and forth doesn't spend a model call each time.
const topicExampleCache = new Map<string, Promise<string>>(); // promises, so two simultaneous page loads share one model call
seoRouter.get("/api/seo/topic-example", async (_req, res) => {
  try {
    const client = await getActiveClient();
    const key = `${client.id}:${client.guidelines.at(-1)?.id ?? "none"}`;
    let pending = topicExampleCache.get(key);
    if (!pending) {
      pending = detachFromSignal(async () => {
        const template = await readFile(path.join(PROMPTS_DIR, "seo-topic-example.md"), "utf8");
        const filled = fillTemplate(template, { client_name: client.name, ...clientPromptContext(client) });
        const result = await runSeoAgent(filled, { model: "claude-sonnet-5", effort: "low", disallowedTools: NO_TOOLS, timeoutMs: 60_000 });
        const value = parseJsonLoose(result.resultText) as any;
        const topic = typeof value?.topic === "string" ? value.topic.trim().slice(0, 80) : "";
        if (!topic) throw new Error("empty topic");
        return topic;
      }); // shared by every page that asks, so not tied to the first one's request
      topicExampleCache.set(key, pending);
      pending.catch(() => topicExampleCache.delete(key)); // don't cache failures
    }
    res.json({ ok: true, topic: await pending });
  } catch (err) {
    console.error("[seo/topic-example]", err);
    res.json({ ok: true, topic: null }); // the placeholder is cosmetic: fall back to the generic text
  }
});

// --- Section 1/2: title suggestions — pure Claude synthesis, no Ubersuggest dependency ---
legacyJobRoute(seoRouter, "/api/seo/titles", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.titles", label: `Titles for “${req.body?.topic ?? ""}”` }) }, async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }
  try {
    const [template, activeClient] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "seo-titles.md"), "utf8"),
      getActiveClient(),
    ]);
    const filled = fillTemplate(template, { topic, client_name: activeClient.name, ...clientPromptContext(activeClient) });
    const result = await runSeoAgent(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 60_000,
    });

    const value = parseJsonLoose(result.resultText);
    const titles = Array.isArray((value as any)?.titles) ? (value as any).titles : [];

    res.json({ ok: true, titles });
  } catch (err) {
    console.error("[seo/titles]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// A keyword entry is either real (verified against keyword_overview) or a
// fallback qualitative estimate — never both at once, and the frontend
// must be able to tell which unambiguously from this shape alone.
type KeywordEntry = {
  keyword: string;
  isFallback: boolean;
  volume: number | null;
  difficulty: number | null;
  volumeTier: string | null;
  difficultyTier: string | null;
  // Difficulty is Ubersuggest's paid-difficulty (pd) from match_keywords, not the real seo_difficulty.
  difficultyProxy: boolean;
  // Keyword came from free autocomplete; volume/difficulty are Claude's tier estimates, not data.
  fromAutocomplete: boolean;
};

const VOLUME_TIERS = ["Very High", "High", "Moderate", "Low", "Very Low"];
const DIFFICULTY_TIERS = ["Very Easy", "Easy", "Moderate", "Hard", "Very Hard"];

function realEntry(keyword: string, volume: number, difficulty: number | null, difficultyProxy = false): KeywordEntry {
  return { keyword, isFallback: false, volume, difficulty, volumeTier: null, difficultyTier: null, difficultyProxy, fromAutocomplete: false };
}

function fallbackEntry(row: { keyword: string; volumeTier: string; difficultyTier: string }): KeywordEntry {
  return { keyword: row.keyword, isFallback: true, volume: null, difficulty: null, volumeTier: row.volumeTier, difficultyTier: row.difficultyTier, difficultyProxy: false, fromAutocomplete: false };
}

/**
 * Claude standing in for Ubersuggest when its daily quota is exhausted:
 * given either no existing keywords (propose a fresh realistic list) or an
 * explicit list (estimate tiers for exactly those, e.g. survivors that
 * couldn't be verified mid-batch), returns qualitative volume/difficulty
 * tiers plus a designated primary candidate. Uses the same relevance
 * judgment as the real-data filter step, just without real numbers behind it.
 */
async function runFallbackKeywordEstimate(
  topic: string,
  domainContext: string,
  existingKeywords?: string[],
): Promise<{ primaryCandidate: string | null; rows: Array<{ keyword: string; volumeTier: string; difficultyTier: string }> }> {
  const template = await readFile(path.join(PROMPTS_DIR, "seo-keyword-fallback.md"), "utf8");
  const keywordsInstruction =
    existingKeywords && existingKeywords.length > 0
      ? `Assign tiers to exactly these keywords — do not add, remove, merge, or reword any:\n${existingKeywords.map((k) => `- ${k}`).join("\n")}`
      : `Propose 20 realistic, distinct keyword phrases a reader researching this exact article would plausibly search — the same relevance judgment used for real-data filtering: every phrase must be unambiguously about this topic's actual subject, covering a spread of intent (definitional, comparison, calculation/how-to, decision-stage, advisor/brand-comparison). Then assign tiers to each one you propose.`;
  const filled = fillTemplate(template, { topic, domainContext, keywords_instruction: keywordsInstruction });
  const result = await runSeoAgent(filled, {
    model: "claude-sonnet-5",
    effort: "low",
    disallowedTools: NO_TOOLS,
    timeoutMs: 60_000,
  });
  const value = parseJsonLoose(result.resultText) as any;
  const rows = (Array.isArray(value?.keywords) ? value.keywords : []).filter(
    (r: any) => r && typeof r.keyword === "string" && VOLUME_TIERS.includes(r.volumeTier) && DIFFICULTY_TIERS.includes(r.difficultyTier),
  );
  const primaryCandidate = typeof value?.primaryCandidate === "string" && value.primaryCandidate.trim() ? value.primaryCandidate.trim() : null;
  return { primaryCandidate, rows };
}

/** Full fallback pool: no real data reached at all (quota was already dead, or discovery itself hit it). */
async function buildFullFallbackResponse(topic: string): Promise<{ primary: KeywordEntry | null; pool: KeywordEntry[] }> {
  const { domainContext } = await generateDomainScopedSeeds(topic, []);
  const { primaryCandidate, rows } = await runFallbackKeywordEstimate(topic, domainContext);
  const entries = rows.map(fallbackEntry);
  const primary = entries.find((e) => e.keyword.toLowerCase() === (primaryCandidate ?? "").toLowerCase()) ?? entries[0] ?? null;
  const pool = primary ? entries.filter((e) => e.keyword.toLowerCase() !== primary.keyword.toLowerCase()) : entries;
  return { primary, pool };
}

const KEYWORD_VERIFY_CONCURRENCY = 8; // parallel keyword_overview calls per batch
// match_keywords already returns a real volume per keyword, so only the top N by volume
// spend a keyword_overview call (1 of the 100/day reports each) — purely to fill in difficulty.
const KEYWORD_VERIFY_TOP = 5;

/**
 * Claude reasoning step that stands between the bare topic string and
 * Ubersuggest: many retirement-planning phrases share exact wording with
 * unrelated fields (e.g. "guardrails" is also cybersecurity/compliance
 * jargon), so seeding match_keywords with the literal topic alone lets
 * Ubersuggest guess the wrong industry. This builds a real mental model of
 * the article's actual subject first, then returns both a one-sentence
 * domainContext (used to disambiguate relevance downstream, in the filter
 * pass, the fallback estimator, and the AEO prompts call) and 6-10 real
 * retirement-planning seed phrase variations — not just the literal title.
 *
 * `excludedSeeds` carries seeds already tried in a prior round (see the
 * multi-round retry loop in the /api/seo/keywords handler) so a repeat
 * round broadens rather than re-fetching the same ground.
 */
async function generateDomainScopedSeeds(
  topic: string,
  excludedSeeds: string[],
): Promise<{ domainContext: string; seeds: string[] }> {
  const [template, activeClient] = await Promise.all([
    readFile(path.join(PROMPTS_DIR, "seo-domain-seeds.md"), "utf8"),
    getActiveClient(),
  ]);
  const excluded =
    excludedSeeds.length > 0
      ? `\nEXCLUDED SEEDS (already tried in a prior round — do not repeat any of these)\n${excludedSeeds.map((s) => `- ${s}`).join("\n")}`
      : "";
  const filled = fillTemplate(template, { topic, excluded, client_name: activeClient.name, ...clientPromptContext(activeClient) });
  const result = await runSeoAgent(filled, {
    model: "claude-sonnet-5",
    effort: "low",
    disallowedTools: NO_TOOLS,
    timeoutMs: 60_000,
  });
  const value = parseJsonLoose(result.resultText) as any;
  const domainContext = typeof value?.domainContext === "string" ? value.domainContext.trim() : "";
  const seeds = (Array.isArray(value?.seeds) ? value.seeds : [])
    .filter((s: any) => typeof s === "string" && s.trim())
    .map((s: string) => s.trim());
  return { domainContext, seeds: seeds.length > 0 ? seeds : [topic] };
}

/** Single-pass Claude relevance filter; returns the subset of candidates kept, with their data intact. */
async function filterRelevant<T extends { keyword: string; volume?: number }>(topic: string, domainContext: string, candidates: T[]): Promise<T[]> {
  if (candidates.length === 0) return [];
  const filterTemplate = await readFile(path.join(PROMPTS_DIR, "seo-keyword-filter.md"), "utf8");
  const block = candidates.map((c) => `- ${c.keyword}${c.volume != null ? ` (raw volume: ${c.volume})` : ""}`).join("\n");
  const filled = fillTemplate(filterTemplate, { topic, domainContext, candidates: block });
  const result = await runSeoAgent(filled, { model: "claude-sonnet-5", effort: "low", disallowedTools: NO_TOOLS, timeoutMs: 90_000 });
  const value = parseJsonLoose(result.resultText) as any;
  const kept = new Set((Array.isArray(value?.keywords) ? value.keywords : []).map((k: string) => String(k).trim().toLowerCase()));
  return candidates.filter((c) => kept.has(c.keyword.toLowerCase()));
}

const AUTOCOMPLETE_SEEDS = 4; // core seeds expanded across engines
const AUTOCOMPLETE_CANDIDATE_CAP = 300; // max phrases sent to the relevance filter
const AUTOCOMPLETE_KEEP_CAP = 60; // max kept phrases given tier estimates

const MAX_SEED_ROUNDS = 2;
const MIN_POOL_SIZE = 40;
const MIN_HIGH_VOLUME_COUNT = 10;
const HIGH_VOLUME_THRESHOLD = 300;

// --- Section 3: keyword research — Claude scopes the topic to a specific retirement-
// planning subject first (generateDomainScopedSeeds), Ubersuggest discovers against
// those domain-scoped seeds, Claude filters for relevance against that same domain
// context, Ubersuggest verifies. Seeding straight off the bare topic string lets
// Ubersuggest guess the wrong industry whenever the topic's wording overlaps another
// field (e.g. "guardrails" as cybersecurity/compliance jargon) — the domain-scoping
// step exists specifically to prevent that, and its domainContext also threads through
// the relevance filter, the qualitative fallback estimator, and the AEO prompts call.
//
// Discovery + filter + verify runs for up to MAX_SEED_ROUNDS rounds: if the verified
// pool doesn't clear MIN_POOL_SIZE total or MIN_HIGH_VOLUME_COUNT above
// HIGH_VOLUME_THRESHOLD volume, a fresh round of seed variations (excluding everything
// already tried) is generated and merged in, rather than settling for a thin pool on
// the first pass. Verification against keyword_overview runs in parallel batches within
// each round, since none of those calls depend on each other.
//
// Whenever the daily reports quota is hit — at discovery, mid-verification, or because
// a prior request already tripped it this session — the flow falls back to Claude's own
// qualitative tier estimates instead of returning an empty or partial result. Every
// fallback entry is explicitly flagged (isFallback: true) so the frontend can render it
// unmistakably differently and gate the article brief on it. The response is kept alive
// with a heartbeat the same way analyze.ts does for its own long-running requests.
legacyJobRoute(seoRouter, "/api/seo/keywords", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.keywords", label: `Keywords for “${req.body?.topic ?? ""}”` }) }, async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }

  const finish = (status: number, body: unknown) => void res.status(status).json(body);

  try {
    // Already known to be exhausted this session — skip straight to
    // qualitative estimates rather than re-discovering the same 403.
    if (isKeywordFallbackActive()) {
      const { primary, pool } = await buildFullFallbackResponse(topic);
      finish(200, { ok: true, primary, pool, fallbackActive: true });
      return;
    }

    // Steps 1-3, repeated for up to MAX_SEED_ROUNDS rounds until the verified pool
    // clears the real thresholds (or the cap is hit and we show the honest smaller pool).
    const verified: KeywordEntry[] = [];
    const unverified: string[] = [];
    const triedSeeds: string[] = [];
    const triedKeywords = new Set<string>(); // keyword text already surfaced in a prior round, real or filtered
    let domainContext = "";
    let quotaHit = false;
    let quotaExhaustedAtDiscovery = false;

    for (let round = 0; round < MAX_SEED_ROUNDS && !quotaHit; round++) {
      const aboveThreshold = verified.filter((v) => (v.volume ?? 0) >= HIGH_VOLUME_THRESHOLD).length;
      if (round > 0 && verified.length >= MIN_POOL_SIZE && aboveThreshold >= MIN_HIGH_VOLUME_COUNT) break;

      // Step 1: domain-scope the topic, then discover real candidates against those seeds.
      const { domainContext: roundContext, seeds } = await generateDomainScopedSeeds(topic, triedSeeds);
      if (roundContext) domainContext = roundContext;
      triedSeeds.push(...seeds);

      let rawCandidates: MatchKeywordResult[];
      try {
        rawCandidates = await fetchMatchKeywords(seeds);
      } catch (err) {
        if (err instanceof UbersuggestQuotaExhaustedError) {
          if (round === 0 && verified.length === 0) quotaExhaustedAtDiscovery = true;
          quotaHit = true;
          break;
        }
        throw err;
      }
      rawCandidates = rawCandidates.filter((c) => c.volume > 0 && !triedKeywords.has(c.keyword.toLowerCase()));

      // Step 2: single-pass Claude relevance filter, scoped to the article's actual subject.
      const survivors = await filterRelevant(topic, domainContext, rawCandidates);
      for (const c of rawCandidates) triedKeywords.add(c.keyword.toLowerCase());

      // Step 3: every survivor already has a real volume from match_keywords, so it's kept
      // as-is. Only the top KEYWORD_VERIFY_TOP by volume get a keyword_overview call, to add
      // difficulty (and an authoritative volume); everyone else gets pd as a rough proxy; if that call fails or the quota dies, the
      // keyword simply keeps its match_keywords volume with no difficulty — never dropped.
      survivors.sort((a, b) => b.volume - a.volume);
      const toVerify = survivors.slice(0, KEYWORD_VERIFY_TOP);
      for (const c of survivors.slice(KEYWORD_VERIFY_TOP)) verified.push(realEntry(c.keyword, c.volume, c.pd, c.pd != null));
      for (let i = 0; i < toVerify.length; i += KEYWORD_VERIFY_CONCURRENCY) {
        const batch = toVerify.slice(i, i + KEYWORD_VERIFY_CONCURRENCY);
        const results = await Promise.all(
          batch.map(async (candidate) => {
            if (quotaHit) return realEntry(candidate.keyword, candidate.volume, candidate.pd, candidate.pd != null);
            try {
              const overview = await fetchKeywordOverview(candidate.keyword);
              if (overview && typeof overview.search_volume === "number" && overview.search_volume > 0) {
                return realEntry(candidate.keyword, overview.search_volume, overview.seo_difficulty ?? null);
              }
            } catch (err) {
              if (err instanceof UbersuggestQuotaExhaustedError) quotaHit = true;
              else console.error("[seo/keywords] keyword_overview failed for", candidate.keyword, err);
            }
            return realEntry(candidate.keyword, candidate.volume, candidate.pd, candidate.pd != null);
          }),
        );
        verified.push(...results);
      }
    }

    if (quotaExhaustedAtDiscovery) {
      const { primary, pool } = await buildFullFallbackResponse(topic);
      finish(200, { ok: true, primary, pool, fallbackActive: true });
      return;
    }

    // Free autocomplete expansion: real long-tail phrases with no volume data. Anything Ubersuggest
    // already returned is skipped; the rest is relevance-filtered, then given Claude tier estimates
    // (flagged fromAutocomplete so the UI labels them estimated without gating the brief on them).
    let autocompletePool: KeywordEntry[] = [];
    try {
      const have = new Set([...verified.map((v) => v.keyword.toLowerCase()), ...triedKeywords, topic.toLowerCase()]);
      const phrases = (await fetchAutocompleteKeywords([topic, ...triedSeeds.slice(0, AUTOCOMPLETE_SEEDS - 1)]))
        .filter((p) => !have.has(p.toLowerCase()))
        .slice(0, AUTOCOMPLETE_CANDIDATE_CAP);
      const kept = (await filterRelevant(topic, domainContext, phrases.map((keyword) => ({ keyword })))).slice(0, AUTOCOMPLETE_KEEP_CAP);
      if (kept.length > 0) {
        const { rows } = await runFallbackKeywordEstimate(topic, domainContext, kept.map((k) => k.keyword));
        autocompletePool = rows.map((r) => ({ ...fallbackEntry(r), fromAutocomplete: true }));
      }
    } catch (err) {
      console.error("[seo/keywords] autocomplete expansion failed, continuing without it", err);
    }

    // Primary target: its own direct keyword_overview call on the topic
    // itself. Falls back to a qualitative estimate (if quota died) or the
    // highest-volume verified keyword — never a dead pin.
    let primary: KeywordEntry | null = null;
    if (!quotaHit) {
      try {
        const overview = await fetchKeywordOverview(topic);
        if (overview && typeof overview.search_volume === "number" && overview.search_volume > 0) {
          primary = realEntry(topic, overview.search_volume, overview.seo_difficulty ?? null);
        }
      } catch (err) {
        if (err instanceof UbersuggestQuotaExhaustedError) quotaHit = true;
        else throw err;
      }
    }

    // Whatever couldn't be verified for real (leftover survivors, and the
    // topic itself if the primary call also lost to the quota) gets one
    // combined qualitative estimate — not dropped, not silently omitted.
    let fallbackPool: KeywordEntry[] = [];
    if (quotaHit) {
      const needsPrimaryEstimate = !primary && verified.length === 0;
      const toEstimate = needsPrimaryEstimate ? [topic, ...unverified] : unverified;
      if (toEstimate.length > 0) {
        const { primaryCandidate, rows } = await runFallbackKeywordEstimate(topic, domainContext, toEstimate);
        const entries = rows.map(fallbackEntry);
        if (needsPrimaryEstimate) {
          primary =
            entries.find((e) => e.keyword.toLowerCase() === topic.toLowerCase()) ??
            entries.find((e) => e.keyword.toLowerCase() === (primaryCandidate ?? "").toLowerCase()) ??
            entries[0] ??
            null;
          fallbackPool = primary ? entries.filter((e) => e.keyword.toLowerCase() !== primary!.keyword.toLowerCase()) : entries;
        } else {
          fallbackPool = entries;
        }
      }
    }

    if (!primary) {
      const sorted = [...verified].sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
      primary = sorted[0] ?? null;
    }
    const pool = [...verified, ...fallbackPool, ...autocompletePool].filter((k) => !primary || k.keyword.toLowerCase() !== primary!.keyword.toLowerCase());
    const fallbackActive = Boolean(primary?.isFallback) || pool.some((k) => k.isFallback && !k.fromAutocomplete);

    finish(200, { ok: true, primary, pool, fallbackActive });
  } catch (err) {
    console.error("[seo/keywords]", err);
    finish(500, { ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Section 4: AEO prompts (spends 1 of 100 monthly brand_operations credits) ---
legacyJobRoute(seoRouter, "/api/seo/prompts", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.prompts", label: `AEO questions for “${req.body?.topic ?? ""}”` }) }, async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }
  try {
    // Same domain-scoping as keyword research: a bare topic like "risk based
    // guardrails" generates AEO questions for whatever unrelated industry
    // shares that wording (e.g. enterprise cybersecurity) without this.
    const [{ domainContext }, activeClient] = await Promise.all([generateDomainScopedSeeds(topic, []), getActiveClient()]);
    const prompts = await fetchIndustryPrompts(topic, domainContext);
    const brandNamePattern = new RegExp(activeClient.name.split(/\s+/)[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const tagged = prompts.map((p) => {
      const text = p.prompt;
      const brandMention = brandNamePattern.test(text);
      return { prompt: text, brandMention };
    });
    res.json({ ok: true, prompts: tagged, degraded: false });
  } catch (err) {
    // No qualitative fallback for AEO prompts (unlike keyword research) —
    // but a quota hit here still needs to be distinguishable from a real
    // failure, both so the UI doesn't show a scary error for an expected
    // state and so the article brief can be gated on "some SEO data this
    // session came from a degraded source" (see /api/seo/brief).
    const isQuota = err instanceof Error && /daily reports limit/i.test(err.message);
    if (isQuota) {
      res.json({ ok: true, prompts: [], degraded: true });
      return;
    }
    console.error("[seo/prompts]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Section 5: article competitors. The pages that rank for the keyword, whoever publishes them: each one is
// fetched and measured (no model), then one short Claude call turns the numbers into "the bar to beat". ---
legacyJobRoute(seoRouter, "/api/seo/competitors", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.competitors", label: `Ranking articles for “${req.body?.keyword ?? ""}”` }) }, async (req, res) => {
  const { keyword } = req.body ?? {};
  if (!keyword || typeof keyword !== "string") {
    res.status(400).json({ ok: false, error: "keyword is required" });
    return;
  }
  try {
    const activeClient = await getActiveClient();
    const ownDomain = await getOwnDomain();
    const [template, results] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "competitor-article-analysis.md"), "utf8"),
      fetchRankingArticles(keyword, { limit: 10, ownDomain }),
    ]);
    const bar = articleBar(results);

    const authorities = results.map((r) => r.authority ?? 0).filter((n) => n > 0).sort((a, b) => a - b);
    const medianAuthority = authorities.length ? authorities[Math.floor((authorities.length - 1) / 2)] : 0;

    const rows = results
      .map(
        (r) =>
          `${r.position ?? "?"}. ${r.domain} [${r.kind}] ${r.words} words, ${r.outline.length} headings, ${r.tables} tables, ${r.hasFaq ? "FAQ" : "no FAQ"}, authority ${r.authority ?? "?"}${r.outline.length ? `\n   Headings: ${r.outline.slice(0, 14).join(" | ")}` : ""}`,
      )
      .join("\n");
    const barText = `${bar.articles} of ${bar.checked} results are real articles. Median ${bar.medianWords} words, about ${bar.avgOutline} headings each, ${bar.withTable} with a table, ${bar.withFaq} with a FAQ.`;

    let analysis: { verdict: string; common_topics: string[]; gaps: string[]; recommended_words: number } | null = null;
    if (bar.articles > 0) {
      const filled = fillTemplate(template, { client_name: activeClient.name, keyword, results: rows, bar: barText });
      try {
        const result = await runSeoAgent(filled, { model: "claude-sonnet-5", effort: "low", disallowedTools: NO_TOOLS, timeoutMs: 90_000 });
        const v = parseJsonLoose(result.resultText) as any;
        analysis = {
          verdict: typeof v?.verdict === "string" ? correctCounts(v.verdict, bar) : "",
          common_topics: Array.isArray(v?.common_topics) ? v.common_topics.map(String) : [],
          gaps: Array.isArray(v?.gaps) ? v.gaps.map((g: unknown) => correctCounts(String(g), bar)) : [],
          recommended_words: Number(v?.recommended_words) || bar.medianWords,
        };
      } catch (err) {
        console.error("[seo/competitors] analysis failed", err);
      }
    }
    analysis ??= {
      verdict: bar.articles
        ? `The ${bar.articles} ranking articles run a median of ${bar.medianWords} words with about ${bar.avgOutline} headings each.`
        : "None of the top results could be read as a full article, so there is no length or structure benchmark for this keyword.",
      common_topics: [],
      gaps: [],
      recommended_words: bar.medianWords,
    };

    res.json({
      ok: true,
      keyword,
      medianAuthority,
      bar,
      top10: results.map((r) => ({ position: r.position, domain: r.domain, url: r.url, title: r.title, authority: r.authority, kind: r.kind, words: r.words, headings: r.outline.length, tables: r.tables, hasFaq: r.hasFaq, score: r.score, note: r.note })),
      analysis,
    });
  } catch (err) {
    console.error("[seo/competitors]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

function formatKeywordForBrief(k: { keyword: string; isFallback?: boolean; volume?: number | null; difficulty?: number | null; volumeTier?: string | null; difficultyTier?: string | null }): string {
  if (k.isFallback) {
    return `${k.keyword} (volume: ~${k.volumeTier} [estimated], difficulty: ~${k.difficultyTier} [estimated])`;
  }
  return `${k.keyword} (volume: ${k.volume}, difficulty: ${k.difficulty})`;
}

const FALLBACK_BRIEF_WARNING =
  "**⚠️ Built using estimated keyword data** — Ubersuggest was unavailable during generation (daily quota exhausted), " +
  "so some keyword volume/difficulty figures above are Claude's own qualitative estimates, not verified search data. " +
  "Recommend re-verifying volume and difficulty before using this for a real article.\n\n";

const BRIEF_REAL_KEYWORDS = 50;
const BRIEF_ESTIMATED_KEYWORDS = 20;
// With this many real keywords the outline has enough to draw on; estimates then only add noise to the headings.
const BRIEF_ENOUGH_REAL = 30;

// --- Section 6: article brief, in two steps the frontend runs back to back so it can show real
// progress: (1) live web research, (2) brief synthesis from that research. Every rule lives in
// prompts/_shared/seo-content-rules.md; every client-specific fact comes from the client's guidelines.
const NO_TOOLS_ALLOW_WEB = ["Bash", "PowerShell", "Read", "Write", "Edit", "Task"]; // WebSearch + WebFetch stay on
const RESEARCH_DOSSIER_CAP = 24_000; // chars of dossier JSON passed to the brief prompt

function topKeywordsBlock(pool: any[], limit: number): string {
  return pool
    .filter((k) => !k.isFallback)
    .sort((x, y) => (y.volume ?? 0) - (x.volume ?? 0))
    .slice(0, limit)
    .map((k) => `${k.keyword} (${k.volume})`)
    .join(", ");
}

legacyJobRoute(seoRouter, "/api/seo/brief/research", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.brief.research", label: `Research for “${req.body?.title ?? ""}”` }) }, async (req, res) => {
  const { title, primaryKeyword, keywordPool, competitorAnalysis } = req.body ?? {};
  if (!title || typeof title !== "string") {
    res.status(400).json({ ok: false, error: "title is required" });
    return;
  }
  const finish = (status: number, body: unknown) => void res.status(status).json(body);
  try {
    const [template, activeClient, ownDomain] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "article-research.md"), "utf8"),
      getActiveClient(),
      getOwnDomain(),
    ]);
    const filled = fillTemplate(template, {
      client_name: activeClient.name,
      client_domain: ownDomain,
      today: new Date().toISOString().slice(0, 10),
      selected_title: title,
      primary_keyword: primaryKeyword?.keyword ?? title,
      top_keywords: topKeywordsBlock(Array.isArray(keywordPool) ? keywordPool : [], 15) || "none",
      client_guidelines: clientPromptContext(activeClient).client_guidelines,
      competitor_analysis: typeof competitorAnalysis === "string" && competitorAnalysis ? competitorAnalysis : "None gathered.",
    });
    const result = await runSeoAgent(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS_ALLOW_WEB,
      timeoutMs: 420_000,
    });
    const dossier = parseJsonLoose(result.resultText);
    if (!dossier || typeof dossier !== "object" || Array.isArray(dossier)) {
      throw new Error(`Research step didn't return usable data: ${String(result.resultText).slice(0, 300)}`);
    }
    finish(200, { ok: true, dossier });
  } catch (err) {
    console.error("[seo/brief/research]", err);
    finish(500, { ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

legacyJobRoute(seoRouter, "/api/seo/brief", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "seo.brief", label: `Brief for “${req.body?.title ?? ""}”` }) }, async (req, res) => {
  const { title, primaryKeyword, keywordPool, aeoPrompts, competitorAnalysis, usedFallbackData, dossier } = req.body ?? {};
  if (!title || typeof title !== "string") {
    res.status(400).json({ ok: false, error: "title is required" });
    return;
  }
  const finish = (status: number, body: unknown) => void res.status(status).json(body);
  try {
    const [template, contentRules, activeClient, ownDomain] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "article-brief.md"), "utf8"),
      readFile(path.join(PROMPTS_DIR, "_shared", "seo-content-rules.md"), "utf8"),
      getActiveClient(),
      getOwnDomain(),
    ]);

    // The pool can be 150+ keywords; the brief only needs the strongest ones, and the full list makes the prompt slow enough to time out.
    const pool: any[] = Array.isArray(keywordPool) ? keywordPool : [];
    const realPool = pool.filter((k) => !k.isFallback).sort((x, y) => (y.volume ?? 0) - (x.volume ?? 0)).slice(0, BRIEF_REAL_KEYWORDS);
    const briefPool = [...realPool, ...(realPool.length >= BRIEF_ENOUGH_REAL ? [] : pool.filter((k) => k.isFallback).slice(0, BRIEF_ESTIMATED_KEYWORDS))];
    const keywordPoolBlock = briefPool.map((k) => `- ${formatKeywordForBrief(k)}`).join("\n");
    const primaryKeywordBlock = primaryKeyword ? formatKeywordForBrief(primaryKeyword) : "";
    const aeoPromptsBlock = Array.isArray(aeoPrompts) ? aeoPrompts.map((p: string) => `- ${p}`).join("\n") : "";
    const dossierJson = dossierText(dossier, RESEARCH_DOSSIER_CAP);
    // Cannibalization check against what the client has already published (the crawled blog library).
    const blogIndex = await getCachedBlogIndex(activeClient.id);
    const overlaps = blogIndex ? findOverlap([primaryKeyword?.keyword ?? "", title], blogIndex.pages) : [];

    const filled = fillTemplate(template, {
      client_name: activeClient.name,
      client_domain: ownDomain,
      client_guidelines: clientPromptContext(activeClient).client_guidelines,
      today: new Date().toISOString().slice(0, 10),
      content_rules: contentRules,
      selected_title: title,
      keyword_pool: keywordPoolBlock || "No supporting keywords gathered.",
      primary_keyword: primaryKeywordBlock || "None pinned.",
      aeo_prompts: aeoPromptsBlock || "No AEO prompts gathered.",
      competitor_analysis: typeof competitorAnalysis === "string" && competitorAnalysis ? competitorAnalysis : "No competitor data gathered.",
      existing_content: overlapPromptBlock(blogIndex, overlaps),
      research_dossier: dossierJson || "No research gathered. Mark every fact that needs a source as NEEDS DATA; do not invent any figure or source.",
    });

    const result = await runSeoAgent(filled, {
      model: "claude-sonnet-5",
      effort: "medium",
      disallowedTools: NO_TOOLS,
      timeoutMs: 420_000,
    });

    // The warning has to survive in the saved document itself, not just
    // gate the button that generated it — a brief is read later, out of
    // the context of this session, so it's prepended into the returned
    // text rather than only shown as a UI-side notice.
    const start = result.resultText.indexOf("# Brief");
    const text = start > 0 ? result.resultText.slice(start) : result.resultText; // the model sometimes opens with chatter before the brief
    // Same reasoning for the link check: if the model still slipped on an anchor, the note stays with the brief that has the problem.
    // The writer has no web: a figure the brief names that the dossier doesn't hold is flagged here, then searched and verified (or written around) when the article is written.
    const unsupported = findUnsupportedClaims(text, dossierText(dossier, 1_000_000));
    const claimWarning = unsupported.length
      ? `> **Not in the research (${unsupported.length}):** the brief names these figures or sources but the research dossier doesn't hold them. They will be searched and verified when the article is written; any that can't be confirmed are written around.\n${unsupported.map((c) => `> - ${c}`).join("\n")}\n\n`
      : "";
    const brief = (usedFallbackData === true ? FALLBACK_BRIEF_WARNING : "") + overlapNote(blogIndex, overlaps) + briefHeadingLengthWarning(text) + briefLinkWarning(text) + claimWarning + text;

    finish(200, { ok: true, brief });
  } catch (err) {
    console.error("[seo/brief]", err);
    finish(500, { ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// ==================== Site Audit tab ====================

function quotaGuard<T>(fn: () => Promise<T>): Promise<T | { degraded: true }> {
  return fn().catch((err) => {
    if (err instanceof UbersuggestQuotaExhaustedError) return { degraded: true as const };
    throw err;
  });
}

// Both the real site_audit and site_audit_status tools return the exact same
// shape (see siteAuditCli.ts's parseSiteAuditReport) — site_audit already
// performs one status check internally and can come back done:true right
// away (a cached crawl), so "start" and "poll" share this one response
// builder rather than each inventing their own partial shape. Traffic value
// is a separate, unrelated tool — only worth fetching once the crawl is
// actually done, not on every poll tick.
async function buildSiteAuditPayload(report: SiteAuditReport) {
  if (!report.done) {
    // crawl_count/crawl_max_pages are real progress the tool already gives
    // us mid-crawl — surfacing them is what lets the frontend show an actual
    // progress bar instead of a blind "still checking" message.
    return { ok: true, done: false, crawlCount: report.crawlCount, crawlMaxPages: report.crawlMaxPages };
  }
  // Traffic value is a nice-to-have KPI, not the crawl report itself — a
  // failure here (confirmed live: this account's plan gets a 403
  // "Insufficient scope for this endpoint" on traffic_value, not a quota
  // error, so quotaGuard's UbersuggestQuotaExhaustedError-only catch let it
  // through) must never take down an otherwise-successful crawl result.
  let traffic: Awaited<ReturnType<typeof getTrafficValue>> | null;
  try {
    traffic = await getTrafficValue(await getOwnDomain());
  } catch (err) {
    console.error("[seo/site-audit] traffic_value failed, showing report without it", err);
    traffic = null;
  }
  recordSiteAuditRun();
  recordLastAuditIssues(report.issues);
  const audit = {
    healthScore: report.healthScore != null ? Math.round(report.healthScore) : null,
    errors: report.errors,
    warnings: report.warnings,
    trafficValue: traffic?.traffic_value ?? null,
    issues: report.issues.map((i) => ({
      id: i.id,
      issue: i.name,
      pageCount: i.pageCount,
      severity: i.severity,
      effort: i.effort,
      impact: i.impact,
    })),
  };
  // Every finished audit is kept (newest 30) so the screen survives a reload and shows what grew or fell. The same crawl seen again is not
  // saved twice: unchanged tells the page this run matched the last saved audit.
  const client = await getActiveClient();
  const { snapshot, saved, previous } = await auditHistory.save(client.id, audit);
  return { ok: true, done: true, lastRunAt: getLastSiteAuditRun().lastRunAt, ...savedAuditView(snapshot, previous), unchanged: !saved };
}

/** A saved audit as the page draws it: the audit itself, when it was done, and what changed since the audit before it. */
function savedAuditView(snapshot: AuditSnapshot, previous: AuditSnapshot | undefined) {
  return { ...snapshot.payload, auditId: snapshot.id, auditedAt: snapshot.at, comparison: previous ? compareAudits(previous, snapshot) : null };
}

// --- Start (or resume a cached) crawl ---
legacyJobRoute(seoRouter, "/api/seo/site-audit", { meta: (req) => ({ tool: "seo", tab: "audit", kind: "seo.audit.start", label: "Site audit crawl" }) }, async (req, res) => {
  try {
    const report = await startSiteAudit(await getOwnDomain());
    res.json(await buildSiteAuditPayload(report));
  } catch (err) {
    if (err instanceof UbersuggestQuotaExhaustedError) {
      res.json({ ok: true, done: false, quotaExhausted: true });
      return;
    }
    console.error("[seo/site-audit start]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Saved audits: the newest one (so the screen comes back after a reload with no new crawl), the list of past ones, and one by id ---
seoRouter.get("/api/seo/site-audit/latest", async (_req, res) => {
  try {
    const client = await getActiveClient();
    const snapshot = await auditHistory.latest(client.id);
    res.json({ ok: true, audit: snapshot ? { ok: true, done: true, unchanged: false, ...savedAuditView(snapshot, await auditHistory.before(client.id, snapshot.id)) } : null });
  } catch (err) {
    console.error("[seo/site-audit latest]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

seoRouter.get("/api/seo/site-audit/history", async (_req, res) => {
  try {
    res.json({ ok: true, audits: await auditHistory.list((await getActiveClient()).id) });
  } catch (err) {
    console.error("[seo/site-audit history]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

seoRouter.get("/api/seo/site-audit/history/:id", async (req, res) => {
  try {
    const client = await getActiveClient();
    const snapshot = await auditHistory.get(client.id, req.params.id);
    if (!snapshot) return void res.status(404).json({ ok: false, error: "That audit is no longer saved." });
    res.json({ ok: true, audit: { ok: true, done: true, unchanged: false, ...savedAuditView(snapshot, await auditHistory.before(client.id, snapshot.id)) } });
  } catch (err) {
    console.error("[seo/site-audit history item]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Poll a crawl in progress — no id to pass, the audited domain is fixed ---
seoRouter.get("/api/seo/site-audit/status", async (_req, res) => {
  try {
    const report = await getSiteAuditStatus(await getOwnDomain());
    res.json(await buildSiteAuditPayload(report));
  } catch (err) {
    if (err instanceof UbersuggestQuotaExhaustedError) {
      res.json({ ok: true, done: false, quotaExhausted: true });
      return;
    }
    console.error("[seo/site-audit status]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// Pulls the leading number out of a lab_metrics string ("1.4 s" -> 1.4, "206 ms" -> 206,
// "0.097" -> 0.097) — the tool always returns these as unit-suffixed strings, never numbers.
function parseMetricNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

function normalizeDeviceMetrics(device: import("../seo/siteAuditCli.js").PageSpeedDeviceReport | undefined) {
  const lab = device?.lab_metrics ?? {};
  const field = device?.field_data ?? {};
  return {
    lcp: parseMetricNumber(lab["Largest Contentful Paint"]),
    cls: parseMetricNumber(lab["Cumulative Layout Shift"]),
    fcp: parseMetricNumber(lab["First Contentful Paint"]),
    tbt: parseMetricNumber(lab["Total Blocking Time"]),
    speedIndex: parseMetricNumber(lab["Speed Index"]),
    tti: parseMetricNumber(lab["Time to Interactive"]),
    // Real-user (CrUX) verdicts, when the tool has field data for this domain — a more
    // trustworthy pass/fail than the synthetic lab run above, so preferred where present.
    lcpField: field["Largest Contentful Paint"] ?? null,
    clsField: field["Cumulative Layout Shift"] ?? null,
  };
}

// Core Web Vitals + Page Speed for the domain's homepage — separate visual blocks from
// crawl issues. The real pagespeed_audit tool has no INP field and no single 0-100 score
// (see siteAuditCli.ts) — normalizeDeviceMetrics above pulls what it does return.
seoRouter.get("/api/seo/site-audit/pagespeed", async (_req, res) => {
  try {
    const domain = await getOwnDomain();
    const outcome = await quotaGuard(() => getPageSpeedAudit(domain));
    if ("degraded" in outcome) {
      res.json({ ok: true, degraded: true, devices: null });
      return;
    }
    res.json({
      ok: true,
      degraded: false,
      devices: {
        desktop: normalizeDeviceMetrics(outcome.DESKTOP),
        mobile: normalizeDeviceMetrics(outcome.MOBILE),
      },
    });
  } catch (err) {
    console.error("[seo/site-audit pagespeed]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Lazy per-issue AI explanation, cached client-side by the frontend after first fetch ---
// The real site_audit_results tool takes a specific issue id and returns
// only that issue's affected pages — there's no bundled "every issue's
// pages" call, so the page list the explanation is grounded in is fetched
// here, server-side, rather than trusted from the client (which only ever
// had the issue's id/name/count from the summary, never its pages).
legacyJobRoute(seoRouter, "/api/seo/site-audit/issue-explain", { meta: (req) => ({ tool: "seo", tab: "audit", kind: "seo.audit.explain", label: `Explaining “${req.body?.issue ?? ""}”` }) }, async (req, res) => {
  const { issueId, issue, severity } = req.body ?? {};
  if (!issueId || typeof issueId !== "string" || !issue || typeof issue !== "string") {
    res.status(400).json({ ok: false, error: "issueId and issue are required" });
    return;
  }
  try {
    const ownDomain = await getOwnDomain();
    const activeClient = await getActiveClient();
    const [template, pagesOutcome] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "site-audit-issue-explainer.md"), "utf8"),
      quotaGuard(() => getSiteAuditIssuePages(ownDomain, issueId)),
    ]);
    const pages = "degraded" in pagesOutcome ? [] : pagesOutcome;
    const pageList = pages.length > 0 ? pages.map((p: string) => `- ${p}`).join("\n") : "(no specific pages listed)";
    const filled = fillTemplate(template, {
      client_name: activeClient.name,
      client_domain: ownDomain,
      issue_name: issue,
      severity: severity ?? "warning",
      page_count: String(pages.length),
      page_list: pageList,
    });
    const result = await runSeoAgent(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 60_000,
    });
    const value = parseJsonLoose(result.resultText) as any;
    res.json({ ok: true, explanation: { what: value?.what ?? "", why: value?.why ?? "", fix: value?.fix ?? "" } });
  } catch (err) {
    console.error("[seo/site-audit issue-explain]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Competitive standing: auto-detected competitors split into realistic peers (DA within
// ~2x of our own ~18, i.e. <=36) vs. reference sites (DA 70+, not realistic near-term
// targets) vs. the partner allowlist (whitecoatinvestor.com — never presented as something
// to beat). Manually-added competitors are appended via the POST route below.
const REALISTIC_PEER_MAX_DA = FALLBACK_OWN_AUTHORITY * 2; // ~36
const REFERENCE_SITE_MIN_DA = 70;

function classifyCompetitor(domain: string, da: number): "partner" | "realistic" | "reference" | "other" {
  if (isPartnerDomain(domain)) return "partner";
  if (da >= REFERENCE_SITE_MIN_DA) return "reference";
  if (da <= REALISTIC_PEER_MAX_DA) return "realistic";
  return "other";
}

seoRouter.get("/api/seo/site-audit/competitors", async (_req, res) => {
  try {
    const outcome = await quotaGuard(async () => getCompetitors(await getOwnDomain()));
    if ("degraded" in outcome) {
      res.json({ ok: true, degraded: true, competitors: [] });
      return;
    }
    const competitors = outcome.map((c) => {
      const domain = String(c.domain ?? "");
      const da = Number(c.domain_authority ?? 0);
      return {
        domain,
        domainAuthority: da,
        organicTraffic: c.organic_traffic ?? null,
        commonKeywords: c.common_keywords ?? null,
        gapKeywords: c.gap_keywords ?? null,
        group: classifyCompetitor(domain, da),
        isFallback: false,
      };
    });
    res.json({ ok: true, degraded: false, competitors });
  } catch (err) {
    console.error("[seo/site-audit competitors]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

const NO_TOOLS_ALLOW_WEBFETCH = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebSearch", "Task"];

// Ubersuggest's own "essentially empty" bar for a manually-added domain — below this, a
// domain_overview/domain_keywords pair is treated as unreliable rather than real, and the
// entry falls back to Claude's own qualitative research instead of thin verified numbers.
const MIN_REAL_KEYWORDS = 5;
const MIN_REAL_TRAFFIC = 100;

// --- Add a competitor manually: real data first, Claude qualitative research as fallback ---
seoRouter.post("/api/seo/site-audit/competitors", async (req, res) => {
  const { domain } = req.body ?? {};
  if (!domain || typeof domain !== "string") {
    res.status(400).json({ ok: false, error: "domain is required" });
    return;
  }
  const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  try {
    const activeClient = await getActiveClient();
    let overview: Awaited<ReturnType<typeof fetchDomainOverview>> | null = null;
    let keywords: Awaited<ReturnType<typeof getDomainKeywords>> = [];
    let realDataFailed = false;
    try {
      [overview, keywords] = await Promise.all([fetchDomainOverview(cleanDomain), getDomainKeywords(cleanDomain)]);
    } catch (err) {
      if (err instanceof UbersuggestQuotaExhaustedError) realDataFailed = true;
      else throw err;
    }

    const traffic = Number((overview as any)?.organic_traffic ?? (overview as any)?.traffic ?? 0);
    const essentiallyEmpty = !overview || (keywords.length < MIN_REAL_KEYWORDS && traffic < MIN_REAL_TRAFFIC);

    if (realDataFailed || essentiallyEmpty) {
      const result = await runSeoAgent(
        `Use WebFetch to fetch https://${cleanDomain}. Assess: what this site's content focus is, whether it looks ` +
          `like a realistic content competitor for ${activeClient.name}'s blog, and a rough ` +
          `qualitative read of its authority (small/niche, mid-size, or major/institutional). Return JSON: ` +
          `{"contentFocus": "...", "qualitativeAuthority": "small|mid|major", "note": "..."}. Nothing else.`,
        { model: "claude-sonnet-5", effort: "low", disallowedTools: NO_TOOLS_ALLOW_WEBFETCH, timeoutMs: 60_000 },
      );
      const value = parseJsonLoose(result.resultText) as any;
      res.json({
        ok: true,
        competitor: {
          domain: cleanDomain,
          domainAuthority: null,
          organicTraffic: null,
          commonKeywords: null,
          gapKeywords: null,
          group: isPartnerDomain(cleanDomain) ? "partner" : "unverified",
          isFallback: true,
          fallbackNote: "Claude's own research, not verified Ubersuggest data",
          contentFocus: value?.contentFocus ?? "",
          qualitativeAuthority: value?.qualitativeAuthority ?? "",
        },
      });
      return;
    }

    const da = Number((overview as any)?.domainAuthority ?? 0);
    res.json({
      ok: true,
      competitor: {
        domain: cleanDomain,
        domainAuthority: da,
        organicTraffic: traffic || null,
        commonKeywords: keywords.length,
        gapKeywords: null,
        group: classifyCompetitor(cleanDomain, da),
        isFallback: false,
      },
    });
  } catch (err) {
    console.error("[seo/site-audit competitors add]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Competitor audit: Claude actually reads both sites (WebFetch/WebSearch) and compares
// content quality, topical authority, and AEO signals — replaces the old Ubersuggest-only
// keyword/backlink gap list, which only ever showed raw numbers with no real judgment.
// Ubersuggest's own numbers (DA/traffic/keyword count), when known from the competitors
// list already loaded client-side, are passed in as grounding context rather than
// re-fetched here — this route makes no extra Ubersuggest calls itself.
legacyJobRoute(seoRouter, "/api/seo/site-audit/competitor-analysis", { meta: (req) => ({ tool: "seo", tab: "audit", kind: "seo.audit.competitor", label: `Competitor analysis for ${req.body?.domain ?? ""}` }) }, async (req, res) => {
  const { domain, competitorStats, ourHealthScore, ourIssues } = req.body ?? {};
  if (!domain || typeof domain !== "string") {
    res.status(400).json({ ok: false, error: "domain is required" });
    return;
  }
  try {
    const [template, activeClient, ownDomain] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "competitor-audit.md"), "utf8"),
      getActiveClient(),
      getOwnDomain(),
    ]);
    const issuesBlock = Array.isArray(ourIssues) && ourIssues.length > 0
      ? ourIssues.slice(0, 10).map((i: any) => `- ${i.issue} (${i.severity}, ${i.pageCount} pages)`).join("\n")
      : "No notable technical issues from the last crawl.";
    const statsBlock = competitorStats
      ? `Domain authority ${competitorStats.domainAuthority ?? "unknown"}, organic traffic ${competitorStats.organicTraffic ?? "unknown"}, common keywords with us ${competitorStats.commonKeywords ?? "unknown"} (from Ubersuggest, for context only — verify with what you actually read).`
      : "No Ubersuggest data available for this competitor.";

    const filled = fillTemplate(template, {
      client_name: activeClient.name,
      client_domain: ownDomain,
      our_health_score: ourHealthScore != null ? String(ourHealthScore) : "unknown",
      our_issues: issuesBlock,
      competitor_domain: domain,
      competitor_stats: statsBlock,
    });
    const result = await runSeoAgent(filled, {
      model: "claude-sonnet-5",
      effort: "medium",
      disallowedTools: NO_TOOLS_ALLOW_WEBFETCH,
      timeoutMs: 180_000,
    });
    const value = parseJsonLoose(result.resultText) as any;
    // parseJsonLoose falls back to returning the raw response text when it can't find valid
    // JSON — that happens when the model responds with prose (e.g. "I couldn't fetch that
    // site") instead of the required schema. Silently rendering that as a "successful" empty
    // analysis (every field blank, every list "None found") is worse than surfacing the
    // failure, so a non-object parse result is treated as an error, not a result.
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(
        `Claude didn't return a usable analysis for ${domain} — it responded with: ${String(result.resultText).slice(0, 300)}`,
      );
    }
    const analysis = {
      crawlable: value.crawlable !== false,
      summary: value.summary ?? "",
      topicalAuthority: value.topicalAuthority ?? "",
      aeo: value.aeo ?? "",
      strengths: Array.isArray(value.strengths) ? value.strengths : [],
      weaknesses: Array.isArray(value.weaknesses) ? value.weaknesses : [],
      gaps: Array.isArray(value.gaps) ? value.gaps : [],
      keywordFocus: Array.isArray(value.keywordFocus) ? value.keywordFocus : [],
      alternatives: Array.isArray(value.alternatives) ? value.alternatives.filter((a: unknown) => typeof a === "string") : [],
    };
    const isEmpty =
      !analysis.summary && analysis.strengths.length === 0 && analysis.weaknesses.length === 0 && analysis.gaps.length === 0;
    if (isEmpty) {
      throw new Error(`Claude returned an empty analysis for ${domain} — likely couldn't access one of the sites. Try again.`);
    }
    res.json({ ok: true, analysis });
  } catch (err) {
    console.error("[seo/site-audit competitor-analysis]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
