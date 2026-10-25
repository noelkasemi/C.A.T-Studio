import { Router, type Response } from "express";
import { legacyJobRoute } from "./jobs.js";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import { getActiveClient } from "../clients/clientStore.js";
import { getValidGscAccessTokenById, gscErrorResponse } from "../gsc/gscOAuth.js";
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";
import { queryGscSearchAnalytics } from "../gsc/gscApiClient.js";
import { getOwnDomain, clientPromptContext } from "./seo.js";
import { runCitationProbe, normalizeUrl, type CitationProbeResult } from "../geo/citationProbe.js";
import { geoCached, geoCachedEntries } from "../geo/geoCache.js";
import { scoreUrl, type ScoredPage, type ScoreComponent } from "../geo/pageSignals.js";

export const geoPagesRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
const HOUR_MS = 60 * 60 * 1000;
const PAGES_TTL_MS = 12 * HOUR_MS; // scoring only costs HTTP fetches, but there is no reason to redo 30 of them on every click
const RUN_TTL_MS = 7 * 24 * HOUR_MS;
const WINDOW_DAYS = 90;
const SCORE_PAGES = 30; // top pages by clicks that get scored; the UI shows 10 at a time
const FETCH_CONCURRENCY = 5;
const SKIP_PATH = /\.(pdf|jpe?g|png|gif|svg|webp|xml|txt|zip|docx?|xlsx?)(\?|$)/i;
// Reference/aggregator sites make poor "direct competitors"; a peer's page is only used when nothing better was cited.
const NOT_A_PEER = /(^|\.)(wikipedia\.org|youtube\.com|reddit\.com|quora\.com|brainly\.com|facebook\.com|linkedin\.com|investopedia\.com)$|\.(gov|edu|mil)$/i;

const message = (err: unknown) => (err instanceof Error ? err.message : "Unknown error");

type QueryStat = { query: string; clicks: number; impressions: number; position: number };
type PageRow = {
  url: string;
  path: string;
  isHome: boolean;
  clicks: number;
  impressions: number;
  position: number | null;
  topQueries: QueryStat[];
  title: string;
  words: number;
  score: number;
  band: ScoredPage["band"];
  contentScore: number;
  components: ScoreComponent[];
  strengths: string[];
  gaps: string[];
  warning?: string;
  citedInLab: boolean;
};

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function sendGscError(res: Response, err: unknown, tag: string) {
  const mapped = gscErrorResponse(err);
  if (mapped) return res.status(mapped.status).json(mapped.body);
  console.error(tag, err);
  return res.status(500).json({ ok: false, error: message(err) });
}

/** Keys of every page that earlier Citation Lab runs saw cited, so the scorecard can mark proven winners. */
async function labCitedKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const e of await geoCachedEntries("run:")) {
    const sources = (e.value as CitationProbeResult | undefined)?.sources ?? [];
    for (const s of sources) {
      if (!s.cited) continue;
      const n = normalizeUrl(s.url);
      if (n) keys.add(n.key);
    }
  }
  return keys;
}

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function loadPages(): Promise<{ range: { startDate: string; endDate: string }; pages: PageRow[] } | { notConnected: true }> {
  const client = await getActiveClient();
  if (client.gscConnection?.status === "expired") throw new GoogleAuthExpiredError();
  const siteUrl = client.gscConnection?.matchedSite;
  if (!client.gscConnection || client.gscConnection.status !== "connected" || !siteUrl) return { notConnected: true };
  const accessToken = await getValidGscAccessTokenById(client.id);

  // Search Console data lags about two days; end before that so the window is complete.
  const end = new Date(Date.now() - 3 * 24 * HOUR_MS);
  const range = { startDate: isoDate(new Date(end.getTime() - (WINDOW_DAYS - 1) * 24 * HOUR_MS)), endDate: isoDate(end) };
  const [pageRows, pairRows] = await Promise.all([
    queryGscSearchAnalytics(accessToken, siteUrl, { ...range, dimensions: ["page"], rowLimit: 100 }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...range, dimensions: ["page", "query"], rowLimit: 5000 }),
  ]);

  const queriesByPage = new Map<string, QueryStat[]>();
  for (const r of pairRows) {
    const [page, query] = r.keys ?? [];
    if (!page || !query) continue;
    const list = queriesByPage.get(page) ?? [];
    list.push({ query, clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, position: r.position ?? 0 });
    queriesByPage.set(page, list);
  }

  const top = pageRows
    .filter((r) => r.keys?.[0] && !SKIP_PATH.test(r.keys[0]) && !r.keys[0].includes("#"))
    .sort((a, b) => (b.clicks ?? 0) - (a.clicks ?? 0) || (b.impressions ?? 0) - (a.impressions ?? 0))
    .slice(0, SCORE_PAGES);

  const lab = await labCitedKeys();
  const pages = await mapPool(top, FETCH_CONCURRENCY, async (r): Promise<PageRow> => {
    const url = r.keys![0];
    const position = r.position ?? null;
    const { title, words, scored } = await scoreUrl(url, position);
    let pathname = "/";
    try {
      pathname = new URL(url).pathname || "/";
    } catch {
      /* keep "/" */
    }
    const n = normalizeUrl(url);
    return {
      url,
      path: pathname,
      isHome: pathname === "/" || pathname === "",
      clicks: r.clicks ?? 0,
      impressions: r.impressions ?? 0,
      position,
      topQueries: (queriesByPage.get(url) ?? []).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 5),
      title,
      words,
      score: scored.score,
      band: scored.band,
      contentScore: scored.contentScore,
      components: scored.components,
      strengths: scored.strengths.map((c) => c.key),
      gaps: scored.gaps.map((c) => c.key),
      warning: scored.warning,
      citedInLab: Boolean(n && lab.has(n.key)),
    };
  });
  pages.sort((a, b) => b.score - a.score || b.clicks - a.clicks);
  return { range, pages };
}

geoPagesRouter.get("/api/geo/pages", async (req, res) => {
  try {
    const client = await getActiveClient();
    // Not cached when GSC isn't connected, so connecting it takes effect on the next load.
    const connected = client.gscConnection?.status === "connected" && client.gscConnection.matchedSite;
    if (!connected && client.gscConnection?.status !== "expired") {
      res.json({ ok: true, connected: false });
      return;
    }
    const { value, savedAt, cached } = await geoCached(`pages:${client.id}`, PAGES_TTL_MS, loadPages, req.query.refresh === "1");
    if ("notConnected" in value) {
      res.json({ ok: true, connected: false });
      return;
    }
    // Citation Lab runs since the cache was written can change the "cited" badge, so recompute it each time.
    const lab = await labCitedKeys();
    const pages = value.pages.map((p) => ({ ...p, citedInLab: Boolean(normalizeUrl(p.url) && lab.has(normalizeUrl(p.url)!.key)) }));
    res.json({ ok: true, connected: true, range: value.range, pages, fetchedAt: new Date(savedAt).toISOString(), cached });
  } catch (err) {
    sendGscError(res, err, "[geo/pages]");
  }
});

async function cachedPage(url: string): Promise<PageRow | null> {
  const client = await getActiveClient();
  const entry = (await geoCachedEntries(`pages:${client.id}`))[0];
  const v = entry?.value as { pages?: PageRow[] } | undefined;
  return v?.pages?.find((p) => p.url === url) ?? null;
}

// Step 1 of a deep analysis: find who AI actually cites for this page's top search, and score that page the same way.
legacyJobRoute(geoPagesRouter, "/api/geo/page/competitor", { meta: () => ({ tool: "geo", kind: "geo.page.competitor", label: "Finding a competing page" }) }, async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url : "";
  try {
    const page = await cachedPage(url);
    if (!page) {
      res.status(400).json({ ok: false, error: "Page not found in the scorecard. Refresh the scorecard and try again." });
      return;
    }
    // Pages Search Console has no queries for (or the homepage) fall back to the page title, minus the site-name suffix.
    const query = page.topQueries[0]?.query ?? page.title.replace(/\s*[|–—-]\s*[^|–—-]{2,40}$/, "").trim();
    if (!query) {
      res.status(400).json({ ok: false, error: "This page has no search queries or title to compare against." });
      return;
    }
    const own = await getOwnDomain();
    // Same cache key as Citation Lab's /api/geo/run, so a prompt already tested there is reused for free.
    const { value } = await geoCached(`run:${query.toLowerCase()}`, RUN_TTL_MS, () => runCitationProbe(query));
    const pageKey = normalizeUrl(url)?.key;
    const isOwn = (domain: string) => domain === own || domain.endsWith(`.${own}`);
    const external = value.sources.filter((s) => !isOwn(s.domain));
    const pick =
      external.find((s) => s.cited && !NOT_A_PEER.test(s.domain)) ??
      external.find((s) => s.cited) ??
      external.find((s) => !NOT_A_PEER.test(s.domain)) ??
      external[0];
    if (!pick) {
      res.status(404).json({ ok: false, error: "The search for this page's top query returned no competing pages to compare." });
      return;
    }
    const { title, scored } = await scoreUrl(pick.url, null);
    res.json({
      ok: true,
      query,
      ownPageCited: value.sources.some((s) => s.cited && normalizeUrl(s.url)?.key === pageKey),
      ownDomainCited: value.sources.some((s) => s.cited && isOwn(s.domain)),
      competitor: { url: pick.url, domain: pick.domain, title: title || pick.title, cited: pick.cited, rank: pick.rank, contentScore: scored.contentScore, components: scored.components, warning: scored.warning },
      alternatives: external.filter((s) => s.url !== pick.url && s.cited).slice(0, 4).map((s) => ({ url: s.url, domain: s.domain, title: s.title })),
    });
  } catch (err) {
    console.error("[geo/page/competitor]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});

const checks = (cs: ScoreComponent[]) => cs.map((c) => `- ${c.label}: ${Math.round(c.value * 100)}% (${c.detail})`).join("\n");

// Step 2: Claude reads both pages and explains the gap.
legacyJobRoute(geoPagesRouter, "/api/geo/page/analyze", { meta: () => ({ tool: "geo", kind: "geo.page.analyze", label: "Scoring a page against its competitor" }) }, async (req, res) => {
  const url = typeof req.body?.url === "string" ? req.body.url : "";
  const competitorUrl = typeof req.body?.competitorUrl === "string" ? req.body.competitorUrl : "";
  const query = typeof req.body?.query === "string" ? req.body.query : "";
  try {
    const page = await cachedPage(url);
    if (!page || !/^https?:\/\//.test(competitorUrl)) {
      res.status(400).json({ ok: false, error: "A scorecard page and a competitor URL are required." });
      return;
    }
    const client = await getActiveClient();
    const own = await getOwnDomain();
    const { value } = await geoCached(
      `pageanalysis:${client.id}:${url}:${competitorUrl}`,
      RUN_TTL_MS,
      async () => {
        const [template, competitor] = await Promise.all([readFile(path.join(PROMPTS_DIR, "geo-page-analysis.md"), "utf8"), scoreUrl(competitorUrl, null)]);
        const filled = fillTemplate(template, {
          client_name: client.name,
          client_domain: own,
          page_url: url,
          queries: page.topQueries.map((q) => `"${q.query}" (position ${q.position.toFixed(1)}, ${q.clicks} clicks)`).join("; ") || "none recorded",
          page_score: String(page.score),
          page_checks: checks(page.components),
          query: query || page.topQueries[0]?.query || "",
          competitor_url: competitorUrl,
          competitor_score: String(competitor.scored.contentScore),
          competitor_checks: checks(competitor.scored.components.filter((c) => c.key !== "search")),
          client_guidelines: clientPromptContext(client).client_guidelines,
        });
        const result = await runAgentCli(filled, {
          model: "claude-sonnet-5",
          effort: "low",
          disallowedTools: ["Bash", "PowerShell", "Read", "Write", "Edit", "WebSearch", "Task"],
          timeoutMs: 360_000,
          cwd: os.tmpdir(),
        });
        const parsed = parseJsonLoose(result.resultText) as any;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.verdict) {
          throw new Error(`Claude didn't return a usable analysis: ${String(result.resultText).slice(0, 200)}`);
        }
        const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
        const changes = (v: unknown) =>
          (Array.isArray(v) ? v : []).map((c: any) => ({ where: String(c?.where ?? ""), change: String(c?.change ?? ""), why: String(c?.why ?? "") })).filter((c) => c.change);
        return {
          verdict: String(parsed.verdict),
          doingWell: list(parsed.doingWell),
          missing: list(parsed.missing),
          competitor: { whyCited: list(parsed.competitor?.whyCited), doesBetter: list(parsed.competitor?.doesBetter), weDoBetter: list(parsed.competitor?.weDoBetter) },
          toMatch: changes(parsed.toMatch),
          toBeat: changes(parsed.toBeat),
        };
      },
      req.body?.refresh === true,
    );
    res.json({ ok: true, analysis: value });
  } catch (err) {
    console.error("[geo/page/analyze]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});
