// Background jobs for every long feature. A route hands its work to `start`, the page polls the job, and the work keeps going while the
// person changes tabs or tools. Finished jobs (with their result) are saved to data/jobs.json so a reload or restart still finds them.
// Cancelling a job aborts its signal, and `killOnAbort` makes every spawned `claude` process honour it.
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ToolId = "compose" | "dashboard" | "analyze" | "seo" | "geo" | "analytics" | "linkedin" | "reports" | "clients";
export type JobMeta = { clientId: string; owner: string; tool: ToolId; tab?: string; kind: string; label: string; stages?: string[] };
export type Job = JobMeta & {
  id: string;
  stage: number;
  status: "running" | "done" | "error" | "interrupted" | "cancelled";
  errorKind?: "usage_limit" | "overloaded" | "failed";
  error?: string;
  resetAt?: number;
  result?: unknown;
  startedAt: number;
  finishedAt?: number;
  seen: boolean;
};
export type ClaudeLimit = { kind: "usage_limit" | "overloaded"; resetAt?: number; at: number };
export type JobContext = { advance(stage: number): void; signal: AbortSignal };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = path.join(__dirname, "..", "..", "data", "jobs.json");
const KEEP_PER_CLIENT = 50;
const KEEP_MS = 7 * 24 * 3600_000;
const MAX_RESULT_CHARS = 2_000_000;
const LIMIT_TTL_MS = 6 * 3600_000;

const signals = new AsyncLocalStorage<AbortSignal>();
/** The abort signal of the job this code is running inside, if any. */
export const currentSignal = (): AbortSignal | undefined => signals.getStore();

/**
 * Runs `fn` outside the current job's or request's signal. For work that several people share (a cached fetch, a de-duplicated in-flight call):
 * it must not be killed because the first person to ask for it cancelled theirs.
 */
export function detachFromSignal<T>(fn: () => T): T {
  return signals.exit(fn);
}

/** Kills a spawned process when the current job is cancelled. On Windows the CLI runs under a shell, so the whole tree is killed. */
export function killOnAbort(child: ChildProcess): void {
  const signal = currentSignal();
  if (!signal) return;
  const kill = () => {
    if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
    else child.kill();
  };
  if (signal.aborted) return kill();
  signal.addEventListener("abort", kill, { once: true });
  child.once("close", () => signal.removeEventListener("abort", kill));
}

/**
 * For routes that are not jobs (suggestions, analysis, publishing): if the browser drops the request (a reload, a closed tab) the work behind it
 * is aborted, so the `claude` process stops instead of finishing for nobody. Job routes run under their own signal, which replaces this one.
 */
export function requestAbort(_req: Request, res: Response, next: NextFunction): void {
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) controller.abort();
  });
  signals.run(controller.signal, next);
}

export function createJobStore(filePath: string = DEFAULT_PATH) {
  const byId = new Map<string, Job>();
  const controllers = new Map<string, AbortController>();
  const ended = new Map<string, Promise<void>>();
  let limit: ClaudeLimit | null = null;
  let writing: Promise<void> = Promise.resolve();

  const persist = (): Promise<void> => {
    writing = writing.then(async () => {
      try {
        const now = Date.now();
        const perClient = new Map<string, number>();
        const keep = [...byId.values()]
          .filter((j) => now - (j.finishedAt ?? j.startedAt) < KEEP_MS)
          .sort((a, b) => b.startedAt - a.startedAt)
          .filter((j) => {
            const n = (perClient.get(j.clientId) ?? 0) + 1;
            perClient.set(j.clientId, n);
            return n <= KEEP_PER_CLIENT;
          })
          .map((j) => (JSON.stringify(j.result ?? null).length > MAX_RESULT_CHARS ? { ...j, result: { truncated: true } } : j));
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, JSON.stringify(keep), "utf8");
      } catch (err) {
        console.error("[jobs] could not save", err instanceof Error ? err.message : err); // a save problem never fails a job
      }
    });
    return writing;
  };

  const finish = (job: Job) => {
    job.finishedAt ??= Date.now();
    controllers.delete(job.id);
  };

  return {
    /** Loads saved jobs; any that were still running when the server stopped are marked interrupted. */
    async init(): Promise<void> {
      let saved: Job[] = [];
      try {
        saved = JSON.parse(await readFile(filePath, "utf8"));
      } catch {
        saved = [];
      }
      for (const j of saved) {
        if (j.status === "running") Object.assign(j, { status: "interrupted", error: "Interrupted by a restart. Run it again.", errorKind: "failed", finishedAt: Date.now() });
        byId.set(j.id, j);
      }
      await persist();
    },

    start(meta: JobMeta, run: (ctx: JobContext) => Promise<unknown>): Job {
      const job: Job = { ...meta, id: randomUUID(), stage: 0, status: "running", startedAt: Date.now(), seen: false };
      const controller = new AbortController();
      byId.set(job.id, job);
      controllers.set(job.id, controller);
      void persist(); // saved while running, so a restart can show it as interrupted
      const ctx: JobContext = { advance: (n) => void (job.status === "running" && (job.stage = n)), signal: controller.signal };
      ended.set(
        job.id,
        signals
          .run(controller.signal, () => run(ctx))
          .then((result) => {
            if (job.status !== "running") return; // cancelled meanwhile: the late result is dropped
            job.status = "done";
            job.result = result;
            job.stage = job.stages?.length ?? job.stage;
          })
          .catch((err: any) => {
            if (job.status !== "running") return;
            job.status = "error";
            job.error = err instanceof Error ? err.message : "Unknown error";
            if (err?.name === "ClaudeLimitError") {
              job.errorKind = err.kind;
              job.resetAt = err.resetAt;
              limit = { kind: err.kind, resetAt: err.resetAt, at: Date.now() };
            } else {
              job.errorKind = "failed";
            }
          })
          .finally(() => {
            finish(job);
            void persist();
          }),
      );
      return job;
    },

    get: (id: string): Job | undefined => byId.get(id),
    list: (clientId: string): Job[] => [...byId.values()].filter((j) => j.clientId === clientId).sort((a, b) => b.startedAt - a.startedAt),

    cancel(id: string): boolean {
      const job = byId.get(id);
      if (!job || job.status !== "running") return false;
      job.status = "cancelled";
      job.error = "Stopped.";
      controllers.get(id)?.abort();
      finish(job);
      return true;
    },
    cancelOwner(owner: string): number {
      let n = 0;
      for (const job of [...byId.values()]) if (job.owner === owner && this.cancel(job.id)) n++;
      return n;
    },

    markSeen(clientId: string, tool: ToolId, tab?: string): void {
      for (const j of byId.values()) if (j.clientId === clientId && j.tool === tool && (tab === undefined || j.tab === tab) && j.status !== "running") j.seen = true;
      void persist();
    },

    claudeLimit(now: number = Date.now()): ClaudeLimit | null {
      return limit && now - limit.at <= LIMIT_TTL_MS ? limit : null;
    },
    noteClaudeOk(): void {
      limit = null;
    },
    /** Called where the limit is detected (runAgentCli, mcpCli), so the banner covers routes that are not jobs too. */
    noteClaudeLimit(kind: ClaudeLimit["kind"], resetAt?: number): void {
      limit = { kind, resetAt, at: Date.now() };
    },

    /** Resolves when the job has ended (tests wait on this). */
    settled: (id: string): Promise<void> => ended.get(id) ?? Promise.resolve(),
    /** Resolves when pending saves have finished (tests). */
    flush: (): Promise<void> => writing,
  };
}

export type JobStore = ReturnType<typeof createJobStore>;
export const jobs: JobStore = createJobStore();
