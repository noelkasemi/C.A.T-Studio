import type { Client } from "../clients/types.js";
import { requireGa4 } from "./ga4Auth.js";
import { runGa4Report, type Ga4ReportRequest, type Ga4Row } from "./ga4ApiClient.js";
import { fetchDashboardSends } from "../platform/platformData.js";
import { sendPlatformFor } from "../platform/resolveAdapter.js";
import { joinCampaignsToSends, type CampaignRow } from "./campaignId.js";
import { ga4Fixture } from "./fixtures.js";

export type Range = "7d" | "28d" | "90d";
const RANGE_DAYS: Record<Range, number> = { "7d": 7, "28d": 28, "90d": 90 };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Current window ends yesterday (GA4 data for "today" is partial); prior is the adjacent equal-length window. */
export function rangeDates(range: Range, now = new Date()) {
  const days = RANGE_DAYS[range];
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const priorEnd = new Date(start);
  priorEnd.setUTCDate(priorEnd.getUTCDate() - 1);
  const priorStart = new Date(priorEnd);
  priorStart.setUTCDate(priorStart.getUTCDate() - (days - 1));
  return {
    current: { startDate: iso(start), endDate: iso(end) },
    prior: { startDate: iso(priorStart), endDate: iso(priorEnd) },
  };
}

export type Kpis = { sessions: number; engagedSessions: number; engagementRate: number | null; keyEvents: number; avgSessionSeconds: number };

/** Metrics order for KPI reports: sessions, engagedSessions, keyEvents, averageSessionDuration. */
export function computeKpis(rows: Ga4Row[]): Kpis {
  const m = rows[0]?.metrics ?? [0, 0, 0, 0];
  return { sessions: m[0], engagedSessions: m[1], engagementRate: m[0] > 0 ? m[1] / m[0] : null, keyEvents: m[2], avgSessionSeconds: m[3] };
}

export function deltaOf(cur: number | null, prior: number | null): number | null {
  return cur === null || prior === null ? null : cur - prior;
}

export const KPI_METRICS = ["sessions", "engagedSessions", "keyEvents", "averageSessionDuration"];
const rate = (engaged: number, sessions: number) => (sessions > 0 ? engaged / sessions : null);
const TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { at: number; value: unknown }>();

/** In fixture mode reports never touch Google — UI iteration without OAuth. */
export async function report(client: Client, req: Ga4ReportRequest): Promise<Ga4Row[]> {
  if (process.env.GA4_FIXTURES === "1") return ga4Fixture(req.dimensions.join(","));
  const { accessToken, propertyId } = await requireGa4(client);
  const key = `${client.id}:${propertyId}:${JSON.stringify(req)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Ga4Row[];
  const value = await runGa4Report(accessToken, propertyId, req);
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Raw session-scoped campaign/source/medium rows — used to inspect what Kit and Mailchimp actually put in utm_campaign. */
export async function discoverCampaigns(client: Client, days: number) {
  const { accessToken, propertyId } = await requireGa4(client);
  const rows = await runGa4Report(accessToken, propertyId, {
    startDate: `${days}daysAgo`,
    endDate: "yesterday",
    dimensions: ["sessionCampaignName", "sessionSource", "sessionMedium"],
    metrics: ["sessions"],
    orderByMetric: "sessions",
    limit: 500,
  });
  return rows.map((r) => ({ campaign: r.dims[0], source: r.dims[1], medium: r.dims[2], sessions: r.metrics[0] }));
}

export async function getOverview(client: Client, range: Range) {
  const { current, prior } = rangeDates(range);
  const [curRows, priorRows, byDate, byChannel] = await Promise.all([
    report(client, { ...current, dimensions: [], metrics: KPI_METRICS }),
    report(client, { ...prior, dimensions: [], metrics: KPI_METRICS }),
    report(client, { ...current, dimensions: ["date"], metrics: ["sessions", "engagedSessions"], limit: 100 }),
    report(client, { ...current, dimensions: ["sessionDefaultChannelGroup"], metrics: KPI_METRICS, orderByMetric: "sessions", limit: 20 }),
  ]);
  const totals = computeKpis(curRows);
  const priorTotals = computeKpis(priorRows);
  return {
    range,
    propertyName: client.ga4Connection?.propertyName ?? null,
    totals,
    prior: priorTotals,
    deltas: {
      sessions: totals.sessions - priorTotals.sessions,
      engagedSessions: totals.engagedSessions - priorTotals.engagedSessions,
      engagementRate: deltaOf(totals.engagementRate, priorTotals.engagementRate),
      keyEvents: totals.keyEvents - priorTotals.keyEvents,
    },
    trend: byDate
      .map((r) => ({ date: `${r.dims[0].slice(0, 4)}-${r.dims[0].slice(4, 6)}-${r.dims[0].slice(6, 8)}`, sessions: r.metrics[0], engagedSessions: r.metrics[1] }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    channels: byChannel.map((r) => ({
      channel: r.dims[0],
      sessions: r.metrics[0],
      engagedSessions: r.metrics[1],
      engagementRate: rate(r.metrics[1], r.metrics[0]),
      keyEvents: r.metrics[2],
    })),
  };
}

export async function getCampaigns(client: Client, range: Range) {
  return getCampaignsForWindow(client, rangeDates(range).current);
}

/** Newsletter sessions per send for any date window (the monthly report uses calendar months). */
export async function getCampaignsForWindow(client: Client, current: { startDate: string; endDate: string }) {
  const platform = sendPlatformFor(client);
  const [rows, sends] = await Promise.all([
    report(client, { ...current, dimensions: ["sessionCampaignName"], metrics: ["sessions", "engagedSessions", "keyEvents"], orderByMetric: "sessions", limit: 500 }),
    fetchDashboardSends(),
  ]);
  const campaignRows: CampaignRow[] = rows.map((r) => ({ campaign: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], keyEvents: r.metrics[2] }));
  const refs = sends.map((s) => ({ id: s.id, subject: s.subject, sendAt: s.send_at, clickRate: s.stats.click_rate, recipients: s.stats.recipients }));
  const { matched, unmatched } = joinCampaignsToSends(platform, campaignRows, refs);
  const now = Date.now();
  return {
    platform,
    matched: matched
      .map((j) => {
        const { recipients, clickRate } = j.send;
        // Platform rates are 0–1 (see platform/types.ts); dashboard.ts's pct() also tolerates 0–100.
        const platformClicks = recipients && clickRate !== undefined ? Math.round((clickRate <= 1 ? clickRate : clickRate / 100) * recipients) : null;
        return {
          ...j,
          clicksToSessions: platformClicks && platformClicks > 0 ? j.sessions / platformClicks : null,
          processing: now - new Date(j.send.sendAt).getTime() < 48 * 3_600_000,
        };
      })
      .sort((a, b) => b.send.sendAt.localeCompare(a.send.sendAt)),
    // (direct)/(organic)/(referral)/(not set) style rows are channel noise, not unmatched campaigns.
    unmatched: unmatched.filter((r) => !/^\(.*\)$/.test(r.campaign) && r.sessions > 0).slice(0, 25),
  };
}

export async function getPages(client: Client, range: Range, scope: "all" | "organic") {
  const { current } = rangeDates(range);
  const rows = await report(client, {
    ...current,
    dimensions: ["landingPage"],
    metrics: ["sessions", "engagedSessions", "keyEvents"],
    orderByMetric: "sessions",
    limit: 50,
    dimensionFilter: scope === "organic" ? { field: "sessionDefaultChannelGroup", value: "Organic Search" } : undefined,
  });
  return {
    pages: rows.map((r) => ({ path: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], engagementRate: rate(r.metrics[1], r.metrics[0]), keyEvents: r.metrics[2] })),
  };
}
