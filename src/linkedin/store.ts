import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedPeople } from "./people.js";
import type { ClientLinkedin, LinkedinStore, ParsedUpload, Person, PersonData } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_PATH = path.join(__dirname, "..", "..", "data", "linkedin.json");

export const emptyPerson = (): PersonData => ({ daily: {}, newFollowers: {}, followerTotals: {}, discovery: [], posts: {}, demographics: [], outreachDaily: {}, outreachBatches: {} });
export const emptyClient = (people: Person[]): ClientLinkedin => ({ people, persons: {}, page: { daily: {}, posts: {} }, imports: [] });

export async function loadStore(): Promise<LinkedinStore> {
  try {
    return JSON.parse(await readFile(STORE_PATH, "utf-8")) as LinkedinStore;
  } catch {
    return {};
  }
}

export async function saveStore(s: LinkedinStore): Promise<void> {
  await mkdir(path.dirname(STORE_PATH), { recursive: true });
  await writeFile(STORE_PATH, JSON.stringify(s), "utf-8");
}

export function getClientData(store: LinkedinStore, clientId: string, clientName: string): ClientLinkedin {
  return (store[clientId] ??= emptyClient(seedPeople(clientName)));
}

type Counts = { added: number; updated: number; unchanged: number };

function put<T>(rec: Record<string, T>, key: string, value: T, c: Counts): void {
  if (!(key in rec)) c.added++;
  else if (JSON.stringify(rec[key]) !== JSON.stringify(value)) c.updated++;
  else {
    c.unchanged++;
    return;
  }
  rec[key] = value;
}

/** Folds one parsed file into a client's data (newer wins per key) and records the import. Validates first, so a failure applies nothing. */
export function applyUpload(
  cd: ClientLinkedin,
  parsed: ParsedUpload,
  opts: { personId?: string; weekDates?: Record<string, string>; fileName: string; now?: Date },
): Counts {
  const c: Counts = { added: 0, updated: 0, unchanged: 0 };
  const needsPerson = parsed.kind !== "page";
  if (needsPerson && (!opts.personId || !cd.people.some((p) => p.id === opts.personId))) throw new Error("Choose which person this file belongs to.");

  let weekStarts: string[] = [];
  if (parsed.kind === "weekly") {
    weekStarts = parsed.batches.map((b) => {
      const d = opts.weekDates?.[b.label] ?? b.weekStart;
      if (!d) throw new Error(`Confirm a date for "${b.label}" before importing.`);
      return d;
    });
  }

  const pd = needsPerson ? (cd.persons[opts.personId!] ??= emptyPerson()) : undefined;

  if (parsed.kind === "waalaxy") {
    for (const [d, v] of Object.entries(parsed.outreachDaily)) put(pd!.outreachDaily, d, v, c);
  } else if (parsed.kind === "profile") {
    for (const [d, v] of Object.entries(parsed.daily)) put(pd!.daily, d, v, c);
    for (const [d, v] of Object.entries(parsed.newFollowers)) put(pd!.newFollowers, d, v, c);
    if (parsed.followerTotal) put(pd!.followerTotals, parsed.followerTotal.date, parsed.followerTotal.total, c);
    if (parsed.discovery) {
      const key = `${parsed.discovery.from}|${parsed.discovery.to}`;
      const i = pd!.discovery.findIndex((x) => `${x.from}|${x.to}` === key);
      if (i < 0) {
        pd!.discovery.push(parsed.discovery);
        c.added++;
      } else if (JSON.stringify(pd!.discovery[i]) !== JSON.stringify(parsed.discovery)) {
        pd!.discovery[i] = parsed.discovery;
        c.updated++;
      } else c.unchanged++;
    }
    for (const p of parsed.posts) put(pd!.posts, p.url, { ...(pd!.posts[p.url] ?? {}), ...p }, c);
    if (parsed.demographics.length) {
      const last = pd!.demographics[pd!.demographics.length - 1];
      if (!last || JSON.stringify(last.rows) !== JSON.stringify(parsed.demographics)) {
        pd!.demographics.push({ asOf: parsed.to, from: parsed.from, to: parsed.to, rows: parsed.demographics });
        c.added++;
      } else c.unchanged++;
    }
  } else if (parsed.kind === "page") {
    for (const [d, v] of Object.entries(parsed.daily)) put(cd.page.daily, d, v, c);
    for (const p of parsed.posts) put(cd.page.posts, p.link, p, c);
  } else {
    parsed.batches.forEach((b, i) => put(pd!.outreachBatches, weekStarts[i], { weekStart: weekStarts[i], sent: b.sent, accepted: b.accepted, accepters: b.accepters }, c));
  }

  cd.imports.unshift({ id: randomUUID(), at: (opts.now ?? new Date()).toISOString(), fileName: opts.fileName, kind: parsed.kind, personId: opts.personId, ...c });
  cd.imports.length = Math.min(cd.imports.length, 200);
  return c;
}
