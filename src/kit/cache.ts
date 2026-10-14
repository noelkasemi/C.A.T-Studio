import { detachFromSignal } from "../jobs/jobs.js";

type Entry<T> = { value: T; expiresAt: number };

const store = new Map<string, Entry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Memoizes `fetcher` under `key` for `ttlMs`. Concurrent calls for the same
 * key while a fetch is already in flight share that one call instead of
 * spawning a duplicate `claude` CLI process — this is what collapses the
 * two identical list_broadcasts lookups that filler-selection used to fire
 * in parallel (fetchLastIssueId + fetchLinkClickHistory).
 */
export async function cached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;

  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;

  // Shared by everyone who asks while it runs, so it must not be tied to the first caller's request or job (their reload would kill it for the rest).
  const promise = detachFromSignal(fetcher)
    .then((value) => {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      return value;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
}
