import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Overridable so tests never touch the real store.
const storePath = () => process.env.REPORTS_STORE_PATH || path.join(__dirname, "..", "..", "data", "reports.json");

export type Draft = { hidden: string[]; callouts: Record<string, string>; notes: Record<string, string>; updatedAt: string };
import { isPeriodKey, PERIOD_HELP } from "./period.js";
const SECTIONS = ["summary", "traffic", "search", "newsletter", "linkedin"];
const KEY_MAX = 120, CALLOUT_MAX = 1000, NOTE_MAX = 5000, CALLOUTS_MAX = 60;

/** Whatever the browser sends, only known section ids and capped strings survive. */
export function sanitizeDraft(input: unknown): Draft {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const hidden = Array.isArray(o.hidden) ? [...new Set(o.hidden.filter((h): h is string => typeof h === "string" && SECTIONS.includes(h)))] : [];
  const callouts: Record<string, string> = {};
  if (o.callouts && typeof o.callouts === "object") {
    for (const [k, v] of Object.entries(o.callouts as Record<string, unknown>).slice(0, CALLOUTS_MAX)) {
      if (k.length <= KEY_MAX && typeof v === "string") callouts[k] = v.slice(0, CALLOUT_MAX);
    }
  }
  const notes: Record<string, string> = {};
  if (o.notes && typeof o.notes === "object") {
    for (const [k, v] of Object.entries(o.notes as Record<string, unknown>)) if (SECTIONS.includes(k) && typeof v === "string") notes[k] = v.slice(0, NOTE_MAX);
  }
  return { hidden, callouts, notes, updatedAt: new Date().toISOString() };
}

const validMonth = (m: string) => {
  if (!isPeriodKey(m)) throw new Error(`"${m}" is not a valid report period (${PERIOD_HELP})`);
};

/** A missing file is a fresh start; a corrupt one throws so the user's edits are never silently discarded. */
async function load(): Promise<Record<string, Draft>> {
  let raw: string;
  try {
    raw = await readFile(storePath(), "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  return JSON.parse(raw) as Record<string, Draft>;
}

export async function getDraft(clientId: string, month: string): Promise<Draft> {
  validMonth(month);
  return (await load())[`${clientId}:${month}`] ?? { hidden: [], callouts: {}, notes: {}, updatedAt: "" };
}

// Saves run one at a time: each is load → change → write, so overlapping ones would lose updates or trample the temp file.
let chain: Promise<unknown> = Promise.resolve();
let tmpCounter = 0;

export function saveDraft(clientId: string, month: string, input: unknown): Promise<Draft> {
  const run = chain.then(() => doSave(clientId, month, input));
  chain = run.catch(() => undefined);
  return run;
}

async function doSave(clientId: string, month: string, input: unknown): Promise<Draft> {
  validMonth(month);
  const all = await load();
  const draft = sanitizeDraft(input);
  all[`${clientId}:${month}`] = draft;
  const file = storePath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
  await writeFile(tmp, JSON.stringify(all), "utf-8");
  await rename(tmp, file);
  return draft;
}
