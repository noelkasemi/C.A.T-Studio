import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(__dirname, "..", "..", "data", "claude-usage.json");

export const usageRouter = Router();

/**
 * Claude Code's 5-hour/weekly plan limits aren't exposed by any public CLI
 * flag or HTTP API — they're only readable from inside an interactive
 * Claude Code desktop session via its own session-management tools.
 * Confirmed by testing: even a `claude --bg` background session doesn't
 * have that tool connected, only whatever MCP servers this project defines.
 * So this snapshot file can only be refreshed by asking Claude (in a real
 * desktop chat) to update it; this route just serves whatever was last saved.
 */
usageRouter.get("/api/claude-usage", async (_req, res) => {
  try {
    const raw = await readFile(SNAPSHOT_PATH, "utf-8");
    res.type("application/json").send(raw);
  } catch {
    res.status(404).json({ error: "No usage snapshot yet. Ask Claude to refresh usage." });
  }
});
