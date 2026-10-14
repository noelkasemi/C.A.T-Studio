import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeLimitError, classifyClaudeFailure, finalResultText, limitMessage } from "../src/agent/claudeLimit.js";

const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 9, 14 + dayOffset, h, m).getTime(); // local time, 14 Oct 2026 is a Wednesday

test("limitMessage: today shows 'resets at HH:MM' in 24-hour local time", () => {
  assert.equal(limitMessage("usage_limit", at(14, 31), at(10)), "Claude usage reached · resets at 14:31");
});

test("limitMessage: another day shows the weekday", () => {
  assert.equal(limitMessage("usage_limit", at(9, 5, 1), at(10)), "Claude usage reached · resets Thu 09:05");
});

test("limitMessage: no time says resets soon; overload has its own text", () => {
  assert.equal(limitMessage("usage_limit", undefined, at(10)), "Claude usage reached · resets soon");
  assert.equal(limitMessage("overloaded"), "Claude is busy right now · try again in a minute");
});

test("classify reads an epoch after the pipe", () => {
  const epoch = Math.floor(at(14, 31) / 1000);
  assert.deepEqual(classifyClaudeFailure(`Claude usage limit reached|${epoch}`, at(10)), { kind: "usage_limit", resetAt: epoch * 1000 });
});

test("classify reads 'resets 3pm' as the next 3pm, today or tomorrow", () => {
  assert.equal(classifyClaudeFailure("You've hit your limit · resets 3pm", at(10))?.resetAt, at(15));
  assert.equal(classifyClaudeFailure("You've hit your limit · resets 3pm", at(16))?.resetAt, at(15, 0, 1));
  assert.equal(classifyClaudeFailure("usage limit reached, resets at 9:30 am", at(10))?.resetAt, at(9, 30, 1));
});

test("classify: a usage limit with no readable time has no resetAt", () => {
  assert.deepEqual(classifyClaudeFailure("Claude usage limit reached", at(10)), { kind: "usage_limit", resetAt: undefined });
});

test("classify recognizes overload", () => {
  assert.equal(classifyClaudeFailure('{"type":"overloaded_error","message":"Overloaded"}')?.kind, "overloaded");
});

test("classify returns null for an unrelated error and for empty text", () => {
  assert.equal(classifyClaudeFailure("ENOENT: no such file"), null);
  assert.equal(classifyClaudeFailure(""), null);
});

test("ClaudeLimitError carries the friendly message, kind and resetAt, and is named for the job tracker", () => {
  const e = new ClaudeLimitError("usage_limit", at(14, 31));
  assert.equal(e.name, "ClaudeLimitError");
  assert.equal(e.kind, "usage_limit");
  assert.equal(e.resetAt, at(14, 31));
  assert.match(e.message, /^Claude usage reached · resets /);
});

test("review fix: ordinary text is not a limit: a number like 529, or the words 'limit reached' on their own", () => {
  assert.equal(classifyClaudeFailure('{"keyword":"family office","volume":529,"difficulty":14}'), null);
  assert.equal(classifyClaudeFailure("Search volume for the 529 plan limit reached its peak in 2026"), null);
  assert.equal(classifyClaudeFailure("the monthly limit reached for this list"), null);
});

test("review fix: the real CLI phrasings still match", () => {
  assert.equal(classifyClaudeFailure("API Error: 529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\"}}")?.kind, "overloaded");
  assert.equal(classifyClaudeFailure("Claude AI usage limit reached|1760448660")?.kind, "usage_limit");
  assert.equal(classifyClaudeFailure("You've hit your limit")?.kind, "usage_limit");
});

test("review fix: finalResultText reads only the closing result event, not tool output earlier in the stream", () => {
  const stream = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_result", content: '{"volume":529,"note":"limit reached"}' }] } }),
    JSON.stringify({ type: "result", is_error: true, result: "Claude AI usage limit reached|1760448660" }),
  ].join(String.fromCharCode(10));
  assert.equal(finalResultText(stream), "Claude AI usage limit reached|1760448660");
  assert.equal(finalResultText("not json at all"), "");
  assert.equal(finalResultText(""), "");
});
