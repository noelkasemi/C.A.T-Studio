import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_PATH = path.join(__dirname, "..", "..", "data", "wireframe-log.json");

export type WireframeLogEntry = { broadcastId: number; wireframeVersion: "new" | "old"; publishedAt: string };

async function readLog(): Promise<WireframeLogEntry[]> {
  try {
    const raw = await readFile(LOG_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/** Appends one broadcastId -> wireframe_version entry, logged whenever a draft is published from the editor. */
export async function logWireframeSend(broadcastId: number, wireframeVersion: "new" | "old"): Promise<void> {
  const log = await readLog();
  log.push({ broadcastId, wireframeVersion, publishedAt: new Date().toISOString() });
  await mkdir(path.dirname(LOG_PATH), { recursive: true });
  await writeFile(LOG_PATH, JSON.stringify(log, null, 2), "utf-8");
}

export async function fetchWireframeLog(): Promise<WireframeLogEntry[]> {
  return readLog();
}
