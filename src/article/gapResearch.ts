// Closes the loop between the brief and the article. The Planner's research runs once, before the outline exists, so it can't know
// which specific figures the outline will need; the brief then marks those "NEEDS DATA". This step takes those marks, searches the web
// for each one, and only keeps a figure if it can be seen on the source page. What can't be found is reported as unavailable, so the
// writer writes around it instead of copying a "NEEDS DATA" marker into the article.
import * as cheerio from "cheerio";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fetchPage } from "../geo/pageSignals.js";
import { fillTemplate } from "../prompts/loader.js";

export type GapFact = { need: string; figure: string; scope: "advisor-specific" | "all-industry" | "other"; quote: string; url: string; publisher: string; source: string; year: string };
export type UnavailableFact = { need: string; reason: string };
export type GapResult = { facts: GapFact[]; unavailable: UnavailableFact[] };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
// The research needs the web; everything that touches files or a shell stays off.
const NO_LOCAL_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "Task"];

/** Things only the client can supply (a byline link, their own numbers): a search can't find these, so they stay as markers for a person. */
const CLIENT_SUPPLIED = /\b(url|linkedin|byline|bio\b|headshot|credential|photo|our own|client'?s own|your own|testimonial)\b/i;

const clean = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s:–-]+|[\s"“”'.,;:]+$/g, "").trim();

/** The distinct "NEEDS DATA: ..." requests in a piece of text, split into researchable and client-supplied. */
export function extractNeeds(text: string): { researchable: string[]; clientSupplied: string[] } {
  const seen = new Set<string>();
  const researchable: string[] = [];
  const clientSupplied: string[] = [];
  for (const m of text.matchAll(/NEEDS DATA:?\s*([^\n]+)/g)) {
    // Cut at the first thing that is commentary rather than the request itself.
    const need = clean(m[1].split(/["“”]|\s—\s|\s-\s|\s+if\s|\s+rather than\s|\s+so\s|\.\s|\)\s*\|/i)[0]);
    const key = need.toLowerCase();
    if (need.length < 12 || /^(and|or|in|to)\b/i.test(need) || seen.has(key)) continue;
    seen.add(key);
    (CLIENT_SUPPLIED.test(need) ? clientSupplied : researchable).push(need);
  }
  return { researchable, clientSupplied };
}

const numberTokens = (s: string) => (s.match(/\d[\d,.]*/g) ?? []).map((t) => t.replace(/[,.]+$/, "").replace(/,/g, "")).filter((t) => t.length > 0);

/** Is every number in the claimed figure actually on the page? A blunt but real check that a model didn't make the figure up. */
export function figureAppearsOnPage(figure: string, pageText: string): boolean {
  const tokens = numberTokens(figure);
  if (!tokens.length) return false;
  const page = pageText.replace(/,/g, "");
  return tokens.every((t) => page.includes(t));
}

async function verify(fact: GapFact): Promise<boolean> {
  if (!/^https?:\/\//i.test(fact.url)) return false;
  const page = await fetchPage(fact.url, 20_000);
  if (!page.ok) return false;
  const $ = cheerio.load(page.html);
  $("script, style, noscript").remove();
  return figureAppearsOnPage(fact.figure, $("body").text().replace(/\s+/g, " "));
}

/** One entry per request: the researcher sometimes splits a request into sub-points ("need | sub-point"), which would list the same need repeatedly. */
export function mergeUnavailable(items: UnavailableFact[]): UnavailableFact[] {
  const merged = new Map<string, UnavailableFact>();
  for (const u of items) {
    const need = clean(u.need.split(" | ")[0]);
    const key = need.toLowerCase();
    const reason = clean(u.reason);
    const existing = merged.get(key);
    if (!existing) merged.set(key, { need, reason });
    else if (reason && !existing.reason.includes(reason.slice(0, 40))) existing.reason = `${existing.reason} ${reason}`.slice(0, 400);
  }
  return [...merged.values()];
}

const SCOPES = new Set(["advisor-specific", "all-industry", "other"]);

export async function researchGaps(opts: { clientName: string; keyword: string; needs: string[]; avoidDomains: string[]; model: string }): Promise<GapResult> {
  if (!opts.needs.length) return { facts: [], unavailable: [] };
  const template = await readFile(path.join(PROMPTS_DIR, "article-gap-research.md"), "utf8");
  const prompt = fillTemplate(template, {
    client_name: opts.clientName,
    keyword: opts.keyword,
    needs: opts.needs.map((n, i) => `${i + 1}. ${n}`).join("\n"),
    avoid_domains: opts.avoidDomains.join(", ") || "none",
    today: new Date().toISOString().slice(0, 10),
  });
  const result = await runAgentCli(prompt, { model: opts.model, effort: "medium", disallowedTools: NO_LOCAL_TOOLS, timeoutMs: 900_000 });
  const json = parseJsonLoose(result.resultText) as { found?: any[]; notFound?: any[] } | null;

  const claimed: GapFact[] = (json?.found ?? [])
    .filter((f) => f && typeof f.figure === "string" && typeof f.url === "string" && typeof f.need === "string")
    .map((f) => ({
      need: clean(f.need),
      figure: clean(f.figure),
      scope: (SCOPES.has(f.scope) ? f.scope : "other") as GapFact["scope"],
      quote: clean(String(f.quote ?? "")).slice(0, 300),
      url: String(f.url).trim(),
      publisher: clean(String(f.publisher ?? "")),
      source: clean(String(f.source ?? "")),
      year: clean(String(f.year ?? "")),
    }));

  const verified = await Promise.all(claimed.map(async (f) => ({ f, ok: await verify(f).catch(() => false) })));
  const facts = verified.filter((v) => v.ok).map((v) => v.f);
  const unavailable: UnavailableFact[] = [
    ...verified.filter((v) => !v.ok).map((v) => ({ need: v.f.need, reason: "A source was suggested but the figure couldn't be confirmed on its page." })),
    ...(json?.notFound ?? []).filter((n) => n && typeof n.need === "string").map((n) => ({ need: clean(n.need), reason: clean(String(n.reason ?? "No reliable public source found.")) })),
  ];
  // Any need the model didn't mention at all counts as not found.
  const covered = new Set([...facts.map((f) => f.need.toLowerCase()), ...unavailable.map((u) => u.need.toLowerCase())]);
  for (const need of opts.needs) if (![...covered].some((c) => c.includes(need.toLowerCase().slice(0, 30)) || need.toLowerCase().includes(c.slice(0, 30)))) unavailable.push({ need, reason: "No reliable public source found." });
  return { facts, unavailable: mergeUnavailable(unavailable) };
}

/** The block the writer and reviser receive: verified figures to use, and needs that have no public source (write around them). */
export function extraFactsBlock(facts: GapFact[], unavailable: UnavailableFact[]): string {
  if (!facts.length && !unavailable.length) return "None. Everything the brief asks for is in the research dossier.";
  const lines: string[] = [];
  if (facts.length) {
    lines.push("VERIFIED EXTRA FACTS (found after the brief was written; each figure was confirmed on its source page). Use them exactly as given, name the source in the sentence, and say the scope plainly (for example \"across all industries\") when it is not advisor-specific:");
    for (const f of facts) {
      lines.push(`- Need: ${f.need}\n  Figure: ${f.figure} (scope: ${f.scope})\n  Source: ${[f.source, f.publisher, f.year].filter(Boolean).join(", ")}. Page: ${f.url}${f.quote ? `\n  Quote from the page: "${f.quote}"` : ""}`);
    }
  }
  if (unavailable.length) {
    lines.push(
      "\nNOT AVAILABLE (searched; no reliable public source). Do NOT invent these and do NOT write a NEEDS DATA marker for them. Write each section so it works without the figure: give the formula, a clearly labelled illustration, or a qualitative statement, and never say that data is missing:",
    );
    for (const u of unavailable) lines.push(`- ${u.need}`);
  }
  return lines.join("\n");
}
