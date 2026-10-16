import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// public/jobs.js is a browser script (package type is module, so it can't be required): run it in a bare context that has only `module`.
const sandbox = { module: { exports: {} as any } };
vm.runInNewContext(readFileSync(new URL("../public/jobs.js", import.meta.url), "utf8"), sandbox);
const catIndicatorState = sandbox.module.exports.catIndicatorState as (jobs: object[], scope: { tool: string; tab?: string }) => "idle" | "working" | "done" | "problem";

const job = (over: Record<string, unknown>) => ({ tool: "seo", tab: "generator", status: "done", seen: false, ...over });

test("working beats done and problem", () => {
  const jobs = [job({ status: "done" }), job({ status: "error" }), job({ status: "running" })];
  assert.equal(catIndicatorState(jobs, { tool: "seo" }), "working");
});

test("an unseen problem beats an unseen done; interrupted counts as a problem", () => {
  assert.equal(catIndicatorState([job({ status: "done" }), job({ status: "error" })], { tool: "seo" }), "problem");
  assert.equal(catIndicatorState([job({ status: "interrupted" })], { tool: "seo" }), "problem");
});

test("seen jobs are idle", () => {
  assert.equal(catIndicatorState([job({ seen: true }), job({ status: "error", seen: true })], { tool: "seo" }), "idle");
});

test("a tab scope counts only that tab, a tool scope counts every tab", () => {
  const jobs = [job({ tab: "producer", status: "running" })];
  assert.equal(catIndicatorState(jobs, { tool: "seo", tab: "generator" }), "idle");
  assert.equal(catIndicatorState(jobs, { tool: "seo", tab: "producer" }), "working");
  assert.equal(catIndicatorState(jobs, { tool: "seo" }), "working");
  assert.equal(catIndicatorState(jobs, { tool: "geo" }), "idle");
});

test("cancelled jobs are idle", () => {
  assert.equal(catIndicatorState([job({ status: "cancelled" })], { tool: "seo" }), "idle");
});

test("a tool without tabs counts jobs that have none", () => {
  assert.equal(catIndicatorState([job({ tool: "geo", tab: undefined, status: "done" })], { tool: "geo" }), "done");
});

type PawState = "idle" | "working" | "done" | "problem";
const catStrongestState = sandbox.module.exports.catStrongestState as (states: PawState[]) => PawState;

test("strongest state: working beats problem beats done beats idle", () => {
  assert.equal(catStrongestState(["done", "problem"]), "problem");
  assert.equal(catStrongestState(["problem", "working"]), "working");
  assert.equal(catStrongestState(["idle", "done"]), "done");
  assert.equal(catStrongestState(["idle", "done", "working"]), "working");
});

test("strongest state of nothing is idle", () => {
  assert.equal(catStrongestState([]), "idle");
  assert.equal(catStrongestState(["idle", "idle"]), "idle");
});

const catLimitMessage = sandbox.module.exports.catLimitMessage as (kind: string, resetAt?: number | null, now?: number) => string;

test("catLimitMessage shows the reset time in the viewer's own timezone", () => {
  const resetAt = Date.UTC(2026, 9, 14, 12, 31); // one real moment: 12:31 UTC
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York"; // UTC-4 in October
    assert.equal(catLimitMessage("usage_limit", resetAt, resetAt - 3600_000), "Claude usage reached · resets at 08:31");
    process.env.TZ = "Pacific/Auckland"; // UTC+13 in October, so already the next day there
    assert.equal(catLimitMessage("usage_limit", resetAt, resetAt - 3600_000), "Claude usage reached · resets at 01:31");
    // not the viewer's today: the weekday is shown
    assert.equal(catLimitMessage("usage_limit", resetAt, resetAt - 30 * 3600_000), "Claude usage reached · resets Thu 01:31");
  } finally {
    process.env.TZ = previous;
  }
});

test("catLimitMessage: no time says resets soon; overload has its own text", () => {
  assert.equal(catLimitMessage("usage_limit", null), "Claude usage reached · resets soon");
  assert.equal(catLimitMessage("overloaded"), "Claude is busy right now · try again in a minute");
});
