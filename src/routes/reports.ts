import { Router } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { todayIso } from "../linkedin/dates.js";
import { buildMonthlyReport } from "../reports/build.js";
import { getDraft, saveDraft } from "../reports/drafts.js";
import { isPeriodKey, MAX_CUSTOM_DAYS, PERIOD_HELP, periodWindows, recentMonths, recentQuarters } from "../reports/period.js";

export const reportsRouter = Router();

const fail = (res: import("express").Response, err: unknown, status = 500) => res.status(status).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });

/**
 * The report period asked for: a month ("2026-09"), quarter ("2026-Q3"), "last90", or "custom:START_END". Read from `period`
 * (or the older `month` name). Returns the key, or sends a 400 and returns null — an impossible custom range (future end,
 * start after end, too long) is the caller's mistake, not a server error.
 */
function readPeriod(req: import("express").Request, res: import("express").Response): string | null {
  const raw = req.query.period ?? req.query.month;
  if (!isPeriodKey(raw)) {
    fail(res, new Error(`period must be ${PERIOD_HELP}`), 400);
    return null;
  }
  try {
    periodWindows(raw, todayIso());
  } catch (err) {
    fail(res, err, 400);
    return null;
  }
  return raw;
}

reportsRouter.get("/api/reports/months", (_req, res) => {
  const today = todayIso();
  res.json({
    ok: true,
    today,
    maxCustomDays: MAX_CUSTOM_DAYS,
    months: recentMonths(today, 12),
    quarters: recentQuarters(today, 8),
    rolling: [{ period: "last90", label: "Last 90 days" }],
  });
});

/** The report always describes the active client, and the response says which — the UI drops answers for a client it has since left. */
reportsRouter.get("/api/reports/monthly", async (req, res) => {
  const period = readPeriod(req, res);
  if (!period) return;
  try {
    const client = await getActiveClient();
    const [report, draft] = await Promise.all([buildMonthlyReport(client, period), getDraft(client.id, period)]);
    res.json({ ok: true, clientId: client.id, report, draft });
  } catch (err) {
    fail(res, err);
  }
});

reportsRouter.get("/api/reports/draft", async (req, res) => {
  const period = readPeriod(req, res);
  if (!period) return;
  try {
    const client = await getActiveClient();
    res.json({ ok: true, clientId: client.id, draft: await getDraft(client.id, period) });
  } catch (err) {
    fail(res, err);
  }
});

reportsRouter.put("/api/reports/draft", async (req, res) => {
  const period = readPeriod(req, res);
  if (!period) return;
  try {
    const client = await getActiveClient();
    // The client id the page was showing must still be the active one, or the edit would land on someone else's report.
    if (typeof req.query.clientId !== "string" || !req.query.clientId) return fail(res, new Error("clientId is required"), 400);
    if (req.query.clientId !== client.id) return fail(res, new Error("The active client changed — reload the report before editing."), 409);
    res.json({ ok: true, clientId: client.id, draft: await saveDraft(client.id, period, req.body) });
  } catch (err) {
    fail(res, err);
  }
});
