// Minimal Google Search Console API wrapper — just enough to confirm the OAuth
// connection actually works and pull real data. What to display/use it for is
// a later decision (see CLAUDE.md); this only proves the pipe is live.

async function gscFetch<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Search Console API returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

/** The connected Google account's email — shown in the UI the same way Kit's account name is. */
export async function getGoogleAccountEmail(accessToken: string): Promise<string> {
  const info = await gscFetch<{ email?: string }>("https://www.googleapis.com/oauth2/v3/userinfo", accessToken);
  if (!info.email) throw new Error("Google didn't return an account email");
  return info.email;
}

/** Every Search Console property this account can read (verified sites/domains), e.g. "https://example.com/" or "sc-domain:example.com". */
export async function listGscSites(accessToken: string): Promise<string[]> {
  const data = await gscFetch<{ siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }> }>(
    "https://www.googleapis.com/webmasters/v3/sites",
    accessToken,
  );
  return (data.siteEntry ?? [])
    .filter((s) => s.siteUrl && s.permissionLevel && s.permissionLevel !== "siteUnverifiedUser")
    .map((s) => s.siteUrl as string);
}

/** "https://Example.com/" -> "example.com", "sc-domain:example.com" -> "example.com", "www.example.com" -> "example.com" — strips protocol, path, port, and a leading www. so a client's plain `website` field can be compared against either GSC property form. */
export function normalizeHost(input: string): string {
  const withoutScDomain = input.replace(/^sc-domain:/i, "");
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(withoutScDomain) ? withoutScDomain : `https://${withoutScDomain}`).hostname;
  } catch {
    host = withoutScDomain;
  }
  return host.toLowerCase().replace(/^www\./, "");
}

/**
 * Picks the one Search Console property (if any) that matches a client's own `website` field,
 * out of every property the connected Google account can see. Since one Google login can have
 * access to many clients' properties, this is what keeps client A's GSC data from leaking into
 * client B's — everything downstream should read `matchedSite`, never the raw `sites` list.
 */
export function matchGscSite(sites: string[], website: string | undefined): string | null {
  if (!website) return null;
  const targetHost = normalizeHost(website);
  return sites.find((site) => normalizeHost(site) === targetHost) ?? null;
}

export type GscSearchAnalyticsRow = {
  keys?: string[];
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
};

/**
 * Query the Search Analytics report for one verified property — the primitive
 * every future GSC-backed feature (traffic value, top queries, page performance)
 * will call. `dimensions` e.g. ["query"] or ["page"]; dates as "YYYY-MM-DD".
 */
export async function queryGscSearchAnalytics(
  accessToken: string,
  siteUrl: string,
  params: { startDate: string; endDate: string; dimensions?: string[]; rowLimit?: number },
): Promise<GscSearchAnalyticsRow[]> {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      startDate: params.startDate,
      endDate: params.endDate,
      dimensions: params.dimensions ?? [],
      rowLimit: params.rowLimit ?? 1000,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Search Console API returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { rows?: GscSearchAnalyticsRow[] };
  return data.rows ?? [];
}

export type GscInspectionVerdict = { verdict: "indexed" | "excluded"; reason?: string };

/** One URL Inspection API call — Google's only per-URL index-status endpoint, rate-limited (~2000/day, ~600/min per property); callers must throttle their own loop, this function does not. */
export async function inspectUrl(accessToken: string, siteUrl: string, inspectionUrl: string): Promise<GscInspectionVerdict> {
  const res = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ inspectionUrl, siteUrl }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`URL Inspection API returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    inspectionResult?: { indexStatusResult?: { verdict?: string; coverageState?: string } };
  };
  const indexStatus = data.inspectionResult?.indexStatusResult;
  const verdict = indexStatus?.verdict === "PASS" ? "indexed" : "excluded";
  return { verdict, reason: verdict === "excluded" ? indexStatus?.coverageState ?? "Unknown reason" : undefined };
}
