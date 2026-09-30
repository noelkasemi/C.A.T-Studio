import type { Client } from "../clients/types.js";
import { requireGa4 } from "./ga4Auth.js";
import { runGa4Report } from "./ga4ApiClient.js";

/** Raw session-scoped campaign/source/medium rows — used to inspect what Kit and Mailchimp actually put in utm_campaign. */
export async function discoverCampaigns(client: Client, days: number) {
  const { accessToken, propertyId } = await requireGa4(client);
  const rows = await runGa4Report(accessToken, propertyId, {
    startDate: `${days}daysAgo`,
    endDate: "yesterday",
    dimensions: ["sessionCampaignName", "sessionSource", "sessionMedium"],
    metrics: ["sessions"],
    orderByMetric: "sessions",
    limit: 500,
  });
  return rows.map((r) => ({ campaign: r.dims[0], source: r.dims[1], medium: r.dims[2], sessions: r.metrics[0] }));
}
