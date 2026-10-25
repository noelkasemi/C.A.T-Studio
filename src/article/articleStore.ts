// Per-client storage for saved briefs and written articles (with their version history), in data/articles.json.
// Writes are serialised so two quick saves can't clobber each other.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ArticleMeta } from "./markdown.js";
import type { ArticleScore } from "./scoring.js";
import type { GapFact, GapResult, UnavailableFact } from "./gapResearch.js";
import type { RevisionReport } from "./revisionReport.js";

export type SavedBrief = {
  id: string;
  title: string;
  primaryKeyword: string;
  markdown: string;
  /** Set once a person edits the brief: the text the Planner wrote, kept so the edit can be undone. */
  originalMarkdown?: string;
  editedAt?: string;
  /** The research dossier the brief was built from (sourced facts, entities, internal link targets). */
  dossier: unknown;
  competitorVerdict: string;
  keywordPool: { keyword: string; volume: number | null; isFallback?: boolean }[];
  aeoPrompts: string[];
  /** Public figures found (and confirmed on their source page) after the brief was written, for the brief's NEEDS DATA requests. */
  gapFacts?: GapFact[];
  /** Requests searched for and not found: the writer writes around these instead of leaving a marker. */
  unavailable?: UnavailableFact[];
  /** An audit of a published article keeps a stand-in brief so revise and re-score work unchanged; it is hidden from the briefs list. */
  kind?: "audit";
  createdAt: string;
};

export type ArticleVersion = {
  id: string;
  createdAt: string;
  kind: "write" | "revise" | "edit" | "audit";
  /** The user's short custom instruction for a revise, if any. */
  instruction?: string;
  meta: ArticleMeta;
  body: string;
  score: ArticleScore | null;
  /** For revisions and edits: what changed against the previous version, measured. */
  report?: RevisionReport;
};

export type SavedArticle = {
  id: string;
  briefId: string;
  title: string;
  primaryKeyword: string;
  /** Set for audits: the live page the article was read from. */
  sourceUrl?: string;
  createdAt: string;
  versions: ArticleVersion[];
};

type ClientBucket = { briefs: SavedBrief[]; articles: SavedArticle[] };
type Db = Record<string, ClientBucket>;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = path.join(__dirname, "..", "..", "data", "articles.json");

export function createArticleStore(filePath: string = DEFAULT_PATH) {
  let queue: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<Db> => {
    try {
      return JSON.parse(await readFile(filePath, "utf8")) as Db;
    } catch {
      return {};
    }
  };
  /** Read-modify-write under the queue. */
  const mutate = <T>(fn: (db: Db) => T): Promise<T> => {
    const run = queue.then(async () => {
      const db = await read();
      const out = fn(db);
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, JSON.stringify(db, null, 2), "utf8");
      return out;
    });
    queue = run.catch(() => {});
    return run;
  };
  const bucket = (db: Db, clientId: string): ClientBucket => (db[clientId] ??= { briefs: [], articles: [] });

  return {
    async listBriefs(clientId: string): Promise<SavedBrief[]> {
      return [...((await read())[clientId]?.briefs ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getBrief(clientId: string, id: string): Promise<SavedBrief | undefined> {
      return (await read())[clientId]?.briefs.find((b) => b.id === id);
    },
    saveBrief(clientId: string, brief: Omit<SavedBrief, "id" | "createdAt">): Promise<SavedBrief> {
      return mutate((db) => {
        const saved: SavedBrief = { ...brief, id: randomUUID(), createdAt: new Date().toISOString() };
        bucket(db, clientId).briefs.push(saved);
        return saved;
      });
    },
    /** Remembers fact-finding results on the brief so a re-write or revise doesn't search for the same things again. */
    addBriefGaps(clientId: string, briefId: string, result: GapResult): Promise<SavedBrief | undefined> {
      return mutate((db) => {
        const brief = bucket(db, clientId).briefs.find((b) => b.id === briefId);
        if (!brief) return undefined;
        const key = (s: string) => s.toLowerCase();
        const facts = [...(brief.gapFacts ?? []).filter((f) => !result.facts.some((n) => key(n.need) === key(f.need))), ...result.facts];
        const foundNeeds = new Set(facts.map((f) => key(f.need)));
        const unavailable = [...(brief.unavailable ?? []), ...result.unavailable].filter((u, i, all) => !foundNeeds.has(key(u.need)) && all.findIndex((x) => key(x.need) === key(u.need)) === i);
        brief.gapFacts = facts;
        brief.unavailable = unavailable;
        return brief;
      });
    },
    /** A person's edit of the brief text. The first edit keeps the Planner's original so it can be restored. */
    updateBriefText(clientId: string, id: string, change: { markdown: string } | { revert: true }): Promise<SavedBrief | undefined> {
      return mutate((db) => {
        const brief = bucket(db, clientId).briefs.find((b) => b.id === id);
        if (!brief) return undefined;
        if ("revert" in change) {
          if (brief.originalMarkdown === undefined) return brief;
          brief.markdown = brief.originalMarkdown;
          delete brief.originalMarkdown;
          delete brief.editedAt;
          return brief;
        }
        brief.originalMarkdown ??= brief.markdown;
        brief.markdown = change.markdown;
        brief.editedAt = new Date().toISOString();
        return brief;
      });
    },
    deleteBrief(clientId: string, id: string): Promise<void> {
      return mutate((db) => {
        const b = bucket(db, clientId);
        b.briefs = b.briefs.filter((x) => x.id !== id);
        b.articles = b.articles.filter((a) => a.briefId !== id);
      });
    },
    async listArticles(clientId: string): Promise<SavedArticle[]> {
      return [...((await read())[clientId]?.articles ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getArticle(clientId: string, id: string): Promise<SavedArticle | undefined> {
      return (await read())[clientId]?.articles.find((a) => a.id === id);
    },
    createArticle(clientId: string, init: { briefId: string; title: string; primaryKeyword: string; sourceUrl?: string }, first: Omit<ArticleVersion, "id" | "createdAt">): Promise<SavedArticle> {
      return mutate((db) => {
        const now = new Date().toISOString();
        const article: SavedArticle = { id: randomUUID(), ...init, createdAt: now, versions: [{ ...first, id: randomUUID(), createdAt: now }] };
        bucket(db, clientId).articles.push(article);
        return article;
      });
    },
    addVersion(clientId: string, articleId: string, version: Omit<ArticleVersion, "id" | "createdAt">): Promise<ArticleVersion> {
      return mutate((db) => {
        const article = bucket(db, clientId).articles.find((a) => a.id === articleId);
        if (!article) throw new Error("Article not found");
        const v: ArticleVersion = { ...version, id: randomUUID(), createdAt: new Date().toISOString() };
        article.versions.push(v);
        return v;
      });
    },
    setVersionScore(clientId: string, articleId: string, versionId: string, score: ArticleScore): Promise<void> {
      return mutate((db) => {
        const v = bucket(db, clientId).articles.find((a) => a.id === articleId)?.versions.find((x) => x.id === versionId);
        if (!v) throw new Error("Version not found");
        v.score = score;
      });
    },
    deleteArticle(clientId: string, id: string): Promise<void> {
      return mutate((db) => {
        const b = bucket(db, clientId);
        b.articles = b.articles.filter((a) => a.id !== id);
      });
    },
  };
}

export const articleStore = createArticleStore();
