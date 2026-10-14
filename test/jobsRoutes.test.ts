import { test, after } from "node:test";
import assert from "node:assert/strict";
import express, { Router } from "express";
import type { AddressInfo } from "node:net";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createJobStore } from "../src/jobs/jobs.js";
import { ClaudeLimitError } from "../src/agent/claudeLimit.js";
import { createJobsRouter } from "../src/routes/jobs.js";

async function setup() {
  const store = createJobStore(path.join(await mkdtemp(path.join(os.tmpdir(), "jr-")), "jobs.json"));
  const { router, jobRoute } = createJobsRouter({ store, activeClientId: async () => "c1" });
  const work = Router();
  jobRoute(work, "/api/demo", { meta: (req) => ({ tool: "seo", tab: "generator", kind: "demo", label: `Demo ${req.body?.topic ?? ""}` }), validate: (req) => (req.body?.topic ? null : "topic is required") }, async (req) => ({ ok: true, echo: req.body.topic }));
  jobRoute(work, "/api/limit", { meta: () => ({ tool: "geo", kind: "limit", label: "Limit" }) }, async () => {
    throw new ClaudeLimitError("usage_limit", Date.now() + 3600_000);
  });
  jobRoute(work, "/api/hang", { meta: () => ({ tool: "seo", kind: "hang", label: "Hang" }) }, () => new Promise(() => {}));
  const app = express();
  app.use(express.json());
  app.use(router);
  app.use(work);
  const server = await new Promise<import("node:http").Server>((r) => { const s = app.listen(0, () => r(s)); });
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, url: string, body?: unknown, owner = "A") => {
    const res = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Cat-Page": owner }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { store, call };
}

test("POST answers { ok, jobId } at once and the job's result is the handler payload", async () => {
  const { store, call } = await setup();
  const r = await call("POST", "/api/demo", { topic: "x" });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  await store.settled(r.json.jobId);
  const got = await call("GET", `/api/jobs/${r.json.jobId}`);
  assert.equal(got.json.job.status, "done");
  assert.deepEqual(got.json.job.result, { ok: true, echo: "x" });
});

test("validate failure answers 400 { ok: false, error } and starts no job", async () => {
  const { call } = await setup();
  const r = await call("POST", "/api/demo", {});
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { ok: false, error: "topic is required" });
  assert.deepEqual((await call("GET", "/api/jobs")).json.jobs, []);
});

test("GET /api/jobs omits results and reports claudeLimit with its message", async () => {
  const { store, call } = await setup();
  const ok = await call("POST", "/api/demo", { topic: "x" });
  await store.settled(ok.json.jobId);
  const lim = await call("POST", "/api/limit", {});
  await store.settled(lim.json.jobId);
  const list = (await call("GET", "/api/jobs")).json;
  assert.equal(list.jobs.length, 2);
  assert.ok(list.jobs.every((j: any) => !("result" in j)));
  assert.equal(list.claudeLimit.kind, "usage_limit");
  assert.match(list.claudeLimit.message, /^Claude usage reached · resets /);
});

test("a ClaudeLimitError job ends error with errorKind usage_limit and the friendly text", async () => {
  const { store, call } = await setup();
  const r = await call("POST", "/api/limit", {});
  await store.settled(r.json.jobId);
  const j = (await call("GET", `/api/jobs/${r.json.jobId}`)).json.job;
  assert.equal(j.status, "error");
  assert.equal(j.errorKind, "usage_limit");
  assert.match(j.error, /^Claude usage reached · resets /);
});

test("cancel by owner leaves another owner's job running (two people on one tunnel)", async () => {
  const { call } = await setup();
  const a = await call("POST", "/api/hang", {}, "A");
  const b = await call("POST", "/api/hang", {}, "B");
  const c = await call("POST", "/api/jobs/cancel", { owner: "A" });
  assert.equal(c.json.cancelled, 1);
  assert.equal((await call("GET", `/api/jobs/${a.json.jobId}`)).json.job.status, "cancelled");
  assert.equal((await call("GET", `/api/jobs/${b.json.jobId}`)).json.job.status, "running");
});

test("cancel one job by id, and seen marks finished jobs", async () => {
  const { store, call } = await setup();
  const h = await call("POST", "/api/hang", {});
  assert.equal((await call("POST", `/api/jobs/${h.json.jobId}/cancel`)).json.cancelled, true);
  const d = await call("POST", "/api/demo", { topic: "x" });
  await store.settled(d.json.jobId);
  await call("POST", "/api/jobs/seen", { tool: "seo", tab: "generator" });
  assert.equal((await call("GET", `/api/jobs/${d.json.jobId}`)).json.job.seen, true);
});

test("an unknown job id answers 404", async () => {
  const { call } = await setup();
  assert.equal((await call("GET", "/api/jobs/nope")).status, 404);
});

test("legacyJobRoute: an existing (req, res) handler becomes a job; its body is the result", async () => {
  const store = createJobStore(path.join(await mkdtemp(path.join(os.tmpdir(), "lj-")), "jobs.json"));
  const { router, legacyJobRoute } = createJobsRouter({ store, activeClientId: async () => "c1" });
  const work = Router();
  const meta = () => ({ tool: "seo" as const, kind: "legacy", label: "Legacy" });
  legacyJobRoute(work, "/api/ok", { meta }, async (_req, res) => { res.json({ ok: true, titles: ["a"] }); });
  legacyJobRoute(work, "/api/bad", { meta }, async (_req, res) => { res.status(400).json({ ok: false, error: "topic is required" }); });
  legacyJobRoute(work, "/api/throws", { meta }, async () => { throw new Error("boom"); });
  legacyJobRoute(work, "/api/silent", { meta }, async () => {});
  legacyJobRoute(work, "/api/limit", { meta }, async (_req, res) => { res.status(500).json({ ok: false, error: "Claude usage reached · resets at 14:31" }); });
  const app = express();
  app.use(express.json());
  app.use(router);
  app.use(work);
  const server = await new Promise<import("node:http").Server>((r) => { const s = app.listen(0, () => r(s)); });
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const run = async (p: string) => {
    const r = (await (await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json()) as any;
    await store.settled(r.jobId);
    return store.get(r.jobId)!;
  };
  const ok = await run("/api/ok");
  assert.equal(ok.status, "done");
  assert.deepEqual(ok.result, { ok: true, titles: ["a"] });
  const bad = await run("/api/bad");
  assert.deepEqual([bad.status, bad.error], ["error", "topic is required"]);
  const thrown = await run("/api/throws");
  assert.deepEqual([thrown.status, thrown.error], ["error", "boom"]);
  assert.equal((await run("/api/silent")).status, "error");
  const lim = await run("/api/limit");
  assert.equal(lim.errorKind, "usage_limit");
  assert.equal(store.claudeLimit()?.kind, "usage_limit");
});

test("requestAbort: a request that is dropped mid-flight kills the claude-style child it spawned", async () => {
  const { spawn } = await import("node:child_process");
  const { killOnAbort, requestAbort } = await import("../src/jobs/jobs.js");
  let closed!: Promise<void>;
  const app = express();
  app.use(requestAbort);
  app.get("/slow", async (_req, res) => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    closed = new Promise((r) => child.once("close", () => r()));
    killOnAbort(child);
    await closed;
    if (!res.writableEnded) res.end("done");
  });
  const server = await new Promise<import("node:http").Server>((r) => { const s = app.listen(0, () => r(s)); });
  after(() => server.close());
  const controller = new AbortController();
  const pending = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/slow`, { signal: controller.signal }).catch(() => {});
  await new Promise((r) => setTimeout(r, 400));
  controller.abort(); // what a page reload does to its open requests
  await pending;
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("child still running after the request was dropped")), 5000))]);
});

test("review fix: GET /api/jobs answers 500 JSON when the active client can't be read, and the server keeps serving", async () => {
  const store = createJobStore(path.join(await mkdtemp(path.join(os.tmpdir(), "jr-")), "jobs.json"));
  let fail = true;
  const { router } = createJobsRouter({ store, activeClientId: async () => { if (fail) throw new Error("No clients exist"); return "c1"; } });
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = await new Promise<import("node:http").Server>((r) => { const s = app.listen(0, () => r(s)); });
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bad = await fetch(base + "/api/jobs");
  assert.equal(bad.status, 500);
  assert.equal(((await bad.json()) as any).ok, false);
  fail = false;
  assert.equal((await fetch(base + "/api/jobs")).status, 200);
  fail = true;
  assert.equal((await fetch(base + "/api/jobs/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool: "seo" }) })).status, 500);
});
