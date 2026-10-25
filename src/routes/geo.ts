import { Router } from "express";
import { legacyJobRoute } from "./jobs.js";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import { callMcpToolOnce } from "../mcp/mcpCli.js";
import { UBERSUGGEST_TOOL_PREFIX } from "../seo/ubersuggestCli.js";
import { getActiveClient } from "../clients/clientStore.js";
import { getOwnDomain, clientPromptContext } from "./seo.js";
import { runCitationProbe, normalizeUrl } from "../geo/citationProbe.js";
import { geoCached } from "../geo/geoCache.js";

export const geoRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN_TTL_MS = 7 * DAY_MS; // a live run is a single sample and costs Claude usage; reuse it for a week unless refreshed
const VISIBILITY_TTL_MS = 12 * 60 * 60 * 1000; // Ubersuggest only recomputes monthly, so half a day is plenty fresh
const EXPLAIN_MAX_PAGES = 5;

const message = (err: unknown) => (err instanceof Error ? err.message : "Unknown error");

/** True when `domain` is the client's own site or one of its subdomains. */
function isOwnDomain(domain: string, own: string): boolean {
  return domain === own || domain.endsWith(`.${own}`);
}

// --- who is active: lets the page reset itself when the client changes ---
geoRouter.get("/api/geo/context", async (_req, res) => {
  try {
    const client = await getActiveClient();
    res.json({ ok: true, clientId: client.id, name: client.name, domain: await getOwnDomain(), website: client.website ?? null });
  } catch (err) {
    res.status(500).json({ ok: false, error: message(err) });
  }
});

// --- Citation Lab step 1: five realistic prompts for a topic ---
legacyJobRoute(geoRouter, "/api/geo/prompts", { meta: (req) => ({ tool: "geo", kind: "geo.prompts", label: `Prompts for “${req.body?.topic ?? ""}”` }) }, async (req, res) => {
  const topic = typeof req.body?.topic === "string" ? req.body.topic.trim() : "";
  if (!topic) {
    res.status(400).json({ ok: false, error: "topic is required" });
    return;
  }
  try {
    const client = await getActiveClient();
    const { value } = await geoCached(`prompts:${client.id}:${topic.toLowerCase()}`, 30 * DAY_MS, async () => {
      const template = await readFile(path.join(PROMPTS_DIR, "geo-prompts.md"), "utf8");
      const filled = fillTemplate(template, { topic, client_name: client.name, ...clientPromptContext(client) });
      const result = await runAgentCli(filled, {
        model: "claude-sonnet-5",
        effort: "low",
        disallowedTools: ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"],
        timeoutMs: 90_000,
        cwd: os.tmpdir(),
      });
      const parsed = parseJsonLoose(result.resultText) as any;
      const prompts = (Array.isArray(parsed?.prompts) ? parsed.prompts : [])
        .filter((p: any) => p && typeof p.text === "string" && p.text.trim())
        .slice(0, 5)
        .map((p: any) => ({ text: p.text.trim(), intent: typeof p.intent === "string" ? p.intent : "" }));
      if (prompts.length === 0) throw new Error("Claude didn't return any prompts for that topic. Try rephrasing it.");
      return prompts;
    });
    res.json({ ok: true, prompts: value });
  } catch (err) {
    console.error("[geo/prompts]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});

// --- Citation Lab step 2: run one prompt live and report what actually got cited ---
legacyJobRoute(geoRouter, "/api/geo/run", { meta: (req) => ({ tool: "geo", kind: "geo.run", label: "Citation run" }) }, async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) {
    res.status(400).json({ ok: false, error: "prompt is required" });
    return;
  }
  try {
    const client = await getActiveClient();
    const own = await getOwnDomain();
    // Keyed by prompt only: the run never sees the client, so every client reading the same prompt shares one sample.
    const { value, savedAt, cached } = await geoCached(`run:${prompt.toLowerCase()}`, RUN_TTL_MS, () => runCitationProbe(prompt), req.body?.refresh === true);
    const sources = value.sources.map((s) => ({ ...s, own: isOwnDomain(s.domain, own) }));
    res.json({
      ok: true,
      client: { name: client.name, domain: own },
      answer: value.answer,
      queries: value.queries,
      sources,
      ownCited: sources.some((s) => s.own && s.cited),
      ownSurfaced: sources.some((s) => s.own),
      ranAt: new Date(savedAt).toISOString(),
      cached,
    });
  } catch (err) {
    console.error("[geo/run]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});

// --- Citation Lab step 3: why did these pages win the citation (reads them with WebFetch) ---
legacyJobRoute(geoRouter, "/api/geo/explain", { meta: (req) => ({ tool: "geo", kind: "geo.explain", label: "Explaining a citation result" }) }, async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const incoming: Array<{ url: string; title?: string; cited?: boolean }> = Array.isArray(req.body?.sources) ? req.body.sources : [];
  if (!prompt || incoming.length === 0) {
    res.status(400).json({ ok: false, error: "prompt and sources are required" });
    return;
  }
  try {
    const client = await getActiveClient();
    const own = await getOwnDomain();
    // Cited external pages first, capped so the run stays affordable. The client's own pages that appeared are read too
    // (cited ones first), otherwise the analysis can't compare against them and wrongly says the client has no page.
    const valid = incoming.filter((s) => typeof s.url === "string" && /^https?:\/\//.test(s.url));
    const isOwn = (s: { url: string }) => {
      const n = normalizeUrl(s.url);
      return Boolean(n && isOwnDomain(n.domain, own));
    };
    const byCited = (a: { cited?: boolean }, b: { cited?: boolean }) => Number(Boolean(b.cited)) - Number(Boolean(a.cited));
    const external = valid.filter((s) => !isOwn(s)).sort(byCited).slice(0, EXPLAIN_MAX_PAGES);
    const ownPages = valid.filter(isOwn).sort(byCited).slice(0, 2);
    const pages = [...external, ...ownPages];
    if (external.length === 0) {
      res.status(400).json({ ok: false, error: "No external pages to analyse" });
      return;
    }
    const ownStatus = req.body?.ownCited ? "Yes, cited" : req.body?.ownSurfaced ? "It appeared in the search results but was not cited" : "No, it did not appear";
    const key = `explain:${client.id}:${prompt.toLowerCase()}:${pages.map((p) => p.url).join("|")}`;
    const { value } = await geoCached(key, RUN_TTL_MS, async () => {
      const template = await readFile(path.join(PROMPTS_DIR, "geo-explain.md"), "utf8");
      const filled = fillTemplate(template, {
        prompt,
        pages: pages.map((p) => `- ${p.url}${p.title ? ` (${p.title})` : ""}${isOwn(p) ? ` [CLIENT'S OWN${p.cited ? ", CITED" : ", surfaced only"}]` : ""}`).join("\n"),
        client_name: client.name,
        client_domain: own,
        own_status: ownStatus,
        client_guidelines: clientPromptContext(client).client_guidelines,
      });
      const result = await runAgentCli(filled, {
        model: "claude-sonnet-5",
        effort: "low",
        disallowedTools: ["Bash", "PowerShell", "Read", "Write", "Edit", "WebSearch", "Task"],
        timeoutMs: 300_000,
        cwd: os.tmpdir(),
      });
      const parsed = parseJsonLoose(result.resultText) as any;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.summary) {
        throw new Error(`Claude didn't return a usable analysis: ${String(result.resultText).slice(0, 200)}`);
      }
      return {
        summary: String(parsed.summary),
        sources: (Array.isArray(parsed.sources) ? parsed.sources : []).map((s: any) => ({
          url: String(s?.url ?? ""),
          traits: Array.isArray(s?.traits) ? s.traits.map(String).slice(0, 5) : [],
          note: String(s?.note ?? ""),
        })),
        gaps: (Array.isArray(parsed.gaps) ? parsed.gaps : []).map(String),
      };
    }, req.body?.refresh === true);
    res.json({ ok: true, analysis: value });
  } catch (err) {
    console.error("[geo/explain]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});

// --- AI Visibility: Ubersuggest's AI Search Visibility tracking for the active client's brand ---
const direct = (tool: string, action: string) =>
  `Call ToolSearch with query "select:${tool}" to load that exact tool, then call it: ${action} Make no other tool calls — just that one ToolSearch and that one tool call, then stop, no summary needed.`;

/** brand_visibility_overview and brand_prompts wrap their JSON as a string under `message`. */
function unwrap(raw: any): any {
  if (raw && typeof raw.message === "string") {
    try {
      return JSON.parse(raw.message);
    } catch {
      /* fall through */
    }
  }
  return raw;
}

async function ubersuggestRead(tool: string, action: string): Promise<any> {
  const name = `${UBERSUGGEST_TOOL_PREFIX}${tool}`;
  return unwrap(await callMcpToolOnce(name, direct(name, action), 120_000));
}

async function loadVisibility(domain: string) {
  const { projects } = await ubersuggestRead("list_projects", "no parameters.");
  const project = (Array.isArray(projects) ? projects : []).find((p: any) => p.has_brand && String(p.domain ?? "").toLowerCase().replace(/^www\./, "") === domain);
  if (!project) return { hasBrand: false as const };
  const id = String(project.id);
  // Sequential on purpose: concurrent headless CLI calls on one login have been unreliable.
  // brand_config only adds the refresh cadence, "prompts set" date and slot limit, which the page defaults when
  // missing. The connector's declared output schema has drifted from what it returns ("data must NOT have
  // additional properties"), so the CLI rejects the result — don't let that take the whole page down.
  const config = await ubersuggestRead("brand_config", `pass project_id "${id}".`).catch((err) => {
    console.warn("[geo/visibility] brand_config unavailable, continuing without it:", err instanceof Error ? err.message.slice(0, 160) : err);
    return null;
  });
  const overview = await ubersuggestRead("brand_visibility_overview", `pass project_id "${id}".`);
  const prompts = await ubersuggestRead("brand_prompts", `pass project_id "${id}".`);

  const o = overview?.overview ?? {};
  return {
    hasBrand: true as const,
    brandName: config?.name ?? project.brand?.name ?? project.title ?? domain,
    frequency: config?.update_frequency ?? null,
    promptsUpdatedAt: config?.prompts_updated_at ?? null,
    limits: config?.limits ?? null,
    totals: { answers: o.total_answers ?? 0, prompts: o.total_prompts ?? 0, competitors: o.total_competitors ?? 0 },
    visibility: o.user_brand_visibility_percentage?.current ?? 0,
    visibilityChange: o.user_brand_visibility_percentage?.change ?? null,
    shareOfVoice: o.user_brand_share_of_voice?.current ?? 0,
    averageRank: o.user_brand_average_rank?.current ?? null,
    mentions: o.user_brand_total_mentions ?? 0,
    sentiment: o.user_brand_sentiment ?? null,
    byProvider: (Array.isArray(o.user_brand_by_provider) ? o.user_brand_by_provider : []).map((p: any) => ({
      provider: p.provider,
      visibility: p.visibility_percentage?.current ?? 0,
      mentions: p.total_mentions ?? 0,
      averageRank: p.average_rank?.current ?? null,
    })),
    intents: overview?.aggregated_intents ?? {},
    brands: (Array.isArray(overview?.brand_aggregations) ? overview.brand_aggregations : []).map((b: any) => ({
      name: b.brand_name,
      isUser: Boolean(b.is_user_brand),
      visibility: b.visibility_percentage ?? 0,
      mentions: b.total_mentions ?? 0,
      averageRank: b.average_rank ?? null,
      sentiment: b.sentiment?.label ?? null,
    })),
    brandsNote: overview?.brand_aggregations_note ?? null,
    prompts: (Array.isArray(prompts?.prompt_aggregations) ? prompts.prompt_aggregations : []).map((p: any) => ({
      text: p.prompt_text,
      topic: p.topic,
      intents: p.intents ?? [],
      answers: p.total_answers ?? 0,
      visibility: p.user_brand_data?.visibility_percentage ?? 0,
      rank: p.user_brand_data?.average_rank ?? null,
      mentions: p.user_brand_data?.total_mentions ?? 0,
      brandsFound: (Array.isArray(p.brands_found) ? p.brands_found : []).map((b: any) => ({
        name: b.brand_name,
        visibility: b.visibility_percentage ?? 0,
        mentions: b.total_mentions ?? 0,
        averageRank: b.average_rank ?? null,
        sentiment: b.sentiment ?? null,
      })),
    })),
  };
}

legacyJobRoute(geoRouter, "/api/geo/visibility", { method: "get", meta: (req) => ({ tool: "geo", kind: "geo.visibility", label: "AI visibility check" }) }, async (req, res) => {
  try {
    const domain = await getOwnDomain();
    const { value, savedAt, cached } = await geoCached(`visibility:${domain}`, VISIBILITY_TTL_MS, () => loadVisibility(domain), req.query.refresh === "1");
    res.json({ ok: true, domain, fetchedAt: new Date(savedAt).toISOString(), cached, data: value });
  } catch (err) {
    console.error("[geo/visibility]", err);
    res.status(500).json({ ok: false, error: message(err) });
  }
});
