// Job endpoints, and `jobRoute`: turns an existing route into a background job. The handler returns exactly the payload the route used to
// send with res.json; the route answers { ok, jobId } at once and the page polls GET /api/jobs/:id for the result.
import { Router, type Request, type Response } from "express";
import { limitKindOfMessage, limitMessage } from "../agent/claudeLimit.js";
import { getActiveClient } from "../clients/clientStore.js";
import { jobs, type Job, type JobContext, type JobMeta, type JobStore, type ToolId } from "../jobs/jobs.js";

export type JobRouteMeta = Pick<JobMeta, "tool" | "tab" | "kind" | "label" | "stages">;
export type JobRouteOptions = { method?: "post" | "get"; meta: (req: Request) => JobRouteMeta; validate?: (req: Request) => string | null };
export type LegacyHandler = (req: Request, res: Response) => unknown;
export type JobRouteHandler = (req: Request, ctx: JobContext & { clientId: string }) => Promise<unknown>;

/** A job without its (possibly large) result. */
const summary = ({ result: _result, ...rest }: Job) => rest;

export function createJobsRouter(deps: { store: JobStore; activeClientId: () => Promise<string> }) {
  const { store, activeClientId } = deps;
  const router = Router();
  /** Express 4 does not catch a rejected promise: without this a failed lookup would be an unhandled rejection and stop the server. */
  const safe = (handler: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
    handler(req, res).catch((err) => {
      console.error("[jobs]", err);
      if (!res.headersSent) res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
    });
  };
  const ownerOf = (req: Request) => (typeof req.headers["x-cat-page"] === "string" && req.headers["x-cat-page"]) || "anonymous";

  router.get("/api/jobs", safe(async (_req, res) => {
    const clientId = await activeClientId();
    const limit = store.claudeLimit();
    res.json({
      ok: true,
      clientId,
      jobs: store.list(clientId).map(summary),
      claudeLimit: limit ? { kind: limit.kind, resetAt: limit.resetAt ?? null, message: limitMessage(limit.kind, limit.resetAt) } : null,
    });
  }));

  router.post("/api/jobs/seen", safe(async (req, res) => {
    const { tool, tab } = req.body ?? {};
    if (typeof tool !== "string") return void res.status(400).json({ ok: false, error: "tool is required" });
    store.markSeen(await activeClientId(), tool as ToolId, typeof tab === "string" ? tab : undefined);
    res.json({ ok: true });
  }));

  router.post("/api/jobs/cancel", (req, res) => {
    const owner = req.body?.owner;
    if (typeof owner !== "string" || !owner) return void res.status(400).json({ ok: false, error: "owner is required" });
    res.json({ ok: true, cancelled: store.cancelOwner(owner) });
  });

  router.post("/api/jobs/:id/cancel", (req, res) => res.json({ ok: true, cancelled: store.cancel(req.params.id) }));

  router.get("/api/jobs/:id", (req, res) => {
    const job = store.get(req.params.id);
    if (!job) return void res.status(404).json({ ok: false, error: "Job not found" });
    res.json({ ok: true, job });
  });

  function jobRoute(target: Router, path: string, opts: JobRouteOptions, handler: JobRouteHandler): void {
    target[opts.method ?? "post"](path, safe(async (req, res) => {
      const problem = opts.validate?.(req);
      if (problem) return void res.status(400).json({ ok: false, error: problem });
      const clientId = await activeClientId();
      const job = store.start({ clientId, owner: ownerOf(req), ...opts.meta(req) }, (ctx) => handler(req, { ...ctx, clientId }));
      res.json({ ok: true, jobId: job.id });
    }));
  }

  /**
   * jobRoute for a handler written as (req, res): it runs unchanged against a capturing response, and what it sends becomes the job's
   * result (a 4xx/5xx or { ok: false } becomes the job's error). Lets existing routes move onto jobs without rewriting their bodies.
   */
  function legacyJobRoute(target: Router, path: string, opts: JobRouteOptions, handler: LegacyHandler): void {
    jobRoute(target, path, opts, async (req) => {
      let settle!: (outcome: { code: number; body: any }) => void;
      const settled = new Promise<{ code: number; body: any }>((resolve) => (settle = resolve));
      let code = 200;
      let sent = false;
      const send = (body: unknown) => {
        if (sent) return;
        sent = true;
        let parsed = body;
        if (typeof body === "string") {
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = { ok: code < 400, error: body };
          }
        }
        settle({ code, body: parsed });
      };
      const res: any = {
        status: (n: number) => ((code = n), res),
        json: send,
        send,
        end: (body?: unknown) => send(body ?? {}),
        setHeader: () => res,
        set: () => res,
        type: () => res,
        write: () => true,
        on: () => res,
        once: () => res,
        get writableEnded() {
          return sent;
        },
        get headersSent() {
          return sent;
        },
      };
      try {
        await handler(req, res);
      } catch (err: any) {
        if (err?.name === "ClaudeLimitError") throw err;
        code = 500;
        send({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
      }
      if (!sent) send({ ok: false, error: "The request finished without an answer." });
      const { code: status, body } = await settled;
      if (status >= 400 || body?.ok === false) {
        const message = String(body?.error ?? `Request failed (${status})`);
        const kind = limitKindOfMessage(message);
        throw kind ? Object.assign(new Error(message), { name: "ClaudeLimitError", kind, resetAt: store.claudeLimit()?.resetAt }) : new Error(message);
      }
      return body;
    });
  }

  return { router, jobRoute, legacyJobRoute };
}

const shared = createJobsRouter({ store: jobs, activeClientId: async () => (await getActiveClient()).id });
export const jobsRouter = shared.router;
export const jobRoute = shared.jobRoute;
export const legacyJobRoute = shared.legacyJobRoute;
