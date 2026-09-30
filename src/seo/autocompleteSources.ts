// Free keyword discovery: real autocomplete phrases from several engines' public,
// keyless suggest endpoints. No volume/difficulty — callers must treat these as
// unmetered candidates only. Every request is best-effort (engines rate-limit or
// change these unofficial endpoints); a failure just yields no phrases.
const ENGINES: Array<(q: string) => string> = [
  (q) => `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`,
  (q) => `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(q)}`,
  (q) => `https://duckduckgo.com/ac/?type=list&q=${encodeURIComponent(q)}`,
];

const PREFIXES = ["what is", "how to", "how does", "why", "when", "does", "is", "can", "should", "best"];
const SUFFIXES = ["vs", "for", "with", "in retirement", "example", "calculator", "pros and cons", ..."abcdefghijklmnopqrstuvwxyz".split("")];
const CONCURRENCY = 12;

async function suggest(url: string): Promise<string[]> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5_000), headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) return [];
    const body = (await res.json()) as unknown;
    return Array.isArray(body) && Array.isArray(body[1]) ? body[1].filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Expands each seed with question/preposition/a-z variants; returns de-duplicated phrases.
 * Google gets every variant; Bing and DuckDuckGo only the bare seed and the prefix/phrase
 * variants (not a-z), to keep the request count and rate-limit risk down.
 */
export async function fetchAutocompleteKeywords(seeds: string[]): Promise<string[]> {
  const urls: string[] = [];
  for (const s of seeds) {
    const wide = [s, ...PREFIXES.map((p) => `${p} ${s}`), ...SUFFIXES.slice(0, 7).map((x) => `${s} ${x}`)];
    const narrow = SUFFIXES.slice(7).map((x) => `${s} ${x}`);
    for (const q of wide) urls.push(...ENGINES.map((e) => e(q)));
    for (const q of narrow) urls.push(ENGINES[0](q));
  }
  const seen = new Map<string, string>();
  for (let i = 0; i < urls.length; i += CONCURRENCY) {
    const batch = await Promise.all(urls.slice(i, i + CONCURRENCY).map(suggest));
    for (const phrase of batch.flat()) {
      const t = phrase.trim();
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
  }
  return [...seen.values()];
}
