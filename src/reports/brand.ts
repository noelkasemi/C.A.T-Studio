import type { Client } from "../clients/types.js";

export const DEFAULT_ACCENT = "#4fa3e3";

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
};

/** Accent = the first real brand color in the client's latest guidelines (near-white/near-black neutrals are skipped); logo = the site's favicon. */
export function brandFor(client: Client): { accent: string; logoUrl: string | null } {
  const text = client.guidelines.at(-1)?.content ?? "";
  const accent = (text.match(/#[0-9a-fA-F]{6}\b/g) ?? []).find((h) => lum(h) > 40 && lum(h) < 235) ?? DEFAULT_ACCENT;
  let logoUrl: string | null = null;
  if (client.website) {
    try {
      const host = new URL(/^https?:\/\//i.test(client.website) ? client.website : `https://${client.website}`).hostname;
      logoUrl = `https://www.google.com/s2/favicons?sz=128&domain=${encodeURIComponent(host)}`;
    } catch {
      logoUrl = null;
    }
  }
  return { accent: accent.toLowerCase(), logoUrl };
}
