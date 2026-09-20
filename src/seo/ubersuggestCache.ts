import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetKeywordFallback } from "./keywordFallbackState.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, "..", "..", ".cache");
const CACHE_FILE = path.join(CACHE_DIR, "ubersuggest.json");

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 1 week — keyword volume/difficulty doesn't move fast

type Entry = { value: unknown; expiresAt: number };
type Store = Record<string, Entry>;

// Disk-persisted, not just in-memory: the dev server restarts on every file
// save (tsx watch), which would otherwise wipe an in-memory cache right
// when it matters most — mid-session UI iteration against the same topic.
let store: Store | undefined;
let loadPromise: Promise<Store> | undefined;

async function loadStore(): Promise<Store> {
  if (store) return store;
  if (!loadPromise) {
    loadPromise = readFile(CACHE_FILE, "utf8")
      .then((raw) => JSON.parse(raw) as Store)
      .catch(() => ({}) as Store);
  }
  store = await loadPromise;
  return store;
}

async function persist(): Promise<void> {
  if (!store) return;
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(store), "utf8");
}

/** Deterministic key regardless of object key order, so the same logical params always hit the same entry. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(",")}}`;
}

/**
 * Caches any Ubersuggest call by tool name + exact request params, on disk,
 * for `ttlMs` (default 1 week). Checked before every real call — re-running
 * the same topic/keyword within the TTL costs zero additional quota.
 * Errors are never cached (a quota-exhaustion failure should be retried on
 * the very next real attempt, not remembered as a permanent result).
 */
export async function cachedUbersuggestCall<T>(
  toolName: string,
  params: unknown,
  fetcher: () => Promise<T>,
  ttlMs: number = DEFAULT_TTL_MS,
): Promise<T> {
  const s = await loadStore();
  const key = `${toolName}:${stableStringify(params)}`;
  const hit = s[key];
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T;
  }

  const value = await fetcher();
  // A genuine fresh success (not a cache hit) means the daily quota is
  // definitely not exhausted right now — clears keyword research's
  // fallback flag regardless of which tool this call was for, since the
  // quota is shared account-wide.
  resetKeywordFallback();
  s[key] = { value, expiresAt: Date.now() + ttlMs };
  await persist();
  return value;
}
