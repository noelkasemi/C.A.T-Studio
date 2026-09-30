const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** LinkedIn (`MM/DD/YYYY`, `M/D/YYYY`), Waalaxy (`Mon Aug 31 2026`) and ISO dates → `YYYY-MM-DD`, or null. */
export function parseLinkedinDate(s: string): string | null {
  const t = String(s ?? "").trim();
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return iso(+m[3], +m[1], +m[2]);
  m = t.match(/^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})$/);
  if (m) {
    const mi = MONTHS.indexOf(m[1].toLowerCase());
    return mi < 0 ? null : iso(+m[3], mi + 1, +m[2]);
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  return null;
}

const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number): string => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (d: string): number => new Date(ms(d)).getUTCDay();
export const daysBetween = (a: string, b: string): number => Math.round((ms(b) - ms(a)) / 86_400_000);
export const todayIso = (now = new Date()): string => now.toISOString().slice(0, 10);
