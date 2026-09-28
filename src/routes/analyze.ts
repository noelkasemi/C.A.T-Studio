import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAgentCli } from "../agent/runAgentCli.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import { fillTemplate } from "../prompts/loader.js";
import {
  fetchBroadcastContentViaList,
  fetchStatsAndRankForBroadcast,
  fetchLinkClicksForBroadcast,
  fetchWinnersAndLosers,
  isInSeasonalCrashWindow,
  type LinkClickBreakdown,
} from "../platform/platformData.js";
import { extractFieldValuesAnyProfile } from "../kit/template.js";
import { TEMPLATES, DEFAULT_TEMPLATE } from "../kit/templates.js";
import { getUsageGateStatus } from "../kit/usageGate.js";
import { getActiveClient } from "../clients/clientStore.js";

export const analyzeRouter = Router();

const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = path.join(__dirname, "..", "..", "prompts");

function formatLinkBreakdownBlock(links: LinkClickBreakdown): string {
  if (links.length === 0) return "";
  const total = links.reduce((sum, l) => sum + l.clicks, 0);
  const lines = links.map(
    (l) => `- ${l.url} — ${l.clicks} clicks${total > 0 ? ` (${((l.clicks / total) * 100).toFixed(0)}%)` : ""}`,
  );
  return `\nPER-LINK CLICK BREAKDOWN FOR THIS EMAIL:\n${lines.join("\n")}\n`;
}

type AnalysisResult = { verdict: string; diagnosis: string; recommendations: string[] };

function isAnalysisResult(value: unknown): value is AnalysisResult {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as any).verdict === "string" &&
    typeof (value as any).diagnosis === "string" &&
    Array.isArray((value as any).recommendations)
  );
}

analyzeRouter.post("/api/analyze", async (req, res) => {
  const { broadcastId, draft, subject, preview, headline } = req.body ?? {};

  const gate = await getUsageGateStatus();
  if (gate.blocked) {
    res.status(503).json({ ok: false, error: gate.reason, resumeAt: gate.resumeAt });
    return;
  }

  // The Kit lookups plus the Opus-5 call can together run well past a
  // minute. If anything on the connection path (a proxy or tunnel) closes
  // idle HTTP connections, that shows up client-side as a JSON.parse failure
  // on a non-JSON error body. Keep bytes flowing with a harmless space every
  // 15s — JSON.parse ignores leading/trailing whitespace, so this can never
  // corrupt the real payload written at the end.
  res.setHeader("Content-Type", "application/json");
  let headersLocked = false;
  const heartbeat = setInterval(() => {
    headersLocked = true;
    res.write(" ");
  }, 15_000);

  const finish = (status: number, body: unknown) => {
    clearInterval(heartbeat);
    if (headersLocked) {
      res.end(JSON.stringify(body));
    } else {
      res.status(status).json(body);
    }
  };

  try {
    const [template, winnersLosers, activeClient] = await Promise.all([
      readFile(path.join(PROMPTS_DIR, "analyze.md"), "utf8"),
      fetchWinnersAndLosers(),
      getActiveClient(),
    ]);

    let subjectVal: string;
    let previewVal: string;
    let headlineVal: string;
    let performanceBlock: string;
    let linkBreakdownBlock = "";
    let performance: { openRate: number; clickRate: number; rank: number; total: number; dipWeek: boolean } | null = null;
    let linkBreakdown: LinkClickBreakdown = [];
    let sendAt: string | null = null;

    if (draft) {
      subjectVal = subject ?? "";
      previewVal = preview ?? "";
      headlineVal = headline ?? "";
      performanceBlock = "Not yet sent, no performance data, structural read only.";
    } else {
      const id = typeof broadcastId === "string" ? broadcastId : String(broadcastId ?? "");
      if (!id) {
        finish(400, { ok: false, error: "broadcastId is required" });
        return;
      }

      const [content, statsRank, links] = await Promise.all([
        fetchBroadcastContentViaList(id),
        fetchStatsAndRankForBroadcast(id),
        // get_link_clicks_for_a_broadcast is a Beta Kit tool (per the Kit MCP
        // server's own instructions) and occasionally errors on a given
        // broadcast id. The link breakdown is supplementary context for the
        // prompt, not required for the core diagnosis, so a failure here
        // degrades to "no link data" instead of failing the whole analysis.
        fetchLinkClicksForBroadcast(id).catch((err) => {
          console.error("[analyze] link click breakdown unavailable", err);
          return [] as LinkClickBreakdown;
        }),
      ]);

      subjectVal = content.subject;
      previewVal = content.preview_text;
      try {
        // Only Kit's own wireframe HTML has the structural markers this
        // parses for (see src/kit/template.ts) — a Mailchimp campaign's raw
        // HTML has no equivalent shape yet (template generalization is a
        // later step), so headline extraction is best-effort supplementary
        // context for the prompt here, not required for the core diagnosis.
        const fields = extractFieldValuesAnyProfile(content.content, TEMPLATES[DEFAULT_TEMPLATE].profile);
        headlineVal = fields.headline;
      } catch (err) {
        console.error("[analyze] headline extraction unavailable", err);
        headlineVal = "";
      }
      linkBreakdown = links;
      linkBreakdownBlock = formatLinkBreakdownBlock(links);

      if (!statsRank) {
        performanceBlock = "No completed-send stats found for this broadcast.";
      } else {
        sendAt = statsRank.sendAt;
        const dipWeek = isInSeasonalCrashWindow(statsRank.sendAt);
        performance = { openRate: statsRank.openRate, clickRate: statsRank.clickRate, rank: statsRank.rank, total: statsRank.total, dipWeek };
        performanceBlock =
          `PERFORMANCE:\nSent ${new Date(statsRank.sendAt).toLocaleDateString()} — ` +
          `${statsRank.openRate.toFixed(1)}% open, ${statsRank.clickRate.toFixed(1)}% click. ` +
          `Ranked #${statsRank.rank} of ${statsRank.total} completed sends by click rate.` +
          (dipWeek ? " Falls inside a known seasonal low-engagement window." : "");
      }
    }

    const filled = fillTemplate(template, {
      client_name: activeClient.name,
      subject: subjectVal,
      preview: previewVal,
      headline: headlineVal,
      performance_block: performanceBlock,
      winning_examples: winnersLosers.winners,
      losing_examples: winnersLosers.losers,
      link_breakdown_block: linkBreakdownBlock,
    });

    const result = await runAgentCli(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 90_000,
    });

    const value = parseJsonLoose(result.resultText);
    const analysis: AnalysisResult = isAnalysisResult(value)
      ? value
      : { verdict: "Mixed", diagnosis: typeof value === "string" ? value : JSON.stringify(value), recommendations: [] };

    finish(200, {
      ok: true,
      email: { subject: subjectVal, preview: previewVal, headline: headlineVal, sendAt, isDraft: !!draft },
      performance,
      linkBreakdown,
      analysis,
    });
  } catch (err) {
    console.error("[analyze]", err);
    finish(500, { ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
