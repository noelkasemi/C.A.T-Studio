// Thin collectors: read the live sources for a period's windows and hand the rows to the pure shapers.
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";
import { getValidGscAccessToken } from "../gsc/gscOAuth.js";
import { queryGscSearchAnalytics } from "../gsc/gscApiClient.js";
import { KPI_METRICS, computeKpis, getCampaignsForWindow, report } from "../ga4/ga4Data.js";
import type { Ga4Row } from "../ga4/ga4ApiClient.js";
import { getAdapterForClient, sendPlatformFor } from "../platform/resolveAdapter.js";
import { fetchDashboardSends, fetchSendsForRange } from "../platform/platformData.js";
import { addDays } from "../linkedin/dates.js";
import { geoCached } from "../geo/geoCache.js";
import { loadStore, getClientData } from "../linkedin/store.js";
import { buildLinkedinForWindow } from "../linkedin/summary.js";
import { isPartial, type DateRange } from "./period.js";
import { shapeLinkedin, shapeNewsletter, shapeSearch, shapeTraffic, toFraction } from "./shape.js";
import type { Collector, Collectors } from "./build.js";

// ---------- GA4 ----------
const ga = (r: DateRange) => ({ startDate: r.start, endDate: r.end });
/** One row per day of the period, so long periods (a quarter, a custom year) aren't cut off at a month's worth. */
const dailyLimit = (days: number) => Math.max(40, days + 5);
const kpisOrNull = (rows: Ga4Row[]) => (rows.length ? computeKpis(rows) : null);
const isoFromGa = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

const traffic: Collector = async (client, w, today) => {
  const kpiReq = (r: DateRange) => report(client, { ...ga(r), dimensions: [], metrics: KPI_METRICS });
  const channelReq = (r: DateRange) => report(client, { ...ga(r), dimensions: ["sessionDefaultChannelGroup"], metrics: KPI_METRICS, orderByMetric: "sessions", limit: 20 });
  const [cur, prior, yoy, chCur, chPrior, daily, pages] = await Promise.all([
    kpiReq(w.current), kpiReq(w.prior), kpiReq(w.yoy), channelReq(w.current), channelReq(w.prior),
    report(client, { ...ga(w.current), dimensions: ["date"], metrics: ["sessions", "engagedSessions"], limit: dailyLimit(w.days) }),
    report(client, { ...ga(w.current), dimensions: ["landingPage"], metrics: ["sessions", "engagedSessions", "keyEvents"], orderByMetric: "sessions", limit: 10 }),
  ]);
  const curKpis = kpisOrNull(cur);
  if (!curKpis) return { id: "traffic", title: "Website traffic", available: false, reason: "Google Analytics recorded no traffic for this period.", metrics: [] };
  const ch = (rows: Ga4Row[]) => rows.map((r) => ({ channel: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], keyEvents: r.metrics[2] }));
  return shapeTraffic({
    cur: curKpis, prior: kpisOrNull(prior), yoy: kpisOrNull(yoy),
    channelsCur: ch(chCur), channelsPrior: ch(chPrior),
    daily: daily.map((r) => ({ date: isoFromGa(r.dims[0]), sessions: r.metrics[0], engagedSessions: r.metrics[1] })).sort((a, b) => a.date.localeCompare(b.date)),
    pages: pages.map((r) => ({ path: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], keyEvents: r.metrics[2] })),
    partial: isPartial(w.current.end, today, 1),
  });
};

// ---------- Search Console ----------
const search: Collector = async (client, w, today) => {
  const conn = client.gscConnection;
  if (conn?.status === "expired") throw new GoogleAuthExpiredError();
  if (!conn || conn.status !== "connected" || !conn.matchedSite) {
    return { id: "search", title: "Search performance", available: false, reason: "Search Console isn't connected for this client (or no property matches the website).", metrics: [] };
  }
  const token = await getValidGscAccessToken(client);
  const q = (r: DateRange, dimensions: string[], rowLimit?: number) => queryGscSearchAnalytics(token, conn.matchedSite!, { startDate: r.start, endDate: r.end, dimensions, rowLimit });
  const [totalsCur, totalsPrior, totalsYoy, daily, pages, queriesCur, queriesPrior] = await Promise.all([
    q(w.current, []), q(w.prior, []), q(w.yoy, []), q(w.current, ["date"], dailyLimit(w.days)), q(w.current, ["page"], 10), q(w.current, ["query"], 250), q(w.prior, ["query"], 250),
  ]);
  return shapeSearch({ totalsCur, totalsPrior, totalsYoy, daily, pages, queriesCur, queriesPrior, partial: isPartial(w.current.end, today, 3) });
};

// ---------- Newsletters ----------
const newsletter: Collector = async (client, w, today) => {
  // The Dashboard's cached list of real sends (test sends already filtered) — shared, so building a report doesn't re-hit the platform.
  const platform = sendPlatformFor(client);
  // Platforms that can filter by date (Mailchimp) are asked for exactly this period and the one before it, so a quarter or a
  // long custom range is complete. The others fall back to the dashboard's list of recent sends, which only reaches back so far.
  const ranged = await fetchSendsForRange(client, { start: w.prior.start, end: w.current.end });
  const sends = (ranged ?? (await fetchDashboardSends())).map((b) => ({
    id: b.id, subject: b.subject, sendAt: b.send_at, recipients: b.stats.recipients,
    openRate: toFraction(platform, b.stats.open_rate),
    // A send whose platform gave no click rate has no click rate — it is not a 0% one.
    clickRate: b.stats.click_rate_known === false ? undefined : toFraction(platform, b.stats.click_rate),
  }));
  // The list is only the most recent sends; when it looks full, its oldest date is how far back the report can count.
  const dated = sends.map((x) => x.sendAt.slice(0, 10)).filter(Boolean).sort();
  const historyStart = !ranged && sends.length >= 20 ? dated[0] ?? null : null;
  // A Kit client without OAuth tokens is served through the Claude CLI connector, where every call spends Claude usage. That
  // path is allowed here (reports need subscriber totals and growth), but its answers are cached on disk: a finished period never
  // changes, so it is fetched once, and the "subscribers today" total is reused for a few hours.
  const viaCli = sendPlatformFor(client) === "Kit" && !client.kitTokens;
  const HOUR = 60 * 60 * 1000;
  const cliCached = <T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> =>
    viaCli ? geoCached(`kit:${client.id}:${key}`, ttlMs, fn).then((r) => r.value) : fn();
  const adapter = getAdapterForClient(client);
  const sessionsBySendId: Record<string, number> = {};
  try {
    const camp = await getCampaignsForWindow(client, ga(w.current));
    for (const m of camp.matched) sessionsBySendId[m.send.id] = m.sessions;
  } catch {
    // GA4 not connected/expired: newsletter results still render, just without post-click sessions.
  }
  let subscribers: number | null = null;
  try {
    subscribers = await cliCached("subscribers", 6 * HOUR, () => adapter.getSubscriberCount());
  } catch {
    subscribers = null;
  }
  // Net growth = sign-ups minus unsubscribes inside the period, counted from the platform's member data for that exact range
  // (and for the period before it, as the comparison). A period still running is counted up to today.
  let netGrowth: number | null = null;
  let priorNetGrowth: number | null = null;
  if (adapter.getGrowthBetween) {
    const netFor = async (r: DateRange): Promise<number | null> => {
      if (r.start > today) return null;
      const end = r.end > today ? today : r.end;
      // Up to a few days back the platform may still be settling, so those are only reused briefly; older periods are final.
      const settled = end < addDays(today, -3);
      try {
        const g = await cliCached(`growth:${r.start}:${end}`, settled ? 30 * 24 * HOUR : HOUR, () => adapter.getGrowthBetween!(r.start, end));
        return g.newSubscribers - g.cancellations;
      } catch {
        return null;
      }
    };
    // One at a time: concurrent headless CLI calls on the same login have been unreliable.
    netGrowth = await netFor(w.current);
    priorNetGrowth = await netFor(w.prior);
  }
  return shapeNewsletter({
    sends,
    prevSends: sends,
    window: w.current, prevWindow: w.prior, sessionsBySendId, subscribers, netGrowth, priorNetGrowth, historyStart,
  });
};

// ---------- LinkedIn ----------
const linkedin: Collector = async (client, w) => {
  const cd = getClientData(await loadStore(), client.id, client.name);
  return shapeLinkedin(buildLinkedinForWindow(cd, { from: w.current.start, to: w.current.end, priorFrom: w.prior.start, priorTo: w.prior.end, strict: true }));
};

export const collectors: Collectors = { traffic, search, newsletter, linkedin };
