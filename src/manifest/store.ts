import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TemplateManifest } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MANIFESTS_PATH = path.join(__dirname, "..", "..", "data", "manifests.json");

async function readAll(): Promise<Record<string, TemplateManifest>> {
  try {
    const raw = await readFile(MANIFESTS_PATH, "utf-8");
    return JSON.parse(raw) as Record<string, TemplateManifest>;
  } catch {
    return {};
  }
}

async function writeAll(manifests: Record<string, TemplateManifest>): Promise<void> {
  await mkdir(path.dirname(MANIFESTS_PATH), { recursive: true });
  await writeFile(MANIFESTS_PATH, JSON.stringify(manifests, null, 2), "utf-8");
}

export async function getManifestForClient(clientId: string): Promise<TemplateManifest | null> {
  const all = await readAll();
  return all[clientId] ?? null;
}

export async function saveManifestForClient(manifest: TemplateManifest): Promise<TemplateManifest> {
  const all = await readAll();
  all[manifest.clientId] = manifest;
  await writeAll(all);
  return manifest;
}
