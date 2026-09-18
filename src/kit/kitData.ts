import { callKitToolOnce, callKitToolMany, fetchBroadcastExact, KIT_TOOL_PREFIX, type KitBroadcast } from "./kitCli.js";
import { cached } from "./cache.js";

const STATS_TTL_MS = 5 * 60_000;

/** Seasonal performance-crash windows (month/day, year-agnostic) — see CLAUDE.md. */
function isInSeasonalCrashWindow(isoDate: string): boolean {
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
  return cached("subscriberCount", STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}get_growth_stats`;
    const parsed = await callKitToolOnce<{ stats: { subscribers: number } }>(
      toolName,
      `Call the Kit get_growth_stats tool with no date range arguments (use its defaults). Make only that one tool call, then stop.`,
      30_000,
    );
    return parsed.stats.subscribers;
  });
}

export type BroadcastStat = {
  id: number;
  subject: string;
  send_at: string;
  stats: { click_rate: number; open_rate?: number; recipients?: number; total_recipients?: number };
};

/**
 * Below this recipient count, a "send" is almost certainly a test/preview
 * broadcast a creator fired at themselves or a tiny internal list before
 * scheduling the real one — not a real send. An unknown recipient count is
 * treated as real rather than excluded, since we'd rather keep an ambiguous
 * send than silently drop a real one.
 */
const MIN_REAL_SEND_RECIPIENTS = 100;

function isRealSend(b: BroadcastStat): boolean {
  const recipients = b.stats.recipients ?? b.stats.total_recipients;
  return recipients === undefined || recipients >= MIN_REAL_SEND_RECIPIENTS;
}

/**
 * Completed broadcasts within this account's realistic history (single page
 * covers it — see CLAUDE.md, ~21 sends), with low-recipient test/preview
 * broadcasts filtered out here at the source. Every consumer of this list —
 * the dashboard, a broadcast's rank among all sends, and the winning/losing
 * subject-line examples — must agree on the same set of "real" sends, or a
 * test send skews a rank/count in one place while correctly excluded in
 * another (e.g. dashboard reads 21 sends while a rank read against the
 * unfiltered 23 disagreed with it).
 */
async function fetchAllBroadcastStats(): Promise<BroadcastStat[]> {
  return cached("allBroadcastStats", STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}get_stats_for_a_list_of_broadcasts`;
    const parsed = await callKitToolOnce<{ broadcasts: BroadcastStat[] }>(
      toolName,
      `Call the Kit get_stats_for_a_list_of_broadcasts tool with status="completed" and per_page=25. Make only that one tool call, then stop.`,
      60_000,
    );
    return parsed.broadcasts.filter(isRealSend);
  });
}

/** Real sends only, already filtered by fetchAllBroadcastStats. Sorted oldest first. */
export async function fetchDashboardSends(): Promise<BroadcastStat[]> {
  const all = await fetchAllBroadcastStats();
  const real = all.slice();
  real.sort((a, b) => new Date(a.send_at).getTime() - new Date(b.send_at).getTime());
  return real;
}

export { isInSeasonalCrashWindow };

export type GrowthStats = { newSubscribers: number; cancellations: number; netGrowth: number };

/** Real current-vs-prior window comparison from Kit, for the given number of days. */
export async function fetchGrowthStatsForWindow(days: number): Promise<GrowthStats> {
  return cached(`growthStats:${days}`, STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}get_growth_stats`;
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit get_growth_stats tool for the ${days}-day period from ${start.toISOString().slice(0, 10)} to ` +
        `${end.toISOString().slice(0, 10)} (starting_date / ending_date, or the tool's closest equivalent date-range ` +
        `arguments — use whatever this tool's schema calls them). Make only that one tool call, then stop.`,
      30_000,
    );
    const stats = parsed.stats ?? parsed;
    const newSubscribers = stats.new_subscribers ?? stats.subscribers ?? stats.new_subscriber_count ?? 0;
    const cancellations = stats.cancellations ?? stats.unsubscribes ?? stats.cancelled ?? 0;
    return { newSubscribers, cancellations, netGrowth: newSubscribers - cancellations };
  });
}

export type SubscriberRow = { email: string; name?: string; date: string };

/** New or cancelled subscribers within the last `days` days, for the growth panel's expanded list. */
export async function fetchSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<SubscriberRow[]> {
  return cached(`subscribers:${kind}:${days}`, STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}filter_subscribers`;
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const statusInstruction =
      kind === "new"
        ? `subscribers created between ${start.toISOString().slice(0, 10)} and ${end.toISOString().slice(0, 10)}`
        : `subscribers with a cancelled/unsubscribed status, whose cancellation date falls between ` +
          `${start.toISOString().slice(0, 10)} and ${end.toISOString().slice(0, 10)}`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit filter_subscribers tool for ${statusInstruction}, with per_page=100. Make only that one tool call, then stop.`,
      60_000,
    );
    const subs: any[] = parsed.subscribers ?? [];
    const startMs = start.getTime();
    const endMs = end.getTime();
    // Hard clamp to the requested window — the underlying tool call is a
    // natural-language instruction and isn't guaranteed to actually filter
    // by date, so this is the real enforcement point.
    return subs
      .map((s) => ({
        email: s.email_address ?? s.email ?? "",
        name: s.first_name ?? s.name ?? undefined,
        date: s.created_at ?? s.cancelled_at ?? s.date ?? "",
      }))
      .filter((s) => {
        const ms = new Date(s.date).getTime();
        return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
      });
  });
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

export type BroadcastSummary = { id: number; subject: string; send_at: string | null; status: string };

/**
 * Cached (with in-flight dedup) because fetchLastIssueId and
 * fetchLinkClickHistory both call this and, for filler-selection, run
 * concurrently via Promise.all — without the cache that fired two identical
 * list_broadcasts CLI turns for the same data on every click.
 */
async function fetchCompletedBroadcastList(): Promise<BroadcastSummary[]> {
  return cached("completedBroadcastList", STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}list_broadcasts`;
    const parsed = await callKitToolOnce<{ broadcasts: BroadcastSummary[] }>(
      toolName,
      `Call the Kit list_broadcasts tool with status="completed" and per_page=100. Make only that one tool call, then stop.`,
      60_000,
    );
    return parsed.broadcasts;
  });
}

/** The most recently completed broadcast (i.e. "last issue"), or null if there isn't one. */
export async function fetchLastIssueId(): Promise<number | null> {
  const list = await fetchCompletedBroadcastList();
  const withDates = list.filter((b) => b.send_at);
  if (withDates.length === 0) return null;
  withDates.sort((a, b) => new Date(b.send_at as string).getTime() - new Date(a.send_at as string).getTime());
  return withDates[0].id;
}

export type LinkClickHistory = Map<string, number>;

/**
 * Aggregated click counts per URL across every completed broadcast this
 * account has ever sent — one Kit tool call per broadcast, run in a single
 * claude -p turn so we're not spawning N subprocesses. This is the most
 * expensive Kit lookup (one call per historical send), so it's cached
 * alongside the other stats reads rather than re-run on every
 * filler-selection click.
 */
export async function fetchLinkClickHistory(): Promise<LinkClickHistory> {
  return cached("linkClickHistory", STATS_TTL_MS, async () => {
    const broadcasts = await fetchCompletedBroadcastList();
    const history: LinkClickHistory = new Map();
    if (broadcasts.length === 0) return history;

    const toolName = `${KIT_TOOL_PREFIX}get_link_clicks_for_a_broadcast`;
    const ids = broadcasts.map((b) => b.id);
    const instruction =
      `Call the Kit get_link_clicks_for_a_broadcast tool once for each of these broadcast ids, with per_page=100 ` +
      `each time: ${JSON.stringify(ids)}. Make exactly one call per id, in any order, then stop — no summary needed.`;

    const calls = await callKitToolMany(toolName, instruction, 240_000);

    for (const call of calls) {
      let parsed: any;
      try {
        parsed = JSON.parse(call.resultText);
      } catch {
        continue;
      }
      // Same response shape as fetchLinkClicksForBroadcast: nested under
      // broadcast.clicks, with the count under unique_clicks.
      const links: Array<{ url?: string; unique_clicks?: number; clicks?: number; click_count?: number }> =
        parsed.broadcast?.clicks ?? parsed.clicks ?? parsed.links ?? [];
      for (const link of links) {
        const url = link.url;
        if (!url) continue;
        const clicks = link.unique_clicks ?? link.clicks ?? link.click_count ?? 0;
        history.set(url, (history.get(url) ?? 0) + clicks);
      }
    }

    return history;
  });
}

export function formatLinkClickHistory(history: LinkClickHistory): string {
  if (history.size === 0) return "(no click history available)";
  return [...history.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([url, clicks]) => `- ${url} — ${clicks} clicks`)
    .join("\n");
}

/**
 * Short-TTL cached read of a broadcast, for display/context use (the page-
 * load template fetch and filler-selection's "previous issue" lookup) where
 * a few seconds of staleness is fine. Publishing always calls the uncached
 * fetchBroadcastExact directly so a draft is built from the real current
 * template in Kit, never a cached copy.
 */
export async function fetchBroadcastCached(id: number): Promise<KitBroadcast> {
  return cached(`broadcast:${id}`, 30_000, () => fetchBroadcastExact(id));
}

/**
 * Reads one broadcast's subject/preview/content for the Analyze page.
 *
 * list_broadcasts with include=["content"] (the source CLAUDE.md originally
 * called for) has no reliable single-id filter in practice: without one, the
 * model falls back to listing every completed broadcast with content
 * attached, which for this account is large enough (750k+ characters in
 * testing) to exceed the Kit tool's own output token limit and fail outright.
 * get_broadcast (already used by Compose/Publish for the same kind of single-
 * broadcast content read) fetches exactly one broadcast, sidestepping that
 * entirely — reusing the cached wrapper already defined for it.
 */
export async function fetchBroadcastContentViaList(
  id: number,
): Promise<{ subject: string; preview_text: string; content: string }> {
  const broadcast = await fetchBroadcastCached(id);
  return { subject: broadcast.subject, preview_text: broadcast.preview_text, content: broadcast.content };
}

export type LinkClickBreakdown = { url: string; clicks: number }[];

/** Per-link click counts for one specific broadcast (not aggregated across sends). */
export async function fetchLinkClicksForBroadcast(id: number): Promise<LinkClickBreakdown> {
  return cached(`linkClicksForBroadcast:${id}`, STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}get_link_clicks_for_a_broadcast`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit get_link_clicks_for_a_broadcast tool for broadcast id ${id} with per_page=100. Make only that one tool call, then stop.`,
      30_000,
    );
    // The real response nests the array under broadcast.clicks (confirmed by
    // direct inspection), not a top-level "links"/"clicks" field — the old
    // code only checked the top level, so it silently matched nothing and
    // returned [] with no error at all. Each entry's count is unique_clicks.
    const links: Array<{ url?: string; unique_clicks?: number; clicks?: number; click_count?: number }> =
      parsed.broadcast?.clicks ?? parsed.clicks ?? parsed.links ?? [];
    return links
      .filter((l) => !!l.url)
      .map((l) => ({ url: l.url as string, clicks: l.unique_clicks ?? l.clicks ?? l.click_count ?? 0 }))
      .sort((a, b) => b.clicks - a.clicks);
  });
}

export type BroadcastStatRank = {
  openRate: number;
  clickRate: number;
  rank: number;
  total: number;
  sendAt: string;
};

/** Open/click rate for one broadcast plus its rank (by click rate) among all completed sends. */
export async function fetchStatsAndRankForBroadcast(id: number): Promise<BroadcastStatRank | null> {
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

function rawPct(raw: number): number {
  return raw <= 1 ? raw * 100 : raw;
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
