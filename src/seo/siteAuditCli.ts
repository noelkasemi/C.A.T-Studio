// Site Audit tab's Ubersuggest wrappers — same connector, cache, mock-mode,
// and quota-error conventions as ubersuggestCli.ts (kept as a sibling file
// rather than folded in, since this is a distinct, large feature surface).
import { callMcpToolOnce } from "../mcp/mcpCli.js";
import { cachedUbersuggestCall } from "./ubersuggestCache.js";
import { UBERSUGGEST_TOOL_PREFIX, UbersuggestQuotaExhaustedError } from "./ubersuggestCli.js";
import { activateKeywordFallback } from "./keywordFallbackState.js";
import { MOCK_MODE } from "./fixtures.js";

function directCallInstruction(toolName: string, action: string): string {
  return (
    `Call ToolSearch with query "select:${toolName}" to load that exact tool, then call it: ${action} ` +
    `Make no other tool calls — just that one ToolSearch and that one tool call, then stop, no summary needed.`
  );
}

function isQuotaExhausted(err: unknown): boolean {
  return err instanceof Error && /daily reports limit/i.test(err.message);
}

/** Same conversion as ubersuggestCli.ts's handleQuotaOrRethrow — every report-based tool here shares the one account-wide daily cap. */
function handleQuotaOrRethrow(err: unknown): never {
  if (isQuotaExhausted(err)) {
    activateKeywordFallback();
    throw new UbersuggestQuotaExhaustedError(
      "Ubersuggest's daily report quota (100/day) is exhausted for today. It resets tomorrow.",
    );
  }
  throw err;
}

// The real site_audit/site_audit_status tools have no report_id at all —
// confirmed against the live tool schemas, which was the root cause of an
// earlier "did not return a report_id" bug. Both are keyed by domain (+
// optional path/crawlMaxPages) instead. site_audit itself already performs
// one status check internally, so a caller doesn't need a separate "start"
// vs "poll" request shape — just call the same parser on whichever returned.
//
// The ENTIRE payload is wrapped one level deeper than the tool's own written
// description implies — every real field lives under a top-level `result`
// key (`{"result": {"done": ..., "report": {...}}}`), not at the top level.
// This was a second, silent bug on top of the report_id one: parsing
// `raw.done`/`raw.report` directly against that wrapped shape meant `done`
// read as `undefined` (falsy) forever, so the UI kept polling and reporting
// "still crawling" even after a real crawl had already finished — verified
// by calling the exact same code path directly and inspecting the raw JSON.
//
// Within `report.issues_per_category`, each category (`errors`/`warnings`/
// `recommendations`) is `{ count, issues: [...] }` — an object, not a bare
// array — where `count` is the summed instance count across that category's
// issues (not a raw() JS array length). Each issue row itself carries a
// real `id`, `count`, `difficulty` ("easy"/"moderate"/"hard" — genuine
// per-issue effort data, no heuristic needed after all), `seo_impact`
// ("high"/"medium"/"low"), and `level` ("page"/"domain"), but no separate
// human-readable name — humanizeIssueId below is the primary path for
// display text, not a rare fallback.
export type SiteAuditIssueSeverity = "error" | "warning" | "recommendation";
export type SiteAuditIssueEffort = "easy" | "moderate" | "hard";

export type SiteAuditIssueSummary = {
  id: string;
  name: string;
  severity: SiteAuditIssueSeverity;
  pageCount: number;
  effort: SiteAuditIssueEffort | null;
  impact: "high" | "medium" | "low" | null;
};

export type SiteAuditReport = {
  done: boolean;
  healthScore: number | null;
  errors: number | null;
  warnings: number | null;
  issues: SiteAuditIssueSummary[];
  crawlCount: number | null;
  crawlMaxPages: number | null;
};

/** "absent_h1_tags" -> "Absent H1 Tags" — every real issue row is id-only, no separate human label. */
function humanizeIssueId(id: string): string {
  return id
    .replace(/^seo_/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const VALID_EFFORT = new Set(["easy", "moderate", "hard"]);
const VALID_IMPACT = new Set(["high", "medium", "low"]);

function extractIssueRows(raw: unknown, severity: SiteAuditIssueSeverity): SiteAuditIssueSummary[] {
  // { count, issues: [...] } — not a bare array itself.
  const rows = Array.isArray((raw as any)?.issues) ? (raw as any).issues : [];
  return rows
    .map((r: any) => {
      const id = String(r?.id ?? "").trim();
      if (!id) return null;
      const count = Number(r?.count ?? 0);
      if (count <= 0) return null; // a checked-for issue with zero affected pages isn't a real finding to list
      const effort = typeof r?.difficulty === "string" && VALID_EFFORT.has(r.difficulty) ? (r.difficulty as SiteAuditIssueEffort) : null;
      const impact = typeof r?.seo_impact === "string" && VALID_IMPACT.has(r.seo_impact) ? (r.seo_impact as "high" | "medium" | "low") : null;
      return { id, name: humanizeIssueId(id), severity, pageCount: count, effort, impact };
    })
    .filter((r: SiteAuditIssueSummary | null): r is SiteAuditIssueSummary => r !== null);
}

function parseSiteAuditReport(rawOuter: any): SiteAuditReport {
  const raw = rawOuter?.result ?? rawOuter ?? {};
  const report = raw.report ?? {};
  const overview = report.overview ?? {};
  const cats = report.issues_per_category ?? {};
  const errorIssues = extractIssueRows(cats.errors, "error");
  const warningIssues = extractIssueRows(cats.warnings, "warning");
  const recommendationIssues = extractIssueRows(cats.recommendations, "recommendation");

  return {
    done: Boolean(raw.done),
    healthScore: typeof overview.overall_score === "number" ? overview.overall_score : null,
    errors: typeof cats.errors?.count === "number" ? cats.errors.count : null,
    warnings: typeof cats.warnings?.count === "number" ? cats.warnings.count : null,
    issues: [...errorIssues, ...warningIssues, ...recommendationIssues],
    // Only present while a crawl is still in progress (done:false) — a
    // finished report's overview carries `crawled` instead, so both are
    // tried here rather than assuming one field name covers both states.
    crawlCount: typeof raw.crawl_count === "number" ? raw.crawl_count : typeof overview.crawled === "number" ? overview.crawled : null,
    crawlMaxPages: typeof raw.crawl_max_pages === "number" ? raw.crawl_max_pages : null,
  };
}

const MOCK_REPORT: SiteAuditReport = {
  done: true,
  healthScore: 79,
  errors: 2,
  warnings: 5,
  issues: [
    { id: "meta_description_empty", name: "Meta Description Empty", severity: "warning", pageCount: 2, effort: "moderate", impact: "medium" },
    { id: "have_broken_links_anchor", name: "Have Broken Links Anchor", severity: "error", pageCount: 1, effort: "easy", impact: "high" },
  ],
  crawlCount: 42,
  crawlMaxPages: 150,
};

/**
 * Starts (or resumes/re-reads a cached) crawl and returns its current
 * report — not cached through cachedUbersuggestCall like the rest, since
 * starting a new run is an intentional action each time the user clicks
 * "Run Site Audit", not something a same-params cache hit should silently
 * replay. The tool itself may return done:true immediately if Ubersuggest
 * already has a fresh cached crawl for this domain.
 */
export async function startSiteAudit(domain: string): Promise<SiteAuditReport> {
  if (MOCK_MODE) return MOCK_REPORT;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}site_audit`;
  try {
    const raw = await callMcpToolOnce<unknown>(toolName, directCallInstruction(toolName, `pass domain "${domain}" to start a new crawl.`), 60_000);
    return parseSiteAuditReport(raw);
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

/** Polling call — deliberately uncached, the whole point is watching a fixed run's status change over time. */
export async function getSiteAuditStatus(domain: string): Promise<SiteAuditReport> {
  if (MOCK_MODE) return MOCK_REPORT;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}site_audit_status`;
  try {
    const raw = await callMcpToolOnce<unknown>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 45_000);
    return parseSiteAuditReport(raw);
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

/**
 * Page-level breakdown for ONE issue from a completed crawl (the real
 * site_audit_results tool takes a specific issue id, not "give me
 * everything" — there's no single call that returns every issue's pages at
 * once). Cached by domain+issue, since re-expanding the same row same-day
 * should never re-spend quota.
 */
export async function getSiteAuditIssuePages(domain: string, issueId: string): Promise<string[]> {
  if (MOCK_MODE) return ["/blog/retirement-red-zone", "/blog/costly-mistakes"];
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}site_audit_results`;
  try {
    // Same top-level `result` wrapper as site_audit/site_audit_status —
    // confirmed live: {"result":{"breakdown":[{"url":...,"attachments":{...}}]}}.
    const parsed = await cachedUbersuggestCall(toolName, { domain, issue: issueId }, () =>
      callMcpToolOnce<{ result?: { breakdown?: Array<{ url?: string; page?: string }> } }>(
        toolName,
        directCallInstruction(toolName, `pass domain "${domain}" and issue "${issueId}".`),
        60_000,
      ),
    );
    const breakdown = parsed.result?.breakdown ?? [];
    return breakdown.map((b) => b.url ?? b.page ?? "").filter((u) => u);
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

const MOCK_ALL_PAGES = ["/", "/blog/retirement-red-zone", "/blog/costly-mistakes", "/about"];

/**
 * Every URL the last completed crawl discovered — unlike getSiteAuditIssuePages
 * (one issue's affected pages), this is the full site map, used as the set of
 * URLs getIndexCoverage inspects via Google's URL Inspection API. Cached like
 * the other read-only site_audit_* calls; a fresh page list only matters after
 * a new crawl, not on every Index Coverage tab open.
 *
 * Shape not yet confirmed against a live call — parse defensively (several
 * plausible key names) and adjust once actually exercised, the same way
 * site_audit_results' real `{result: {breakdown: [...]}}` shape was confirmed
 * against the live tool above.
 */
export async function getSiteAuditAllPages(domain: string): Promise<string[]> {
  if (MOCK_MODE) return MOCK_ALL_PAGES;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}site_audit_pages`;
  try {
    const parsed = await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<any>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 60_000),
    );
    const raw = parsed?.result ?? parsed ?? {};
    // Live tool shape: { data: [{ url, title, status_code }], total }. Only 200s are worth
    // inspecting for index status (redirects are always "excluded"), and tracking-param
    // variants (?utm_source=…) are the same page as their clean URL.
    const rows: any[] = raw.data ?? raw.pages ?? raw.urls ?? raw.breakdown ?? [];
    return rows
      .filter((r) => typeof r === "string" || r?.status_code == null || String(r.status_code) === "200")
      .map((r) => (typeof r === "string" ? r : r?.url ?? r?.page ?? ""))
      .filter((u: string) => u && !/[?&]utm_/i.test(u));
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

// Confirmed live: the real pagespeed_audit tool takes a bare domain (not a
// url) and returns `{done, report: {DESKTOP: {...}, MOBILE: {...}}}` — no
// top-level `result` wrapper this time, unlike site_audit. Each device has
// `field_data` (real-user CrUX verdicts: "FAST"/"AVERAGE"/"SLOW" per metric,
// no numeric value) and `lab_metrics` (synthetic Lighthouse run, numeric
// values as strings with units, e.g. "1.4 s" / "206 ms" / "0.097"). There is
// no INP field at all and no single 0-100 performance score — both are
// simply absent from this tool's output.
export type PageSpeedDeviceReport = {
  status?: string;
  field_data?: Record<string, "FAST" | "AVERAGE" | "SLOW" | string>;
  lab_metrics?: Record<string, string>;
};

export type PageSpeedResult = {
  DESKTOP?: PageSpeedDeviceReport;
  MOBILE?: PageSpeedDeviceReport;
};

const MOCK_PAGESPEED: PageSpeedResult = {
  DESKTOP: {
    status: "ok",
    field_data: { "Cumulative Layout Shift": "FAST", "First Contentful Paint": "FAST", "Largest Contentful Paint": "FAST" },
    lab_metrics: { "Total Blocking Time": "120 ms", "Cumulative Layout Shift": "0.05", "Largest Contentful Paint": "1.8 s", "Speed Index": "1.6 s", "Time to Interactive": "2.4 s", "First Contentful Paint": "1.1 s" },
  },
  MOBILE: {
    status: "ok",
    field_data: { "Cumulative Layout Shift": "AVERAGE", "First Contentful Paint": "FAST", "Largest Contentful Paint": "AVERAGE" },
    lab_metrics: { "Total Blocking Time": "310 ms", "Cumulative Layout Shift": "0.14", "Largest Contentful Paint": "3.2 s", "Speed Index": "3.9 s", "Time to Interactive": "6.1 s", "First Contentful Paint": "2.0 s" },
  },
};

export async function getPageSpeedAudit(domain: string): Promise<PageSpeedResult> {
  if (MOCK_MODE) return MOCK_PAGESPEED;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}pagespeed_audit`;
  try {
    const raw = await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<{ report?: PageSpeedResult }>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 60_000),
    );
    return raw.report ?? {};
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

export type CompetitorRow = {
  domain?: string;
  domain_authority?: number;
  organic_traffic?: number;
  common_keywords?: number;
  gap_keywords?: number;
  [key: string]: unknown;
};

export async function getCompetitors(domain: string): Promise<CompetitorRow[]> {
  if (MOCK_MODE) {
    return [
      { domain: "whitecoatinvestor.com", domain_authority: 62, organic_traffic: 210000, common_keywords: 340, gap_keywords: 900 },
      { domain: "retirementplanning.net", domain_authority: 24, organic_traffic: 8200, common_keywords: 60, gap_keywords: 140 },
      { domain: "investopedia.com", domain_authority: 94, organic_traffic: 9000000, common_keywords: 1200, gap_keywords: 4000 },
    ];
  }
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}competitors`;
  try {
    const parsed = await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<{ competitors?: CompetitorRow[] }>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 60_000),
    );
    return parsed.competitors ?? [];
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

export type TrafficValueResult = { traffic_value?: number; [key: string]: unknown };

export async function getTrafficValue(domain: string): Promise<TrafficValueResult> {
  if (MOCK_MODE) return { traffic_value: 4200 };
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}traffic_value`;
  try {
    return await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<TrafficValueResult>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 45_000),
    );
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

export type DomainKeywordRow = { keyword?: string; position?: number; volume?: number; [key: string]: unknown };

export async function getDomainKeywords(domain: string): Promise<DomainKeywordRow[]> {
  if (MOCK_MODE) {
    return [
      { keyword: "retirement red zone", position: 3, volume: 1300 },
      { keyword: "annuity calculator", position: 12, volume: 9900 },
    ];
  }
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}domain_keywords`;
  try {
    const parsed = await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<{ keywords?: DomainKeywordRow[] }>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 60_000),
    );
    return parsed.keywords ?? [];
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}

