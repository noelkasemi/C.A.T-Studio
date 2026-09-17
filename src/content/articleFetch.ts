import * as cheerio from "cheerio";
import { cached } from "../kit/cache.js";

const FULL_MAX_CHARS = 8000;
const SUMMARY_MAX_CHARS = 1500;

/**
 * Fetches a blog post and returns its text, grounding context for the
 * generative Suggest prompts. Not used anywhere fidelity-critical, so plain
 * HTTP + cheerio extraction is enough — no need to burn an opus-5 agent turn
 * (with WebFetch tool-loop overhead) just to strip HTML off a public page.
 */
async function fetchArticleText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Failed to fetch article content for ${url}: ${res.status} ${res.statusText}`);
  const html = await res.text();

  const $ = cheerio.load(html);
  $("script, style, noscript, nav, header, footer, form, iframe, svg").remove();

  // thriveretire.com's blog template (Drupal) wraps each post in <article>,
  // which already excludes nav/footer/newsletter-signup chrome that lives
  // outside it. Fall back to broader containers for any other source.
  const container = $("article").first().length
    ? $("article").first()
    : $("main").first().length
      ? $("main").first()
      : $("body");

  return container.text().replace(/\s+/g, " ").trim();
}

export async function fetchArticleContent(url: string, mode: "full" | "summary" = "full"): Promise<string> {
  const text = await cached(`article:${url}`, 5 * 60_000, () => fetchArticleText(url));
  if (!text) throw new Error(`Failed to fetch article content for ${url}`);

  const maxChars = mode === "full" ? FULL_MAX_CHARS : SUMMARY_MAX_CHARS;
  return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}
