import { parseLinkedinDate } from "./dates.js";
import type { Day, OutreachDay } from "./types.js";

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

export function parseWaalaxy(rows: string[][]): { outreachDaily: Record<Day, OutreachDay> } | null {
  const h = (rows[0] ?? []).map(norm);
  if (h.length < 3 || h[0] !== "date" || h[1] !== "accepted" || h[2] !== "sent") return null;
  const outreachDaily: Record<Day, OutreachDay> = {};
  for (const r of rows.slice(1)) {
    const date = parseLinkedinDate(r[0]);
    if (!date) continue;
    outreachDaily[date] = { accepted: Number(r[1]) || 0, sent: Number(r[2]) || 0 };
  }
  return { outreachDaily };
}
