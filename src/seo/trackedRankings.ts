// Tracked keyword rankings from the client's Ubersuggest rank-tracking project (the keywords it was set up to follow).
import type { Client } from "../clients/types.js";
import { callMcpToolOnce } from "../mcp/mcpCli.js";
import { cachedUbersuggestCall } from "./ubersuggestCache.js";
import { UBERSUGGEST_TOOL_PREFIX } from "./ubersuggestCli.js";

const DAY = 24 * 60 * 60 * 1000;
const US_LOC_ID = 2840;
// Same wording as the other Ubersuggest calls: without it the small model sometimes answers in text and never calls the tool.
const ONE_CALL = "Make no other tool calls, just that one ToolSearch and that one tool call, then stop, no summary needed.";

type RawPosition = { position: number | null; date?: string; url?: string | null };
type RawKeyword = { keyword: string; volume?: number | null; old_position?: RawPosition; new_position?: RawPosition };
export type RawPositionReport = { keywords?: RawKeyword[] };

export type RankingRow = { keyword: string; volume: number | null; start: number | null; end: number | null; url: string | null };
export type Rankings = {
  rows: RankingRow[];
  /** Latest date Ubersuggest checked any of these keywords inside the period. */
  asOf: string | null;
  improved: number;
  declined: number;
  top3: number;
  top10: number;
  ranking: number;
  tracked: number;
};

/** Places gained between the start and end of the period (positive = better). A keyword that newly ranks, or dropped out of the top 100, has no number of places. */
export function placesGained(r: Pick<RankingRow, "start" | "end">): number | null {
  return r.start !== null && r.end !== null ? r.start - r.end : null;
}

/** Pure shaper for Ubersuggest's rank-tracking report: counts are worked out here from the positions themselves, not taken from the report's own summary. */
export function shapeRankings(raw: RawPositionReport): Rankings | null {
  const rows: RankingRow[] = (raw.keywords ?? []).map((k) => ({
    keyword: k.keyword,
    volume: typeof k.volume === "number" ? k.volume : null,
    start: k.old_position?.position ?? null,
    end: k.new_position?.position ?? null,
    url: k.new_position?.url ?? k.old_position?.url ?? null,
  }));
  if (rows.length === 0) return null;
  // Ranking keywords first, best position on top; keywords outside the top 100 follow, biggest search volume first.
  rows.sort((a, b) => (a.end ?? 1e6) - (b.end ?? 1e6) || (b.volume ?? 0) - (a.volume ?? 0));
  const better = (r: RankingRow) => (r.end !== null && (r.start === null || r.end < r.start)) || false;
  const worse = (r: RankingRow) => (r.start !== null && (r.end === null || r.end > r.start)) || false;
  const dates = (raw.keywords ?? []).map((k) => k.new_position?.date ?? "").filter(Boolean).sort();
  return {
    rows,
    asOf: dates.length ? dates[dates.length - 1] : null,
    improved: rows.filter(better).length,
    declined: rows.filter(worse).length,
    top3: rows.filter((r) => r.end !== null && r.end <= 3).length,
    top10: rows.filter((r) => r.end !== null && r.end <= 10).length,
    ranking: rows.filter((r) => r.end !== null).length,
    tracked: rows.length,
  };
}

const bareDomain = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");

/** The Ubersuggest project whose domain is the client's website. Null when the client has none (no website, or it isn't tracked there). */
async function projectIdFor(client: Client): Promise<string | null> {
  if (!client.website) return null;
  const tool = `${UBERSUGGEST_TOOL_PREFIX}list_projects`;
  const list = await cachedUbersuggestCall(
    tool, {},
    () => callMcpToolOnce<{ projects?: Array<{ id: string; domain: string }> }>(tool, `call it with no arguments. ${ONE_CALL}`, 60_000),
    30 * DAY,
  );
  const want = bareDomain(client.website);
  return list.projects?.find((p) => bareDomain(p.domain) === want)?.id ?? null;
}

/** Tracked rankings at the start and end of a period. A finished period never changes, so it is fetched once and kept a month. */
export async function fetchTrackedRankings(client: Client, range: { start: string; end: string }, today: string): Promise<Rankings | null> {
  const id = await projectIdFor(client);
  if (!id) return null;
  const end = range.end > today ? today : range.end;
  const tool = `${UBERSUGGEST_TOOL_PREFIX}project_position_info`;
  const raw = await cachedUbersuggestCall(
    tool, { id, start: range.start, end },
    () =>
      callMcpToolOnce<RawPositionReport>(
        tool,
        `Call ${tool} with project_id "${id}", startDate "${range.start}", endDate "${end}", locId ${US_LOC_ID} and language "en". ${ONE_CALL}`,
        90_000,
      ),
    end < today ? 30 * DAY : DAY,
  );
  return shapeRankings(raw);
}
