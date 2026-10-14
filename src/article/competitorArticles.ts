// "Article competitors": the pages that currently rank for a keyword, whoever publishes them. Each is fetched and
// measured with the same analyzer used on the client's own pages and on drafts (geo/pageSignals), so numbers compare.
import * as cheerio from "cheerio";
import { fetchSerpAnalysis } from "../seo/ubersuggestCli.js";
import { analyzeHtml, fetchPage, scoreSignals, type ScoreComponent } from "../geo/pageSignals.js";

export type RankingArticle = {
  position: number | null;
  domain: string;
  url: string;
  title: string;
  authority: number | null;
  /** article = a real long-form page; other = home/product/tool page; unreadable = couldn't fetch or no readable text. */
  kind: "article" | "other" | "unreadable";
  words: number;
  /** H2/H3 heading texts, in order. */
  outline: string[];
  tables: number;
  hasFaq: boolean;
  figures: number;
  /** Content-only score (0-100) from the shared analyzer. */
  score: number;
  components: ScoreComponent[];
  /** Start of the readable text; only filled when asked for (the Producer reads these closely). */
  excerpt?: string;
  note?: string;
};

export type ArticleBar = { articles: number; checked: number; medianWords: number; avgOutline: number; withTable: number; withFaq: number; medianScore: number };

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/** What the typical ranking article looks like, from the pages that really are articles. */
export function articleBar(results: RankingArticle[]): ArticleBar {
  const arts = results.filter((r) => r.kind === "article");
  return {
    articles: arts.length,
    checked: results.length,
    medianWords: median(arts.map((a) => a.words)),
    avgOutline: arts.length ? Math.round(arts.reduce((s, a) => s + a.outline.length, 0) / arts.length) : 0,
    withTable: arts.filter((a) => a.tables > 0).length,
    withFaq: arts.filter((a) => a.hasFaq).length,
    medianScore: median(arts.map((a) => a.score)),
  };
}

/**
 * The model writing the briefing restates counts ("only 2 of 5 have a FAQ") from memory and can get them wrong. The real counts are
 * computed in code, so any "N of M" in a sentence about FAQs (or about tables) is set to them. A sentence naming both is left alone.
 */
export function correctCounts(text: string, bar: ArticleBar): string {
  const faq = /\bfaqs?\b/i.test(text);
  const table = /\btables?\b/i.test(text);
  if (faq === table) return text;
  return text.replace(/\b\d+ of (?:the )?\d+\b/g, `${faq ? bar.withFaq : bar.withTable} of ${bar.articles}`);
}

export function classify(fetched: boolean, words: number, outlineLength: number, pathname: string): RankingArticle["kind"] {
  if (!fetched || words < 150) return "unreadable";
  if (words >= 500 && outlineLength >= 2 && pathname.replace(/\//g, "") !== "") return "article";
  return "other";
}

const cache = new Map<string, { at: number; value: RankingArticle }>();
const CACHE_MS = 60 * 60 * 1000;

async function readOne(entry: { position?: number; domain?: string; url?: string; title?: string; domainAuthority?: number }, withExcerpt: boolean): Promise<RankingArticle> {
  const url = entry.url ?? "";
  const key = `${url}|${withExcerpt}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.value, position: entry.position ?? null };

  const base = { position: entry.position ?? null, domain: entry.domain ?? "", url, authority: entry.domainAuthority ?? null };
  const page = await fetchPage(url, 15_000);
  let value: RankingArticle;
  if (!page.ok) {
    value = { ...base, title: entry.title ?? "", kind: "unreadable", words: 0, outline: [], tables: 0, hasFaq: false, figures: 0, score: 0, components: [], note: `Couldn't fetch this page (${page.error ?? "unknown"}).` };
  } else {
    const sig = analyzeHtml(page.html, page.finalUrl, null);
    const scored = scoreSignals({ ...sig, fetched: true });
    const $ = cheerio.load(page.html);
    const root = $("main, article, [role=main]").first().length ? $("main, article, [role=main]").first() : $("body");
    const content = root.clone();
    content.find("script, style, noscript, nav, header, footer, aside, form, svg, iframe, .sidebar, .menu, .cookie").remove();
    const outline = content.find("h2, h3").toArray().map((h) => $(h).text().replace(/\s+/g, " ").trim()).filter(Boolean);
    const byKey = Object.fromEntries(scored.components.map((c) => [c.key, c]));
    const figures = Number(/(\d+) exact figures/.exec(byKey.data?.detail ?? "")?.[1] ?? 0);
    const path = (() => {
      try {
        return new URL(page.finalUrl).pathname;
      } catch {
        return "/";
      }
    })();
    value = {
      ...base,
      title: sig.title || entry.title || "",
      kind: classify(true, sig.words, outline.length, path),
      words: sig.words,
      outline,
      tables: content.find("table").length,
      hasFaq: content.find("details").length > 0 || outline.some((o) => /\bfaq\b|frequently asked/i.test(o)),
      figures,
      score: scored.contentScore,
      components: scored.components,
      ...(withExcerpt ? { excerpt: content.text().replace(/\s+/g, " ").trim().slice(0, 6000) } : {}),
      ...(scored.warning ? { note: scored.warning } : {}),
    };
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * The top `limit` organic results for the keyword (skipping the client's own domain), fetched and measured.
 * `onlyArticles` returns just the first `limit` results that really are articles, reading a few extra results to find them.
 */
export async function fetchRankingArticles(keyword: string, opts: { limit: number; ownDomain: string; withExcerpt?: boolean; onlyArticles?: boolean }): Promise<RankingArticle[]> {
  const own = opts.ownDomain.replace(/^www\./, "").toLowerCase();
  const serp = (await fetchSerpAnalysis(keyword)).filter((r) => r.url && !(r.domain ?? "").replace(/^www\./, "").toLowerCase().endsWith(own));
  const pool = serp.slice(0, opts.onlyArticles ? opts.limit + 5 : opts.limit);
  const read = await mapLimit(pool, 5, (r) => readOne(r, Boolean(opts.withExcerpt)));
  return opts.onlyArticles ? read.filter((r) => r.kind === "article").slice(0, opts.limit) : read;
}
