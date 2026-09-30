import { addDays, todayIso, weekday } from "./dates.js";
import type { Accepter, Day, WeekBatch } from "./types.js";

export type TableDef = { name: string; ref: string };
type Resolution = { resolved: Day | null; suggested: Day | null; weekStart: Day | null; flags: string[] };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthDay(name: string): { m: number; d: number } | null {
  const t = name.replace(/_/g, " ").toLowerCase();
  const mo = MONTHS.findIndex((x) => t.includes(x));
  const dm = t.match(/\b(\d{1,2})\b/);
  if (mo < 0 || !dm) return null;
  const d = Number(dm[1]);
  return d >= 1 && d <= 31 ? { m: mo, d } : null;
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function resolveWeekLabels(names: string[], today: string): Resolution[] {
  const parsed = names.map(monthDay);
  // Year offsets: roll only at a real Oct–Dec → Jan–Mar boundary, so a mislabeled month never flips the year.
  const offsets: number[] = [];
  let off = 0;
  let prev: number | null = null;
  parsed.forEach((p, i) => {
    if (p) {
      if (prev !== null && prev >= 9 && p.m <= 2) off++;
      prev = p.m;
    }
    offsets[i] = off;
  });
  const out: Resolution[] = names.map(() => ({ resolved: null, suggested: null, weekStart: null, flags: [] }));
  const lastIdx = parsed.map((p, i) => (p ? i : -1)).filter((i) => i >= 0).pop();
  if (lastIdx === undefined) return out.map((o) => ({ ...o, flags: ["unreadable"] }));
  // Anchor: the last readable table is the latest occurrence of its month/day not after today.
  const last = parsed[lastIdx]!;
  const ty = Number(today.slice(0, 4));
  const lastYear = iso(ty, last.m, last.d) <= today ? ty : ty - 1;
  const startYear = lastYear - offsets[lastIdx];
  parsed.forEach((p, i) => {
    out[i].resolved = p ? iso(startYear + offsets[i], p.m, p.d) : null;
  });
  // Flags + suggestions. A date is out of order when it isn't part of the longest chronological run
  // (so a single mislabeled table is flagged, not its correctly placed neighbours).
  const inOrder = longestChronologicalRun(out.map((o) => o.resolved));
  let prevReadable: Day | null = null;
  out.forEach((o, i) => {
    if (o.resolved === null) {
      o.flags.push("unreadable");
    } else {
      if (![0, 1].includes(weekday(o.resolved))) o.flags.push("weekday");
      if (!inOrder.has(i)) o.flags.push("out_of_order");
    }
    o.suggested = prevReadable ? addDays(prevReadable, 7) : null;
    const bad = o.flags.includes("unreadable") || o.flags.includes("out_of_order");
    o.weekStart = bad ? o.suggested : o.resolved;
    // Only well-placed dates anchor the next suggestion.
    if (o.resolved !== null && !o.flags.includes("out_of_order")) prevReadable = o.resolved;
    else if (o.weekStart) prevReadable = o.weekStart;
  });
  return out;
}

/** Indexes of the longest strictly increasing run of dates (a repeated date is out of order) (nulls skipped) — O(n²) is fine for a few hundred weeks. */
function longestChronologicalRun(dates: Array<Day | null>): Set<number> {
  const idx = dates.map((d, i) => (d === null ? -1 : i)).filter((i) => i >= 0);
  const len: number[] = [];
  const parent: number[] = [];
  let best = -1;
  idx.forEach((i, k) => {
    len[k] = 1;
    parent[k] = -1;
    for (let j = 0; j < k; j++) {
      if (dates[idx[j]]! < dates[i]! && len[j] + 1 > len[k]) {
        len[k] = len[j] + 1;
        parent[k] = j;
      }
    }
    if (best < 0 || len[k] > len[best]) best = k;
  });
  const keep = new Set<number>();
  for (let k = best; k >= 0; k = parent[k]) keep.add(idx[k]);
  return keep;
}

function refRows(ref: string): { start: number; end: number } {
  const m = ref.match(/[A-Z]+(\d+):[A-Z]+(\d+)/);
  return m ? { start: Number(m[1]), end: Number(m[2]) } : { start: 1, end: 0 };
}

export function parseWeeklyTables(tables: TableDef[], rows: (string | number)[][], today = todayIso()): { batches: WeekBatch[]; warnings: string[] } {
  const ordered = tables.map((t) => ({ ...t, ...refRows(t.ref) })).sort((a, b) => a.start - b.start);
  const res = resolveWeekLabels(ordered.map((t) => t.name), today);
  const batches: WeekBatch[] = [];
  const warnings: string[] = [];
  ordered.forEach((t, i) => {
    const accepters: Accepter[] = [];
    let sent = 0, accepted = 0, foundTotal = false;
    for (let r = t.start + 1; r <= t.end; r++) {
      const row = rows[r - 1] ?? [];
      const a = String(row[0] ?? "").trim();
      if (a.toUpperCase() === "TOTAL SENT") {
        const nums = rows[r] ?? [];
        sent = Number(nums[0]) || 0;
        accepted = Number(nums[1]) || 0;
        foundTotal = true;
        break;
      }
      if (a && String(row[3] ?? "").trim().toLowerCase() === "yes") accepters.push({ name: a, url: String(row[1] ?? ""), title: String(row[2] ?? "") });
    }
    if (!foundTotal) {
      accepted = accepters.length;
      warnings.push(`${t.name}: no TOTAL SENT line found — sent set to 0, accepted counted from the "Yes" rows.`);
    }
    batches.push({ label: t.name, weekStart: res[i].weekStart, suggested: res[i].suggested, flags: res[i].flags, sent, accepted, accepters });
  });
  return { batches, warnings };
}
