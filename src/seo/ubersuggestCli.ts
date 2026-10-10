import { callMcpToolOnce } from "../mcp/mcpCli.js";
import { cachedUbersuggestCall } from "./ubersuggestCache.js";
import { activateKeywordFallback } from "./keywordFallbackState.js";
import { getActiveClient } from "../clients/clientStore.js";
import {
  MOCK_MODE,
  FIXTURE_MATCH_KEYWORDS,
  FIXTURE_KEYWORD_OVERVIEW,
  FIXTURE_DOMAIN_OVERVIEW,
  FIXTURE_SERP_ENTRIES,
  FIXTURE_PAGE_OVERVIEW,
  FIXTURE_INDUSTRY_PROMPTS,
} from "./fixtures.js";

// The headless `claude` CLI resolves this account's Ubersuggest/NP Digital
// SEO connector under whatever slug the local CLI install assigned it (see
// KIT_TOOL_PREFIX in src/kit/kitCli.ts for the same situation with Kit).
// Confirmed via `claude mcp list` + a ToolSearch probe — override via env if
// it ever changes on this machine.
export const UBERSUGGEST_TOOL_PREFIX = process.env.UBERSUGGEST_TOOL_PREFIX || "mcp__claude_ai_ubersuggest_2__";

const FALLBACK_DOMAIN = "example.com";

/** The active client's name and bare-hostname domain, for calls (like industry_prompts) that need a brand/domain pair. */
async function getActiveBrand(): Promise<{ name: string; domain: string }> {
  const client = await getActiveClient();
  const domain = client.website
    ? client.website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")
    : FALLBACK_DOMAIN;
  return { name: client.name, domain };
}

/**
 * Told directly to select the exact tool name via ToolSearch rather than
 * fuzzy-searching for it — a small model asked to just "find the X tool"
 * has been observed wandering into an unrelated same-named tool on a
 * different connector (e.g. a Kit tool sharing a word with the Ubersuggest
 * one) before ever making the real call.
 */
function directCallInstruction(toolName: string, action: string): string {
  return (
    `Call ToolSearch with query "select:${toolName}" to load that exact tool, then call it: ${action} ` +
    `Make no other tool calls — just that one ToolSearch and that one tool call, then stop, no summary needed.`
  );
}

/**
 * Thrown when the account's daily Ubersuggest report quota (100/day — a
 * real, separate cap confirmed live via "HTTP 403 ... You have reached the
 * daily reports limit: 100") is exhausted. Shared across every
 * report-based tool (match_keywords, keyword_overview, domain_overview,
 * serp_analysis, page_overview, industry_prompts all draw from it) — it is
 * NOT the same counter as monthly_keyword_metrics_updates, which genuinely
 * doesn't move for these calls. Callers doing many calls in a loop must
 * catch this specifically and stop immediately rather than treating it
 * like any other single-item failure — every further call fails the same
 * way for the rest of the day.
 */
export class UbersuggestQuotaExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UbersuggestQuotaExhaustedError";
  }
}

function isQuotaExhausted(err: unknown): boolean {
  return err instanceof Error && /daily reports limit/i.test(err.message);
}

/** Wraps a quota-exhaustion error into UbersuggestQuotaExhaustedError and flips keyword research into fallback mode; rethrows anything else unchanged. */
function handleQuotaOrRethrow(err: unknown): never {
  if (isQuotaExhausted(err)) {
    activateKeywordFallback();
    throw new UbersuggestQuotaExhaustedError(
      "Ubersuggest's daily report quota (100/day) is exhausted for today. It resets tomorrow.",
    );
  }
  throw err;
}

export type MatchKeywordResult = { keyword: string; volume: number; pd: number | null };

/**
 * Real keyword discovery from Ubersuggest, given multiple seeds in one
 * call (the tool accepts an array — no need for sequential broaden-and-
 * retry round trips). Returns both the seeds' own matched metrics and
 * their expansion suggestions, combined and de-duplicated by keyword
 * text. The volume here is rough discovery-time context only, not
 * authoritative — callers should re-verify anything they keep via
 * fetchKeywordOverview before treating its volume as real.
 *
 * Checked against the disk cache first (keyed on the exact seeds), then
 * mock fixtures if UBERSUGGEST_MOCK=1, before ever hitting the live API.
 * Throws UbersuggestQuotaExhaustedError when the daily reports quota is
 * spent — this draws from the same cap as fetchKeywordOverview.
 */
// The live tool rejects anything outside 1-3 seed keywords per call
// ("Provide 1 to 3 seed keywords") — confirmed live via a 400 on a 6-seed
// call. Callers (the domain-scoped seed generator can return up to 10 per
// round) are chunked here into groups of this size and called sequentially,
// each spending its own unit of the shared daily reports quota.
const MATCH_KEYWORDS_CHUNK_SIZE = 3;

export async function fetchMatchKeywords(seeds: string[]): Promise<MatchKeywordResult[]> {
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}match_keywords`;

  type MatchKeywordsResponse = {
    suggestions?: Array<{ keyword?: string; volume?: number; pd?: number | null }>;
    searched_keywords?: Array<{ keyword?: string; volume?: number; pd?: number | null }>;
  };

  let raw: Array<{ keyword?: string; volume?: number; pd?: number | null }> = [];
  if (MOCK_MODE) {
    const parsed: MatchKeywordsResponse = FIXTURE_MATCH_KEYWORDS;
    raw = [...(parsed.searched_keywords ?? []), ...(parsed.suggestions ?? [])];
  } else {
    for (let i = 0; i < seeds.length; i += MATCH_KEYWORDS_CHUNK_SIZE) {
      const chunk = seeds.slice(i, i + MATCH_KEYWORDS_CHUNK_SIZE);
      let parsed: MatchKeywordsResponse;
      try {
        parsed = await cachedUbersuggestCall(toolName, { seeds: chunk }, () => {
          const seedsList = chunk.map((s) => `"${s}"`).join(", ");
          return callMcpToolOnce(toolName, directCallInstruction(toolName, `pass keywords: [${seedsList}], limit: 50.`), 60_000);
        });
      } catch (err) {
        handleQuotaOrRethrow(err);
      }
      raw.push(...(parsed.searched_keywords ?? []), ...(parsed.suggestions ?? []));
    }
  }

  const seen = new Set<string>();
  const out: MatchKeywordResult[] = [];
  for (const item of raw) {
    const keyword = String(item?.keyword ?? "").trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ keyword, volume: Number(item?.volume ?? 0), pd: typeof item?.pd === "number" ? item.pd : null });
  }
  return out;
}

/**
 * Forces a recompute of real search difficulty for one keyword via a
 * dedicated async report. Consumes 1 of the account's monthly
 * keyword-metrics-update quota (250/month) — confirmed by checking
 * monthly_keyword_metrics_updates_used before/after a call, this quota
 * genuinely gets spent here.
 *
 * NOT used by the keyword-research flow (see fetchKeywordOverview below,
 * which returns the same seo_difficulty for free). Reserved for a future
 * case that specifically needs a forced recompute rather than a fresh
 * read of Ubersuggest's already-current number.
 */
export async function fetchKeywordDifficulty(keyword: string): Promise<number | null> {
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}keyword_metrics`;
  try {
    const parsed = await cachedUbersuggestCall(
      toolName,
      { keyword, metric: "search_difficulty" },
      () =>
        callMcpToolOnce<{ keywords?: Array<{ sd?: number | null; status?: string }> }>(
          toolName,
          directCallInstruction(
            toolName,
            `pass keyword "${keyword}", language "en", and metric "search_difficulty". This runs an async report and ` +
              `may take up to 30 seconds — wait for it to complete before returning.`,
          ),
          45_000,
        ),
      30 * 24 * 60 * 60 * 1000, // a forced recompute is deliberately fresher-intent than the default 1-week TTL, but still worth 30 days of reuse
    );
    const row = parsed.keywords?.[0];
    return row && typeof row.sd === "number" ? row.sd : null;
  } catch (err) {
    console.error("[ubersuggest] fetchKeywordDifficulty failed", err);
    return null;
  }
}

export type KeywordOverview = {
  keyword?: string;
  search_volume?: number;
  cpc?: number;
  seo_difficulty?: number | null;
  paid_difficulty?: number | null;
  [key: string]: unknown;
};

/**
 * Real search_volume, cpc, seo_difficulty, and paid_difficulty for one
 * keyword, freshly read (not recomputed). This is the keyword-research
 * flow's single source of truth for both volume and difficulty: after
 * fetchMatchKeywords discovers real candidates and Claude filters them
 * for relevance, this verifies each survivor and provides its authoritative
 * numbers before it's ever shown — never mix a volume/difficulty pair
 * from two different calls for the same keyword.
 *
 * Checked against the disk cache first (keyed on the exact keyword), then
 * mock fixtures if UBERSUGGEST_MOCK=1, before ever hitting the live API.
 * Throws UbersuggestQuotaExhaustedError when the daily reports quota is
 * spent; any other failure (a single bad keyword, a transient error)
 * returns null so a caller checking many candidates can just skip it and
 * keep going.
 */
export async function fetchKeywordOverview(keyword: string): Promise<KeywordOverview | null> {
  if (MOCK_MODE) return FIXTURE_KEYWORD_OVERVIEW;

  const toolName = `${UBERSUGGEST_TOOL_PREFIX}keyword_overview`;
  try {
    return await cachedUbersuggestCall(toolName, { keyword }, () =>
      callMcpToolOnce<KeywordOverview>(
        toolName,
        directCallInstruction(toolName, `pass keyword "${keyword}", language "en", and locId ${US_LOC_ID}.`),
        45_000,
      ),
    );
  } catch (err) {
    if (isQuotaExhausted(err)) {
      activateKeywordFallback();
      throw new UbersuggestQuotaExhaustedError(
        "Ubersuggest's daily report quota (100/day) is exhausted for today. It resets tomorrow.",
      );
    }
    console.error("[ubersuggest] fetchKeywordOverview failed", err);
    return null;
  }
}

export type IndustryPrompt = { prompt: string };

const US_LOC_ID = 2840;

/**
 * Spends 1 of the account's monthly brand_operations credits — call only
 * once per selected title. Cached (and mock-fixture-backed) like the
 * rest, so a repeat topic within the TTL costs nothing further.
 *
 * `domainContext` (a one-sentence disambiguation of the article's actual
 * retirement-planning subject, from generateDomainScopedSeeds) is folded
 * into the subject text sent to the tool — without it, a bare topic like
 * "risk based guardrails" generates AEO questions for whatever unrelated
 * industry shares that wording (e.g. enterprise cybersecurity compliance)
 * instead of retirement planning.
 */
// The live tool rejects a subject over 255 characters ("Ensure industry
// value has at most 255 characters") — confirmed live via a 400 once a
// full-sentence domainContext was appended to the bare subject.
const INDUSTRY_PROMPTS_SUBJECT_MAX = 255;

export async function fetchIndustryPrompts(subject: string, domainContext?: string): Promise<IndustryPrompt[]> {
  if (MOCK_MODE) return FIXTURE_INDUSTRY_PROMPTS.map((p) => ({ prompt: p }));

  const toolName = `${UBERSUGGEST_TOOL_PREFIX}industry_prompts`;
  const scopedSubject = (domainContext ? `${subject} (${domainContext})` : subject).slice(0, INDUSTRY_PROMPTS_SUBJECT_MAX);
  const { name: brandName, domain } = await getActiveBrand();
  const parsed = await cachedUbersuggestCall(toolName, { subject: scopedSubject }, () =>
    callMcpToolOnce<{ topics?: Array<{ prompts?: string[] }> }>(
      toolName,
      directCallInstruction(
        toolName,
        `pass brand_name "${brandName}", domain "${domain}", and topics as a single-entry array tracking the ` +
          `subject "${scopedSubject}" with language "en" and loc_id ${US_LOC_ID}.`,
      ),
      60_000,
    ),
  );
  const prompts = (parsed.topics ?? []).flatMap((t) => t.prompts ?? []);
  return prompts.map((p) => ({ prompt: p }));
}

export type SerpResult = {
  domain?: string;
  url?: string;
  title?: string;
  position?: number;
  type?: string;
  domainAuthority?: number;
  [key: string]: unknown;
};

/** Returns only the real organic results (drops ai_overview/people_also_ask placeholder entries with no domain). */
export async function fetchSerpAnalysis(keyword: string): Promise<SerpResult[]> {
  const rawEntries: SerpResult[] = MOCK_MODE
    ? (FIXTURE_SERP_ENTRIES as SerpResult[])
    : await (async () => {
        const toolName = `${UBERSUGGEST_TOOL_PREFIX}serp_analysis`;
        const parsed = await cachedUbersuggestCall(toolName, { keyword }, () =>
          callMcpToolOnce<{ serpEntries?: SerpResult[] }>(
            toolName,
            directCallInstruction(toolName, `pass the keyword "${keyword}".`),
            60_000,
          ),
        );
        return parsed.serpEntries ?? [];
      })();
  return rawEntries.filter((e) => e.type === "organic" && e.domain && e.domain !== "NODOMAIN");
}

export type DomainOverview = {
  domain?: string;
  domainAuthority?: number;
  [key: string]: unknown;
};

export async function fetchDomainOverview(domain: string): Promise<DomainOverview> {
  if (MOCK_MODE) return FIXTURE_DOMAIN_OVERVIEW;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}domain_overview`;
  return cachedUbersuggestCall(toolName, { domain }, () =>
    callMcpToolOnce<DomainOverview>(toolName, directCallInstruction(toolName, `pass the domain "${domain}".`), 60_000),
  );
}

export type PageOverview = {
  page?: string;
  pageAuthority?: number;
  organic?: number;
  traffic?: number;
  [key: string]: unknown;
};

export async function fetchPageOverview(url: string): Promise<PageOverview> {
  if (MOCK_MODE) return FIXTURE_PAGE_OVERVIEW;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}page_overview`;
  return cachedUbersuggestCall(toolName, { url }, () =>
    callMcpToolOnce<PageOverview>(toolName, directCallInstruction(toolName, `pass the page "${url}".`), 60_000),
  );
}
