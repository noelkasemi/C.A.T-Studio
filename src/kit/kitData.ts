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

export type BroadcastStat = { id: number; subject: string; send_at: string; stats: { click_rate: number } };

/** Completed broadcasts within this account's realistic history (single page covers it — see CLAUDE.md, ~21 sends). */
async function fetchAllBroadcastStats(): Promise<BroadcastStat[]> {
  return cached("allBroadcastStats", STATS_TTL_MS, async () => {
    const toolName = `${KIT_TOOL_PREFIX}get_stats_for_a_list_of_broadcasts`;
    const parsed = await callKitToolOnce<{ broadcasts: BroadcastStat[] }>(
      toolName,
      `Call the Kit get_stats_for_a_list_of_broadcasts tool with status="completed" and per_page=25. Make only that one tool call, then stop.`,
      60_000,
    );
    return parsed.broadcasts;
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
      const links: Array<{ url?: string; clicks?: number; click_count?: number }> = parsed.links ?? parsed.clicks ?? [];
      for (const link of links) {
        const url = link.url;
        if (!url) continue;
        const clicks = link.clicks ?? link.click_count ?? 0;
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
