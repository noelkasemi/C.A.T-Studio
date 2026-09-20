import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import {
  fetchMatchKeywords,
  fetchKeywordOverview,
  fetchIndustryPrompts,
  fetchSerpAnalysis,
  fetchDomainOverview,
  fetchPageOverview,
  UbersuggestQuotaExhaustedError,
  type MatchKeywordResult,
} from "../seo/ubersuggestCli.js";
import { isKeywordFallbackActive } from "../seo/keywordFallbackState.js";

export const seoRouter = Router();

const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
const OWN_DOMAIN = "thriveretire.com";
const FALLBACK_OWN_AUTHORITY = 18;

// --- Section 1/2: title suggestions — pure Claude synthesis, no Ubersuggest dependency ---
seoRouter.post("/api/seo/titles", async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }
  try {
    const template = await readFile(path.join(PROMPTS_DIR, "seo-titles.md"), "utf8");
    const filled = fillTemplate(template, { topic });
    const result = await runAgentCli(filled, {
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
};

const VOLUME_TIERS = ["Very High", "High", "Moderate", "Low", "Very Low"];
const DIFFICULTY_TIERS = ["Very Easy", "Easy", "Moderate", "Hard", "Very Hard"];

function realEntry(keyword: string, volume: number, difficulty: number | null): KeywordEntry {
  return { keyword, isFallback: false, volume, difficulty, volumeTier: null, difficultyTier: null };
}

function fallbackEntry(row: { keyword: string; volumeTier: string; difficultyTier: string }): KeywordEntry {
  return { keyword: row.keyword, isFallback: true, volume: null, difficulty: null, volumeTier: row.volumeTier, difficultyTier: row.difficultyTier };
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
  existingKeywords?: string[],
): Promise<{ primaryCandidate: string | null; rows: Array<{ keyword: string; volumeTier: string; difficultyTier: string }> }> {
  const template = await readFile(path.join(PROMPTS_DIR, "seo-keyword-fallback.md"), "utf8");
  const keywordsInstruction =
    existingKeywords && existingKeywords.length > 0
      ? `Assign tiers to exactly these keywords — do not add, remove, merge, or reword any:\n${existingKeywords.map((k) => `- ${k}`).join("\n")}`
      : `Propose 20 realistic, distinct keyword phrases a reader researching this exact article would plausibly search — the same relevance judgment used for real-data filtering: every phrase must be unambiguously about this topic's actual subject, covering a spread of intent (definitional, comparison, calculation/how-to, decision-stage, advisor/brand-comparison). Then assign tiers to each one you propose.`;
  const filled = fillTemplate(template, { topic, keywords_instruction: keywordsInstruction });
  const result = await runAgentCli(filled, {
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
  const { primaryCandidate, rows } = await runFallbackKeywordEstimate(topic);
  const entries = rows.map(fallbackEntry);
  const primary = entries.find((e) => e.keyword.toLowerCase() === (primaryCandidate ?? "").toLowerCase()) ?? entries[0] ?? null;
  const pool = primary ? entries.filter((e) => e.keyword.toLowerCase() !== primary.keyword.toLowerCase()) : entries;
  return { primary, pool };
}

const KEYWORD_VERIFY_CONCURRENCY = 8; // parallel keyword_overview calls per batch

const STOPWORDS = new Set(["with", "for", "and", "the", "of", "a", "an", "in", "on", "to", "your", "how", "what"]);

function coreWords(topic: string): string[] {
  return topic
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w));
}

/** The exact topic, a 2-3 word core extraction, and a single-word core term — deduplicated. */
function buildSeeds(topic: string): string[] {
  const words = coreWords(topic);
  const seeds = new Set<string>([topic]);
  if (words.length >= 2) seeds.add(words.slice(-3).join(" "));
  if (words.length >= 1) seeds.add(words[words.length - 1]);
  return [...seeds];
}

// --- Section 3: keyword research — Ubersuggest discovers, Claude filters for relevance,
// Ubersuggest verifies. Discovery comes from one match_keywords call across 2-3 real
// seeds (the exact topic, its 2-3 word core, and its single-word core) rather than a
// Claude-guessed candidate list — real search data from the start instead of guesses
// that then need verifying. Claude does a single relevance pass (no generate-and-check
// loop) since match_keywords' broadened seeds can surface topically unrelated results.
// Verification against keyword_overview then runs in parallel batches, not sequentially,
// since none of the calls depend on each other.
//
// Whenever the daily reports quota is hit — at discovery, mid-verification, or because
// a prior request already tripped it this session — the flow falls back to Claude's own
// qualitative tier estimates instead of returning an empty or partial result. Every
// fallback entry is explicitly flagged (isFallback: true) so the frontend can render it
// unmistakably differently and gate the article brief on it. The response is kept alive
// with a heartbeat the same way analyze.ts does for its own long-running requests.
seoRouter.post("/api/seo/keywords", async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }

  res.setHeader("Content-Type", "application/json");
  let headersLocked = false;
  const heartbeat = setInterval(() => {
    headersLocked = true;
    res.write(" ");
  }, 15_000);
  const finish = (status: number, body: unknown) => {
    clearInterval(heartbeat);
    if (headersLocked) {
      res.end(JSON.stringify(body));
    } else {
      res.status(status).json(body);
    }
  };

  try {
    // Already known to be exhausted this session — skip straight to
    // qualitative estimates rather than re-discovering the same 403.
    if (isKeywordFallbackActive()) {
      const { primary, pool } = await buildFullFallbackResponse(topic);
      finish(200, { ok: true, primary, pool, fallbackActive: true });
      return;
    }

    // Step 1: discover real candidates — one match_keywords call, multiple seeds.
    const seeds = buildSeeds(topic);
    let rawCandidates: MatchKeywordResult[];
    try {
      rawCandidates = await fetchMatchKeywords(seeds);
    } catch (err) {
      if (err instanceof UbersuggestQuotaExhaustedError) {
        const { primary, pool } = await buildFullFallbackResponse(topic);
        finish(200, { ok: true, primary, pool, fallbackActive: true });
        return;
      }
      throw err;
    }

    // Step 2: single-pass Claude relevance filter over the real candidate list.
    let survivors: MatchKeywordResult[] = [];
    if (rawCandidates.length > 0) {
      const filterTemplate = await readFile(path.join(PROMPTS_DIR, "seo-keyword-filter.md"), "utf8");
      const candidatesBlock = rawCandidates.map((c) => `- ${c.keyword} (raw volume: ${c.volume})`).join("\n");
      const filled = fillTemplate(filterTemplate, { topic, candidates: candidatesBlock });
      const filterResult = await runAgentCli(filled, {
        model: "claude-sonnet-5",
        effort: "low",
        disallowedTools: NO_TOOLS,
        timeoutMs: 60_000,
      });
      const filterValue = parseJsonLoose(filterResult.resultText) as any;
      const keptNames = new Set(
        (Array.isArray(filterValue?.keywords) ? filterValue.keywords : []).map((k: string) => String(k).trim().toLowerCase()),
      );
      survivors = rawCandidates.filter((c) => keptNames.has(c.keyword.toLowerCase()));
    }

    // Step 3: authoritative volume + difficulty via keyword_overview, fired in
    // parallel batches. If the quota dies partway through, the keywords that
    // never got verified aren't dropped — they carry real, already-filtered
    // relevance, so they're estimated qualitatively instead of discarded.
    const verified: KeywordEntry[] = [];
    const unverified: string[] = [];
    let quotaHit = false;
    for (let i = 0; i < survivors.length; i += KEYWORD_VERIFY_CONCURRENCY) {
      const batch = survivors.slice(i, i + KEYWORD_VERIFY_CONCURRENCY);
      if (quotaHit) {
        unverified.push(...batch.map((c) => c.keyword));
        continue;
      }
      const results = await Promise.all(
        batch.map(async (candidate): Promise<{ status: "verified" | "dropped" | "quota"; keyword: string; volume?: number; difficulty?: number | null }> => {
          try {
            const overview = await fetchKeywordOverview(candidate.keyword);
            if (overview && typeof overview.search_volume === "number" && overview.search_volume > 0) {
              return { status: "verified", keyword: candidate.keyword, volume: overview.search_volume, difficulty: overview.seo_difficulty ?? null };
            }
            return { status: "dropped", keyword: candidate.keyword };
          } catch (err) {
            if (err instanceof UbersuggestQuotaExhaustedError) return { status: "quota", keyword: candidate.keyword };
            console.error("[seo/keywords] keyword_overview failed for", candidate.keyword, err);
            return { status: "dropped", keyword: candidate.keyword };
          }
        }),
      );
      for (const result of results) {
        if (result.status === "verified") verified.push(realEntry(result.keyword, result.volume!, result.difficulty ?? null));
        else if (result.status === "quota") {
          quotaHit = true;
          unverified.push(result.keyword);
        }
      }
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
      const needsPrimaryEstimate = !primary;
      const toEstimate = needsPrimaryEstimate ? [topic, ...unverified] : unverified;
      if (toEstimate.length > 0) {
        const { primaryCandidate, rows } = await runFallbackKeywordEstimate(topic, toEstimate);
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
    const pool = [...verified, ...fallbackPool].filter((k) => !primary || k.keyword.toLowerCase() !== primary!.keyword.toLowerCase());
    const fallbackActive = Boolean(primary?.isFallback) || pool.some((k) => k.isFallback);

    finish(200, { ok: true, primary, pool, fallbackActive });
  } catch (err) {
    console.error("[seo/keywords]", err);
    finish(500, { ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

// --- Section 4: AEO prompts (spends 1 of 100 monthly brand_operations credits) ---
seoRouter.post("/api/seo/prompts", async (req, res) => {
  const { topic } = req.body ?? {};
  if (!topic || typeof topic !== "string") {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }
  try {
    const prompts = await fetchIndustryPrompts(topic);
    const tagged = prompts.map((p) => {
      const text = p.prompt;
      const brandMention = /thrive/i.test(text);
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

// --- Section 5: competitor snapshot ---
seoRouter.post("/api/seo/competitors", async (req, res) => {
  const { keyword } = req.body ?? {};
  if (!keyword || typeof keyword !== "string") {
    res.status(400).json({ ok: false, error: "keyword is required" });
    return;
  }
  try {
    const [template, serpResults, domainOverview] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "competitor-gap-analysis.md"), "utf8"),
      fetchSerpAnalysis(keyword),
      fetchDomainOverview(OWN_DOMAIN),
    ]);

    const top10 = serpResults.slice(0, 10);
    const ownAuthority = Number(domainOverview.domainAuthority ?? FALLBACK_OWN_AUTHORITY);
    const authorities = top10.map((r) => Number(r.domainAuthority ?? 0)).filter((n) => n > 0);
    const sortedAuth = [...authorities].sort((a, b) => a - b);
    const medianAuthority =
      sortedAuth.length === 0
        ? 0
        : sortedAuth.length % 2 === 1
          ? sortedAuth[(sortedAuth.length - 1) / 2]
          : (sortedAuth[sortedAuth.length / 2 - 1] + sortedAuth[sortedAuth.length / 2]) / 2;

    // Realistic peer: authority within reach of our own (not one of the
    // major institutional/reference domains) and actually ranking.
    const peerCandidates = top10
      .filter((r) => {
        const auth = Number(r.domainAuthority ?? 999);
        return auth > 0 && auth <= ownAuthority + 25 && auth <= 65;
      })
      .sort((a, b) => Number(a.domainAuthority ?? 0) - Number(b.domainAuthority ?? 0));

    const peer = peerCandidates[0] ?? null;
    let pageOverview: unknown = null;
    let peerContext = "No realistic peer competitor found in the top 10 — no page-level comparison run.";

    if (peer?.url) {
      try {
        pageOverview = await fetchPageOverview(peer.url);
        peerContext = `REALISTIC PEER COMPETITOR: ${peer.domain ?? peer.url} (position ${peer.position ?? "?"}, authority ${
          peer.domainAuthority ?? "?"
        })\nTheir top-ranking page: ${JSON.stringify(pageOverview)}`;
      } catch (err) {
        console.error("[seo/competitors] page_overview failed", err);
        peerContext = `A realistic peer competitor was found (${peer.domain ?? peer.url}) but their page content could not be fetched.`;
      }
    }

    const serpBlock = top10
      .map((r) => `- ${r.domain ?? r.url} — position ${r.position ?? "?"}, authority ${r.domainAuthority ?? "?"}`)
      .join("\n");

    const filled = fillTemplate(template, {
      keyword,
      own_authority: String(ownAuthority),
      serp_results: serpBlock || "No SERP results returned.",
      median_authority: String(medianAuthority),
      peer_context: peerContext,
    });

    const result = await runAgentCli(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 60_000,
    });
    const analysis = parseJsonLoose(result.resultText);

    res.json({
      ok: true,
      ownAuthority,
      medianAuthority,
      top10: top10.map((r) => ({
        domain: r.domain ?? r.url,
        position: r.position,
        authority: r.domainAuthority,
      })),
      peer: peer ? { domain: peer.domain ?? peer.url, url: peer.url, position: peer.position, authority: peer.domainAuthority } : null,
      pageOverview,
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

// --- Section 6: article brief — pure synthesis, no new API calls ---
seoRouter.post("/api/seo/brief", async (req, res) => {
  const { title, primaryKeyword, keywordPool, aeoPrompts, competitorAnalysis, usedFallbackData } = req.body ?? {};
  if (!title || typeof title !== "string") {
    res.status(400).json({ ok: false, error: "title is required" });
    return;
  }
  try {
    const template = await readFile(path.join(PROMPTS_DIR, "article-brief.md"), "utf8");

    const keywordPoolBlock = Array.isArray(keywordPool) ? keywordPool.map((k: any) => `- ${formatKeywordForBrief(k)}`).join("\n") : "";
    const primaryKeywordBlock = primaryKeyword ? formatKeywordForBrief(primaryKeyword) : "";
    const aeoPromptsBlock = Array.isArray(aeoPrompts) ? aeoPrompts.map((p: string) => `- ${p}`).join("\n") : "";

    const filled = fillTemplate(template, {
      selected_title: title,
      keyword_pool: keywordPoolBlock || "No supporting keywords gathered.",
      primary_keyword: primaryKeywordBlock || "None pinned.",
      aeo_prompts: aeoPromptsBlock || "No AEO prompts gathered.",
      competitor_analysis: competitorAnalysis ?? "No competitor data gathered.",
    });

    const result = await runAgentCli(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 90_000,
    });

    // The warning has to survive in the saved document itself, not just
    // gate the button that generated it — a brief is read later, out of
    // the context of this session, so it's prepended into the returned
    // text rather than only shown as a UI-side notice.
    const brief = usedFallbackData === true ? FALLBACK_BRIEF_WARNING + result.resultText : result.resultText;

    res.json({ ok: true, brief });
  } catch (err) {
    console.error("[seo/brief]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
