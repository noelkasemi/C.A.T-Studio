// Finds the client's real blog posts (sitemap first, then the blog index page) so the writer can only link
// to URLs that exist. The index is cached per client in data/blog-index.json and refreshed on demand.
import * as cheerio from "cheerio";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPage } from "../geo/pageSignals.js";

export type BlogPage = { url: string; title: string; description: string; lastmod?: string };
export type BlogIndex = { crawledAt: string; source: "sitemap" | "blog-page" | "none"; pages: BlogPage[] };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.join(__dirname, "..", "..", "data", "blog-index.json");
const MAX_PAGES = 60;
// A path segment that mentions a blog-like word ('blog', 'marketing-for-advisors-blog', 'insights'), followed by a post slug.
const BLOG_HINT = /\/[^/]*(?:blog|articles?|insights?|resources?|news|learn|posts?|guides?|knowledge|library|education)[^/]*\/[^/?#]+/i;
const NOT_A_POST = /\/(tag|tags|category|categories|author|authors|page\/\d+|feed|wp-content|wp-json|cart|checkout|login|search)\b|\.(jpe?g|png|gif|svg|webp|pdf|zip|xml)(\?|$)|[?#]/i;
const INDEX_GUESSES = ["/blog", "/articles", "/insights", "/resources", "/news", "/learn"];

export const siteOrigin = (website: string): string => {
  const w = website.trim();
  return /^https?:\/\//i.test(w) ? w.replace(/\/+$/, "").replace(/(https?:\/\/[^/]+).*/, "$1") : `https://${w.replace(/\/.*$/, "")}`;
};
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

export function parseSitemap(xml: string): { urls: { loc: string; lastmod?: string }[]; sitemaps: string[] } {
  const $ = cheerio.load(xml, { xmlMode: true });
  const urls = $("url").toArray().map((el) => ({ loc: $(el).children("loc").text().trim(), lastmod: $(el).children("lastmod").text().trim() || undefined })).filter((u) => u.loc);
  const sitemaps = $("sitemap > loc").toArray().map((el) => $(el).text().trim()).filter(Boolean);
  return { urls, sitemaps };
}

/** Is this URL on the site and shaped like a blog post (not the index, a tag page, a file)? */
export function looksLikeBlogPost(url: string, siteHost: string): boolean {
  if (hostOf(url) !== siteHost.replace(/^www\./, "").toLowerCase()) return false;
  const p = new URL(url).pathname;
  return BLOG_HINT.test(p) && !NOT_A_POST.test(url);
}

/** Same-site links on an index page that look like posts (blog hint, or at least two path segments). */
export function postLinksFromIndex(html: string, pageUrl: string, siteHost: string): string[] {
  const $ = cheerio.load(html);
  const out = new Set<string>();
  $("a[href]").each((_, a) => {
    try {
      const u = new URL($(a).attr("href") ?? "", pageUrl);
      u.hash = "";
      const clean = u.toString().replace(/\/+$/, "");
      if (hostOf(clean) !== siteHost.replace(/^www\./, "").toLowerCase() || NOT_A_POST.test(clean)) return;
      const segs = u.pathname.split("/").filter(Boolean);
      if (BLOG_HINT.test(u.pathname) || (segs.length >= 2 && /blog|articles?|insights?|resources?|news|learn/i.test(segs[0]))) out.add(clean);
    } catch {
      /* skip malformed hrefs */
    }
  });
  return [...out];
}

/**
 * From every URL in the sitemaps, the ones that are blog posts: those on a blog-like path, or, when the site has no obvious
 * blog path, the biggest group of pages sharing a first path segment (a blog is usually the largest collection).
 */
export function selectPosts<T extends { loc: string }>(urls: T[], siteHost: string): T[] {
  const host = siteHost.replace(/^www\./, "").toLowerCase();
  const onSite = urls.filter((u) => hostOf(u.loc) === host && !NOT_A_POST.test(u.loc));
  const hinted = onSite.filter((u) => BLOG_HINT.test(new URL(u.loc).pathname));
  if (hinted.length >= 3) return hinted;
  const groups = new Map<string, T[]>();
  for (const u of onSite) {
    const segs = new URL(u.loc).pathname.split("/").filter(Boolean);
    if (segs.length >= 2) groups.set(segs[0], [...(groups.get(segs[0]) ?? []), u]);
  }
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  return best && best.length >= 4 ? best : hinted;
}

async function discoverFromSitemaps(origin: string, host: string): Promise<{ loc: string; lastmod?: string }[]> {
  const robots = await fetchRobots(origin);
  const roots = [...new Set([...robots, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`])];
  const all: { loc: string; lastmod?: string }[] = [];
  const queue = [...roots];
  const seen = new Set<string>();
  let fetched = 0;
  while (queue.length && fetched < 8) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    const page = await fetchPage(url, 15_000);
    if (!page.ok) continue;
    fetched++;
    const { urls, sitemaps } = parseSitemap(page.html);
    all.push(...urls);
    // Prefer sub-sitemaps that look like posts/pages; the rest (products, taxonomies) are skipped.
    queue.push(...sitemaps.filter((s) => /post|blog|article|page|insight|news|resource|sitemap/i.test(s)));
  }
  const unique = new Map(all.map((u) => [u.loc.replace(/\/+$/, ""), u]));
  return selectPosts([...unique.values()], host);
}

async function fetchRobots(origin: string): Promise<string[]> {
  try {
    const res = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "CATStudio/1.0" } });
    if (!res.ok) return [];
    return [...(await res.text()).matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  } catch {
    return [];
  }
}

async function readPageMeta(url: string): Promise<{ title: string; description: string }> {
  const page = await fetchPage(url, 10_000);
  const slugTitle = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "").replace(/[-_]+/g, " ");
  if (!page.ok) return { title: slugTitle, description: "" };
  const $ = cheerio.load(page.html);
  const title = ($('meta[property="og:title"]').attr("content") || $("h1").first().text() || $("title").first().text() || slugTitle).replace(/\s+/g, " ").trim();
  const description = ($('meta[name="description"]').attr("content") || $('meta[property="og:description"]').attr("content") || "").replace(/\s+/g, " ").trim();
  return { title, description };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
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

/** Crawls the site for blog posts. Never throws: a site with no findable blog returns source "none" and no pages. */
export async function crawlBlog(website: string): Promise<BlogIndex> {
  const origin = siteOrigin(website);
  const host = hostOf(origin);
  let source: BlogIndex["source"] = "none";
  let candidates: { loc: string; lastmod?: string }[] = [];

  try {
    candidates = await discoverFromSitemaps(origin, host);
    if (candidates.length) source = "sitemap";
  } catch {
    /* fall through to the index page */
  }
  if (!candidates.length) {
    for (const guess of INDEX_GUESSES) {
      const page = await fetchPage(origin + guess, 15_000);
      if (!page.ok) continue;
      const links = postLinksFromIndex(page.html, page.finalUrl, host);
      if (links.length) {
        candidates = links.map((loc) => ({ loc }));
        source = "blog-page";
        break;
      }
    }
  }

  candidates.sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""));
  const chosen = candidates.slice(0, MAX_PAGES);
  const pages = await mapLimit(chosen, 8, async (c): Promise<BlogPage> => ({ url: c.loc, lastmod: c.lastmod, ...(await readPageMeta(c.loc)) }));
  return { crawledAt: new Date().toISOString(), source: pages.length ? source : "none", pages };
}

type IndexDb = Record<string, BlogIndex>;
async function readDb(): Promise<IndexDb> {
  try {
    return JSON.parse(await readFile(INDEX_PATH, "utf8")) as IndexDb;
  } catch {
    return {};
  }
}

export async function getCachedBlogIndex(clientId: string): Promise<BlogIndex | null> {
  return (await readDb())[clientId] ?? null;
}

export async function refreshBlogIndex(clientId: string, website: string): Promise<BlogIndex> {
  const index = await crawlBlog(website);
  const db = await readDb();
  db[clientId] = index;
  await mkdir(path.dirname(INDEX_PATH), { recursive: true });
  await writeFile(INDEX_PATH, JSON.stringify(db, null, 2), "utf8");
  return index;
}

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "your", "what", "how", "are", "you", "can", "have", "will", "about", "into", "than"]);
const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));

/** The pages most related to the article (token overlap on title, description and URL), best first. */
export function pickLinkCandidates(pages: BlogPage[], query: string, limit = 30): BlogPage[] {
  const q = new Set(tokens(query));
  return pages
    .map((p) => {
      const t = new Set(tokens(`${p.title} ${p.description} ${new URL(p.url).pathname}`));
      let score = 0;
      for (const w of q) if (t.has(w)) score++;
      return { p, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p);
}
