import { spawn } from "node:child_process";
import { resolveClaudeCliPath } from "../agent/claudeCliPath.js";

export const KIT_TOOL_PREFIX = "mcp__claude_ai_Kit__";

/**
 * Runs one headless `claude -p` turn and returns the raw stream-json stdout.
 * Used only for calls where we need the exact, unparaphrased MCP tool_result
 * payload (Kit reads/writes) rather than the model's final text — the final
 * assistant text is never trusted for byte-exact data.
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
        reject(new Error(`claude CLI exited with code ${code}${stderr ? `\n${stderr}` : ""}`));
        return;
      }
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

/** Calls a single Kit tool once and returns its raw, unparaphrased JSON-parsed result. */
export async function callKitToolOnce<T = any>(
  toolName: string,
  instruction: string,
  timeoutMs = 60_000,
): Promise<T> {
  const stdout = await runClaudeStreamJson(instruction, { allowedTools: ["ToolSearch", toolName], timeoutMs });
  const results = extractAllToolResults(stdout, toolName);
  if (results.length === 0) throw new Error(`No tool_result found for ${toolName} in claude CLI output`);
  const resultText = results[0].resultText;
  try {
    return JSON.parse(resultText) as T;
  } catch {
    // Kit occasionally returns a plain-text error (e.g. from a still-Beta
    // tool) instead of the expected JSON body. A bare JSON.parse failure
    // here used to surface as an opaque "Unexpected token" SyntaxError with
    // no indication of which tool or call caused it — name both explicitly.
    throw new Error(`Kit tool ${toolName} did not return JSON: ${resultText.slice(0, 300)}`);
  }
}

/**
 * Runs one prompt that's expected to call the same Kit tool multiple times
 * (e.g. once per broadcast id) and returns every raw result, each paired
 * with the exact input it was called with — still bypassing the model's own
 * summarization for the actual data.
 */
export async function callKitToolMany(
  toolName: string,
  instruction: string,
  timeoutMs = 180_000,
): Promise<RawToolCall[]> {
  const stdout = await runClaudeStreamJson(instruction, { allowedTools: ["ToolSearch", toolName], timeoutMs });
  return extractAllToolResults(stdout, toolName);
}

export type KitBroadcast = {
  id: number;
  subject: string;
  preview_text: string;
  content: string;
  email_template?: { id: number; name: string };
};

export async function fetchBroadcastExact(id: number): Promise<KitBroadcast> {
  const toolName = `${KIT_TOOL_PREFIX}get_broadcast`;
  const parsed = await callKitToolOnce<{ broadcast: KitBroadcast }>(
    toolName,
    `Call the Kit get_broadcast tool for broadcast id ${id}. Make only that one tool call, then stop — no summary needed.`,
    60_000,
  );
  return parsed.broadcast;
}

export async function createDraftBroadcastExact(args: {
  subject: string;
  previewText: string;
  content: string;
  emailTemplateId: number;
}): Promise<{ id: number; confirmUrl: string; subject: string; content: string }> {
  const toolName = `${KIT_TOOL_PREFIX}create_broadcast`;
  const marker = `__CONTENT_${Date.now()}__`;
  const prompt =
    `Call the Kit create_broadcast tool with these exact parameters. Do not alter, reformat, fix, or improve ` +
    `anything in the content — reproduce it byte-for-byte exactly as given between the markers below.\n\n` +
    `subject: ${args.subject}\n` +
    `preview_text: ${args.previewText}\n` +
    `email_template_id: ${args.emailTemplateId}\n` +
    `allow_starting_point: true\n` +
    `content (do not include the marker lines themselves in the tool call):\n` +
    `${marker}_START\n${args.content}\n${marker}_END\n\n` +
    `Make only that one tool call, then stop — no summary needed.`;

  const parsed = await callKitToolOnce<{ broadcast: any; confirm_url: string }>(toolName, prompt, 120_000);
  return {
    id: parsed.broadcast.id,
    confirmUrl: parsed.confirm_url,
    subject: parsed.broadcast.subject,
    content: parsed.broadcast.content,
  };
}
