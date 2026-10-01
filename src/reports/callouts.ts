import type { Callout, Format, Metric, Section, SectionId } from "./types.js";

export type QueryRow = { query: string; impressions: number; clicks: number; position: number };

/** Relative change, or null when there's no usable baseline — a zero/unknown prior must never produce a growth claim. */
export function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0 || !Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  return (cur - prev) / prev;
}

const trim = (s: string) => s.replace(/\.0$/, "");
const trimZeros = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);

export function fmtMetric(v: number | null, format: Format): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  switch (format) {
    case "pct":
      return `${trimZeros(v * 100 < 10 ? (v * 100).toFixed(2) : (v * 100).toFixed(1))}%`;
    case "position":
      return trim(v.toFixed(1));
    case "seconds": {
      const t = Math.round(v);
      return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    }
    default:
      return Math.round(v).toLocaleString("en-US");
  }
}

const BIG_JUMP = 10; // a relative change above this (1,000%) is worded as a jump, not a percentage
const pctText = (x: number) => `${trim((Math.abs(x) * 100).toFixed(1))}%`;

/** A sentence for a metric's month-over-month move (≥ 5%), with a year-over-year clause when that moved ≥ 10%. */
export function metricCallout(section: SectionId, m: Metric): Callout | null {
  const ch = pctChange(m.value, m.prior);
  if (ch === null || Math.abs(ch) < 0.05) return null;
  const lowerIsBetter = m.format === "position";
  const rising = ch > 0;
  const good = lowerIsBetter ? !rising : rising;
  const now = fmtMetric(m.value, m.format);
  const before = fmtMetric(m.prior, m.format);
  // A tenfold-plus rise is almost always a tiny starting number (26 -> 2,571), and "rose 9,788.5%" reads as a mistake: say it plainly.
  let text = lowerIsBetter
    ? `${m.label} ${good ? "improved" : "slipped"} from ${before} to ${now}`
    : ch > BIG_JUMP
      ? `${m.label} jumped to ${now} (from ${before})`
      : `${m.label} ${rising ? "rose" : "fell"} ${pctText(ch)} to ${now} (from ${before})`;
  const yc = pctChange(m.value, m.yoy);
  if (yc !== null && Math.abs(yc) >= 0.1) {
    const yGood = lowerIsBetter ? yc < 0 : yc > 0;
    const sameWay = yc > 0 === rising;
    text += lowerIsBetter ? `, ${yGood ? "better" : "worse"} than a year ago (${fmtMetric(m.yoy, m.format)})` : `,${sameWay ? "" : " though"} ${yc > 0 ? "up" : "down"} ${pctText(yc)} year over year`;
  }
  return { id: `${section}:${m.key}`, section, tone: good ? "up" : "down", text: `${text}.`, score: Math.min(Math.abs(ch), 5) };
}

/** LinkedIn metric keys are "<person or page>:<metric>"; the call-out id is "linkedin:<owner>:<metric>". */
const ownerOf = (c: Callout) => c.id.split(":")[1] ?? "";

/**
 * At most three call-outs per section, biggest movements first; unavailable sections contribute none. LinkedIn covers several
 * people and the company page, so its biggest mover must not crowd out the others: each owner's best call-out goes in first,
 * then the rest by size, up to four.
 */
export function buildCallouts(sections: Section[]): Callout[] {
  const out: Callout[] = [];
  for (const s of sections) {
    if (!s.available) continue;
    const cs = s.metrics.map((m) => metricCallout(s.id, m)).filter((c): c is Callout => c !== null).sort((a, b) => b.score - a.score);
    if (s.id !== "linkedin") {
      out.push(...cs.slice(0, 3));
      continue;
    }
    const owners = new Set<string>();
    const picked = cs.filter((c) => !owners.has(ownerOf(c)) && (owners.add(ownerOf(c)), true));
    const rest = cs.filter((c) => !picked.includes(c));
    out.push(...[...picked, ...rest].slice(0, 4).sort((a, b) => b.score - a.score));
  }
  return out;
}

/** Executive-summary picks: positive movements first, then by size. */
export function pickHighlights(callouts: Callout[], n: number): Callout[] {
  return callouts
    .slice()
    .sort((a, b) => Number(b.tone === "up") - Number(a.tone === "up") || b.score - a.score)
    .slice(0, n);
}

/** Queries whose impressions grew most versus the prior month (new queries count from zero). */
export function risingQueries(cur: QueryRow[], prior: QueryRow[], n: number) {
  const before = new Map(prior.map((q) => [q.query, q.impressions]));
  return cur
    .map((q) => ({ ...q, priorImpressions: before.get(q.query) ?? 0, gain: q.impressions - (before.get(q.query) ?? 0) }))
    .filter((q) => q.gain > 0)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, n);
}
