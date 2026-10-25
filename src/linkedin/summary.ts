import { addDays, daysBetween } from "./dates.js";
import type { Accepter, ClientLinkedin, Day, ImportRecord, PagePost, PageDay, Person, PersonData, PersonPost } from "./types.js";

export type Range = "7d" | "28d" | "90d" | "all";
export type Kpi = { value: number | null; prior: number | null };

export type PersonSummary = {
  id: string;
  name: string;
  hasData: boolean;
  from: string | null;
  to: string | null;
  kpis: { followers: Kpi; newFollowers: Kpi; impressions: Kpi; engagements: Kpi; membersReached: Kpi; sent: Kpi; accepted: Kpi; acceptanceRate: Kpi };
  followerSeries: Array<{ date: string; total: number | null; added: number }>;
  reachSeries: Array<{ date: string; impressions: number; engagements: number }>;
  outreach: {
    mode: "daily" | "weekly" | "none";
    daily: Array<{ date: string; sent: number; accepted: number }>;
    batches: Array<{ weekStart: string; sent: number; accepted: number; rate: number | null; accepters: Accepter[] }>;
    topTitles: Array<{ title: string; count: number }>;
  };
  topPosts: { byEngagements: PersonPost[]; byImpressions: PersonPost[] };
  demographics: { asOf: string; categories: Array<{ category: string; rows: Array<{ value: string; pct: number }> }> } | null;
};

export type PageSummary = {
  hasData: boolean;
  from: string | null;
  to: string | null;
  kpis: { followers: Kpi; newFollowers: Kpi; impressions: Kpi; uniqueImpressions: Kpi; clicks: Kpi; reactions: Kpi; comments: Kpi; reposts: Kpi; engagementRate: Kpi };
  series: Array<{ date: string; impressions: number; uniqueImpressions: number; clicks: number; reactions: number; comments: number; reposts: number }>;
  posts: PagePost[];
  best: PagePost | null;
};

export type LinkedinSummary = { range: Range; people: Person[]; profile: Record<string, PersonSummary>; page: PageSummary; imports: ImportRecord[]; hasAnyData: boolean };

/** `strict` (reports): a window the data doesn't fully cover shows no totals instead of a misleading partial sum, and top posts are limited to the window. */
export type SummaryWindow = { from: Day; to: Day; priorFrom: Day | null; priorTo: Day | null; strict?: boolean };

/** The window ends at the latest data date (exports lag), not today; the prior window is adjacent and equal length. */
export function windowFor(dates: string[], range: Range): SummaryWindow | null {
  if (dates.length === 0) return null;
  const sorted = [...dates].sort();
  const to = sorted[sorted.length - 1];
  if (range === "all") return { from: sorted[0], to, priorFrom: null, priorTo: null };
  const days = range === "7d" ? 7 : range === "28d" ? 28 : 90;
  const from = addDays(to, -(days - 1));
  const priorTo = addDays(from, -1);
  return { from, to, priorFrom: addDays(priorTo, -(days - 1)), priorTo };
}

const inRange = (d: string, from: Day | null, to: Day | null) => from !== null && to !== null && d >= from && d <= to;
const keysIn = (rec: Record<string, unknown>, from: Day | null, to: Day | null) => Object.keys(rec).filter((d) => inRange(d, from, to)).sort();

/** Follower totals per day, derived from the nearest known snapshot ± the new-follower counts between; null where the path has gaps. */
export function reconstructFollowers(totals: Record<string, number>, added: Record<string, number>, from: Day, to: Day): Array<{ date: string; total: number | null }> {
  const snaps = Object.keys(totals).sort();
  const out: Array<{ date: string; total: number | null }> = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (d in totals) {
      out.push({ date: d, total: totals[d] });
      continue;
    }
    let best: string | null = null;
    for (const s of snaps) if (best === null || Math.abs(daysBetween(d, s)) < Math.abs(daysBetween(d, best))) best = s;
    if (best === null) {
      out.push({ date: d, total: null });
      continue;
    }
    // Walk the days between the snapshot and d; every one needs a new-follower count, or the value would be invented.
    let total = totals[best];
    let covered = true;
    if (best > d) {
      for (let x = addDays(d, 1); x <= best; x = addDays(x, 1)) {
        if (!(x in added)) { covered = false; break; }
        total -= added[x];
      }
    } else {
      for (let x = addDays(best, 1); x <= d; x = addDays(x, 1)) {
        if (!(x in added)) { covered = false; break; }
        total += added[x];
      }
    }
    out.push({ date: d, total: covered ? total : null });
  }
  return out;
}

const sum = <T>(rec: Record<string, T>, from: Day | null, to: Day | null, pick: (v: T) => number): number =>
  keysIn(rec, from, to).reduce((a, d) => a + pick(rec[d]), 0);

/** Sum over a window, or null when the window is unknown or holds no records — "no data" must not read as zero. */
const sumOrNull = <T>(rec: Record<string, T>, from: Day | null, to: Day | null, pick: (v: T) => number): number | null =>
  keysIn(rec, from, to).length === 0 ? null : sum(rec, from, to, pick);

/**
 * A prior-period sum, but only when the data really covers that period: an export that starts a couple of days
 * before the prior window ends would otherwise read as "up 1500%". Coverage = the earliest record starts within
 * `tolerance` days of the window's start.
 */
const priorSum = <T>(rec: Record<string, T>, from: Day | null, to: Day | null, pick: (v: T) => number, tolerance = 3): number | null =>
  from === null || to === null || !covers(rec, from, to, tolerance) ? null : sumOrNull(rec, from, to, pick);

/** The records reach (within `tolerance` days) from the window's first day to its last — exports lag a couple of days, so a little slack at the end is normal. */
function covers<T>(rec: Record<string, T>, from: Day, to: Day, tolerance = 3): boolean {
  const keys = Object.keys(rec).sort();
  return keys.length > 0 && keys[0] <= addDays(from, tolerance) && keys[keys.length - 1] >= addDays(to, -tolerance);
}

/** A current-window sum that, in strict (report) mode, is null unless the data covers the whole window. */
const windowSum = <T>(rec: Record<string, T>, from: Day, to: Day, pick: (v: T) => number, strict: boolean, tolerance = 3): number | null =>
  strict && !covers(rec, from, to, tolerance) ? null : sumOrNull(rec, from, to, pick);

const kpi = (value: number | null, prior: number | null): Kpi => ({ value, prior });
const rate = (accepted: number, sent: number): number | null => (sent > 0 ? accepted / sent : null);
const titleOf = (t: string): string => {
  const first = t.split(/\||,| at | - /i)[0].trim();
  // The tracker sheet writes placeholders where LinkedIn had no title — they aren't a "who accepts" signal.
  return /^(—|-|–|\(?role not listed\)?|n\/a|none)?$/i.test(first) ? "" : first;
};

export function buildPersonSummary(p: Person, d: PersonData, range: Range, explicit?: SummaryWindow): PersonSummary {
  const dates = [
    ...Object.keys(d.daily), ...Object.keys(d.newFollowers), ...Object.keys(d.followerTotals),
    ...Object.keys(d.outreachDaily), ...Object.keys(d.outreachBatches),
  ];
  const w = explicit ?? windowFor(dates, range);
  const empty: PersonSummary = {
    id: p.id, name: p.name, hasData: false, from: null, to: null,
    kpis: { followers: kpi(null, null), newFollowers: kpi(null, null), impressions: kpi(null, null), engagements: kpi(null, null), membersReached: kpi(null, null), sent: kpi(null, null), accepted: kpi(null, null), acceptanceRate: kpi(null, null) },
    followerSeries: [], reachSeries: [],
    outreach: { mode: "none", daily: [], batches: [], topTitles: [] },
    topPosts: { byEngagements: [], byImpressions: [] },
    demographics: null,
  };
  const hasAnything = dates.length > 0 || Object.keys(d.posts).length > 0 || d.demographics.length > 0 || d.discovery.length > 0;
  if (!w) {
    return hasAnything ? { ...empty, hasData: true, ...postsAndDemo(d, null) } : empty;
  }
  const { from, to, priorFrom, priorTo } = w;
  const strict = !!w.strict;

  const sumDaily = (pick: (v: { impressions: number; engagements: number }) => number) => windowSum(d.daily, from, to, pick, strict);
  const priorDaily = (pick: (v: { impressions: number; engagements: number }) => number) => priorSum(d.daily, priorFrom, priorTo, pick);

  const totalsAt = (day: Day | null): number | null => (day ? reconstructFollowers(d.followerTotals, d.newFollowers, day, day)[0].total : null);
  const followerSeries = reconstructFollowers(d.followerTotals, d.newFollowers, from, to).map((x) => ({ ...x, added: d.newFollowers[x.date] ?? 0 }));

  const dailyIn = keysIn(d.outreachDaily, from, to);
  const batchesIn = keysIn(d.outreachBatches, from, to);
  const mode: "daily" | "weekly" | "none" = dailyIn.length ? "daily" : batchesIn.length ? "weekly" : "none";
  const outreachSum = (which: "sent" | "accepted"): number | null =>
    mode === "daily" ? windowSum(d.outreachDaily, from, to, (v) => v[which], strict) : mode === "weekly" ? windowSum(d.outreachBatches, from, to, (v) => v[which], strict, 7) : null;
  const outreachPrior = (which: "sent" | "accepted"): number | null =>
    mode === "daily" ? priorSum(d.outreachDaily, priorFrom, priorTo, (v) => v[which]) : mode === "weekly" ? priorSum(d.outreachBatches, priorFrom, priorTo, (v) => v[which], 7) : null;
  const sent = outreachSum("sent"), accepted = outreachSum("accepted");
  const sentP = outreachPrior("sent"), acceptedP = outreachPrior("accepted");

  const disc = d.discovery.filter((x) => x.to >= from && x.to <= to).sort((a, b) => (a.to < b.to ? 1 : -1))[0];

  const titleCounts = new Map<string, number>();
  for (const k of batchesIn) for (const a of d.outreachBatches[k].accepters) {
    const t = titleOf(a.title);
    if (t) titleCounts.set(t, (titleCounts.get(t) ?? 0) + 1);
  }

  return {
    id: p.id, name: p.name, hasData: true, from, to,
    kpis: {
      followers: kpi(totalsAt(to), totalsAt(priorTo)),
      newFollowers: kpi(windowSum(d.newFollowers, from, to, (v) => v, strict), priorSum(d.newFollowers, priorFrom, priorTo, (v) => v)),
      impressions: kpi(sumDaily((v) => v.impressions), priorDaily((v) => v.impressions)),
      engagements: kpi(sumDaily((v) => v.engagements), priorDaily((v) => v.engagements)),
      membersReached: kpi(disc ? disc.membersReached : null, null),
      sent: kpi(sent, sentP),
      accepted: kpi(accepted, acceptedP),
      acceptanceRate: kpi(sent === null ? null : rate(accepted ?? 0, sent), sentP === null ? null : rate(acceptedP ?? 0, sentP)),
    },
    followerSeries,
    reachSeries: keysIn(d.daily, from, to).map((k) => ({ date: k, ...d.daily[k] })),
    outreach: {
      mode,
      daily: dailyIn.map((k) => ({ date: k, ...d.outreachDaily[k] })),
      batches: batchesIn.reverse().map((k) => ({ ...d.outreachBatches[k], rate: rate(d.outreachBatches[k].accepted, d.outreachBatches[k].sent) })),
      topTitles: [...titleCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([title, count]) => ({ title, count })),
    },
    ...postsAndDemo(d, w),
  };
}

function postsAndDemo(d: PersonData, w: SummaryWindow | null): Pick<PersonSummary, "topPosts" | "demographics"> {
  // Report windows list only posts published inside the window (undated posts can't be placed, so they're left out).
  const posts = Object.values(d.posts).filter((p) => !w?.strict || (p.publishedAt !== null && p.publishedAt >= w.from && p.publishedAt <= w.to));
  const top = (key: "engagements" | "impressions") => posts.filter((x) => x[key] !== undefined).sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0)).slice(0, 8);
  const snap = [...d.demographics].sort((a, b) => (a.asOf < b.asOf ? 1 : -1))[0];
  let demographics: PersonSummary["demographics"] = null;
  if (snap) {
    const groups = new Map<string, Array<{ value: string; pct: number }>>();
    for (const r of snap.rows) {
      if (!groups.has(r.category)) groups.set(r.category, []);
      groups.get(r.category)!.push({ value: r.value, pct: r.pct });
    }
    demographics = { asOf: snap.asOf, categories: [...groups].map(([category, rows]) => ({ category, rows: rows.sort((a, b) => b.pct - a.pct).slice(0, 8) })) };
  }
  return { topPosts: { byEngagements: top("engagements"), byImpressions: top("impressions") }, demographics };
}

export function buildPageSummary(page: ClientLinkedin["page"], range: Range, explicit?: SummaryWindow): PageSummary {
  const dates = Object.keys(page.daily);
  const posts = Object.values(page.posts).sort((a, b) => (b.impressions ?? -1) - (a.impressions ?? -1));
  const w = explicit ?? windowFor(dates, range);
  const inWin = (p: { createdAt: Day | null }) => !w?.strict || (p.createdAt !== null && p.createdAt >= w.from && p.createdAt <= w.to);
  const best = posts.filter(inWin).find((x) => x.impressions !== null) ?? null;
  const nullKpi = kpi(null, null);
  if (!w) {
    return { hasData: posts.length > 0, from: null, to: null, kpis: { followers: nullKpi, newFollowers: nullKpi, impressions: nullKpi, uniqueImpressions: nullKpi, clicks: nullKpi, reactions: nullKpi, comments: nullKpi, reposts: nullKpi, engagementRate: nullKpi }, series: [], posts, best };
  }
  const strict = !!w.strict;
  const added = page.newFollowers ?? {};
  const totalsAt = (day: Day | null): number | null => (day ? reconstructFollowers(page.followerTotals ?? {}, added, day, day)[0].total : null);
  const both = (pick: (v: PageDay) => number) => kpi(windowSum(page.daily, w.from, w.to, pick, strict), priorSum(page.daily, w.priorFrom, w.priorTo, pick));
  const weighted = (f: Day | null, t: Day | null): number | null => {
    const days = keysIn(page.daily, f, t).map((k) => page.daily[k]).filter((v) => v.engagementRate !== null);
    const imp = days.reduce((a, v) => a + v.impressionsTotal, 0);
    return imp > 0 ? days.reduce((a, v) => a + (v.engagementRate as number) * v.impressionsTotal, 0) / imp : null;
  };
  return {
    hasData: true, from: w.from, to: w.to,
    kpis: {
      followers: kpi(totalsAt(w.to), totalsAt(w.priorTo)),
      newFollowers: kpi(windowSum(added, w.from, w.to, (v) => v, strict), priorSum(added, w.priorFrom, w.priorTo, (v) => v)),
      impressions: both((v) => v.impressionsTotal), uniqueImpressions: both((v) => v.uniqueImpressions), clicks: both((v) => v.clicks),
      reactions: both((v) => v.reactions), comments: both((v) => v.comments), reposts: both((v) => v.reposts),
      engagementRate: kpi(strict && !covers(page.daily, w.from, w.to) ? null : weighted(w.from, w.to), w.priorFrom && w.priorTo && covers(page.daily, w.priorFrom, w.priorTo) ? weighted(w.priorFrom, w.priorTo) : null),
    },
    series: keysIn(page.daily, w.from, w.to).map((k) => ({ date: k, impressions: page.daily[k].impressionsTotal, uniqueImpressions: page.daily[k].uniqueImpressions, clicks: page.daily[k].clicks, reactions: page.daily[k].reactions, comments: page.daily[k].comments, reposts: page.daily[k].reposts })),
    posts, best,
  };
}

export function buildSummary(cd: ClientLinkedin, range: Range): LinkedinSummary {
  const emptyPd = (): PersonData => ({ daily: {}, newFollowers: {}, followerTotals: {}, discovery: [], posts: {}, demographics: [], outreachDaily: {}, outreachBatches: {} });
  const profile: Record<string, PersonSummary> = {};
  for (const p of cd.people) profile[p.id] = buildPersonSummary(p, cd.persons[p.id] ?? emptyPd(), range);
  const page = buildPageSummary(cd.page, range);
  return { range, people: cd.people, profile, page, imports: cd.imports.slice(0, 20), hasAnyData: page.hasData || Object.values(profile).some((x) => x.hasData) };
}

/** The same summary for an explicit window (e.g. a calendar month and the month before) instead of "the last N days of data". */
export function buildLinkedinForWindow(cd: ClientLinkedin, win: SummaryWindow): LinkedinSummary {
  const emptyPd = (): PersonData => ({ daily: {}, newFollowers: {}, followerTotals: {}, discovery: [], posts: {}, demographics: [], outreachDaily: {}, outreachBatches: {} });
  const profile: Record<string, PersonSummary> = {};
  for (const p of cd.people) profile[p.id] = buildPersonSummary(p, cd.persons[p.id] ?? emptyPd(), "all", win);
  const page = buildPageSummary(cd.page, "all", win);
  return { range: "all", people: cd.people, profile, page, imports: [], hasAnyData: page.hasData || Object.values(profile).some((x) => x.hasData) };
}
