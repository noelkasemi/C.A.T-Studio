import * as cheerio from "cheerio";

// Page-level "AI citation readiness": a transparent heuristic over the page's own HTML (plus, for the client's
// own pages, how strongly it already ranks). No Claude run is involved, so scoring a whole site costs nothing.
// It estimates how easy the page is for an AI to find, parse, and trust; it is not a measured probability of
// being cited. Live Citation Lab runs are the ground truth it should be checked against.

export type FetchedPage = { ok: boolean; status: number; finalUrl: string; html: string; error?: string };

// Sites' firewalls disagree on what a legitimate fetcher looks like: some 403 a plain bot-style agent, others 403
// a "Mozilla" agent that isn't a real browser. Try the plain honest one first, then a browser-style one.
const USER_AGENTS = ["CATStudio/1.0", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"];

export async function fetchPage(url: string, timeoutMs = 20_000): Promise<FetchedPage> {
  let last: FetchedPage = { ok: false, status: 0, finalUrl: url, html: "", error: "Fetch failed" };
  for (const ua of USER_AGENTS) {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": ua, Accept: "text/html,application/xhtml+xml" } });
      const type = res.headers.get("content-type") ?? "";
      if (res.status === 403 || res.status === 401) {
        last = { ok: false, status: res.status, finalUrl: res.url || url, html: "", error: `HTTP ${res.status}` };
        continue;
      }
      if (!res.ok) return { ok: false, status: res.status, finalUrl: res.url || url, html: "", error: `HTTP ${res.status}` };
      if (!/html|xml/i.test(type)) return { ok: false, status: res.status, finalUrl: res.url || url, html: "", error: `Not an HTML page (${type || "unknown type"})` };
      return { ok: true, status: res.status, finalUrl: res.url || url, html: (await res.text()).slice(0, 2_500_000) };
    } catch (err) {
      last = { ok: false, status: 0, finalUrl: url, html: "", error: err instanceof Error ? err.message : "Fetch failed" };
    }
  }
  return last;
}

export type ComponentKey = "answer" | "data" | "sources" | "headings" | "formats" | "freshness" | "author" | "schema" | "search";

export type ScoreComponent = {
  key: ComponentKey;
  label: string;
  weight: number;
  /** 0-1 */
  value: number;
  points: number;
  /** What was actually measured on the page, in plain words. */
  detail: string;
  /** One line on what to do when it's weak. */
  advice: string;
};

export type PageSignals = {
  fetched: boolean;
  fetchError?: string;
  title: string;
  words: number;
  readable: boolean;
  components: Omit<ScoreComponent, "points">[];
};

const WEIGHTS: Record<ComponentKey, number> = { answer: 20, data: 14, sources: 14, headings: 8, formats: 8, freshness: 7, author: 9, schema: 3, search: 17 };
const LABELS: Record<ComponentKey, string> = {
  answer: "Answer-first sections",
  data: "Exact figures",
  sources: "Named sources",
  headings: "Heading structure",
  formats: "Scannable formats",
  freshness: "Freshness",
  author: "Author and credentials",
  schema: "Structured data",
  search: "Search strength",
};

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const AUTHORITY_HOST = /(\.gov|\.edu|\.mil)(\.[a-z]{2})?$|(^|\.)(irs|ssa|sec|finra|investor|federalreserve|bls|census|consumerfinance|cdc|nih|who|oecd|imf)\.(gov|org|int)$/i;
const ATTRIBUTION = /\b(according to|as reported by|reported by|per the|sources?:|published by|data from|study by|survey by|report by|analysis by|research from|based on data|as of \d{4}|\d{4} (?:report|study|survey|outlook|guide|data))\b/gi;
// Well-known institutions whose numbers get quoted; each distinct one named counts as an attributed source.
const INSTITUTIONS = /\b(J\.?P\.? Morgan|Merrill|UBS|Vanguard|Fidelity|Morningstar|Schwab|Goldman Sachs|BlackRock|Kitces|CFP Board|AARP|Pew|Gallup|McKinsey|Deloitte|Cerulli|SIFMA|Investment Company Institute|Employee Benefit Research Institute|IRS|Internal Revenue Service|SEC|FINRA|Social Security Administration|Federal Reserve|Bureau of Labor Statistics|Census Bureau|Treasury|Department of Labor|CFPB|Medicare|Thrift Savings Plan|TSP|Tax Court|Supreme Court|Congress)\b/g;
const GENERIC_AUTHORS = /^(admin|administrator|editor|staff|team|webmaster|author|user|guest|marketing|content)$/i;
const CREDENTIALS = /\b(CFP|CPA|CFA|CRPC|ChFC|CPWA|CIMA|CLU|EA|JD|Esq\.?|PhD|MBA|RICP|AIF|PFS)\b/;

const monthsSince = (d: Date) => (Date.now() - d.getTime()) / (1000 * 60 * 60 * 24 * 30.44);

function pickDate($: cheerio.CheerioAPI, jsonld: any[]): { date: Date | null; label: string } {
  const candidates: string[] = [];
  for (const node of jsonld) {
    for (const k of ["dateModified", "datePublished"]) if (typeof node?.[k] === "string") candidates.push(node[k]);
  }
  for (const sel of ['meta[property="article:modified_time"]', 'meta[property="og:updated_time"]', 'meta[property="article:published_time"]', 'meta[name="date"]', 'meta[itemprop="dateModified"]', 'meta[itemprop="datePublished"]']) {
    const v = $(sel).attr("content");
    if (v) candidates.push(v);
  }
  $("time[datetime]").each((_, el) => {
    const v = $(el).attr("datetime");
    if (v) candidates.push(v);
  });
  const visible = $("body").text().match(/\b(?:updated|last updated|published|posted|modified)[:\s]+([A-Z][a-z]{2,8}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4}|\d{4}-\d{2}-\d{2})/i);
  if (visible) candidates.push(visible[1]);
  const parsed = candidates.map((c) => new Date(c)).filter((d) => !Number.isNaN(d.getTime()) && d.getTime() <= Date.now() + 86_400_000);
  if (!parsed.length) return { date: null, label: "no publish or update date found" };
  const newest = new Date(Math.max(...parsed.map((d) => d.getTime())));
  return { date: newest, label: `dated ${newest.toLocaleDateString("en-US", { month: "short", year: "numeric" })}` };
}

function flattenJsonLd(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw.flatMap(flattenJsonLd);
  if (raw && typeof raw === "object") {
    const o = raw as any;
    return [o, ...(Array.isArray(o["@graph"]) ? flattenJsonLd(o["@graph"]) : [])];
  }
  return [];
}

/** Heuristic read of one page's HTML. `searchPosition` (avg Google position) only exists for the client's own pages. */
export function analyzeHtml(html: string, pageUrl: string, searchPosition: number | null): Omit<PageSignals, "fetched" | "fetchError"> {
  const $ = cheerio.load(html);
  const title = ($("title").first().text() || $("h1").first().text() || "").trim().replace(/\s+/g, " ");

  const jsonld: any[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      jsonld.push(...flattenJsonLd(JSON.parse($(el).contents().text())));
    } catch {
      /* malformed JSON-LD is ignored */
    }
  });
  const types = new Set(jsonld.flatMap((n) => (Array.isArray(n?.["@type"]) ? n["@type"] : [n?.["@type"]]).filter(Boolean).map(String)));

  // Everything is measured on the main content only, not navigation or footer boilerplate.
  const root = $("main, article, [role=main]").first().length ? $("main, article, [role=main]").first() : $("body");
  const content = root.clone();
  content.find("script, style, noscript, nav, header, footer, aside, form, svg, iframe, .sidebar, .menu, .cookie").remove();
  const text = content.text().replace(/\s+/g, " ").trim();
  const wordCount = words(text);
  const readable = wordCount >= 150;

  // --- answer-first: does the first paragraph under each H2/H3 give a short, direct answer? ---
  const heads = content.find("h2, h3").toArray();
  let direct = 0;
  let judged = 0;
  for (const h of heads) {
    let el = $(h).next();
    let first = "";
    for (let hops = 0; hops < 4 && el.length; hops++, el = el.next()) {
      if (/^h[1-6]$/i.test(el.prop("tagName") ?? "")) break;
      const t = el.text().replace(/\s+/g, " ").trim();
      if (t) {
        first = t;
        break;
      }
    }
    if (!first) continue;
    judged++;
    const firstSentence = first.split(/(?<=[.!?])\s/)[0];
    if (words(first) <= 55 && words(firstSentence) <= 30) direct++;
  }
  const answerValue = judged >= 2 ? direct / judged : judged === 1 ? (direct / judged) * 0.5 : 0;
  const answerDetail = judged ? `${direct} of ${judged} sections open with a short, direct answer` : "no H2/H3 sections to open with an answer";

  // --- data density ---
  const figures = (text.match(/(\$\s?\d[\d,.]*\s?(?:k|m|b|million|billion|thousand)?|\b\d[\d,.]*\s?%|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\s?(?:basis points|bps|years|months|days|dollars)\b)/gi) ?? []).length;
  const per1k = wordCount ? (figures / wordCount) * 1000 : 0;
  const dataValue = clamp(per1k / 10);
  const dataDetail = `${figures} exact figures (${per1k.toFixed(1)} per 1,000 words; 10+ is strong)`;

  // --- named sources ---
  const hostOf = (href: string) => {
    try {
      return new URL(href, pageUrl).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const ownHost = hostOf(pageUrl);
  const outbound = new Set<string>();
  const authority = new Set<string>();
  content.find("a[href]").each((_, a) => {
    const h = hostOf($(a).attr("href") ?? "");
    if (h && h !== ownHost && !h.endsWith(`.${ownHost}`)) {
      outbound.add(h);
      if (AUTHORITY_HOST.test(h)) authority.add(h);
    }
  });
  const attributions = (text.match(ATTRIBUTION) ?? []).length;
  const institutions = new Set((text.match(INSTITUTIONS) ?? []).map((m) => m.toLowerCase())).size;
  const sourcesValue = clamp((authority.size * 1.5 + attributions + institutions * 0.6) / 6);
  const sourcesDetail = `${attributions} attribution phrase${attributions === 1 ? "" : "s"}, ${institutions} named institution${institutions === 1 ? "" : "s"}, ${authority.size} authority link${authority.size === 1 ? "" : "s"}`;

  // --- heading structure ---
  const h1 = $("h1").length;
  const levels = content.find("h1, h2, h3, h4").toArray().map((h) => Number((h.tagName ?? "h9").slice(1)));
  const skips = levels.some((l, i) => i > 0 && l - levels[i - 1] > 1);
  const headTexts = content.find("h2, h3").toArray().map((h) => $(h).text().replace(/\s+/g, " ").trim()).filter(Boolean);
  const goodLen = headTexts.length ? headTexts.filter((t) => t.length >= 25 && t.length <= 70).length / headTexts.length : 0;
  const questionHeads = headTexts.filter((t) => /\?$|^(what|how|why|when|which|who|can|should|does|is|are)\b/i.test(t)).length;
  const headingsValue = clamp((h1 === 1 ? 0.3 : 0) + (heads.length >= 3 && heads.length <= 14 ? 0.3 : heads.length ? 0.12 : 0) + (skips ? 0 : 0.2) + goodLen * 0.2);
  const headingsDetail = `${h1} H1, ${heads.length} H2/H3, ${questionHeads} question-style, ${Math.round(goodLen * 100)}% of headings 25-70 characters${skips ? ", skips a level" : ""}`;

  // --- scannable formats ---
  const tables = content.find("table").length;
  const ol = content.find("ol").length;
  const ul = content.find("ul li").length >= 3 ? 1 : 0;
  const faq = types.has("FAQPage") || content.find("details").length > 0 ? 1 : 0;
  const formatsValue = clamp((tables ? 0.4 : 0) + (ol ? 0.3 : 0) + (ul ? 0.2 : 0) + faq * 0.1);
  const formatsDetail = [tables ? `${tables} table${tables > 1 ? "s" : ""}` : "no table", ol ? "numbered steps" : "no numbered list", ul ? "bullet lists" : "no bullet list"].join(", ");

  // --- freshness ---
  const { date, label } = pickDate($, jsonld);
  const age = date ? monthsSince(date) : null;
  const freshnessValue = age === null ? 0 : age <= 6 ? 1 : age <= 12 ? 0.8 : age <= 24 ? 0.45 : 0.2;
  const freshnessDetail = age === null ? label : `${label} (${Math.round(age)} months ago)`;

  // --- author and credentials ---
  const authorNode = jsonld.map((n) => n?.author).find(Boolean);
  const authorName = (typeof authorNode === "string" ? authorNode : Array.isArray(authorNode) ? authorNode[0]?.name : authorNode?.name) || $('meta[name="author"]').attr("content") || $('[rel="author"]').first().text().trim() || (text.match(/\bBy\s+([A-Z][a-z]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})/)?.[1] ?? "");
  const realAuthor = authorName && !GENERIC_AUTHORS.test(String(authorName).trim()) ? String(authorName) : "";
  const credentials = CREDENTIALS.test(text.slice(0, 4000)) || CREDENTIALS.test(String(authorName)) || /\b(certified|chartered|licensed|fiduciary)\b/i.test(text.slice(0, 4000));
  const bioLink = content.find('a[href*="author"], a[href*="team"], a[href*="about"], a[href*="advisor"]').length > 0;
  const authorValue = clamp((realAuthor ? 0.5 : 0) + (credentials ? 0.3 : 0) + (bioLink ? 0.2 : 0));
  const authorDetail = `${realAuthor ? `byline "${realAuthor.slice(0, 40)}"` : authorName ? `generic byline "${String(authorName).slice(0, 20)}"` : "no byline found"}, ${credentials ? "credentials shown" : "no credentials shown"}${bioLink ? ", bio link" : ""}`;

  // --- structured data ---
  const hasArticle = ["Article", "BlogPosting", "NewsArticle", "TechArticle"].some((t) => types.has(t));
  const hasOrg = ["Organization", "Person", "ProfessionalService", "FinancialService", "LocalBusiness", "WebSite"].some((t) => types.has(t));
  const schemaValue = clamp((hasArticle ? 0.5 : 0) + (types.has("FAQPage") ? 0.3 : 0) + (hasOrg ? 0.2 : 0));
  const schemaDetail = types.size ? `JSON-LD: ${[...types].slice(0, 5).join(", ")}` : "no JSON-LD structured data";

  // --- search strength (client's own pages only; Google/Bing rank drives which pages AI tools even see) ---
  const pos = searchPosition;
  const searchValue = pos === null ? 0.1 : pos <= 3 ? 1 : pos <= 8 ? 0.8 : pos <= 15 ? 0.55 : pos <= 30 ? 0.25 : 0.1;
  const searchDetail = pos === null ? "not measured for this page" : `average Google position ${pos.toFixed(1)}`;

  const make = (key: ComponentKey, value: number, detail: string, advice: string) => ({ key, label: LABELS[key], weight: WEIGHTS[key], value, detail, advice });
  return {
    title,
    words: wordCount,
    readable,
    components: [
      make("answer", answerValue, answerDetail, "Open every section with one short sentence that answers the heading, then explain."),
      make("data", dataValue, dataDetail, "Add exact figures (amounts, percentages, dates, limits) instead of general statements."),
      make("sources", sourcesValue, sourcesDetail, 'Name the source in the sentence: "According to the IRS...", "Per the SSA 2026 report...".'),
      make("headings", headingsValue, headingsDetail, "One H1, 3-12 H2s with the keyword, 25-70 characters each, question-style where it fits."),
      make("formats", formatsValue, formatsDetail, "Add a comparison table or numbered steps where the content is a comparison or a process."),
      make("freshness", freshnessValue, freshnessDetail, "Show a visible, accurate last-updated date and refresh the figures at least yearly."),
      make("author", authorValue, authorDetail, "Add a named author with credentials and a link to their bio."),
      make("schema", schemaValue, schemaDetail, "Add Article (and FAQPage where there is a FAQ) JSON-LD."),
      make("search", searchValue, searchDetail, "Pages that already rank in the top results are the ones AI tools find first; improve ranking for the target query."),
    ],
  };
}

export type ScoredPage = {
  score: number;
  band: "high" | "medium" | "low";
  /** Same components excluding "search", so a client page and a competitor page compare on content alone. */
  contentScore: number;
  components: ScoreComponent[];
  strengths: ScoreComponent[];
  gaps: ScoreComponent[];
  warning?: string;
};

export const bandOf = (score: number): "high" | "medium" | "low" => (score >= 62 ? "high" : score >= 42 ? "medium" : "low");

export function scoreSignals(sig: PageSignals): ScoredPage {
  const components = sig.components.map((c) => ({ ...c, points: Math.round(c.value * c.weight * 10) / 10 }));
  let score = components.reduce((s, c) => s + c.points, 0);
  const contentMax = components.filter((c) => c.key !== "search").reduce((s, c) => s + c.weight, 0);
  let contentScore = (components.filter((c) => c.key !== "search").reduce((s, c) => s + c.points, 0) / contentMax) * 100;
  let warning: string | undefined;
  if (!sig.fetched) {
    // A page AI can't fetch can't be cited, whatever its content looks like.
    warning = `Couldn't fetch this page (${sig.fetchError ?? "unknown error"}). If crawlers are blocked too, it can't be cited.`;
    score = Math.min(score, 15);
    contentScore = Math.min(contentScore, 15);
  } else if (!sig.readable) {
    warning = `Only ${sig.words} words of readable text found. The content may load with JavaScript, which many AI crawlers don't run.`;
    score = Math.min(score, 30);
    contentScore = Math.min(contentScore, 30);
  }
  const ranked = [...components].sort((a, b) => b.value - a.value);
  return {
    score: Math.round(score),
    band: bandOf(score),
    contentScore: Math.round(contentScore),
    components,
    strengths: ranked.filter((c) => c.value >= 0.7).slice(0, 4),
    gaps: [...ranked].reverse().filter((c) => c.value < 0.5).sort((a, b) => b.weight * (1 - b.value) - a.weight * (1 - a.value)).slice(0, 5),
    warning,
  };
}

/** Fetch + analyze + score in one go; never throws. */
export async function scoreUrl(url: string, searchPosition: number | null): Promise<{ title: string; words: number; scored: ScoredPage }> {
  const page = await fetchPage(url);
  if (!page.ok) {
    const empty = analyzeHtml("<html></html>", url, searchPosition);
    return { title: "", words: 0, scored: scoreSignals({ ...empty, fetched: false, fetchError: page.error }) };
  }
  const sig = analyzeHtml(page.html, page.finalUrl, searchPosition);
  return { title: sig.title, words: sig.words, scored: scoreSignals({ ...sig, fetched: true }) };
}
