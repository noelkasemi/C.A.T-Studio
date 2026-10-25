import { Router, type Response } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { getValidGscAccessTokenById, gscErrorResponse } from "../gsc/gscOAuth.js";
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";
import { getSearchPerformance, getStrikingDistance, getCruxFieldData, getIndexCoverage, startIndexCoverageRefresh, computeFixList } from "../gsc/gscSiteAudit.js";
import { getSiteAuditAllPages, getSiteAuditIssuePages } from "../seo/siteAuditCli.js";
import { getLastAuditIssues } from "../seo/siteAuditState.js";
import { getIndexRunState } from "../gsc/gscIndexRunState.js";
import { jobs } from "../jobs/jobs.js";

export const gscSiteAuditRouter = Router();

const VALID_RANGES = new Set(["7d", "28d", "90d"]);

/** Bare hostname for a client's website field — matches getOwnDomain()'s normalization in routes/seo.ts, since siteAuditCli.ts expects a bare domain, not the full URL stored on the client. */
function normalizeDomain(website: string): string {
  return website.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
}

/** Expired Google connections answer 401 { code: "connection_expired" } so the UI can show Reconnect; anything else is a plain 500. */
function sendGscError(res: Response, err: unknown, tag: string) {
  const mapped = gscErrorResponse(err);
  if (mapped) return res.status(mapped.status).json(mapped.body);
  console.error(tag, err);
  return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
}

/** Every route here needs both an active client and that client's matched GSC property — this is the one shared "not connected" guard, returned as a distinct payload shape so the frontend shows a connect prompt rather than an error box. */
async function requireGscClient() {
  const client = await getActiveClient();
  if (client.gscConnection?.status === "expired") throw new GoogleAuthExpiredError();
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
    sendGscError(res, err, "[gsc search-performance]");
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
    sendGscError(res, err, "[gsc vitals-field]");
  }
});

gscSiteAuditRouter.get("/api/seo/gsc/index-coverage", async (_req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    res.json({ ok: true, ...getIndexCoverage(ctx.client, knownUrls) });
  } catch (err) {
    sendGscError(res, err, "[gsc index-coverage]");
  }
});

gscSiteAuditRouter.post("/api/seo/gsc/index-coverage/refresh", async (req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    startIndexCoverageRefresh(ctx.client, ctx.accessToken, ctx.siteUrl, knownUrls);
    // The refresh runs in the background on its own; this job only watches its in-memory progress (free) so the paw shows it.
    const owner = (typeof req.headers["x-cat-page"] === "string" && req.headers["x-cat-page"]) || "anonymous";
    jobs.start({ clientId: ctx.client.id, owner, tool: "seo", tab: "audit", kind: "seo.index", label: "Checking which pages Google has indexed" }, async ({ signal }) => {
      while (getIndexRunState(ctx.client.id).running && !signal.aborted) await new Promise((r) => setTimeout(r, 3000));
      return { ok: true };
    });
    res.json({ ok: true, started: true });
  } catch (err) {
    sendGscError(res, err, "[gsc index-coverage refresh]");
  }
});

gscSiteAuditRouter.get("/api/seo/gsc/fix-list", async (req, res) => {
  try {
    const ctx = await requireGscClient();
    if (!ctx.ok) return res.json({ ok: false, reason: "not_connected" });
    const range = String(req.query.range ?? "28d");
    const knownUrls = await getSiteAuditAllPages(normalizeDomain(ctx.client.website ?? ""));
    const issues = getLastAuditIssues();
    const [perf, coverage] = await Promise.all([
      getSearchPerformance(ctx.accessToken, ctx.siteUrl, (VALID_RANGES.has(range) ? range : "28d") as "7d" | "28d" | "90d"),
      Promise.resolve(getIndexCoverage(ctx.client, knownUrls)),
    ]);
    const excludedUrls = new Set(coverage.exclusionReasons.flatMap((r) => r.urls));
    // Real overlap check: for each issue, fetch its affected pages and see if
    // any land in the excluded set — replaces computeFixList's coarse
    // "any exclusion exists at all" heuristic with the actual per-issue match
    // the spec calls for.
    const issuesWithOverlap = await Promise.all(
      issues.map(async (issue) => {
        const pages = await getSiteAuditIssuePages(normalizeDomain(ctx.client.website ?? ""), issue.id);
        const overlaps = pages.some((p) => excludedUrls.has(p));
        return { issue, overlaps };
      }),
    );
    // Content-gap keywords come from the existing competitor-audit endpoint's
    // gap results — reading them from req.query lets the frontend pass along
    // whatever it already has loaded rather than this route re-deriving them.
    const contentGaps = typeof req.query.contentGaps === "string" ? req.query.contentGaps.split("|||").filter(Boolean) : [];
    const striking = getStrikingDistance(perf.queries, contentGaps);
    res.json({
      ok: true,
      strikingDistance: striking,
      fixList: computeFixList(
        issuesWithOverlap.filter((r) => r.overlaps).map((r) => r.issue),
        coverage,
        striking,
        contentGaps.length,
      ).concat(
        // non-overlapping issues still need to appear in the list at lower
        // priority — computeFixList's blocksIndexing heuristic is per-array,
        // so issues that don't overlap are scored via a second pass with an
        // empty coverage set (no excluded URLs = no compounding boost).
        computeFixList(
          issuesWithOverlap.filter((r) => !r.overlaps).map((r) => r.issue),
          { indexed: 0, excluded: 0, uninspected: 0, total: 0, exclusionReasons: [], runState: coverage.runState },
          [],
          0,
        ),
      ),
    });
  } catch (err) {
    sendGscError(res, err, "[gsc fix-list]");
  }
});
