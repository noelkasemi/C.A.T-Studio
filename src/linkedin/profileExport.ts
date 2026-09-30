import { parseLinkedinDate } from "./dates.js";
import type { DemoRow, Day, ParsedUpload, PersonDay, PersonPost } from "./types.js";

export const parsePct = (s: string): number => (/^\s*<\s*1/.test(String(s)) ? 0.5 : Number(String(s).replace(/[^0-9.]/g, "")) || 0);

export function nameHintFromFileName(fileName: string): string | null {
  const m = fileName.match(/^AggregateAnalytics_(.+?)_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}/);
  return m ? m[1] : null;
}

const num = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

export function parseProfileSheets(sheets: Record<string, string[][]>, fileName: string): Extract<ParsedUpload, { kind: "profile" }> | null {
  const disc = sheets["DISCOVERY"], eng = sheets["ENGAGEMENT"], fol = sheets["FOLLOWERS"];
  if (!disc || !eng || !fol) return null;

  const daily: Record<Day, PersonDay> = {};
  for (const r of eng.slice(1)) {
    const d = parseLinkedinDate(r[0]);
    if (d) daily[d] = { impressions: num(r[1]), engagements: num(r[2]) };
  }

  const newFollowers: Record<Day, number> = {};
  for (const r of fol.slice(3)) {
    const d = parseLinkedinDate(r[0]);
    if (d) newFollowers[d] = num(r[1]);
  }
  const totalMatch = String(fol[0]?.[0] ?? "").match(/Total followers on (\S+)/);
  const totalDate = totalMatch ? parseLinkedinDate(totalMatch[1]) : null;
  const followerTotal = totalDate ? { date: totalDate, total: num(fol[0][1]) } : null;

  const dates = Object.keys(daily).sort();
  const rangeMatch = String(disc[0]?.[1] ?? "").match(/(\S+)\s*-\s*(\S+)/);
  const from = (rangeMatch && parseLinkedinDate(rangeMatch[1])) || dates[0] || totalDate || "";
  const to = (rangeMatch && parseLinkedinDate(rangeMatch[2])) || dates[dates.length - 1] || totalDate || "";
  if (!from || !to) return null;

  const find = (label: string) => disc.find((r) => String(r[0]).trim().toLowerCase() === label);
  const discovery = { from, to, impressions: num(find("impressions")?.[1]), membersReached: num(find("members reached")?.[1]) };

  const byUrl = new Map<string, PersonPost>();
  for (const r of (sheets["TOP POSTS"] ?? []).slice(3)) {
    if (r[0]) {
      const p = byUrl.get(r[0]) ?? { url: r[0], publishedAt: parseLinkedinDate(r[1]), asOf: to };
      p.engagements = num(r[2]);
      byUrl.set(r[0], p);
    }
    if (r[4]) {
      const p = byUrl.get(r[4]) ?? { url: r[4], publishedAt: parseLinkedinDate(r[5]), asOf: to };
      p.impressions = num(r[6]);
      byUrl.set(r[4], p);
    }
  }

  const demoSheet = sheets["DEMOGRAPHICS"] ?? sheets["AUDIENCE DEMOGRAPHICS"] ?? [];
  const demographics: DemoRow[] = demoSheet.slice(1).filter((r) => r[0] && r[1]).map((r) => ({ category: r[0], value: r[1], pct: parsePct(r[2]) }));

  return { kind: "profile", nameHint: nameHintFromFileName(fileName), from, to, daily, newFollowers, followerTotal, discovery, posts: [...byUrl.values()], demographics };
}
