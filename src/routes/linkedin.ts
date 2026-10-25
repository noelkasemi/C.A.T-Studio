import express, { Router } from "express";
import { randomUUID } from "node:crypto";
import { getActiveClient, getClient } from "../clients/clientStore.js";
import { EXPECTED_KINDS, parseUpload, UnrecognizedFileError } from "../linkedin/detect.js";
import { matchPerson } from "../linkedin/people.js";
import { applyUpload, getClientData, loadStore, saveStore } from "../linkedin/store.js";
import { buildSummary, type Range } from "../linkedin/summary.js";
import type { ParsedUpload, Person } from "../linkedin/types.js";

export const linkedinRouter = Router();

/** Short-lived parsed uploads between "preview" and "commit". Each entry is bound to the client it was previewed for. */
export function createPreviewCache(ttlMs = 600_000, clock: () => number = Date.now) {
  const m = new Map<string, { at: number; clientId: string; [k: string]: unknown }>();
  return {
    put(entry: { clientId: string; [k: string]: unknown }): string {
      const id = randomUUID();
      m.set(id, { ...entry, at: clock() });
      return id;
    },
    take(id: string) {
      const e = m.get(id);
      if (!e) return undefined;
      if (clock() - e.at > ttlMs) {
        m.delete(id);
        return undefined;
      }
      return e;
    },
    delete(id: string) {
      m.delete(id);
    },
  };
}
const previews = createPreviewCache();

/**
 * Who a file belongs to. Profile exports carry a name: match it or ask — never guess (a file naming someone
 * else must not land on the client's only person). Files with no name inside (Waalaxy, weekly sheet) default to
 * the client's only person when there is exactly one.
 */
export function choosePerson(people: Person[], parsed: ParsedUpload): Person | null {
  if (parsed.kind === "page" || parsed.kind === "pageFollowers") return null;
  if (parsed.kind === "profile") return matchPerson(people, parsed.nameHint);
  return people.length === 1 ? people[0] : null;
}

async function resolveClient(clientId: unknown) {
  const c = typeof clientId === "string" && clientId ? await getClient(clientId) : await getActiveClient();
  if (!c) throw new Error("Client not found");
  return c;
}
const asRange = (v: unknown): Range => (v === "7d" || v === "90d" || v === "all" ? v : "28d");
const fail = (res: express.Response, err: unknown, status = 500) => res.status(status).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
const expectedLabels = () => EXPECTED_KINDS.map((k) => k.label);

linkedinRouter.post("/api/linkedin/import/preview", express.raw({ type: "application/octet-stream", limit: "20mb" }), async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    const fileName = typeof req.query.fileName === "string" ? req.query.fileName : "upload";
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ ok: false, error: "The file was empty.", expected: expectedLabels() });
    let parsed: ParsedUpload;
    try {
      parsed = parseUpload(req.body, fileName);
    } catch (err) {
      if (err instanceof UnrecognizedFileError) return res.status(400).json({ ok: false, error: err.message, expected: expectedLabels() });
      throw err;
    }
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const person = choosePerson(cd.people, parsed);
    const needsPerson = parsed.kind !== "page" && parsed.kind !== "pageFollowers" && !person;
    let counts = { added: 0, updated: 0, unchanged: 0 };
    if (!needsPerson) {
      // Dry run on a copy so the preview shows real added/updated/unchanged counts without touching the store.
      const placeholder: Record<string, string> = {};
      if (parsed.kind === "weekly") parsed.batches.forEach((b) => (placeholder[b.label] = b.weekStart ?? b.suggested ?? "1970-01-01"));
      counts = applyUpload(structuredClone(cd), parsed, { personId: person?.id, weekDates: placeholder, fileName });
    }
    const previewId = previews.put({ clientId: client.id, parsed, fileName });
    res.json({
      ok: true,
      previewId,
      kind: parsed.kind,
      fileName,
      clientId: client.id,
      person: person ? { id: person.id, name: person.name } : null,
      needsPerson,
      people: cd.people,
      counts,
      batches: parsed.kind === "weekly" ? parsed.batches.map(({ accepters, ...b }) => ({ ...b, acceptersCount: accepters.length })) : undefined,
      warnings: parsed.kind === "weekly" ? parsed.warnings : [],
    });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.post("/api/linkedin/import/commit", async (req, res) => {
  try {
    const { previewId, personId, weekDates } = req.body ?? {};
    const entry = typeof previewId === "string" ? previews.take(previewId) : undefined;
    if (!entry) return res.status(410).json({ ok: false, error: "This preview expired — drop the file again." });
    const client = await getClient(entry.clientId);
    if (!client) return fail(res, new Error("Client not found"), 404);
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const counts = applyUpload(cd, entry.parsed as ParsedUpload, {
      personId: typeof personId === "string" ? personId : undefined,
      weekDates: weekDates && typeof weekDates === "object" ? weekDates : undefined,
      fileName: String(entry.fileName),
    });
    await saveStore(store);
    previews.delete(previewId);
    res.json({ ok: true, counts });
  } catch (err) {
    fail(res, err, 400);
  }
});

linkedinRouter.get("/api/linkedin/summary", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    const store = await loadStore();
    res.json({ ok: true, clientId: client.id, clientName: client.name, website: client.website ?? null, ...buildSummary(getClientData(store, client.id, client.name), asRange(req.query.range)) });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.get("/api/linkedin/people", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    res.json({ ok: true, people: getClientData(await loadStore(), client.id, client.name).people });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.post("/api/linkedin/people", async (req, res) => {
  try {
    const client = await resolveClient(req.body?.clientId);
    const name = String(req.body?.name ?? "").trim();
    if (!name) return fail(res, new Error("A name is required."), 400);
    const aliases = Array.isArray(req.body?.aliases) ? req.body.aliases.map(String).map((a: string) => a.trim()).filter(Boolean) : [];
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!id || cd.people.some((p) => p.id === id)) return fail(res, new Error("Someone with that name already exists."), 409);
    cd.people.push({ id, name, aliases: [name, ...aliases] });
    await saveStore(store);
    res.json({ ok: true, people: cd.people });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.delete("/api/linkedin/people/:id", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    if (req.query.confirm !== "1") return fail(res, new Error("Pass confirm=1 to delete a person and all of their imported data."), 400);
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    cd.people = cd.people.filter((p) => p.id !== req.params.id);
    delete cd.persons[req.params.id];
    await saveStore(store);
    res.json({ ok: true, people: cd.people });
  } catch (err) {
    fail(res, err);
  }
});
