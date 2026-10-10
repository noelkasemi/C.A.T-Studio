import { addDays, daysBetween } from "../linkedin/dates.js";

export type DateRange = { start: string; end: string };
export type PeriodKind = "month" | "quarter" | "last90" | "custom";
/** The window a report covers, plus the two windows it is compared with. Named for months for historical reasons; it describes any period. */
export type MonthWindows = {
  /** The period key (what the UI sends and drafts are saved under): "2026-09", "2026-Q3", "last90" or "custom:START_END". */
  month: string;
  kind: PeriodKind;
  label: string;
  days: number;
  current: DateRange;
  prior: DateRange & { month?: string };
  yoy: DateRange & { month?: string };
  /** Short names for the two comparison windows, shown next to every change chip. */
  priorLabel: string;
  yoyLabel: string;
  /** Exact date ranges of the two windows, for periods whose short labels ("previous period") don't say which dates they mean. */
  priorRange?: string;
  yoyRange?: string;
};

const two = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${two(m)}-${two(d)}`;

function parseMonth(month: string): { y: number; m: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const m = match ? Number(match[2]) : 0;
  if (!match || m < 1 || m > 12) throw new Error(`"${month}" is not a valid month (expected YYYY-MM)`);
  return { y: Number(match[1]), m };
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const range = (y: number, m: number): DateRange & { month: string } => ({ start: `${y}-${two(m)}-01`, end: `${y}-${two(m)}-${two(lastDay(y, m))}`, month: `${y}-${two(m)}` });

export function monthLabel(month: string): string {
  const { y, m } = parseMonth(month);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The month, the month before it, and the same month a year earlier — the three windows every report compares. */
export function monthWindows(month: string): MonthWindows {
  const { y, m } = parseMonth(month);
  const cur = range(y, m);
  const prior = m === 1 ? range(y - 1, 12) : range(y, m - 1);
  const yoy = range(y - 1, m);
  return {
    month: cur.month,
    kind: "month",
    label: monthLabel(month),
    days: lastDay(y, m),
    current: { start: cur.start, end: cur.end },
    prior,
    yoy,
    priorLabel: monthLabel(prior.month),
    yoyLabel: monthLabel(yoy.month),
  };
}

/** Same calendar day one year earlier (Feb 29 clamps to Feb 28). */
function shiftYear(d: string, by: number): string {
  const y = Number(d.slice(0, 4)) + by;
  const m = Number(d.slice(5, 7));
  return iso(y, m, Math.min(Number(d.slice(8, 10)), lastDay(y, m)));
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** "Apr 3 – Jun 30, 2026", or with both years when the range crosses a year boundary. */
export function formatRange(r: DateRange): string {
  const y1 = r.start.slice(0, 4);
  const y2 = r.end.slice(0, 4);
  return y1 === y2 ? `${md(r.start)} – ${md(r.end)}, ${y2}` : `${md(r.start)}, ${y1} – ${md(r.end)}, ${y2}`;
}

const PERIOD_RE = /^(\d{4}-(0[1-9]|1[0-2])|\d{4}-Q[1-4]|last90|custom:\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2})$/;
export const isPeriodKey = (s: unknown): s is string => typeof s === "string" && PERIOD_RE.test(s);
export const PERIOD_HELP = "a month like 2026-09, a quarter like 2026-Q3, last90, or custom:YYYY-MM-DD_YYYY-MM-DD";
export const MAX_CUSTOM_DAYS = 366;

const quarterRange = (y: number, q: number): DateRange => {
  const m1 = (q - 1) * 3 + 1;
  return { start: iso(y, m1, 1), end: iso(y, m1 + 2, lastDay(y, m1 + 2)) };
};

/**
 * Windows for any report period: a month ("2026-09"), a quarter ("2026-Q3"), the last 90 complete days ("last90"),
 * or a custom range ("custom:2026-07-01_2026-08-15"). The prior window is the period just before (the previous month or
 * quarter, or an equally long stretch ending the day before a rolling or custom range starts); the year-over-year
 * window is the same dates a year earlier.
 */
export function periodWindows(period: string, today: string): MonthWindows {
  if (/^\d{4}-\d{2}$/.test(period)) return monthWindows(period);

  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) {
    const y = Number(q[1]);
    const n = Number(q[2]);
    const current = quarterRange(y, n);
    const prior = n === 1 ? quarterRange(y - 1, 4) : quarterRange(y, n - 1);
    return {
      month: period,
      kind: "quarter",
      label: `Q${n} ${y} (${MON[(n - 1) * 3]} – ${MON[(n - 1) * 3 + 2]})`,
      days: daysBetween(current.start, current.end) + 1,
      current,
      prior,
      yoy: quarterRange(y - 1, n),
      priorLabel: `Q${n === 1 ? 4 : n - 1} ${n === 1 ? y - 1 : y}`,
      yoyLabel: `Q${n} ${y - 1}`,
    };
  }

  let current: DateRange | null = null;
  let kind: PeriodKind = "custom";
  let label = "";
  if (period === "last90") {
    // Ends yesterday: today's numbers are still being counted.
    const end = addDays(today, -1);
    current = { start: addDays(end, -89), end };
    kind = "last90";
    label = `Last 90 days (${formatRange(current)})`;
  }
  const c = /^custom:(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(period);
  if (c) {
    const [, start, end] = c;
    if (addDays(start, 0) !== start || addDays(end, 0) !== end) throw new Error(`"${period}" contains a date that doesn't exist`);
    if (start > end) throw new Error("The start date must be on or before the end date");
    if (end > today) throw new Error("The end date can't be in the future");
    if (daysBetween(start, end) + 1 > MAX_CUSTOM_DAYS) throw new Error(`A custom range can cover at most ${MAX_CUSTOM_DAYS} days`);
    current = { start, end };
    label = formatRange(current);
  }
  if (!current) throw new Error(`"${period}" is not a valid report period (${PERIOD_HELP})`);

  const days = daysBetween(current.start, current.end) + 1;
  const prior = { start: addDays(current.start, -days), end: addDays(current.start, -1) };
  const yoy = { start: shiftYear(current.start, -1), end: shiftYear(current.end, -1) };
  return { month: period, kind, label, days, current, prior, yoy, priorLabel: "previous period", yoyLabel: "last year", priorRange: formatRange(prior), yoyRange: formatRange(yoy) };
}

/** Newest first, starting with the current (month-to-date) month. */
export function recentMonths(today: string, n: number): Array<{ month: string; label: string; partial: boolean }> {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const out: Array<{ month: string; label: string; partial: boolean }> = [];
  for (let i = 0; i < n; i++) {
    const month = `${y}-${two(m)}`;
    out.push({ month, label: monthLabel(month), partial: i === 0 });
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** Newest first, starting with the quarter in progress. */
export function recentQuarters(today: string, n: number): Array<{ period: string; label: string; partial: boolean }> {
  let y = Number(today.slice(0, 4));
  let q = Math.ceil(Number(today.slice(5, 7)) / 3);
  const out: Array<{ period: string; label: string; partial: boolean }> = [];
  for (let i = 0; i < n; i++) {
    out.push({ period: `${y}-Q${q}`, label: `Q${q} ${y}`, partial: i === 0 });
    q -= 1;
    if (q === 0) {
      q = 4;
      y -= 1;
    }
  }
  return out;
}

/** A window is partial while its last day is still inside the source's reporting lag (GSC ≈ 3 days, GA4 ≈ 1). */
export function isPartial(endIso: string, today: string, lagDays: number): boolean {
  return endIso > addDays(today, -lagDays);
}
