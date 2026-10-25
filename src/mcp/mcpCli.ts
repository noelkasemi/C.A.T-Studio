import { spawn } from "node:child_process";
import { resolveClaudeCliPath } from "../agent/claudeCliPath.js";
import { ClaudeLimitError, classifyClaudeFailure, finalResultText } from "../agent/claudeLimit.js";
import { currentSignal, jobs, killOnAbort } from "../jobs/jobs.js";

/**
 * Runs one headless `claude -p` turn and returns the raw stream-json stdout.
 * Used only for calls where we need the exact, unparaphrased MCP tool_result
 * payload rather than the model's final text — the final assistant text is
 * never trusted for byte-exact data.
 *
 * These calls are all "make exactly this one forced tool call, then stop" —
 * no drafting or judgment involved — so they run on Haiku 4.5 rather than
 * opus-5. Same correctness, far less latency and cost per button click.
 */
function runClaudeStreamJson(prompt: string, opts: { allowedTools: string[]; timeoutMs?: number }): Promise<string> {
  const { command, useShell } = resolveClaudeCliPath();

  const args = [
    "-p",
    prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--dangerously-skip-permissions",
    "--model",
    "claude-haiku-4-5-20251001",
    "--allowedTools",
    ...opts.allowedTools,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: useShell,
      windowsHide: true,
      // Close stdin immediately — otherwise the CLI waits ~3s for input that will never arrive.
      stdio: ["ignore", "pipe", "pipe"],
    });

    killOnAbort(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude CLI timed out after ${opts.timeoutMs ?? 90_000}ms`));
    }, opts.timeoutMs ?? 90_000);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`claude CLI failed to start: ${error.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        // only the CLI's own words (stderr and the closing result event), never tool output; and not when we stopped it ourselves
        const limit = currentSignal()?.aborted ? null : classifyClaudeFailure(`${stderr} ${finalResultText(stdout)}`);
        if (limit) jobs.noteClaudeLimit(limit.kind, limit.resetAt);
        reject(limit ? new ClaudeLimitError(limit.kind, limit.resetAt) : new Error(`claude CLI exited with code ${code}${stderr ? `\n${stderr}` : ""}`));
        return;
      }
      jobs.noteClaudeOk();
      resolve(stdout);
    });
  });
}

export type RawToolCall = { toolUseId: string; input: any; resultText: string };

/** Collects every tool_use/tool_result pair for the given tool name across the whole transcript. */
function extractAllToolResults(stdout: string, toolName: string): RawToolCall[] {
  const lines = stdout.trim().split("\n");
  const pendingInputs = new Map<string, any>();
  const results: RawToolCall[] = [];

  for (const line of lines) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const content = msg?.message?.content;
    if (!Array.isArray(content)) continue;

    for (const block of content) {
      if (block.type === "tool_use" && block.name === toolName) {
        pendingInputs.set(block.id, block.input);
      }
      if (block.type === "tool_result" && pendingInputs.has(block.tool_use_id)) {
        const c = block.content;
        const text = typeof c === "string" ? c : Array.isArray(c) && c[0]?.type === "text" ? c[0].text : "";
        results.push({ toolUseId: block.tool_use_id, input: pendingInputs.get(block.tool_use_id), resultText: text });
      }
    }
  }

  return results;
}

/**
 * Every MCP tool from a claude.ai connector (Kit, ubersuggest, etc.) is
 * deferred in a headless `claude -p` run exactly like it is in an
 * interactive session — its schema isn't loaded, and it isn't callable,
 * until a `ToolSearch` call resolves it. Listing the tool name in
 * `--allowedTools` only permits the call, it doesn't load the schema, so a
 * prompt that jumps straight to "call X" leaves the model with no way to
 * actually call it — it silently gives up or answers in text, and the
 * subprocess exits with no matching tool_use at all (surfaced upstream as
 * "No tool_result found for <toolName>"). Prepending this forces the
 * ToolSearch step before every real instruction, for every caller.
 */
function withToolSearchPrefix(toolName: string, instruction: string): string {
  return (
    `This tool is deferred: first call ToolSearch with query "select:${toolName}" to load its schema — ` +
    `it cannot be called until you do. Then: ${instruction}`
  );
}

const MCP_CALL_ATTEMPTS = 3;

/** Calls a single MCP tool once and returns its raw, unparaphrased JSON-parsed result. */
export async function callMcpToolOnce<T = any>(
  toolName: string,
  instruction: string,
  timeoutMs = 60_000,
): Promise<T> {
  // The small model occasionally answers without ever making the forced tool call (no tool_use at
  // all), which is random, not a real failure — retry before giving up.
  let results: RawToolCall[] = [];
  for (let attempt = 1; attempt <= MCP_CALL_ATTEMPTS && results.length === 0; attempt++) {
    const stdout = await runClaudeStreamJson(withToolSearchPrefix(toolName, instruction), {
      allowedTools: ["ToolSearch", toolName],
      timeoutMs,
    });
    results = extractAllToolResults(stdout, toolName);
  }
  if (results.length === 0) throw new Error(`No tool_result found for ${toolName} in claude CLI output (after ${MCP_CALL_ATTEMPTS} attempts)`);
  const resultText = results[0].resultText;
  try {
    return JSON.parse(resultText) as T;
  } catch {
    // Some MCP tools occasionally return a plain-text error (e.g. from a
    // still-Beta tool) instead of the expected JSON body. A bare JSON.parse
    // failure here used to surface as an opaque "Unexpected token"
    // SyntaxError with no indication of which tool or call caused it — name
    // both explicitly.
    throw new Error(`MCP tool ${toolName} did not return JSON: ${resultText.slice(0, 300)}`);
  }
}

/**
 * Runs one prompt that's expected to call the same MCP tool multiple times
 * (e.g. once per id) and returns every raw result, each paired with the
 * exact input it was called with — still bypassing the model's own
 * summarization for the actual data.
 */
export async function callMcpToolMany(
  toolName: string,
  instruction: string,
  timeoutMs = 180_000,
): Promise<RawToolCall[]> {
  const stdout = await runClaudeStreamJson(withToolSearchPrefix(toolName, instruction), {
    allowedTools: ["ToolSearch", toolName],
    timeoutMs,
  });
  return extractAllToolResults(stdout, toolName);
}
