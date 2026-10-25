import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedPeople } from "./people.js";
import { parseLinkedinDate, todayIso, addDays } from "./dates.js";
import type { ClientLinkedin, LinkedinStore, ParsedUpload, Person, PersonData } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Overridable so tests never touch the real store.
const storePath = () => process.env.LINKEDIN_STORE_PATH || path.join(__dirname, "..", "..", "data", "linkedin.json");

export const emptyPerson = (): PersonData => ({ daily: {}, newFollowers: {}, followerTotals: {}, discovery: [], posts: {}, demographics: [], outreachDaily: {}, outreachBatches: {} });
export const emptyClient = (people: Person[]): ClientLinkedin => ({ people, persons: {}, page: { daily: {}, posts: {}, newFollowers: {}, followerTotals: {} }, imports: [] });

/** A missing file is a fresh start; anything else (corrupt JSON, permissions) must surface — never silently reset the history. */
export async function loadStore(): Promise<LinkedinStore> {
  let raw: string;
  try {
    raw = await readFile(storePath(), "utf-8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  return JSON.parse(raw) as LinkedinStore;
}

/** Write to a temp file then rename, so a crash mid-write can't leave a truncated store. */
export async function saveStore(s: LinkedinStore): Promise<void> {
  const file = storePath();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(s), "utf-8");
  await rename(tmp, file);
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
  const needsPerson = parsed.kind !== "page" && parsed.kind !== "pageFollowers";
  if (needsPerson && (!opts.personId || !cd.people.some((p) => p.id === opts.personId))) throw new Error("Choose which person this file belongs to.");

  let weekStarts: string[] = [];
  if (parsed.kind === "weekly") {
    const today = todayIso(opts.now);
    weekStarts = parsed.batches.map((b) => {
      const raw = opts.weekDates?.[b.label] ?? b.weekStart;
      if (!raw) throw new Error(`Confirm a date for "${b.label}" before importing.`);
      const d = typeof raw === "string" ? parseLinkedinDate(raw) : null;
      // Plausible range only: a stray 9999-12-31 would become the window end for every chart.
      if (!d || d < "2015-01-01" || d > addDays(today, 400)) throw new Error(`"${String(raw)}" is not a valid date for "${b.label}".`);
      return d;
    });
    const dupe = weekStarts.find((d, i) => weekStarts.indexOf(d) !== i);
    if (dupe) throw new Error(`Two weeks resolve to the same date (${dupe}) — fix one of them before importing.`);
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
      // One snapshot per export range: the same range again is unchanged (or replaced when the numbers were revised).
      const i = pd!.demographics.findIndex((x) => x.from === parsed.from && x.to === parsed.to);
      const snap = { asOf: parsed.to, from: parsed.from, to: parsed.to, rows: parsed.demographics };
      if (i < 0) {
        pd!.demographics.push(snap);
        c.added++;
      } else if (JSON.stringify(pd!.demographics[i].rows) !== JSON.stringify(parsed.demographics)) {
        pd!.demographics[i] = snap;
        c.updated++;
      } else c.unchanged++;
    }
  } else if (parsed.kind === "page") {
    for (const [d, v] of Object.entries(parsed.daily)) put(cd.page.daily, d, v, c);
    for (const p of parsed.posts) put(cd.page.posts, p.link, p, c);
  } else if (parsed.kind === "pageFollowers") {
    const nf = (cd.page.newFollowers ??= {});
    for (const [d, v] of Object.entries(parsed.newFollowers)) put(nf, d, v, c);
    if (parsed.followerTotal) put((cd.page.followerTotals ??= {}), parsed.followerTotal.date, parsed.followerTotal.total, c);
  } else {
    parsed.batches.forEach((b, i) => put(pd!.outreachBatches, weekStarts[i], { weekStart: weekStarts[i], sent: b.sent, accepted: b.accepted, accepters: b.accepters }, c));
  }

  cd.imports.unshift({ id: randomUUID(), at: (opts.now ?? new Date()).toISOString(), fileName: opts.fileName, kind: parsed.kind, personId: opts.personId, ...c });
  cd.imports.length = Math.min(cd.imports.length, 200);
  return c;
}
