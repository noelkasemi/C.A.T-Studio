import { addDays } from "../linkedin/dates.js";

export type DateRange = { start: string; end: string };
export type MonthWindows = {
  month: string;
  label: string;
  days: number;
  current: DateRange;
  prior: DateRange & { month: string };
  yoy: DateRange & { month: string };
};

const two = (n: number) => String(n).padStart(2, "0");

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
  return {
    month: cur.month,
    label: monthLabel(month),
    days: lastDay(y, m),
    current: { start: cur.start, end: cur.end },
    prior,
    yoy: range(y - 1, m),
  };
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

/** A window is partial while its last day is still inside the source's reporting lag (GSC ≈ 3 days, GA4 ≈ 1). */
export function isPartial(endIso: string, today: string, lagDays: number): boolean {
  return endIso > addDays(today, -lagDays);
}
