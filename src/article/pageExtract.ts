// Reads a published article from its URL for the audit: fetches it, decides whether it can really be audited, and turns the
// readable part into the same markdown + metadata the Producer works with. Everything here runs BEFORE any Claude call, so a
// page that can't be read costs nothing: the caller shows the `blocked` explanation and stops.
import * as cheerio from "cheerio";
import { fetchPage, type FetchedPage } from "../geo/pageSignals.js";
import { countWords, markdownToText, type ArticleMeta } from "./markdown.js";

export type BlockedCode = "bad_url" | "login" | "blocked" | "not_found" | "server" | "unreachable" | "timeout" | "not_html" | "too_thin";
export type Blocked = { code: BlockedCode; title: string; detail: string; tips: string[]; status: number | null; url: string };
export type ExtractedPage = { url: string; html: string; meta: ArticleMeta; body: string; h1: string; words: number };
export type LoadResult = { ok: true; page: ExtractedPage } | { ok: false; blocked: Blocked };

const MIN_WORDS = 150;
const LOGIN_PATH = /\/(log-?in|sign-?in|sso|auth|account\/login|wp-login\.php)\b/i;
const CHALLENGE = /just a moment|attention required|access denied|verify (that )?you are (a )?human|are you a robot|captcha|enable javascript and cookies/i;

const COPY: Record<BlockedCode, { title: string; detail: string; tips: string[] }> = {
  bad_url: { title: "That doesn't look like a web address", detail: "The audit needs a full link to a published page, starting with http:// or https://.", tips: ["Copy the link from your browser's address bar.", "Make sure it points to one article, not to your home page."] },
  login: { title: "This page is behind a login", detail: "The address sends visitors to a sign-in page, so there is no public article for the audit to read.", tips: ["Publish the article (or switch it to public) and try again.", "If it is a draft preview link, use the live address instead.", "Members-only articles can't be audited from a link."] },
  blocked: { title: "The site refuses automated readers", detail: "The server answered, but it won't hand the page to an automated reader. Firewalls and bot protection (Cloudflare, Sucuri, a security plugin) often do this, and some sites block AI crawlers on purpose.", tips: ["Ask whoever runs the site to allow the user agent “CATStudio/1.0”, or pause bot protection for a minute.", "Check the page opens in a private browser window without signing in.", "If the block is deliberate (an AI-crawler block), the audit can't read this page."] },
  not_found: { title: "That page doesn't exist", detail: "The site says there is nothing at this address (the page was moved, unpublished or the link has a typo).", tips: ["Open the link in your browser to check it.", "If the article was renamed, copy its new address."] },
  server: { title: "The site had a problem answering", detail: "The server returned an error of its own, so the page could not be read right now.", tips: ["Wait a minute and try again.", "If it keeps failing, check that the page loads for you."] },
  unreachable: { title: "Couldn't reach that website", detail: "The address didn't respond at all. The domain may be misspelled, the site may be down, or it may not accept connections from this computer.", tips: ["Check the domain spelling.", "Open the link in your browser to see whether the site is up."] },
  timeout: { title: "The page took too long to answer", detail: "The site didn't respond within 20 seconds, so the audit stopped.", tips: ["Try again; slow sites sometimes answer the second time.", "If it keeps timing out, the host may be throttling automated requests."] },
  not_html: { title: "That link isn't a web page", detail: "It points to a file (a PDF, an image or a feed) instead of an HTML article.", tips: ["Use the address of the article page itself."] },
  too_thin: { title: "There's no article text to read", detail: "The page loaded, but almost no text came with it. This happens when the content is drawn by JavaScript after the page loads, sits behind a paywall or cookie wall, or the link isn't an article.", tips: ["If the site builds pages with JavaScript only, the audit can't see them (and neither can many AI crawlers, which is itself worth fixing).", "Check the link goes to the article and not a category or home page.", "Look for a paywall or cookie wall hiding the text."] },
};

export const blockedOf = (code: BlockedCode, url: string, status: number | null = null): Blocked => ({ code, ...COPY[code], status, url });

/** Adds https:// when missing; returns null for anything that isn't an http(s) address with a real host. */
export function normalizeAuditUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

function blockedFromFetch(page: FetchedPage, url: string): Blocked {
  const s = page.status;
  if (s === 401) return blockedOf("login", url, s);
  if (s === 404 || s === 410) return blockedOf("not_found", url, s);
  if (s >= 500) return blockedOf("server", url, s);
  if (s >= 400) return blockedOf("blocked", url, s);
  if (/not an html page/i.test(page.error ?? "")) return blockedOf("not_html", url, s || null);
  if (/timeout|aborted/i.test(page.error ?? "")) return blockedOf("timeout", url);
  return blockedOf("unreachable", url);
}

const ROOT_CHROME = "script, style, noscript, nav, footer, aside, form, svg, iframe, .sidebar, .menu, .cookie, [role=navigation], #comments, .comments, .related-posts";

function inline($: cheerio.CheerioAPI, el: cheerio.Cheerio<any>, base: string): string {
  const c = el.clone();
  c.find("script, style, noscript, svg, img").remove();
  c.find("a[href]").each((_, a) => {
    const t = $(a).text().replace(/\s+/g, " ").trim();
    const href = $(a).attr("href") ?? "";
    let abs = "";
    try {
      abs = new URL(href, base).href;
    } catch {
      /* not a usable link: keep the words only */
    }
    $(a).text(t && /^https?:/.test(abs) && !href.startsWith("#") ? `[${t}](${abs})` : t);
  });
  c.find("strong, b").each((_, b) => {
    const t = $(b).text().trim();
    if (t) $(b).text(`**${t}**`);
  });
  return c.text().replace(/\s+/g, " ").trim();
}

const BLOCK = "p, h1, h2, h3, h4, h5, h6, ul, ol, table, blockquote, div, section, details";

/** The readable body as markdown: headings, paragraphs, lists, tables, links and bold; nothing else. */
export function htmlToMarkdown($: cheerio.CheerioAPI, root: cheerio.Cheerio<any>, base: string): string {
  const out: string[] = [];
  const walk = (el: cheerio.Cheerio<any>) => {
    el.children().each((_, c) => {
      const $c = $(c);
      const tag = (c as any).tagName?.toLowerCase();
      if (!tag) return;
      if (/^h[1-6]$/.test(tag)) {
        const t = inline($, $c, base);
        if (t) out.push(`${"#".repeat(Number(tag[1]))} ${t}`);
      } else if (tag === "p") {
        const t = inline($, $c, base);
        if (t) out.push(t);
      } else if (tag === "ul" || tag === "ol") {
        $c.children("li").each((i, li) => {
          const t = inline($, $(li), base);
          if (t) out.push(`${tag === "ol" ? `${i + 1}.` : "-"} ${t}`);
        });
      } else if (tag === "blockquote") {
        const t = inline($, $c, base);
        if (t) out.push(`> ${t}`);
      } else if (tag === "table") {
        const rows = $c.find("tr").toArray().map((tr) => `| ${$(tr).children("th, td").toArray().map((cell) => inline($, $(cell), base).replace(/\|/g, "/")).join(" | ")} |`);
        if (rows.length > 1) out.push([rows[0], `| ${rows[0].split("|").slice(1, -1).map(() => "---").join(" | ")} |`, ...rows.slice(1)].join("\n"));
      } else if (tag === "details") {
        const q = inline($, $c.children("summary").first(), base);
        if (q) out.push(`### ${q}`);
        $c.children("summary").remove();
        walk($c);
      } else if (["img", "figure", "script", "style", "summary"].includes(tag)) {
        return;
      } else if (!$c.find(BLOCK).length) {
        const t = inline($, $c, base);
        if (t) out.push(t);
      } else {
        walk($c);
      }
    });
  };
  walk(root);
  return out.join("\n\n");
}

/** Pure part of loading: HTML in, either an auditable page or the reason it isn't one. */
export function extractArticle(html: string, finalUrl: string, requestedUrl: string, status = 200): LoadResult {
  const $ = cheerio.load(html);
  const title = $("title").first().text().replace(/\s+/g, " ").trim();
  const h1Text = $("h1").first().text().replace(/\s+/g, " ").trim();
  const pathname = (() => {
    try {
      return new URL(finalUrl).pathname;
    } catch {
      return "/";
    }
  })();

  const candidate = ["article", "main", "[role=main]"].map((s) => $(s).first()).find((el) => el.length && el.text().trim().split(/\s+/).length > 200) ?? $("body");
  const content = candidate.clone();
  content.find(ROOT_CHROME).remove();
  content.find("header").each((_, h) => {
    if (!$(h).find("h1").length) $(h).remove();
  });

  let body = htmlToMarkdown($, content, finalUrl);
  const words = countWords(markdownToText(body));

  const looksLikeLogin = LOGIN_PATH.test(pathname) && !LOGIN_PATH.test(new URL(requestedUrl).pathname);
  if (looksLikeLogin || ($('input[type="password"]').length > 0 && words < 400)) return { ok: false, blocked: blockedOf("login", requestedUrl, status) };
  if (words < 400 && CHALLENGE.test(`${title} ${body.slice(0, 600)}`)) return { ok: false, blocked: blockedOf("blocked", requestedUrl, status) };
  if (words < MIN_WORDS) return { ok: false, blocked: blockedOf("too_thin", requestedUrl, status) };

  if (!/^#\s/m.test(body)) body = `# ${h1Text || title}\n\n${body}`;
  const h1 = /^#\s+(.+)$/m.exec(body)?.[1].trim() ?? (h1Text || title);
  const meta: ArticleMeta = {
    titleTag: title,
    metaDescription: ($('meta[name="description"]').attr("content") ?? "").replace(/\s+/g, " ").trim(),
    slug: pathname.split("/").filter(Boolean).pop() ?? "",
    altText: content.find("img[alt]").toArray().map((i) => ($(i).attr("alt") ?? "").trim()).filter(Boolean).slice(0, 8),
  };
  return { ok: true, page: { url: finalUrl, html, meta, body, h1, words } };
}

export async function loadArticlePage(rawUrl: string): Promise<LoadResult> {
  const url = normalizeAuditUrl(rawUrl);
  if (!url) return { ok: false, blocked: blockedOf("bad_url", rawUrl.trim().slice(0, 200)) };
  const page = await fetchPage(url, 20_000);
  if (!page.ok) return { ok: false, blocked: blockedFromFetch(page, url) };
  return extractArticle(page.html, page.finalUrl, url, page.status);
}
