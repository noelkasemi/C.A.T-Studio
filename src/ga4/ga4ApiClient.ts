// Minimal Google Analytics 4 wrapper: Admin API (which properties can this login see) and
// Data API (runReport). Pure parsers are exported separately so tests need no network.
import type { Ga4Property } from "../clients/types.js";
import { normalizeHost } from "../gsc/gscApiClient.js";
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";

/** Runs fn over items with at most `limit` in flight, preserving result order. */
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function ga4Fetch<T>(url: string, accessToken: string, init?: RequestInit, retried = false): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
  });
  // One polite retry for quota / transient errors — a 100-property agency login can trip rate limits.
  if ((res.status === 429 || res.status >= 500) && !retried) {
    await new Promise((r) => setTimeout(r, 800));
    return ga4Fetch<T>(url, accessToken, init, true);
  }
  if (res.status === 401) throw new GoogleAuthExpiredError("Google rejected the access token — reconnect GA4");
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GA4 API returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

export type Ga4Row = { dims: string[]; metrics: number[] };

export function parseReportResponse(json: unknown): Ga4Row[] {
  const rows = (json as { rows?: Array<{ dimensionValues?: Array<{ value?: string }>; metricValues?: Array<{ value?: string }> }> } | null)?.rows;
  if (!rows) return [];
  return rows.map((r) => ({
    dims: (r.dimensionValues ?? []).map((d) => d.value ?? ""),
    metrics: (r.metricValues ?? []).map((m) => Number(m.value ?? 0)),
  }));
}

/** The one property whose web stream's site host matches the client's own `website`. Null → the profile says nothing matched; never guess another client's property. */
export function matchGa4Property(properties: Ga4Property[], website: string | undefined): string | null {
  if (!website) return null;
  const target = normalizeHost(website);
  return properties.find((p) => p.siteUris.some((u) => normalizeHost(u) === target))?.id ?? null;
}

type AccountSummariesResponse = {
  accountSummaries?: Array<{ displayName?: string; propertySummaries?: Array<{ property: string; displayName?: string }> }>;
  nextPageToken?: string;
};

/** `failedLookups` counts properties whose web streams couldn't be read — callers must not report "no matching property" when that could be why. */
export async function listGa4Properties(accessToken: string): Promise<{ properties: Ga4Property[]; failedLookups: number }> {
  const out: Ga4Property[] = [];
  let pageToken = "";
  do {
    const data = await ga4Fetch<AccountSummariesResponse>(
      `${ADMIN}/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      accessToken,
    );
    for (const acct of data.accountSummaries ?? []) {
      for (const p of acct.propertySummaries ?? []) {
        out.push({ id: p.property.replace("properties/", ""), name: p.displayName ?? p.property, accountName: acct.displayName ?? "", siteUris: [] });
      }
    }
    pageToken = data.nextPageToken ?? "";
  } while (pageToken);

  // One small call per property to learn its site — needed to auto-match by website. Bounded concurrency; failures are counted, not hidden.
  let failedLookups = 0;
  await mapWithConcurrency(out, 5, async (p) => {
    try {
      const streams = await ga4Fetch<{ dataStreams?: Array<{ type?: string; webStreamData?: { defaultUri?: string } }> }>(
        `${ADMIN}/properties/${p.id}/dataStreams`,
        accessToken,
      );
      p.siteUris = (streams.dataStreams ?? []).map((s) => s.webStreamData?.defaultUri ?? "").filter(Boolean);
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) throw err;
      failedLookups++;
    }
  });
  return { properties: out, failedLookups };
}

export type Ga4ReportRequest = {
  startDate: string; // "2026-09-01" or GA4 relative like "28daysAgo"
  endDate: string;
  dimensions: string[];
  metrics: string[];
  limit?: number;
  orderByMetric?: string;
  dimensionFilter?: { field: string; value: string; matchType?: "EXACT" | "CONTAINS" };
};

export async function runGa4Report(accessToken: string, propertyId: string, req: Ga4ReportRequest): Promise<Ga4Row[]> {
  const body: Record<string, unknown> = {
    dateRanges: [{ startDate: req.startDate, endDate: req.endDate }],
    dimensions: req.dimensions.map((name) => ({ name })),
    metrics: req.metrics.map((name) => ({ name })),
    limit: req.limit ?? 250,
  };
  if (req.orderByMetric) body.orderBys = [{ metric: { metricName: req.orderByMetric }, desc: true }];
  if (req.dimensionFilter) {
    body.dimensionFilter = {
      filter: { fieldName: req.dimensionFilter.field, stringFilter: { matchType: req.dimensionFilter.matchType ?? "EXACT", value: req.dimensionFilter.value } },
    };
  }
  const json = await ga4Fetch<unknown>(`${DATA}/properties/${propertyId}:runReport`, accessToken, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return parseReportResponse(json);
}
