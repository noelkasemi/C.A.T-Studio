// Session-lifetime flag for keyword research's fallback mode: once a real
// Ubersuggest call confirms the daily reports quota is exhausted, every
// subsequent /api/seo/keywords request skips straight to Claude's own
// qualitative estimates instead of re-discovering the same 403 on every
// click. Cleared automatically the next time ANY Ubersuggest call succeeds
// for real (see ubersuggestCache.ts) — since the daily cap is shared
// across every report-based tool, one real success means it's back.
let active = false;

export function isKeywordFallbackActive(): boolean {
  return active;
}

export function activateKeywordFallback(): void {
  active = true;
}

export function resetKeywordFallback(): void {
  active = false;
}
