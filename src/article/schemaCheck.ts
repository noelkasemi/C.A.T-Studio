// Local JSON-LD validator: parses the structured data of a page (or of a draft) and checks it against what search engines
// and AI assistants need from an article. No network, no model: free, instant, repeatable. Pure functions.
// It is not Google's Rich Results Test (that has no public API); it checks the properties that matter for articles and FAQs.
import * as cheerio from "cheerio";

export type SchemaIssue = {
  severity: "error" | "warning";
  message: string;
  fix: string;
  /** Rewording the article text can fix it (e.g. adding a byline), so the reviser is told about it. */
  fixable?: boolean;
};
export type SchemaResult = {
  /** 0-100 */
  score: number;
  blocks: number;
  types: string[];
  issues: SchemaIssue[];
  /** The JSON-LD that was checked, pretty-printed, so the reader and the editor see exactly what was found. */
  raw: string;
};

const ERROR_COST = 20;
const WARNING_COST = 7;
const RAW_CAP = 20_000;
const ARTICLE_TYPES = new Set(["Article", "BlogPosting", "NewsArticle", "TechArticle"]);

type Node = Record<string, any>;

const typesOf = (n: Node): string[] => (Array.isArray(n["@type"]) ? n["@type"] : [n["@type"]]).filter((t) => typeof t === "string").map((t: string) => t.replace(/^https?:\/\/schema\.org\//, ""));
const asArray = <T,>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isUrl = (s: unknown) => typeof s === "string" && /^https?:\/\/[^\s/]+\.[^\s/]+/i.test(s);
const validDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Every node of the page's JSON-LD (arrays and @graph unfolded, @context inherited), plus a message per block that wouldn't parse. */
export function extractJsonLd(html: string): { nodes: Node[]; errors: string[] } {
  const $ = cheerio.load(html);
  const nodes: Node[] = [];
  const errors: string[] = [];
  const flatten = (raw: unknown, ctx: unknown) => {
    if (Array.isArray(raw)) return raw.forEach((r) => flatten(r, ctx));
    if (!raw || typeof raw !== "object") return;
    const o = raw as Node;
    const context = o["@context"] ?? ctx;
    const { "@graph": graph, ...rest } = o;
    if (Object.keys(rest).some((k) => k !== "@context")) nodes.push({ ...rest, "@context": context });
    if (graph) flatten(graph, context);
  };
  $('script[type="application/ld+json"]').each((i, el) => {
    try {
      flatten(JSON.parse($(el).contents().text()), undefined);
    } catch (err) {
      errors.push(`Block ${i + 1} is not valid JSON (${err instanceof Error ? err.message.slice(0, 90) : "parse error"})`);
    }
  });
  return { nodes, errors };
}

export type SchemaInput = {
  nodes: Node[];
  parseErrors: string[];
  /** The article's H1, to compare with the schema headline. */
  h1: string;
  /** The text has a visible FAQ section. */
  faqOnPage: boolean;
};

export function checkSchema(input: SchemaInput): SchemaResult {
  const issues: SchemaIssue[] = [];
  const seen = new Set<string>();
  const add = (severity: SchemaIssue["severity"], message: string, fix: string, fixable?: boolean) => {
    if (seen.has(message)) return;
    seen.add(message);
    issues.push({ severity, message, fix, ...(fixable ? { fixable } : {}) });
  };
  const { nodes } = input;
  const types = [...new Set(nodes.flatMap(typesOf))];

  for (const e of input.parseErrors) add("error", e, "Fix the JSON syntax (a missing comma, quote or bracket); search engines ignore the whole block.");
  if (!nodes.length) {
    add("error", input.parseErrors.length ? "No readable JSON-LD on the page" : "No JSON-LD structured data found", "Add Article JSON-LD (and FAQPage when there is a FAQ) in a script tag of type application/ld+json.");
  }

  for (const n of nodes) {
    const ctx = typeof n["@context"] === "string" ? n["@context"] : JSON.stringify(n["@context"] ?? "");
    if (!/schema\.org/i.test(ctx)) add("error", `A ${typesOf(n).join("/") || "typeless"} block has no schema.org @context`, 'Set "@context": "https://schema.org".');
    if (!typesOf(n).length) add("error", "A JSON-LD block has no @type", 'Give every block an "@type", such as Article or FAQPage.');
  }

  const articles = nodes.filter((n) => typesOf(n).some((t) => ARTICLE_TYPES.has(t)));
  if (nodes.length && !articles.length) add("error", "No Article or BlogPosting schema", 'Add an Article (or BlogPosting) block with headline, author, datePublished and dateModified.');
  if (articles.length > 1) add("warning", `${articles.length} Article blocks on one page`, "Keep one Article block per page; duplicates can confuse parsers.");

  for (const a of articles) {
    const headline = typeof a.headline === "string" ? a.headline.trim() : "";
    if (!headline) add("error", "Article has no headline", "Add a headline that matches the page H1 (under 110 characters).");
    else {
      if (headline.length > 110) add("warning", `Article headline is ${headline.length} characters`, "Keep the headline under 110 characters.");
      if (input.h1 && norm(headline) !== norm(input.h1) && !norm(input.h1).includes(norm(headline)) && !norm(headline).includes(norm(input.h1))) add("warning", "Schema headline differs from the page H1", "Make the headline match the H1 so the page and its schema describe the same article.");
    }
    const authors = asArray(a.author);
    if (!authors.length) add("error", "Article has no author", "Add an author (Person with a name). Also add a visible byline in the text.", true);
    else if (authors.every((x) => typeof x === "string" ? !x.trim() : !(x && typeof x.name === "string" && x.name.trim()))) add("warning", "Author has no name", "Give the author a Person object with a name.", true);
    else if (authors.some((x) => typeof x === "string")) add("warning", "Author is plain text, not a Person object", 'Use {"@type":"Person","name":"…"} so the author is a named entity.');
    if (!validDate(a.datePublished)) add("error", a.datePublished ? "datePublished is not a valid ISO date" : "Article has no datePublished", "Add datePublished as an ISO date, such as 2026-03-14.");
    if (a.dateModified != null && !validDate(a.dateModified)) add("error", "dateModified is not a valid ISO date", "Use an ISO date, such as 2026-03-14.");
    else if (!a.dateModified) add("warning", "Article has no dateModified", "Add dateModified so freshness is visible to search engines and AI assistants.");
    else if (validDate(a.datePublished) && Date.parse(a.dateModified) < Date.parse(a.datePublished)) add("error", "dateModified is earlier than datePublished", "dateModified cannot come before datePublished.");
    if (!a.image || (typeof a.image === "string" && !a.image.trim())) add("warning", "Article has no image", "Add an image URL (at least 1200 pixels wide) so the article can show a rich result.");
    if (!a.publisher) add("warning", "Article has no publisher", 'Add the publisher as an Organization with a name and logo.');
    if (!a.description) add("warning", "Article has no description", "Add the meta description as the schema description.");
    const page = typeof a.mainEntityOfPage === "string" ? a.mainEntityOfPage : a.mainEntityOfPage?.["@id"] ?? a.url;
    if (page != null && !isUrl(page)) add("warning", "The article's page URL is not a full URL", "Use the full https:// address of the page.");
  }

  const faqs = nodes.filter((n) => typesOf(n).includes("FAQPage"));
  for (const f of faqs) {
    const qs = asArray<Node>(f.mainEntity);
    if (!qs.length) add("error", "FAQPage has no questions", "List each question in mainEntity as a Question with an acceptedAnswer.");
    const broken = qs.filter((q) => !(typeof q?.name === "string" && q.name.trim()) || !(typeof q?.acceptedAnswer?.text === "string" && q.acceptedAnswer.text.trim()));
    if (broken.length) add("error", `${broken.length} FAQ question${broken.length === 1 ? " is" : "s are"} missing a name or an answer text`, "Every Question needs a name and an acceptedAnswer with text.");
    if (qs.length && !input.faqOnPage) add("warning", "FAQPage schema, but no visible FAQ section in the text", "Google requires the questions and answers to be visible on the page. Add the FAQ section or remove the schema.");
  }
  if (input.faqOnPage && nodes.length && !faqs.length) add("warning", "The page has a FAQ section but no FAQPage schema", "Add FAQPage JSON-LD that mirrors the visible questions and answers.");

  for (const o of nodes.filter((n) => typesOf(n).some((t) => t === "Organization" || t === "Person" || t === "LocalBusiness"))) {
    if (!(typeof o.name === "string" && o.name.trim())) add("warning", `${typesOf(o)[0]} block has no name`, "Add a name.");
  }
  for (const b of nodes.filter((n) => typesOf(n).includes("BreadcrumbList"))) {
    const items = asArray<Node>(b.itemListElement);
    if (!items.length || items.some((i) => !i?.name && !i?.item?.name)) add("warning", "BreadcrumbList has empty or unnamed items", "Give every breadcrumb a position, a name and an item URL.");
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  const raw = JSON.stringify(nodes.map(({ "@context": c, ...rest }) => ({ "@context": c, ...rest })), null, 2).slice(0, RAW_CAP);
  return { score: nodes.length ? Math.max(0, 100 - errors * ERROR_COST - warnings * WARNING_COST) : 0, blocks: nodes.length, types, issues, raw: nodes.length ? raw : "" };
}

/** A compact digest of the validator's findings for the editor's prompt. */
export function schemaSummaryFor(s: SchemaResult | undefined): string {
  if (!s) return "No schema information.";
  const list = s.issues.length ? s.issues.map((i) => `- [${i.severity}] ${i.message}`).join("\n") : "- No problems found.";
  return `Validator score ${s.score}/100. Types found: ${s.types.join(", ") || "none"}.\n${list}\n\nJSON-LD found:\n${s.raw || "(none)"}`.slice(0, 14_000);
}
