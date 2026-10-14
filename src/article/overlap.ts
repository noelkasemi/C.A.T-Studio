// Cannibalization check: before a new article is planned, find pages the client has already published that cover the same keyword,
// using the crawled blog library (URL, title, description). Two pages chasing one keyword compete with each other, so the brief is told
// about any match and shows it to the person. Pure functions; no network.
import type { BlogIndex, BlogPage } from "./blogCrawler.js";

export type Overlap = { url: string; title: string; level: "strong" | "possible" };

const STOP = new Set(["the", "and", "for", "with", "your", "you", "how", "what", "why", "when", "are", "does", "can", "should", "vs", "guide", "best", "top", "need", "know"]);
const stem = (w: string) => w.replace(/ies$/, "y").replace(/s$/, "");
const tokens = (s: string): string[] => [...new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(stem))];
const slugOf = (url: string) => {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).pop()?.replace(/[-_]+/g, " ") ?? "";
  } catch {
    return url;
  }
};

/** Pages that already target the keyword (or the planned title): strong = nearly every keyword word is in the page's title or URL, possible = most appear anywhere in its title, URL or description. */
export function findOverlap(queries: string[], pages: BlogPage[], limit = 3): Overlap[] {
  const out: (Overlap & { score: number })[] = [];
  for (const page of pages) {
    const head = new Set(tokens(`${slugOf(page.url)} ${page.title}`));
    const full = new Set([...head, ...tokens(page.description ?? "")]);
    let best = { score: 0, level: null as Overlap["level"] | null };
    for (const q of queries) {
      const kw = tokens(q);
      if (kw.length < 2) continue; // a single common word matches everything
      const inHead = kw.filter((t) => head.has(t)).length / kw.length;
      const inFull = kw.filter((t) => full.has(t)).length / kw.length;
      if (inHead >= 0.75 && inHead > best.score) best = { score: inHead + 1, level: "strong" };
      else if (inFull >= 0.6 && !best.level && inFull > best.score) best = { score: inFull, level: "possible" };
    }
    if (best.level) out.push({ url: page.url, title: page.title, level: best.level, score: best.score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit).map(({ url, title, level }) => ({ url, title, level }));
}

/** What the brief writer is told about the client's existing content. */
export function overlapPromptBlock(index: BlogIndex | null, matches: Overlap[]): string {
  if (!index || !index.pages.length) return "The client's blog library has not been crawled, so overlap with existing articles is unknown. Do not claim there is none.";
  if (!matches.length) return `None. ${index.pages.length} existing articles were checked and none targets this keyword.`;
  return [
    "These existing articles on the client's site already cover this keyword. Two pages chasing one keyword compete with each other.",
    ...matches.map((m) => `- ${m.level === "strong" ? "SAME TOPIC" : "Related"}: ${m.title} (${m.url})`),
    "Pick an angle that is clearly different (another reader intent or sub-topic) so the new article does not compete with these, and say in the Snapshot row 'Existing coverage' how it differs. If the topic is truly the same, say so there and recommend updating the existing page instead. Link to the existing article from the new one with a keyword-phrase anchor.",
  ].join("\n");
}

/** A visible note for the top of the brief, so the person sees the result of the check. */
export function overlapNote(index: BlogIndex | null, matches: Overlap[]): string {
  if (!index || !index.pages.length) return "> **Overlap check skipped:** the client's blog library hasn't been crawled yet, so existing articles weren't compared. Refresh it in the Article Producer.\n\n";
  if (!matches.length) return `> **Overlap check:** none of the ${index.pages.length} existing articles targets this keyword.\n\n`;
  const strong = matches.some((m) => m.level === "strong");
  return (
    `> **${strong ? "Overlap with existing content" : "Related existing content"} (${matches.length}):** ${strong ? "an article on this site already targets this keyword, so the new one could compete with it. Differentiate the angle or update the existing page instead." : "these pages are close to this topic. Link to them and keep the angle distinct."}\n` +
    `${matches.map((m) => `> - ${m.title}: ${m.url}`).join("\n")}\n\n`
  );
}
