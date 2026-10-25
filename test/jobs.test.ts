import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createJobStore, killOnAbort, type JobMeta } from "../src/jobs/jobs.js";

const tmpFile = async () => path.join(await mkdtemp(path.join(os.tmpdir(), "jobs-")), "jobs.json");
const meta = (over: Partial<JobMeta> = {}): JobMeta => ({ clientId: "c1", owner: "A", tool: "seo", tab: "generator", kind: "seo.keywords", label: "Keywords", ...over });
const limitError = (kind: "usage_limit" | "overloaded", resetAt?: number) => Object.assign(new Error("limit"), { name: "ClaudeLimitError", kind, resetAt });

test("start resolves to done with the handler's payload", async () => {
  const store = createJobStore(await tmpFile());
  const job = store.start(meta(), async ({ advance }) => {
    advance(2);
    return { ok: true, n: 1 };
  });
  assert.equal(job.status, "running");
  await store.settled(job.id);
  const done = store.get(job.id)!;
  assert.equal(done.status, "done");
  assert.deepEqual(done.result, { ok: true, n: 1 });
  assert.equal(done.seen, false);
});

test("a throwing run ends error with the message and kind failed", async () => {
  const store = createJobStore(await tmpFile());
  const job = store.start(meta(), async () => {
    throw new Error("boom");
  });
  await store.settled(job.id);
  const j = store.get(job.id)!;
  assert.equal(j.status, "error");
  assert.equal(j.error, "boom");
  assert.equal(j.errorKind, "failed");
});

test("cancel aborts the signal, ends cancelled and discards a late result", async () => {
  const store = createJobStore(await tmpFile());
  let aborted = false;
  const job = store.start(meta(), ({ signal }) => new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      aborted = true;
      setTimeout(() => resolve({ late: true }), 10);
    });
  }));
  assert.equal(store.cancel(job.id), true);
  await store.settled(job.id);
  assert.equal(aborted, true);
  const j = store.get(job.id)!;
  assert.equal(j.status, "cancelled");
  assert.equal(j.result, undefined);
  assert.equal(store.cancel(job.id), false);
});

test("cancelOwner cancels only that owner's running jobs", async () => {
  const store = createJobStore(await tmpFile());
  const hang = () => new Promise(() => {});
  const a = store.start(meta({ owner: "A" }), hang);
  const b = store.start(meta({ owner: "B" }), hang);
  assert.equal(store.cancelOwner("A"), 1);
  assert.equal(store.get(a.id)!.status, "cancelled");
  assert.equal(store.get(b.id)!.status, "running");
});

test("init marks persisted running jobs interrupted", async () => {
  const file = await tmpFile();
  await writeFile(file, JSON.stringify([{ ...meta(), id: "j1", stage: 0, status: "running", startedAt: Date.now(), seen: false }]));
  const store = createJobStore(file);
  await store.init();
  const j = store.get("j1")!;
  assert.equal(j.status, "interrupted");
  assert.match(j.error ?? "", /restart/i);
  assert.ok(j.finishedAt);
});

test("a persistence write failure still ends the job done", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "jobs-"));
  const blocker = path.join(dir, "file");
  await writeFile(blocker, "x");
  const store = createJobStore(path.join(blocker, "jobs.json")); // parent is a file: mkdir/write fails
  const job = store.start(meta(), async () => ({ ok: true }));
  await store.settled(job.id);
  assert.equal(store.get(job.id)!.status, "done");
});

test("finished results survive a restart (written to disk, read by init)", async () => {
  const file = await tmpFile();
  const first = createJobStore(file);
  const job = first.start(meta(), async () => ({ ok: true, titles: ["a"] }));
  await first.settled(job.id);
  await first.flush();
  const second = createJobStore(file);
  await second.init();
  assert.deepEqual(second.get(job.id)!.result, { ok: true, titles: ["a"] });
  assert.ok((await readFile(file, "utf8")).includes(job.id));
});

test("markSeen flips seen for the matching client, tool and tab only", async () => {
  const store = createJobStore(await tmpFile());
  const mk = async (m: Partial<JobMeta>) => {
    const j = store.start(meta(m), async () => ({}));
    await store.settled(j.id);
    return j.id;
  };
  const gen = await mk({ tab: "generator" });
  const prod = await mk({ tab: "producer" });
  const geo = await mk({ tool: "geo", tab: undefined });
  const other = await mk({ clientId: "c2" });
  store.markSeen("c1", "seo", "generator");
  assert.equal(store.get(gen)!.seen, true);
  assert.equal(store.get(prod)!.seen, false);
  assert.equal(store.get(geo)!.seen, false);
  assert.equal(store.get(other)!.seen, false);
  store.markSeen("c1", "seo"); // no tab: every tab of the tool
  assert.equal(store.get(prod)!.seen, true);
});

test("list returns only the client's jobs, newest first", async () => {
  const store = createJobStore(await tmpFile());
  const a = store.start(meta(), async () => ({}));
  await new Promise((r) => setTimeout(r, 5));
  const b = store.start(meta(), async () => ({}));
  store.start(meta({ clientId: "c2" }), async () => ({}));
  assert.deepEqual(store.list("c1").map((j) => j.id), [b.id, a.id]);
});

test("killOnAbort kills a spawned child when the current job is cancelled", async () => {
  const store = createJobStore(await tmpFile());
  let closed: Promise<void> | undefined;
  const job = store.start(meta(), async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    closed = new Promise((r) => child.once("close", () => r()));
    killOnAbort(child);
    await closed;
    return {};
  });
  await new Promise((r) => setTimeout(r, 300));
  store.cancel(job.id);
  await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("child still running")), 5000))]);
  assert.equal(store.get(job.id)!.status, "cancelled");
});

test("a ClaudeLimitError sets claudeLimit; noteClaudeOk clears it; it also expires after 6 hours", async () => {
  const store = createJobStore(await tmpFile());
  const reset = Date.now() + 60_000;
  const job = store.start(meta(), async () => {
    throw limitError("usage_limit", reset);
  });
  await store.settled(job.id);
  const j = store.get(job.id)!;
  assert.equal(j.errorKind, "usage_limit");
  assert.equal(j.resetAt, reset);
  assert.equal(store.claudeLimit()?.kind, "usage_limit");
  store.noteClaudeOk();
  assert.equal(store.claudeLimit(), null);
  const again = store.start(meta(), async () => {
    throw limitError("overloaded");
  });
  await store.settled(again.id);
  assert.equal(store.claudeLimit()?.kind, "overloaded");
  assert.equal(store.claudeLimit(Date.now() + 6 * 3600_000 + 1000), null);
});

test("noteClaudeLimit records the limit at the source, for routes that are not jobs too", async () => {
  const store = createJobStore(await tmpFile());
  store.noteClaudeLimit("overloaded");
  assert.equal(store.claudeLimit()?.kind, "overloaded");
});

test("review fix: a running job is saved at start, so a restart can mark it interrupted", async () => {
  const file = await tmpFile();
  const first = createJobStore(file);
  const job = first.start(meta(), () => new Promise(() => {}));
  await first.flush();
  const second = createJobStore(file);
  await second.init();
  assert.equal(second.get(job.id)?.status, "interrupted");
});

test("review fix: detachFromSignal runs code outside the current job's signal", async () => {
  const { detachFromSignal, currentSignal } = await import("../src/jobs/jobs.js");
  const store = createJobStore(await tmpFile());
  let inside: unknown = "unset";
  let outside: unknown = "unset";
  const job = store.start(meta(), async () => {
    outside = currentSignal();
    inside = detachFromSignal(() => currentSignal());
    return {};
  });
  await store.settled(job.id);
  assert.ok(outside instanceof AbortSignal);
  assert.equal(inside, undefined);
});

test("review fix: shared in-flight work started by one job survives that job being cancelled", async () => {
  const { detachFromSignal } = await import("../src/jobs/jobs.js");
  const store = createJobStore(await tmpFile());
  let child!: ReturnType<typeof spawn>;
  const job = store.start(meta(), async () => {
    detachFromSignal(() => {
      child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      killOnAbort(child); // no signal here: must not be tied to the job
    });
    return new Promise(() => {});
  });
  await new Promise((r) => setTimeout(r, 300));
  store.cancel(job.id);
  await new Promise((r) => setTimeout(r, 700));
  const alive = child.exitCode === null && child.signalCode === null;
  child.kill();
  assert.equal(alive, true);
});
