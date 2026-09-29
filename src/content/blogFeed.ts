import * as cheerio from "cheerio";
import { cached } from "../kit/cache.js";
import { getActiveClient } from "../clients/clientStore.js";

const ARTICLE_TTL_MS = 10 * 60_000;

export type FeaturedArticle = { url: string; title: string; description: string; image: string | null };

/** The active client's bare hostname (e.g. "thriveretire.com"), derived from its website field. */
async function getClientDomain(): Promise<string> {
  const client = await getActiveClient();
  if (!client.website) throw new Error(`Client "${client.name}" has no website on file — cannot fetch its blog feed`);
  return client.website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

/**
 * The listing page lives at /blog, but individual posts' real canonical URLs
 * are on the www subdomain with no /blog/ prefix (confirmed against Thrive's
 * live site) — e.g. /buy-home-retirement-without-selling-investments becomes
 * https://www.thriveretire.com/buy-home-retirement-without-selling-investments.
 * This shape is specific to this Drupal blog template; a client on a
 * different platform would need its own fetch logic. Both the "latest post"
 * and the manual-override lookup need a URL in this exact canonical form so
 * it matches what Kit's link-click history actually recorded for past sends.
 */
async function toCanonicalUrl(path: string): Promise<string> {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const domain = await getClientDomain();
  return `https://www.${domain}${cleanPath}`;
}

/**
 * Both sides of a "has this URL been used before" comparison need to ignore
 * cosmetic differences (protocol, www, trailing slash, query string) that
 * don't change what article a link actually points to.
 */
export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const path = parsed.pathname.replace(/\/$/, "");
    return `${host}${path}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

async function fetchLatestBlogPostPath(): Promise<string> {
  const domain = await getClientDomain();
  const res = await fetch(`https://${domain}/blog`, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Failed to fetch blog listing: ${res.status} ${res.statusText}`);
  const html = await res.text();

  const $ = cheerio.load(html);
  // Posts render newest-first in DOM order; the `about` attribute (same value
  // as the title link's href) is the post's canonical path.
  const first = $("article.cell.blog").first();
  if (first.length === 0) throw new Error("Could not find any blog post on the listing page");

  const path = first.attr("about") ?? first.find(".node__title a").first().attr("href");
  if (!path) throw new Error("Could not determine latest blog post's URL");
  return path;
}

async function fetchArticleMetaUncached(url: string): Promise<FeaturedArticle> {
  const client = await getActiveClient();
  const siteNameSuffix = new RegExp(` \\| ${client.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Failed to fetch article ${url}: ${res.status} ${res.statusText}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const title =
    $('meta[property="og:title"]').attr("content")?.trim() ||
    $("title").text().trim().replace(siteNameSuffix, "") ||
    $(".node__title").first().text().trim();
  if (!title) throw new Error(`Could not determine title for ${url}`);

  const description = $('meta[name="description"]').attr("content")?.trim() ?? "";
  const image = $('meta[property="og:image"]').attr("content")?.trim() || null;

  return { url, title, description, image };
}

export async function fetchArticleMeta(url: string): Promise<FeaturedArticle> {
  return cached(`articleMeta:${url}`, ARTICLE_TTL_MS, () => fetchArticleMetaUncached(url));
}

export async function fetchLatestBlogPost(): Promise<FeaturedArticle> {
  const path = await cached("latestBlogPostPath", ARTICLE_TTL_MS, fetchLatestBlogPostPath);
  return fetchArticleMeta(await toCanonicalUrl(path));
}
