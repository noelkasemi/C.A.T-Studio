/**
 * Business-logic layer (seasonal-window filtering, test-send exclusion,
 * ranking, caching) on top of the raw PlatformAdapter for whichever client
 * is currently active. Replaces the old kit/kitData.ts, which called Kit's MCP
 * connector directly and had no idea which client was active — every
 * export here resolves the active client's adapter on every call instead,
 * which is the actual fix for Dashboard/Analyze/SEO/Compose all showing
 * Thrive's Kit data regardless of which client was selected.
 */
import { getActiveClient } from "../clients/clientStore.js";
import type { Client } from "../clients/types.js";
import { getAdapterForClient, getAdapterForActiveClient } from "./resolveAdapter.js";
import type { PlatformAdapter } from "./adapter.js";
import { cached } from "../kit/cache.js";
import type { PlatformSend, PlatformSendContent, PlatformLinkClick, PlatformAudience } from "./types.js";

const STATS_TTL_MS = 5 * 60_000;

/**
 * Resolves the active client once and returns both its id (to scope cache
 * keys with — otherwise two clients' data would share one cache entry and
 * switching clients could serve another client's stale cached numbers for
 * up to STATS_TTL_MS) and its adapter, instead of each cached() call
 * resolving the client separately and building a global, unscoped key.
 */
async function activeClientAndAdapter(): Promise<{ clientId: string; adapter: PlatformAdapter }> {
  const client = await getActiveClient();
  return { clientId: client.id, adapter: getAdapterForClient(client) };
}

/** Seasonal performance-crash windows (month/day, year-agnostic) — see CLAUDE.md. */
export function isInSeasonalCrashWindow(isoDate: string): boolean {
  const d = new Date(isoDate);
  const month = d.getUTCMonth() + 1; // 1-12
  const day = d.getUTCDate();

  if (month === 1) return true; // Jan 1-31
  if (month === 5) return true; // May 1-31
  if (month === 6 && day <= 15) return true; // Jun 1-15
  if (month === 8) return true; // Aug 1-31
  return false;
}

function formatClickRate(raw: number): string {
  const pct = raw <= 1 ? raw * 100 : raw;
  return `${pct.toFixed(1)}%`;
}

export async function fetchSubscriberCount(): Promise<number> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:subscriberCount`, STATS_TTL_MS, () => adapter.getSubscriberCount());
}

export type BroadcastStat = {
  id: string;
  subject: string;
  send_at: string;
  /** `click_rate_known` is false when the platform sent no click rate (click_rate is then a placeholder 0, not a real 0%). */
  stats: { click_rate: number; open_rate?: number; recipients?: number; click_rate_known?: boolean };
};

function toBroadcastStat(s: PlatformSend): BroadcastStat {
  return {
    id: s.id,
    subject: s.subject,
    send_at: s.sendAt ?? "",
    stats: { click_rate: s.clickRate ?? 0, open_rate: s.openRate, recipients: s.recipients, click_rate_known: s.clickRate !== undefined },
  };
}

/**
 * Below this recipient count, a "send" is almost certainly a test/preview
 * broadcast a creator fired at themselves or a tiny internal list before
 * scheduling the real one — not a real send. An unknown recipient count is
 * treated as real rather than excluded, since we'd rather keep an ambiguous
 * send than silently drop a real one.
 */
const MIN_REAL_SEND_RECIPIENTS = 100;

function isRealSend(b: BroadcastStat): boolean {
  return b.stats.recipients === undefined || b.stats.recipients >= MIN_REAL_SEND_RECIPIENTS;
}

/**
 * Completed sends within this account's realistic history, with
 * low-recipient test/preview sends filtered out at the source. Every
 * consumer of this list — the dashboard, a send's rank among all sends, and
 * the winning/losing subject-line examples — must agree on the same set of
 * "real" sends, or a test send skews a rank/count in one place while
 * correctly excluded in another.
 */
async function fetchAllBroadcastStats(): Promise<BroadcastStat[]> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:allBroadcastStats`, STATS_TTL_MS, async () => {
    const sends = await adapter.getRecentSends({ perPage: 25 });
    return sends.map(toBroadcastStat).filter(isRealSend);
  });
}

/** Real sends only, already filtered by fetchAllBroadcastStats. Sorted oldest first. */
export async function fetchDashboardSends(): Promise<BroadcastStat[]> {
  const all = await fetchAllBroadcastStats();
  const real = all.slice();
  real.sort((a, b) => new Date(a.send_at).getTime() - new Date(b.send_at).getTime());
  return real;
}

/**
 * Real sends between two dates for a given client, or null when its platform can't filter by date (the caller then falls
 * back to fetchDashboardSends and its limited history). Same test-send filtering as every other list here.
 */
export async function fetchSendsForRange(client: Client, range: { start: string; end: string }): Promise<BroadcastStat[] | null> {
  const adapter = getAdapterForClient(client);
  if (!adapter.supportsDateRange || !adapter.getSendsBetween) return null;
  const getBetween = adapter.getSendsBetween.bind(adapter);
  return cached(`${client.id}:sendsBetween:${range.start}:${range.end}`, STATS_TTL_MS, async () => {
    const sends = await getBetween(range.start, range.end);
    return sends.map(toBroadcastStat).filter(isRealSend).sort((a, b) => new Date(a.send_at).getTime() - new Date(b.send_at).getTime());
  });
}

export type GrowthStats = { newSubscribers: number; cancellations: number; netGrowth: number };

/** Real current-vs-prior window comparison, for the given number of days. */
export async function fetchGrowthStatsForWindow(days: number): Promise<GrowthStats> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:growthStats:${days}`, STATS_TTL_MS, async () => {
    const stats = await adapter.getGrowthStats(days);
    return { ...stats, netGrowth: stats.newSubscribers - stats.cancellations };
  });
}

export type SubscriberRow = { email: string; name?: string; date: string };

/** New or cancelled subscribers within the last `days` days, for the growth panel's expanded list. */
export async function fetchSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<SubscriberRow[]> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:subscribers:${kind}:${days}`, STATS_TTL_MS, () => adapter.getSubscribersForWindow(kind, days));
}

/**
 * The 8 most recent completed sends outside the seasonal crash windows,
 * formatted and sorted by click rate (matching the winners/losers style
 * used in prompts/subject.md).
 */
export async function fetchRecent8SubjectsWithRates(): Promise<string> {
  const all = await fetchAllBroadcastStats();
  const eligible = all.filter((b) => b.send_at && !isInSeasonalCrashWindow(b.send_at));
  eligible.sort((a, b) => new Date(b.send_at).getTime() - new Date(a.send_at).getTime());
  const recent8 = eligible.slice(0, 8);
  recent8.sort((a, b) => b.stats.click_rate - a.stats.click_rate);

  if (recent8.length === 0) return "(no eligible recent sends)";
  return recent8.map((b) => `- "${b.subject}" — ${formatClickRate(b.stats.click_rate)} click`).join("\n");
}

/** The most recently completed send, or null if there isn't one. */
export async function fetchLastIssueId(): Promise<string | null> {
  const adapter = await getAdapterForActiveClient();
  return adapter.getLastSendId();
}

export type LinkClickHistory = Map<string, number>;

/** Aggregated click counts per URL across every completed send this account has ever sent. */
export async function fetchLinkClickHistory(): Promise<LinkClickHistory> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:linkClickHistory`, STATS_TTL_MS, () => adapter.getLinkClickHistory());
}

export function formatLinkClickHistory(history: LinkClickHistory): string {
  if (history.size === 0) return "(no click history available)";
  return [...history.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([url, clicks]) => `- ${url} — ${clicks} clicks`)
    .join("\n");
}

/**
 * Short-TTL cached read of a send, for display/context use (the page-load
 * template fetch and filler-selection's "previous issue" lookup) where a
 * few seconds of staleness is fine. Publishing always calls the adapter's
 * uncached getSendContent directly so a draft is built from the real
 * current template, never a cached copy.
 */
export async function fetchBroadcastCached(id: string): Promise<PlatformSendContent> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:broadcast:${id}`, 30_000, () => adapter.getSendContent(id));
}

/** Reads one send's subject/preview/content for the Analyze page. */
export async function fetchBroadcastContentViaList(
  id: string,
): Promise<{ subject: string; preview_text: string; content: string }> {
  const broadcast = await fetchBroadcastCached(id);
  return { subject: broadcast.subject, preview_text: broadcast.previewText, content: broadcast.content };
}

export type LinkClickBreakdown = { url: string; clicks: number }[];

/** Per-link click counts for one specific send (not aggregated across sends). */
export async function fetchLinkClicksForBroadcast(id: string): Promise<LinkClickBreakdown> {
  const { clientId, adapter } = await activeClientAndAdapter();
  return cached(`${clientId}:linkClicksForBroadcast:${id}`, STATS_TTL_MS, () => adapter.getLinkClicksForSend(id));
}

export type BroadcastStatRank = {
  openRate: number;
  clickRate: number;
  rank: number;
  total: number;
  sendAt: string;
};

function rawPct(raw: number): number {
  return raw <= 1 ? raw * 100 : raw;
}

/** Open/click rate for one send plus its rank (by click rate) among all completed sends. */
export async function fetchStatsAndRankForBroadcast(id: string): Promise<BroadcastStatRank | null> {
  const all = await fetchAllBroadcastStats();
  const sorted = [...all].sort((a, b) => b.stats.click_rate - a.stats.click_rate);
  const idx = sorted.findIndex((b) => b.id === id);
  if (idx === -1) return null;
  const match = sorted[idx];
  return {
    openRate: rawPct(match.stats.open_rate ?? 0),
    clickRate: rawPct(match.stats.click_rate),
    rank: idx + 1,
    total: sorted.length,
    sendAt: match.send_at,
  };
}

/**
 * Live-computed winning/losing subject examples for the Analyze prompt —
 * same eligibility rule as fetchRecent8SubjectsWithRates (seasonal dip weeks
 * excluded so a low number from a bad month doesn't get "learned" as a
 * content failure — see CLAUDE.md), but ranked across the whole history
 * rather than only the most recent 8, and split into explicit winners/losers.
 */
export async function fetchWinnersAndLosers(): Promise<{ winners: string; losers: string }> {
  const all = await fetchAllBroadcastStats();
  const eligible = all.filter((b) => b.send_at && !isInSeasonalCrashWindow(b.send_at));
  const sorted = [...eligible].sort((a, b) => b.stats.click_rate - a.stats.click_rate);

  const format = (list: BroadcastStat[]) =>
    list.length === 0
      ? "(no eligible sends)"
      : list.map((b) => `- "${b.subject}" — ${formatClickRate(b.stats.click_rate)} click`).join("\n");

  const winners = sorted.slice(0, 5);
  const losers = sorted.slice(-4).reverse();
  return { winners: format(winners), losers: format(losers) };
}

/** Whether a URL has appeared as a link in any past send, for the "used before" badge (SEO/featured article). */
export async function fetchLinkClickHistoryUsedBeforeCheck(): Promise<Map<string, number>> {
  return fetchLinkClickHistory();
}

export type { PlatformSend, PlatformLinkClick, PlatformAudience };

/** Every audience/segment this account has, for future per-newsletter-type audience targeting (step 5). */
export async function fetchAudiences(): Promise<PlatformAudience[]> {
  const adapter = await getAdapterForActiveClient();
  return adapter.listAudiences();
}

export async function createDraftForActiveClient(args: {
  subject: string;
  previewText: string;
  content: string;
  emailTemplateId?: number;
  audienceId?: string;
  fromName?: string;
  fromEmail?: string;
  campaignTitle?: string;
}): Promise<{ id: string; confirmUrl: string; subject: string; content: string }> {
  const adapter = await getAdapterForActiveClient();
  return adapter.createDraft(args);
}

export async function fetchBroadcastForActiveClient(id: string): Promise<PlatformSendContent> {
  const adapter = await getAdapterForActiveClient();
  return adapter.getSendContent(id);
}
