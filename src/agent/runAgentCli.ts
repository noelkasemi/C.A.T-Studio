import { spawn } from "node:child_process";
import { resolveClaudeCliPath } from "./claudeCliPath.js";
import { ClaudeLimitError, classifyClaudeFailure } from "./claudeLimit.js";
import { currentSignal, jobs, killOnAbort } from "../jobs/jobs.js";

export type CliMcpServerConfig = {
  type: "http";
  url: string;
  headers?: Record<string, string>;
};

export type RunAgentCliOptions = {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  systemPrompt?: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  jsonSchema?: Record<string, unknown>;
  mcpServers?: Record<string, CliMcpServerConfig>;
  maxBudgetUsd?: number;
  timeoutMs?: number;
  cwd?: string;
};

export type AgentCliResult = {
  resultText: string;
  structuredOutput?: unknown;
  totalCostUsd?: number;
};

/**
 * Runs one headless `claude -p` turn via the locally installed, already
 * logged-in Claude Code CLI. No API key involved — auth is whatever
 * `claude auth login` set up on this machine.
 */
export function runAgentCli(prompt: string, options: RunAgentCliOptions = {}): Promise<AgentCliResult> {
  const { command, useShell } = resolveClaudeCliPath();

  // The prompt goes in via stdin, not argv: Windows caps a command line at ~32k characters, and the
  // SEO brief prompts (guidelines + rules + research dossier) exceed that ("spawn ENAMETOOLONG").
  const args = ["-p", "--output-format", "json", "--dangerously-skip-permissions"];

  if (options.model) args.push("--model", options.model);
  if (options.effort) args.push("--effort", options.effort);
  if (options.systemPrompt) args.push("--system-prompt", options.systemPrompt);
  if (options.allowedTools?.length) args.push("--allowedTools", ...options.allowedTools);
  if (options.disallowedTools?.length) args.push("--disallowedTools", ...options.disallowedTools);
  if (options.jsonSchema) args.push("--json-schema", JSON.stringify(options.jsonSchema));
  if (options.maxBudgetUsd) args.push("--max-budget-usd", String(options.maxBudgetUsd));
  if (options.mcpServers) {
    args.push("--mcp-config", JSON.stringify({ mcpServers: options.mcpServers }));
    args.push("--strict-mcp-config");
  }

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? process.cwd(),
      shell: useShell,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    killOnAbort(child); // cancelling the job (for example by reloading the app) stops this process
    // Ends stdin right after the prompt so the CLI starts immediately instead of waiting on more input.
    child.stdin.on("error", () => {}); // a CLI that dies early would otherwise crash on EPIPE; the close handler reports the real failure
    child.stdin.end(prompt);

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`claude CLI timed out after ${options.timeoutMs ?? 60_000}ms`));
    }, options.timeoutMs ?? 60_000);

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`claude CLI failed to start: ${error.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        // On API errors (usage limit, overload) the CLI exits 1 with the real reason in its stdout JSON, not stderr.
        let reason = stderr.trim();
        try {
          const out = JSON.parse(stdout);
          if (typeof out?.result === "string" && out.result) reason = out.result;
        } catch {}
        const limit = currentSignal()?.aborted ? null : classifyClaudeFailure(reason);
        if (limit) jobs.noteClaudeLimit(limit.kind, limit.resetAt);
        reject(limit ? new ClaudeLimitError(limit.kind, limit.resetAt) : new Error(`claude CLI exited with code ${code}${reason ? `: ${reason}` : ""}`));
        return;
      }

      let parsed: any;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        reject(new Error(`claude CLI returned non-JSON output: ${stdout.slice(0, 500)}`));
        return;
      }

      if (parsed.subtype !== "success" || parsed.is_error) {
        const detail = Array.isArray(parsed.errors) && parsed.errors.length ? parsed.errors.join("; ") : parsed.result;
        const limit = classifyClaudeFailure(String(detail ?? ""));
        if (limit) jobs.noteClaudeLimit(limit.kind, limit.resetAt);
        reject(limit ? new ClaudeLimitError(limit.kind, limit.resetAt) : new Error(`Agent run failed (${parsed.subtype ?? "unknown"}): ${detail ?? "unknown error"}`));
        return;
      }

      jobs.noteClaudeOk();
      resolve({
        resultText: parsed.result,
        structuredOutput: parsed.structured_output,
        totalCostUsd: parsed.total_cost_usd,
      });
    });
  });
}
