import { Router } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { todayIso } from "../linkedin/dates.js";
import { buildMonthlyReport } from "../reports/build.js";
import { getDraft, saveDraft } from "../reports/drafts.js";
import { recentMonths } from "../reports/period.js";

export const reportsRouter = Router();

const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const fail = (res: import("express").Response, err: unknown, status = 500) => res.status(status).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });

reportsRouter.get("/api/reports/months", (_req, res) => {
  res.json({ ok: true, months: recentMonths(todayIso(), 12) });
});

/** The report always describes the active client, and the response says which — the UI drops answers for a client it has since left. */
reportsRouter.get("/api/reports/monthly", async (req, res) => {
  if (!isMonth(req.query.month)) return fail(res, new Error("month must be YYYY-MM"), 400);
  try {
    const client = await getActiveClient();
    const [report, draft] = await Promise.all([buildMonthlyReport(client, req.query.month), getDraft(client.id, req.query.month)]);
    res.json({ ok: true, clientId: client.id, report, draft });
  } catch (err) {
    fail(res, err);
  }
});

reportsRouter.get("/api/reports/draft", async (req, res) => {
  if (!isMonth(req.query.month)) return fail(res, new Error("month must be YYYY-MM"), 400);
  try {
    const client = await getActiveClient();
    res.json({ ok: true, clientId: client.id, draft: await getDraft(client.id, req.query.month) });
  } catch (err) {
    fail(res, err);
  }
});

reportsRouter.put("/api/reports/draft", async (req, res) => {
  if (!isMonth(req.query.month)) return fail(res, new Error("month must be YYYY-MM"), 400);
  try {
    const client = await getActiveClient();
    // The client id the page was showing must still be the active one, or the edit would land on someone else's report.
    if (typeof req.query.clientId !== "string" || !req.query.clientId) return fail(res, new Error("clientId is required"), 400);
    if (req.query.clientId !== client.id) return fail(res, new Error("The active client changed — reload the report before editing."), 409);
    res.json({ ok: true, clientId: client.id, draft: await saveDraft(client.id, req.query.month, req.body) });
  } catch (err) {
    fail(res, err);
  }
});
