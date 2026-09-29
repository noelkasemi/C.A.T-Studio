// GSC-backed data shaping for the Site Audit tab's Search Performance,
// Index Coverage, and Fix List sections. Keeps gscApiClient.ts a pure fetch
// primitive layer and keeps GSC concerns out of routes/seo.ts, mirroring how
// siteAuditCli.ts sits between Ubersuggest's raw calls and the route layer.
import { queryGscSearchAnalytics, type GscSearchAnalyticsRow } from "./gscApiClient.js";
import { queryCrux } from "./cruxApiClient.js";

const RANGE_DAYS: Record<"7d" | "28d" | "90d", number> = { "7d": 7, "28d": 28, "90d": 90 };

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** [startDate, endDate] for the selected window, ending yesterday — GSC data always lags a couple of days, "today" is never complete. */
function currentWindow(days: number): { startDate: string; endDate: string } {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 2);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

/** The equal-length window immediately before currentWindow, for period-over-period deltas. */
function priorWindow(days: number): { startDate: string; endDate: string } {
  const cur = currentWindow(days);
  const end = new Date(cur.startDate);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

function summarize(rows: GscSearchAnalyticsRow[]): { clicks: number; impressions: number; ctr: number; position: number } {
  const clicks = rows.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const impressions = rows.reduce((s, r) => s + (r.impressions ?? 0), 0);
  // Impression-weighted average position, not a naive row average — a query
  // with 10,000 impressions at position 5 should outweigh one with 3
  // impressions at position 40.
  const weightedPositionSum = rows.reduce((s, r) => s + (r.position ?? 0) * (r.impressions ?? 0), 0);
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? weightedPositionSum / impressions : 0,
  };
}

export type SearchPerformanceQueryRow = { query: string; clicks: number; impressions: number; ctr: number; position: number };

export type SearchPerformanceResult = {
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  /** Signed deltas, current minus prior — NOT yet sign-flipped for display; position's "negative is good" mapping is a render concern, applied where this is consumed. */
  deltas: { clicks: number; impressions: number; ctr: number; position: number };
  trend: Array<{ date: string; clicks: number; impressions: number }>;
  queries: SearchPerformanceQueryRow[];
};

export async function getSearchPerformance(
  accessToken: string,
  siteUrl: string,
  range: "7d" | "28d" | "90d",
): Promise<SearchPerformanceResult> {
  const days = RANGE_DAYS[range];
  const cur = currentWindow(days);
  const prior = priorWindow(days);

  const [byDate, byQuery, priorRows] = await Promise.all([
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["date"], rowLimit: days }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["query"], rowLimit: 250 }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...prior, dimensions: [] }),
  ]);

  const curTotals = summarize(byQuery);
  const priorTotals = summarize(priorRows);

  return {
    totals: curTotals,
    deltas: {
      clicks: curTotals.clicks - priorTotals.clicks,
      impressions: curTotals.impressions - priorTotals.impressions,
      ctr: curTotals.ctr - priorTotals.ctr,
      position: curTotals.position - priorTotals.position,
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

export type StrikingDistanceRow = SearchPerformanceQueryRow & { matchedGap?: string };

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
      return { ...r, matchedGap: bestScore >= MATCH_THRESHOLD ? bestGap : undefined };
    });
}

export type CruxFieldData = { desktop: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["desktop"]; mobile: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["mobile"] } | null;

export async function getCruxFieldData(origin: string): Promise<CruxFieldData> {
  const report = await queryCrux(origin);
  if (!report) return null;
  return { desktop: report.desktop, mobile: report.mobile };
}
