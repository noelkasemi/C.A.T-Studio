import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, "..", "..", ".cache");
const CACHE_FILE = path.join(CACHE_DIR, "geo.json");

type Entry = { value: unknown; savedAt: number };
let store: Record<string, Entry> | undefined;

async function load(): Promise<Record<string, Entry>> {
  if (!store) store = JSON.parse(await readFile(CACHE_FILE, "utf8").catch(() => "{}"));
  return store!;
}

/** Disk cache for GEO results: live runs are slow and use Claude usage, so a repeat click should be free. Errors are never cached. */
export async function geoCached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>, refresh = false): Promise<{ value: T; savedAt: number; cached: boolean }> {
  const s = await load();
  const hit = s[key];
  if (!refresh && hit && Date.now() - hit.savedAt < ttlMs) return { value: hit.value as T, savedAt: hit.savedAt, cached: true };
  const value = await fetcher();
  const savedAt = Date.now();
  s[key] = { value, savedAt };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(CACHE_FILE, JSON.stringify(s), "utf8");
  return { value, savedAt, cached: false };
}

/** Every cached entry whose key starts with `prefix` (e.g. "run:"), read-only; used to spot pages already cited in earlier Citation Lab runs. */
export async function geoCachedEntries(prefix: string): Promise<Array<{ key: string; value: unknown; savedAt: number }>> {
  const s = await load();
  return Object.entries(s)
    .filter(([k]) => k.startsWith(prefix))
    .map(([key, e]) => ({ key, value: e.value, savedAt: e.savedAt }));
}
