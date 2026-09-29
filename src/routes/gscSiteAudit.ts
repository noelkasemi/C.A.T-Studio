import { Router } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { getValidGscAccessTokenById } from "../gsc/gscOAuth.js";
import { getSearchPerformance, getStrikingDistance, getCruxFieldData, getIndexCoverage, startIndexCoverageRefresh, computeFixList } from "../gsc/gscSiteAudit.js";
import { getSiteAuditAllPages } from "../seo/siteAuditCli.js";

export const gscSiteAuditRouter = Router();

const VALID_RANGES = new Set(["7d", "28d", "90d"]);

/** Bare hostname for a client's website field — matches getOwnDomain()'s normalization in routes/seo.ts, since siteAuditCli.ts expects a bare domain, not the full URL stored on the client. */
function normalizeDomain(website: string): string {
  return website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

/** Every route here needs both an active client and that client's matched GSC property — this is the one shared "not connected" guard, returned as a distinct payload shape so the frontend shows a connect prompt rather than an error box. */
async function requireGscClient() {
  const client = await getActiveClient();
  const siteUrl = client.gscConnection?.matchedSite;
  if (!client.gscConnection || client.gscConnection.status !== "connected" || !siteUrl) {
    return { ok: false as const };
  }
  const accessToken = await getValidGscAccessTokenById(client.id);
  return { ok: true as const, client, accessToken, siteUrl };
}

gscSiteAuditRouter.get("/api/seo/gsc/search-performance", async (req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const range = String(req.query.range ?? "28d");
    if (!VALID_RANGES.has(range)) return res.status(400).json({ ok: false, error: "range must be 7d, 28d, or 90d" });
    const result = await getSearchPerformance(ctx.accessToken, ctx.siteUrl, range as "7d" | "28d" | "90d");
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error("[gsc search-performance]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

gscSiteAuditRouter.get("/api/seo/gsc/vitals-field", async (_req, res) => {
  try {
    const client = await getActiveClient();
    if (!client.website) return res.json({ ok: false, reason: "no_site_configured" });
    const origin = new URL(/^https?:\/\//i.test(client.website) ? client.website : `https://${client.website}`).origin;
    const data = await getCruxFieldData(origin);
    res.json({ ok: true, data });
  } catch (err) {
    console.error("[gsc vitals-field]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

gscSiteAuditRouter.get("/api/seo/gsc/index-coverage", async (_req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    res.json({ ok: true, ...getIndexCoverage(ctx.client, knownUrls) });
  } catch (err) {
    console.error("[gsc index-coverage]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

gscSiteAuditRouter.post("/api/seo/gsc/index-coverage/refresh", async (_req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    startIndexCoverageRefresh(ctx.client, ctx.accessToken, ctx.siteUrl, knownUrls);
    res.json({ ok: true, started: true });
  } catch (err) {
    console.error("[gsc index-coverage refresh]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

gscSiteAuditRouter.get("/api/seo/gsc/fix-list", async (req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const range = String(req.query.range ?? "28d");
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    const [perf, coverage] = await Promise.all([
      getSearchPerformance(ctx.accessToken, ctx.siteUrl, (VALID_RANGES.has(range) ? range : "28d") as "7d" | "28d" | "90d"),
      Promise.resolve(getIndexCoverage(ctx.client, knownUrls)),
    ]);
    // Content-gap keywords come from the existing competitor-audit endpoint's
    // gap results — reading them from req.query lets the frontend pass along
    // whatever it already has loaded rather than this route re-deriving them.
    const contentGaps = typeof req.query.contentGaps === "string" ? req.query.contentGaps.split(",").filter(Boolean) : [];
    const striking = getStrikingDistance(perf.queries, contentGaps);
    // Placeholder empty issues array intentionally used here — a later task
    // wires this to the real last-crawl issues list and real per-issue
    // index-exclusion URL overlap; this task ships a working baseline first.
    res.json({ ok: true, fixList: computeFixList([], coverage, striking, contentGaps.length) });
  } catch (err) {
    console.error("[gsc fix-list]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
