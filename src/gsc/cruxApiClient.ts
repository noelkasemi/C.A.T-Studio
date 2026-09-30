// Chrome UX Report (CrUX) API — a separate Google API from Search Console
// (its own API key, queried by origin, no OAuth/site-verification needed).
// Returns null (never throws for "no data") whenever CRUX_API_KEY isn't set
// yet or Google has no CrUX history bucket for this origin (common for
// smaller client sites) — see the spec's "CrUX API key setup" section; this
// is expected to return null until that manual step is done.

export type CruxMetricBuckets = { good: number; needsImprovement: number; poor: number };
export type CruxReport = {
  desktop: { lcp: CruxMetricBuckets | null; cls: CruxMetricBuckets | null; inp: CruxMetricBuckets | null } | null;
  mobile: { lcp: CruxMetricBuckets | null; cls: CruxMetricBuckets | null; inp: CruxMetricBuckets | null } | null;
};

function toBuckets(histogram: Array<{ start?: number; end?: number; density?: number }> | undefined): CruxMetricBuckets | null {
  if (!histogram || histogram.length < 2) return null;
  // CrUX histograms are always [good-bucket, needs-improvement-bucket, poor-bucket] in that order.
  return {
    good: histogram[0]?.density ?? 0,
    needsImprovement: histogram[1]?.density ?? 0,
    poor: histogram[2]?.density ?? 0,
  };
}

async function queryFormFactor(origin: string, formFactor: "DESKTOP" | "PHONE", apiKey: string) {
  const res = await fetch(`https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin, formFactor }),
  });
  if (res.status === 404) return null; // no CrUX data for this origin/form factor — genuinely absent, not an error
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`CrUX API returned ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as { record?: { metrics?: Record<string, { histogram?: Array<{ start?: number; end?: number; density?: number }> }> } };
  const metrics = data.record?.metrics ?? {};
  const lcp = toBuckets(metrics.largest_contentful_paint?.histogram);
  const cls = toBuckets(metrics.cumulative_layout_shift?.histogram);
  const inp = toBuckets(metrics.interaction_to_next_paint?.histogram);
  if (!lcp && !cls && !inp) return null;
  // A metric whose histogram is entirely absent (e.g. INP on a smaller site)
  // stays null — it's "not enough data", not a fake all-zero bucket. Only a
  // single missing bucket WITHIN an already-present histogram gets 0-filled,
  // in toBuckets above.
  return { lcp, cls, inp };
}

export async function queryCrux(origin: string): Promise<CruxReport | null> {
  const apiKey = process.env.CRUX_API_KEY;
  if (!apiKey) return null; // key not created yet — see spec's CrUX API key setup section, done manually later
  const [desktop, mobile] = await Promise.all([
    queryFormFactor(origin, "DESKTOP", apiKey),
    queryFormFactor(origin, "PHONE", apiKey),
  ]);
  if (!desktop && !mobile) return null;
  return { desktop, mobile };
}
