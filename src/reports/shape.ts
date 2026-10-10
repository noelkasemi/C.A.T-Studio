// Pure shaping of raw source data into report sections (no network — collectors in collect.ts feed these).
import { risingQueries } from "./callouts.js";
import type { Format, Metric, Section } from "./types.js";
import type { LinkedinSummary, Kpi, PersonSummary } from "../linkedin/summary.js";

const metric = (key: string, label: string, value: number | null, prior: number | null, yoy: number | null, format: Format): Metric => ({ key, label, value, prior, yoy, format });
const rate = (a: number, b: number): number | null => (b > 0 ? a / b : null);

// ---------- traffic (GA4) ----------
export type TrafficKpis = { sessions: number; engagedSessions: number; engagementRate: number | null; keyEvents: number; avgSessionSeconds: number };
type ChannelRow = { channel: string; sessions: number; engagedSessions: number; keyEvents: number };

export function shapeTraffic(i: {
  cur: TrafficKpis; prior: TrafficKpis | null; yoy: TrafficKpis | null;
  channelsCur: ChannelRow[]; channelsPrior: ChannelRow[];
  daily: Array<{ date: string; sessions: number; engagedSessions: number }>;
  pages: Array<{ path: string; sessions: number; engagedSessions: number; keyEvents: number }>;
  partial?: boolean;
}): Section {
  const g = <T extends keyof TrafficKpis>(key: T, label: string, format: Format) => metric(key, label, i.cur[key], i.prior?.[key] ?? null, i.yoy?.[key] ?? null, format);
  const priorBy = new Map(i.channelsPrior.map((c) => [c.channel, c.sessions]));
  return {
    id: "traffic", title: "Website traffic", available: true, partial: i.partial,
    metrics: [g("sessions", "Sessions", "int"), g("engagedSessions", "Engaged sessions", "int"), g("engagementRate", "Engagement rate", "pct"), g("keyEvents", "Key events", "int"), g("avgSessionSeconds", "Avg. session time", "seconds")],
    channels: i.channelsCur.map((c) => ({ channel: c.channel, sessions: c.sessions, priorSessions: priorBy.get(c.channel) ?? null, engagementRate: rate(c.engagedSessions, c.sessions), keyEvents: c.keyEvents })),
    daily: i.daily,
    pages: i.pages.slice(0, 10).map((p) => ({ path: p.path, sessions: p.sessions, engagementRate: rate(p.engagedSessions, p.sessions), keyEvents: p.keyEvents })),
  };
}

// ---------- search (GSC) ----------
type GscRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };
export type SearchTotals = { clicks: number; impressions: number; ctr: number | null; position: number | null };

/** Totals from a dimensionless GSC report; position is impression-weighted (a 10,000-impression query outweighs a 3-impression one). */
export function totalsFromRows(rows: GscRow[]): SearchTotals | null {
  if (rows.length === 0) return null;
  const clicks = rows.reduce((a, r) => a + (r.clicks ?? 0), 0);
  const impressions = rows.reduce((a, r) => a + (r.impressions ?? 0), 0);
  const weighted = rows.reduce((a, r) => a + (r.position ?? 0) * (r.impressions ?? 0), 0);
  return { clicks, impressions, ctr: rate(clicks, impressions), position: impressions > 0 ? weighted / impressions : null };
}

export function shapeSearch(i: { totalsCur: GscRow[]; totalsPrior: GscRow[]; totalsYoy: GscRow[]; daily: GscRow[]; pages: GscRow[]; queriesCur: GscRow[]; queriesPrior: GscRow[]; partial?: boolean }): Section {
  const cur = totalsFromRows(i.totalsCur), prior = totalsFromRows(i.totalsPrior), yoy = totalsFromRows(i.totalsYoy);
  const g = (key: keyof SearchTotals, label: string, format: Format) => metric(key, label, cur?.[key] ?? null, prior?.[key] ?? null, yoy?.[key] ?? null, format);
  const q = (rows: GscRow[]) => rows.map((r) => ({ query: r.keys?.[0] ?? "", impressions: r.impressions ?? 0, clicks: r.clicks ?? 0, position: r.position ?? 0 })).filter((r) => r.query);
  const queriesCur = q(i.queriesCur);
  return {
    id: "search", title: "Search performance", available: cur !== null, reason: cur ? undefined : "Search Console returned no data for this period.", partial: i.partial,
    metrics: [g("clicks", "Search clicks", "int"), g("impressions", "Impressions", "int"), g("ctr", "Click-through rate", "pct"), g("position", "Average position", "position")],
    daily: i.daily.map((r) => ({ date: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0 })).filter((r) => r.date),
    topPages: i.pages.slice(0, 10).map((r) => ({ page: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, position: r.position ?? 0 })),
    topQueries: queriesCur.slice(0, 10),
    risingQueries: risingQueries(queriesCur, q(i.queriesPrior), 5),
  };
}

// ---------- newsletters ----------
/** Kit reports rates as percents (55.17), Mailchimp as fractions (0.5517); the report always works in fractions. */
export function toFraction(platform: "Kit" | "Mailchimp", raw: number | undefined): number | undefined {
  if (raw === undefined || !Number.isFinite(raw)) return undefined;
  return platform === "Kit" ? raw / 100 : raw;
}

type Send = { id: string; subject: string; sendAt: string | null; recipients?: number; openRate?: number; clickRate?: number };
type Win = { start: string; end: string };

/** Per-audience copies of one send (same subject, same day) are one newsletter: recipients add up, rates stay recipient-weighted. */
function groupSends(sends: Send[]): Array<Send & { variants: number; memberIds: string[] }> {
  const groups = new Map<string, Send[]>();
  for (const s of sends) {
    const key = `${(s.sendAt ?? "").slice(0, 10)}|${s.subject.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].map((g) => ({
    ...g[0],
    recipients: g.some((x) => x.recipients !== undefined) ? g.reduce((a, x) => a + (x.recipients ?? 0), 0) : undefined,
    openRate: avgRate(g, "openRate") ?? undefined,
    clickRate: avgRate(g, "clickRate") ?? undefined,
    variants: g.length,
    memberIds: g.map((x) => x.id),
  }));
}

const inWindow = (sendAt: string | null, w: Win) => !!sendAt && sendAt.slice(0, 10) >= w.start && sendAt.slice(0, 10) <= w.end;

/** Recipient-weighted average when recipient counts exist, else a plain average. */
function avgRate(sends: Send[], key: "openRate" | "clickRate"): number | null {
  const rows = sends.filter((s) => typeof s[key] === "number");
  if (rows.length === 0) return null;
  const w = rows.reduce((a, s) => a + (s.recipients ?? 0), 0);
  if (w > 0) return rows.reduce((a, s) => a + (s[key] as number) * (s.recipients ?? 0), 0) / w;
  return rows.reduce((a, s) => a + (s[key] as number), 0) / rows.length;
}

export function shapeNewsletter(i: { sends: Send[]; prevSends: Send[]; window: Win; prevWindow: Win; sessionsBySendId: Record<string, number>; subscribers: number | null; netGrowth: number | null; priorNetGrowth?: number | null; historyStart?: string | null }): Section {
  // The platform list is only the most recent sends. A period that starts before it can't be counted, and a prior period that does can't be compared.
  if (i.historyStart && i.window.start < i.historyStart) {
    return { id: "newsletter", title: "Newsletters", available: false, reason: `Newsletter history only reaches back to ${i.historyStart}, so this period can't be counted reliably.`, metrics: [] };
  }
  const priorKnown = !(i.historyStart && i.prevWindow.start < i.historyStart);
  const cur = groupSends(i.sends.filter((s) => inWindow(s.sendAt, i.window))).sort((a, b) => (a.sendAt ?? "").localeCompare(b.sendAt ?? ""));
  const prev = groupSends(i.prevSends.filter((s) => inWindow(s.sendAt, i.prevWindow)));
  if (cur.length === 0) return { id: "newsletter", title: "Newsletters", available: false, reason: "No newsletters were sent in this period.", metrics: [] };
  const sessionsOf = (s: { memberIds: string[] }): number | null => (s.memberIds.some((id) => id in i.sessionsBySendId) ? s.memberIds.reduce((a, id) => a + (i.sessionsBySendId[id] ?? 0), 0) : null);
  const sessionsKnown = cur.filter((s) => sessionsOf(s) !== null);
  return {
    id: "newsletter", title: "Newsletters", available: true,
    metrics: [
      metric("sends", "Newsletters sent", cur.length, priorKnown ? prev.length || null : null, null, "int"),
      metric("openRate", "Avg. open rate", avgRate(cur, "openRate"), priorKnown ? avgRate(prev, "openRate") : null, null, "pct"),
      metric("clickRate", "Avg. click rate", avgRate(cur, "clickRate"), priorKnown ? avgRate(prev, "clickRate") : null, null, "pct"),
      metric("sessions", "Site sessions from newsletters", sessionsKnown.length ? sessionsKnown.reduce((a, s) => a + (sessionsOf(s) ?? 0), 0) : null, null, null, "int"),
      metric("subscribers", "Subscribers (today)", i.subscribers, null, null, "int"),
      // Only a positive prior gives a sensible percentage change; a zero or negative one would turn a recovery into a "fall".
      metric("netGrowth", "Net subscriber growth", i.netGrowth, i.priorNetGrowth != null && i.priorNetGrowth > 0 ? i.priorNetGrowth : null, null, "int"),
    ],
    sends: cur.map((s) => ({ id: s.id, subject: s.subject.trim(), sendAt: s.sendAt, recipients: s.recipients ?? null, openRate: s.openRate ?? null, clickRate: s.clickRate ?? null, sessions: sessionsOf(s), variants: s.variants })),
  };
}

// ---------- LinkedIn ----------
const k = (key: string, label: string, kp: Kpi, format: Format): Metric => metric(key, label, kp.value, kp.prior, null, format);

function personMetrics(p: PersonSummary): Metric[] {
  return [
    k("followers", "Followers", p.kpis.followers, "int"), k("newFollowers", "New followers", p.kpis.newFollowers, "int"),
    k("impressions", "Impressions", p.kpis.impressions, "int"), k("engagements", "Engagements", p.kpis.engagements, "int"),
    k("sent", "Invitations sent", p.kpis.sent, "int"), k("accepted", "Accepted", p.kpis.accepted, "int"), k("acceptanceRate", "Acceptance rate", p.kpis.acceptanceRate, "pct"),
  ];
}

export function shapeLinkedin(s: LinkedinSummary): Section {
  const people = s.people.map((p) => ({ id: p.id, name: p.name, metrics: personMetrics(s.profile[p.id]), topPosts: s.profile[p.id].topPosts.byImpressions.slice(0, 3) }));
  const pg = s.page.kpis;
  const page = { metrics: [k("impressions", "Impressions", pg.impressions, "int"), k("clicks", "Clicks", pg.clicks, "int"), k("reactions", "Reactions", pg.reactions, "int"), k("engagementRate", "Engagement rate", pg.engagementRate, "pct")], best: s.page.best };
  const hasValue = (ms: Metric[]) => ms.some((m) => m.value !== null);
  const anyData = people.some((p) => hasValue(p.metrics)) || hasValue(page.metrics);
  const flat = [
    ...people.flatMap((p) => p.metrics.filter((m) => ["followers", "impressions", "engagements", "accepted"].includes(m.key)).map((m) => ({ ...m, key: `${p.id}:${m.key}`, label: `${p.name} — ${m.label.toLowerCase()}` }))),
    ...page.metrics.filter((m) => m.key === "impressions" || m.key === "clicks").map((m) => ({ ...m, key: `page:${m.key}`, label: `Company page ${m.label.toLowerCase()}` })),
  ];
  return anyData
    ? { id: "linkedin", title: "LinkedIn", available: true, metrics: flat, people, page }
    : { id: "linkedin", title: "LinkedIn", available: false, reason: "No LinkedIn data for this period — import exports in the LinkedIn tool.", metrics: [] };
}
