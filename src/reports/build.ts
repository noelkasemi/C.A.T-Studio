import type { Client } from "../clients/types.js";
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";
import { Ga4NoPropertyError, Ga4NotConnectedError } from "../ga4/ga4Auth.js";
import { todayIso } from "../linkedin/dates.js";
import { brandFor } from "./brand.js";
import { buildCallouts, pickHighlights } from "./callouts.js";
import { monthLabel, monthWindows, type MonthWindows } from "./period.js";
import type { Report, Section } from "./types.js";

export type Collector = (client: Client, w: MonthWindows, today: string) => Promise<Section>;
export type Collectors = { traffic: Collector; search: Collector; newsletter: Collector; linkedin: Collector };

const TITLES: Record<keyof Collectors, string> = { traffic: "Website traffic", search: "Search performance", newsletter: "Newsletters", linkedin: "LinkedIn" };

/** A plain-language reason for a source that couldn't be read — connection problems are named, never shown as zeros. */
export function reasonFor(err: unknown): string {
  if (err instanceof GoogleAuthExpiredError) return "Google connection expired — reconnect it in the client's profile.";
  if (err instanceof Ga4NotConnectedError || err instanceof Ga4NoPropertyError) return err.message;
  const msg = err instanceof Error ? err.message : "unknown error";
  if (/\b(502|503|504)\b/.test(msg)) return "The data source is temporarily unavailable — try Refresh in a moment.";
  return `Couldn't load this section: ${msg.slice(0, 160)}`;
}

/** Builds one month's report; every source is independent, so one failing never takes the report down. */
export async function buildMonthlyReport(client: Client, month: string, collectors?: Collectors, now = new Date()): Promise<Report> {
  const w = monthWindows(month); // throws on a malformed month
  const c = collectors ?? (await import("./collect.js")).collectors;
  const today = todayIso(now);
  const run = async (id: keyof Collectors): Promise<Section> => {
    try {
      return await c[id](client, w, today);
    } catch (err) {
      return { id, title: TITLES[id], available: false, reason: reasonFor(err), metrics: [] };
    }
  };
  const sections = await Promise.all((["traffic", "search", "newsletter", "linkedin"] as const).map(run));
  // A month still in progress would read as a collapse against a full prior month — no generated claims for it.
  const monthToDate = w.current.end >= today;
  const callouts = monthToDate ? [] : buildCallouts(sections);
  return {
    month: w.month,
    monthLabel: w.label,
    monthToDate,
    compare: { priorLabel: monthLabel(w.prior.month), yoyLabel: monthLabel(w.yoy.month) },
    client: { id: client.id, name: client.name, website: client.website ?? null },
    brand: brandFor(client),
    generatedAt: now.toISOString(),
    sections,
    callouts,
    highlights: pickHighlights(callouts, 4),
  };
}
