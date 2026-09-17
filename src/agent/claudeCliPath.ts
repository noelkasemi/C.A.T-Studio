import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Resolves the installed `claude` CLI executable. Prefers the native binary
 * bundled inside the npm global install (avoids Windows .cmd/shell quoting
 * entirely); falls back to "claude" on PATH via shell resolution.
 */
export function resolveClaudeCliPath(): { command: string; useShell: boolean } {
  const override = process.env.CLAUDE_CLI_PATH;
  if (override && existsSync(override)) {
    return { command: override, useShell: false };
  }

  if (process.platform === "win32" && process.env.APPDATA) {
    const nativeExe = path.join(
      process.env.APPDATA,
      "npm",
      "node_modules",
      "@anthropic-ai",
      "claude-code",
      "bin",
      "claude.exe",
    );
    if (existsSync(nativeExe)) {
      return { command: nativeExe, useShell: false };
    }
  }

  return { command: "claude", useShell: true };
}
