// GSC-backed data shaping for the Site Audit tab's Search Performance,
// Index Coverage, and Fix List sections. Keeps gscApiClient.ts a pure fetch
// primitive layer and keeps GSC concerns out of routes/seo.ts, mirroring how
// siteAuditCli.ts sits between Ubersuggest's raw calls and the route layer.
import { queryGscSearchAnalytics, type GscSearchAnalyticsRow, inspectUrl } from "./gscApiClient.js";
import { queryCrux } from "./cruxApiClient.js";
import type { Client } from "../clients/types.js";
import { updateGscIndexInspectionCache } from "../clients/clientStore.js";
import { getIndexRunState, setIndexRunState } from "./gscIndexRunState.js";
import type { SiteAuditIssueSummary } from "../seo/siteAuditCli.js";

const RANGE_DAYS: Record<"7d" | "28d" | "90d", number> = { "7d": 7, "28d": 28, "90d": 90 };

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** [startDate, endDate] for the selected window, ending on the latest day GSC has final data for (same cutoff the GSC UI uses). */
export function currentWindow(days: number, latest: string): { startDate: string; endDate: string } {
  const end = new Date(latest);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

/** The equal-length window immediately before currentWindow, for period-over-period deltas. */
export function priorWindow(days: number, latest: string): { startDate: string; endDate: string } {
  const cur = currentWindow(days, latest);
  const end = new Date(cur.startDate);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

export function summarize(rows: GscSearchAnalyticsRow[]): { clicks: number; impressions: number; ctr: number | null; position: number | null } {
  const clicks = rows.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const impressions = rows.reduce((s, r) => s + (r.impressions ?? 0), 0);
  // Impression-weighted average position, not a naive row average — a query
  // with 10,000 impressions at position 5 should outweigh one with 3
  // impressions at position 40.
  const weightedPositionSum = rows.reduce((s, r) => s + (r.position ?? 0) * (r.impressions ?? 0), 0);
  return {
    clicks,
    impressions,
    // No impressions means no valid CTR/position to report — null (not a
    // fabricated 0), so a delta against this period is also null downstream.
    ctr: impressions > 0 ? clicks / impressions : null,
    position: impressions > 0 ? weightedPositionSum / impressions : null,
  };
}

export type SearchPerformanceQueryRow = { query: string; clicks: number; impressions: number; ctr: number; position: number };

export type SearchPerformanceResult = {
  /** Exact date ranges the numbers cover, so the UI can show them and they can be checked against GSC. */
  window: { startDate: string; endDate: string };
  priorWindow: { startDate: string; endDate: string };
  priorTotals: { clicks: number; impressions: number; ctr: number | null; position: number | null };
  totals: { clicks: number; impressions: number; ctr: number | null; position: number | null };
  /** Signed deltas, current minus prior — NOT yet sign-flipped for display; position's "negative is good" mapping is a render concern, applied where this is consumed. Null when either side's ctr/position is null (no valid comparison). */
  deltas: { clicks: number; impressions: number; ctr: number | null; position: number | null };
  trend: Array<{ date: string; clicks: number; impressions: number }>;
  queries: SearchPerformanceQueryRow[];
};

function nullableDelta(cur: number | null, prior: number | null): number | null {
  return cur === null || prior === null ? null : cur - prior;
}

export async function getSearchPerformance(
  accessToken: string,
  siteUrl: string,
  range: "7d" | "28d" | "90d",
): Promise<SearchPerformanceResult> {
  const days = RANGE_DAYS[range];
  // Probe the last ~10 days by date: the newest date returned is the latest day with final data.
  const probeStart = new Date();
  probeStart.setUTCDate(probeStart.getUTCDate() - 10);
  const probe = await queryGscSearchAnalytics(accessToken, siteUrl, { startDate: isoDate(probeStart), endDate: isoDate(new Date()), dimensions: ["date"], rowLimit: 20 });
  const fallback = new Date();
  fallback.setUTCDate(fallback.getUTCDate() - 3);
  const latest = probe.map((r) => r.keys?.[0] ?? "").filter(Boolean).sort().pop() ?? isoDate(fallback);
  const cur = currentWindow(days, latest);
  const prior = priorWindow(days, latest);

  // Current-period totals must come from the same uncapped, dimensionless
  // fetch as the prior period's — the dimensions:["query"] fetch below both
  // caps at rowLimit and drops some anonymized queries, so using it for
  // totals would undercount the current period relative to the prior one.
  const [curTotalsRows, byDate, byQuery, priorRows] = await Promise.all([
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: [] }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["date"], rowLimit: days }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["query"], rowLimit: 250 }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...prior, dimensions: [] }),
  ]);

  const curTotals = summarize(curTotalsRows);
  const priorTotals = summarize(priorRows);

  return {
    window: cur,
    priorWindow: prior,
    priorTotals,
    totals: curTotals,
    deltas: {
      clicks: curTotals.clicks - priorTotals.clicks,
      impressions: curTotals.impressions - priorTotals.impressions,
      ctr: nullableDelta(curTotals.ctr, priorTotals.ctr),
      position: nullableDelta(curTotals.position, priorTotals.position),
    },
    trend: byDate.map((r) => ({ date: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0 })),
    queries: byQuery
      .map((r) => ({ query: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, ctr: r.ctr ?? 0, position: r.position ?? 0 }))
      .filter((r) => r.query),
  };
}

// Rough "typical CTR for this position band" floor — a query sitting well
// below what's normal for its position is the quick-win signal (real
// impressions, under-performing click-through), not every position 4-20
// query. Starting values, not tuned against real data yet — flagged for
// iteration per the spec.
const TYPICAL_CTR_FLOOR: Array<{ maxPosition: number; floor: number }> = [
  { maxPosition: 6, floor: 0.15 },
  { maxPosition: 10, floor: 0.08 },
  { maxPosition: 20, floor: 0.03 },
];

function typicalCtrFloor(position: number): number {
  return TYPICAL_CTR_FLOOR.find((b) => position <= b.maxPosition)?.floor ?? 0;
}

/** Cheap token-overlap similarity: shared significant words / total unique significant words across both strings. Guards against short-common-word false positives (e.g. "the", "for") by requiring words of length > 3. */
function fuzzyMatchScore(a: string, b: string): number {
  const tokenize = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const w of setA) if (setB.has(w)) shared++;
  return shared / new Set([...setA, ...setB]).size;
}

const MATCH_THRESHOLD = 0.34; // roughly "at least a third of the significant words overlap" — tuned to avoid single-common-word false positives, adjust if real data shows it's too loose/tight.

export type StrikingDistanceRow = SearchPerformanceQueryRow & { matchedGap?: string; extraClicks: number };

export function getStrikingDistance(queryRows: SearchPerformanceQueryRow[], contentGaps: string[]): StrikingDistanceRow[] {
  return queryRows
    .filter((r) => r.position >= 4 && r.position <= 20 && r.impressions > 0 && r.ctr < typicalCtrFloor(r.position))
    .sort((a, b) => b.impressions - a.impressions)
    .map((r) => {
      let bestGap: string | undefined;
      let bestScore = 0;
      for (const gap of contentGaps) {
        const score = fuzzyMatchScore(r.query, gap);
        if (score > bestScore) {
          bestScore = score;
          bestGap = gap;
        }
      }
      // Clicks gained over the window if CTR rose to the typical floor for this position.
      const extraClicks = Math.max(0, Math.round((typicalCtrFloor(r.position) - r.ctr) * r.impressions));
      return { ...r, matchedGap: bestScore >= MATCH_THRESHOLD ? bestGap : undefined, extraClicks };
    });
}

export type CruxFieldData = { desktop: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["desktop"]; mobile: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["mobile"] } | null;

export async function getCruxFieldData(origin: string): Promise<CruxFieldData> {
  const report = await queryCrux(origin);
  if (!report) return null;
  return { desktop: report.desktop, mobile: report.mobile };
}

const CACHE_TTL_MS = 48 * 60 * 60 * 1000;
const INSPECT_DELAY_MS = 150; // keeps well under the ~600/min per-property limit

export type IndexCoverageResult = {
  indexed: number;
  excluded: number;
  /** Known URLs with no cache entry yet — never inspected, not "excluded". Distinct from total so the UI doesn't imply indexed+excluded covers every known URL when it doesn't. */
  uninspected: number;
  total: number;
  exclusionReasons: Array<{ reason: string; count: number; urls: string[] }>;
  runState: ReturnType<typeof getIndexRunState>;
};

function isStale(inspectedAt: string): boolean {
  return Date.now() - new Date(inspectedAt).getTime() > CACHE_TTL_MS;
}

/** Reads cache only — always returns instantly, however fresh or stale, plus the live refresh run-state so the frontend can render partial progress. */
export function getIndexCoverage(client: Client, knownUrls: string[]): IndexCoverageResult {
  const cache = client.gscIndexInspectionCache?.results ?? {};
  let indexed = 0;
  let uninspected = 0;
  const exclusionMap = new Map<string, string[]>();
  for (const url of knownUrls) {
    const entry = cache[url];
    if (!entry) {
      uninspected++;
      continue;
    }
    if (entry.verdict === "indexed") indexed++;
    else {
      const reason = entry.reason ?? "Unknown reason";
      exclusionMap.set(reason, [...(exclusionMap.get(reason) ?? []), url]);
    }
  }
  const excluded = [...exclusionMap.values()].reduce((s, urls) => s + urls.length, 0);
  return {
    indexed,
    excluded,
    uninspected,
    total: knownUrls.length,
    exclusionReasons: [...exclusionMap.entries()].map(([reason, urls]) => ({ reason, count: urls.length, urls })),
    runState: getIndexRunState(client.id),
  };
}

/** Fire-and-forget: inspects stale/missing URLs at a throttled pace, persisting each result as it lands (not batched at the end) so a mid-run GET sees live partial progress. Stops early and marks throttled on a quota error. */
export function startIndexCoverageRefresh(client: Client, accessToken: string, siteUrl: string, knownUrls: string[]): void {
  const existing = getIndexRunState(client.id);
  if (existing.running) return; // already in progress, don't start a second loop

  const cache = client.gscIndexInspectionCache?.results ?? {};
  const staleOrMissing = knownUrls.filter((url) => !cache[url] || isStale(cache[url].inspectedAt));
  setIndexRunState(client.id, { running: true, checked: 0, total: staleOrMissing.length, throttled: false, startedAt: new Date().toISOString(), completedAt: null });

  void (async () => {
    let checked = 0;
    for (const url of staleOrMissing) {
      try {
        const verdict = await inspectUrl(accessToken, siteUrl, url);
        await updateGscIndexInspectionCache(client.id, { [url]: { ...verdict, inspectedAt: new Date().toISOString() } });
        checked++;
        setIndexRunState(client.id, { ...getIndexRunState(client.id), checked });
      } catch (err) {
        const quotaExhausted = err instanceof Error && /quota|rate/i.test(err.message);
        if (quotaExhausted) {
          setIndexRunState(client.id, { ...getIndexRunState(client.id), running: false, throttled: true, completedAt: new Date().toISOString() });
          return;
        }
        console.error(`[gsc index-coverage] inspection failed for ${url}`, err);
      }
      await new Promise((r) => setTimeout(r, INSPECT_DELAY_MS));
    }
    setIndexRunState(client.id, { ...getIndexRunState(client.id), running: false, completedAt: new Date().toISOString() });
  })();
}

export type FixListRow = {
  rank: number;
  title: string;
  sourceTags: Array<"Technical" | "Search Console" | "Competitor Gap">;
  reason: string;
  impact: "High" | "Medium" | "Low";
  effort: "Easy" | "Moderate" | "High";
};

/**
 * First-pass weighted-score ranking — a starting point, not tuned against
 * real outcome data yet. Weighs: technical issues that also block indexing
 * highest (compounding), then matched striking-distance queries, then
 * high-impact technical fixes, then remaining cleanup.
 */
export function computeFixList(
  issues: SiteAuditIssueSummary[],
  indexCoverage: IndexCoverageResult,
  strikingDistance: StrikingDistanceRow[],
  competitorGapCount: number,
): FixListRow[] {
  const excludedUrlSet = new Set(indexCoverage.exclusionReasons.flatMap((r) => r.urls));
  const rows: Array<FixListRow & { score: number }> = [];

  for (const issue of issues) {
    // No per-issue affected-URL list is passed in here (that's a separate,
    // lazy-fetched call per issue) — this checks the issue's page count
    // against whether ANY excluded URL exists at all, as a coarse signal;
    // a later task refines this to true URL overlap once it has both the
    // issue's actual pages (via getSiteAuditIssuePages) and indexCoverage's
    // exclusion URL lists in hand.
    const blocksIndexing = excludedUrlSet.size > 0 && (issue.severity === "error" || issue.severity === "warning");
    const impactScore = issue.impact === "high" ? 3 : issue.impact === "medium" ? 2 : 1;
    const effortPenalty = issue.effort === "hard" ? 0.5 : issue.effort === "moderate" ? 0.8 : 1;
    rows.push({
      rank: 0,
      title: `Fix ${issue.name} (${issue.pageCount} page${issue.pageCount === 1 ? "" : "s"})`,
      sourceTags: blocksIndexing ? ["Technical", "Search Console"] : ["Technical"],
      reason: blocksIndexing
        ? "Technical issue whose affected pages overlap a Google index-exclusion reason — blocks both crawlers and rankings."
        : `${issue.severity} affecting ${issue.pageCount} page(s).`,
      impact: issue.impact === "high" ? "High" : issue.impact === "medium" ? "Medium" : "Low",
      effort: issue.effort === "hard" ? "High" : issue.effort === "moderate" ? "Moderate" : "Easy",
      score: (blocksIndexing ? 100 : 0) + impactScore * effortPenalty,
    });
  }

  for (const q of strikingDistance) {
    if (!q.matchedGap) continue;
    rows.push({
      rank: 0,
      title: `Publish/update content for "${q.query}"`,
      sourceTags: ["Search Console", "Competitor Gap"],
      reason: `Position ${q.position.toFixed(1)} with ${q.impressions} monthly impressions and no strong content answering it — matches content gap: ${q.matchedGap}.`,
      impact: "High",
      effort: "Moderate",
      score: 80 + Math.min(q.impressions / 100, 20),
    });
  }

  return rows
    .sort((a, b) => b.score - a.score)
    .map((r, i) => ({ ...r, rank: i + 1 }))
    .map(({ score: _score, ...r }) => r);
}
