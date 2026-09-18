import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(__dirname, "..", "..", "data", "claude-usage.json");

export const USAGE_CRITICAL_THRESHOLD = 90;

export type UsageGateStatus = { blocked: false } | { blocked: true; resumeAt: string; reason: string };

type UsageWindow = { label: string; percentUsed: number; resetsAt: string };
type UsageSnapshot = { updatedAt: string; plan: string; windows: UsageWindow[] };

/**
 * Whether Claude-CLI-backed suggest actions should be refused right now,
 * based on the last usage snapshot Claude wrote. If a window is at or above
 * the critical threshold, callers get blocked until the LATEST resetsAt
 * among the critical windows — resetting one alone doesn't help if another
 * is still over threshold.
 */
export async function getUsageGateStatus(): Promise<UsageGateStatus> {
  let snapshot: UsageSnapshot;
  try {
    snapshot = JSON.parse(await readFile(SNAPSHOT_PATH, "utf-8"));
  } catch {
    return { blocked: false };
  }

  const critical = (snapshot.windows ?? []).filter((w) => w.percentUsed >= USAGE_CRITICAL_THRESHOLD);
  if (critical.length === 0) return { blocked: false };

  const resumeAtMs = Math.max(...critical.map((w) => new Date(w.resetsAt).getTime()));
  return {
    blocked: true,
    resumeAt: new Date(resumeAtMs).toISOString(),
    reason: `Claude usage (${critical.map((w) => w.label).join(", ")}) is at or above ${USAGE_CRITICAL_THRESHOLD}%`,
  };
}
