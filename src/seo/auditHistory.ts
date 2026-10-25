// Saved Site Audits: every finished audit is kept per client (newest 30; a 31st replaces the oldest) with the time it finished, so the audit
// screen survives a reload and can show what grew or fell since the audit before. Saved in data/audit-history.json (git-ignored with data/).
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type AuditIssue = { id: string; issue: string; pageCount: number | null; severity: string; effort: string | null; impact: string | null };
/** What a finished crawl shows: the same fields the audit screen is drawn from. */
export type AuditPayload = { healthScore: number | null; errors: number | null; warnings: number | null; trafficValue: number | null; issues: AuditIssue[] };
export type AuditSnapshot = { id: string; at: string; payload: AuditPayload };

export type IssueChange = { id: string; issue: string; pageCount: number; was: number | null; change: "new" | "grew" | "fell" | "same"; delta: number };
export type AuditComparison = {
  /** When the audit being compared against was done. */
  since: string;
  healthDelta: number | null;
  errorsDelta: number | null;
  warningsDelta: number | null;
  issues: Record<string, IssueChange>;
  /** Issues the earlier audit had that this one no longer does. */
  resolved: { id: string; issue: string; was: number }[];
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = path.join(__dirname, "..", "..", "data", "audit-history.json");
export const KEEP_AUDITS = 30;

const diff = (a: number | null, b: number | null): number | null => (a == null || b == null ? null : b - a);
const count = (n: number | null | undefined) => n ?? 0;

/** Two audits with the same scores and the same page counts per issue are the same crawl seen again. */
function signature(p: AuditPayload): string {
  const issues = [...p.issues].sort((x, y) => x.id.localeCompare(y.id)).map((i) => [i.id, i.pageCount]);
  return JSON.stringify([p.healthScore, p.errors, p.warnings, issues]);
}

export function compareAudits(prev: AuditSnapshot, next: AuditSnapshot): AuditComparison {
  const before = new Map(prev.payload.issues.map((i) => [i.id, i]));
  const issues: Record<string, IssueChange> = {};
  for (const i of next.payload.issues) {
    const was = before.get(i.id);
    const now = count(i.pageCount);
    if (!was) issues[i.id] = { id: i.id, issue: i.issue, pageCount: now, was: null, change: "new", delta: now };
    else {
      const delta = now - count(was.pageCount);
      issues[i.id] = { id: i.id, issue: i.issue, pageCount: now, was: count(was.pageCount), change: delta > 0 ? "grew" : delta < 0 ? "fell" : "same", delta };
    }
  }
  const nowIds = new Set(next.payload.issues.map((i) => i.id));
  return {
    since: prev.at,
    healthDelta: diff(prev.payload.healthScore, next.payload.healthScore),
    errorsDelta: diff(prev.payload.errors, next.payload.errors),
    warningsDelta: diff(prev.payload.warnings, next.payload.warnings),
    issues,
    resolved: prev.payload.issues.filter((i) => !nowIds.has(i.id)).map((i) => ({ id: i.id, issue: i.issue, was: count(i.pageCount) })),
  };
}

export function createAuditHistory(filePath: string = DEFAULT_PATH) {
  let writing: Promise<void> = Promise.resolve();

  const read = async (): Promise<Record<string, AuditSnapshot[]>> => {
    try {
      const data = JSON.parse(await readFile(filePath, "utf8"));
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch {
      return {}; // missing or corrupt: history starts empty rather than breaking the audit screen
    }
  };
  /** Reads, changes and writes under one queue, so two quick saves cannot overwrite each other. */
  const mutate = <T>(fn: (db: Record<string, AuditSnapshot[]>) => T): Promise<T> => {
    const run = writing.then(async () => {
      const db = await read();
      const out = fn(db);
      try {
        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, JSON.stringify(db), "utf8");
      } catch (err) {
        console.error("[audit history] could not save", err instanceof Error ? err.message : err); // the audit itself still shows
      }
      return out;
    });
    writing = run.then(() => {}, () => {});
    return run;
  };

  const newestFirst = (list: AuditSnapshot[] = []) => [...list].sort((a, b) => b.at.localeCompare(a.at));

  return {
    /** Saves a finished audit unless it is identical to the newest one. `previous` is the audit before the returned snapshot (for the comparison). */
    save(clientId: string, payload: AuditPayload, now: number = Date.now()): Promise<{ snapshot: AuditSnapshot; saved: boolean; previous?: AuditSnapshot }> {
      return mutate((db) => {
        const list = newestFirst(db[clientId]);
        if (list[0] && signature(list[0].payload) === signature(payload)) return { snapshot: list[0], saved: false, previous: list[1] };
        const snapshot: AuditSnapshot = { id: randomUUID(), at: new Date(now).toISOString(), payload };
        db[clientId] = [snapshot, ...list].slice(0, KEEP_AUDITS);
        return { snapshot, saved: true, previous: list[0] };
      });
    },
    async list(clientId: string): Promise<{ id: string; at: string; healthScore: number | null; errors: number | null; warnings: number | null }[]> {
      return newestFirst((await read())[clientId]).map((s) => ({ id: s.id, at: s.at, healthScore: s.payload.healthScore, errors: s.payload.errors, warnings: s.payload.warnings }));
    },
    async latest(clientId: string): Promise<AuditSnapshot | undefined> {
      return newestFirst((await read())[clientId])[0];
    },
    async get(clientId: string, id: string): Promise<AuditSnapshot | undefined> {
      return ((await read())[clientId] ?? []).find((s) => s.id === id);
    },
    /** The audit saved just before this one, so any saved audit can be shown with its own comparison. */
    async before(clientId: string, id: string): Promise<AuditSnapshot | undefined> {
      const list = newestFirst((await read())[clientId]);
      const at = list.findIndex((s) => s.id === id);
      return at >= 0 ? list[at + 1] : undefined;
    },
    flush: (): Promise<void> => writing,
  };
}

export const auditHistory = createAuditHistory();
