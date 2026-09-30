import { Router, type Response } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { ga4ErrorResponse } from "../ga4/ga4Auth.js";
import { discoverCampaigns } from "../ga4/ga4Data.js";

export const ga4DataRouter = Router();

/** Runs a GA4 handler, mapping connection problems to the structured contract and everything else to a 500. */
export async function withGa4(res: Response, fn: () => Promise<object>): Promise<void> {
  try {
    res.json({ ok: true, ...(await fn()) });
  } catch (err) {
    const mapped = ga4ErrorResponse(err);
    if (mapped) {
      res.status(mapped.status).json(mapped.body);
      return;
    }
    console.error("[ga4]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
}

ga4DataRouter.get("/api/ga4/discovery", (req, res) =>
  withGa4(res, async () => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 90));
    return { rows: await discoverCampaigns(await getActiveClient(), days) };
  }),
);
