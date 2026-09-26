import { callMcpToolOnce, callMcpToolMany, type RawToolCall } from "../mcp/mcpCli.js";

// This is the correct, working prefix — confirmed by manually replicating
// the exact headless `claude -p` call this file makes and inspecting its
// raw tool_use output: a fresh headless session resolves Kit's tools under
// this slug name, even though an interactive session with several other
// connectors configured shows them under a different, UUID-based name
// instead (apparently to avoid name collisions among many connectors at
// once — a headless run here only ever has this one connector's tools in
// play). Don't "fix" this to a UUID-based name from an interactive
// session's tool listing — that was tried and is wrong for this file's
// actual headless call path. The real bug this file kept hitting
// ("No tool_result found for ...") was that Kit's tools are deferred and
// never got loaded via ToolSearch before being called — see
// withToolSearchPrefix in mcp/mcpCli.ts, which is the actual fix.
export const KIT_TOOL_PREFIX = "mcp__claude_ai_Kit__";

export type { RawToolCall };

/** Calls a single Kit tool once and returns its raw, unparaphrased JSON-parsed result. */
export async function callKitToolOnce<T = any>(
  toolName: string,
  instruction: string,
  timeoutMs = 60_000,
): Promise<T> {
  return callMcpToolOnce<T>(toolName, instruction, timeoutMs);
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
  return callMcpToolMany(toolName, instruction, timeoutMs);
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
