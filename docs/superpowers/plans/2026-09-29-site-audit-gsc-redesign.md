# Site Audit Redesign + GSC Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the SEO → Site Audit tab to match the app's dark design system and add a real Google Search Console-backed subsystem (search performance, CrUX field data, index coverage, and a synthesized fix list) to it.

**Architecture:** A new `src/gsc/gscSiteAudit.ts` module holds all GSC-backed data shaping (mirrors how `siteAuditCli.ts` sits between raw Ubersuggest calls and `routes/seo.ts`), backed by a thin new `src/gsc/cruxApiClient.ts` fetch wrapper and one new persisted `Client` field for index-inspection caching. A new `src/routes/gscSiteAudit.ts` exposes it, following the exact start/poll shape `/api/seo/site-audit` already uses. `public/seo.js` extends the existing Site Audit render path in place, reusing `.seo-card`/`.dash-badge` from `dashboard.css`.

**Tech Stack:** TypeScript/Node/Express backend, vanilla JS/CSS frontend (no framework, no charting library — inline SVG), JSON-file client store, no test runner (verification is manual via the dev server).

**Spec:** [docs/superpowers/specs/2026-09-29-site-audit-gsc-redesign-design.md](../specs/2026-09-29-site-audit-gsc-redesign-design.md)

## Global Constraints

- Never fabricate a number. Every value traces to a real Ubersuggest or GSC call; unavailable data renders the existing honest-empty-state pattern (`—`), never a zero or guess.
- No emoji as UI glyphs. No gradient washes, no left-border-accent cards — flat-bordered `.seo-card` language only.
- Colors: green `#7FC49A` good/healthy, gold `#E0A458` primary/positive-neutral, blue `#4FA3E3` interactive/accent, terracotta `#D9765C` (text-on-dark variant of `#C4573F`) negative/error. Numbers wrapped in the app's existing monospace number class.
- Avg Position's delta color is inverted: negative delta (position number went down = better) renders green, not red.
- Kit/Mailchimp platform-adapter work is unrelated and untouched by this plan.
- No new npm dependencies for charts — plain inline SVG only, matching the existing `.seo-audit-vitals-*` treatment.
- No test framework is introduced. Each task's verification step is a manual curl/dev-server check.

## Review Focus

- **GSC not connected for the active client** — every new route must return `{ok: false, reason: 'not_connected'}` distinctly from a data-unavailable state, so the frontend shows a connect prompt instead of a blank/error section (spec's Error handling section).
- **CrUX has no history for a small site's origin** — `getCruxFieldData` must return `null`, not zeros or a thrown error, and the frontend must render the same empty state as Traffic Value's `—`, not a broken chart.
- **URL Inspection quota exhausted mid-refresh** — the Index Coverage section must show live partial progress (`N/total checked`, paused-not-failed), never silently present a stale/incomplete total as if it were final.
- **Avg Position delta sign flip** — a query that moved from position 14 to position 9 (improvement) is a *negative* delta and must render green; a naive "negative = red" delta renderer (the pattern used everywhere else in the app) will get this backwards if not special-cased.
- **Striking-distance fuzzy match false positives** — an unrelated query landing at position 4-20 must not spuriously link to a content-gap keyword it doesn't actually relate to; the match needs a real similarity threshold, not a substring contains-check that fires on short common words.

---

## Task 1: Client store — index-inspection cache field

**Files:**
- Modify: `src/clients/types.ts` (add `GscIndexInspectionCache` type + `gscIndexInspectionCache?` field on `Client`)
- Modify: `src/clients/clientStore.ts` (add `updateGscIndexInspectionCache`)

**Interfaces:**
- Produces: `GscIndexInspectionCache = { results: Record<string, { verdict: "indexed" | "excluded"; reason?: string; inspectedAt: string }> }`, `updateGscIndexInspectionCache(clientId: string, cache: GscIndexInspectionCache): Promise<void>`

- [ ] **Step 1: Add the type to `src/clients/types.ts`**, right after `GscConnection`:

```ts
/**
 * Per-URL Google URL Inspection results, cached because the Inspection API is
 * one call per URL with a daily/per-minute quota — re-inspecting every known
 * URL on every audit run isn't viable for a ~150-page site. Entries older
 * than 48h are treated as stale by getIndexCoverage and re-inspected on the
 * next refresh.
 */
export type GscIndexInspectionCache = {
  results: Record<string, { verdict: "indexed" | "excluded"; reason?: string; inspectedAt: string }>;
};
```

Add `gscIndexInspectionCache?: GscIndexInspectionCache;` to the `Client` type, next to `gscConnection`.

- [ ] **Step 2: Add `updateGscIndexInspectionCache` to `src/clients/clientStore.ts`**, following the exact `updateGscTokens` pattern (read-modify-write):

```ts
/** Merges fresh inspection results into the client's cache — callers pass only the URLs they just (re-)inspected; existing entries for other URLs are preserved. */
export async function updateGscIndexInspectionCache(
  clientId: string,
  freshResults: GscIndexInspectionCache["results"],
): Promise<void> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  client.gscIndexInspectionCache = {
    results: { ...client.gscIndexInspectionCache?.results, ...freshResults },
  };
  await writeAll(clients);
}
```

Add `GscIndexInspectionCache` to the existing `import type { ... } from "./types.js"` line at the top of the file.

- [ ] **Step 3: Verify manually.** Run `npm run dev`, then in another terminal:

```bash
curl -k -X POST https://localhost:3000/api/clients -H "Content-Type: application/json" -d '{"name":"Test Merge Client"}'
```

Note the returned client's `id`, confirm it has no `gscIndexInspectionCache` field. This task adds no route yet — full exercise of `updateGscIndexInspectionCache` happens in Task 6's verification. For now, confirm the app still starts and the existing GSC OAuth flow (`/api/gsc/authorize?clientId=<id>`) is unaffected by the type change (TypeScript compiles: `npx tsc --noEmit`).

- [ ] **Step 4: Commit**

```bash
git add src/clients/types.ts src/clients/clientStore.ts
git commit -m "Add per-client GSC index-inspection cache field

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 2: Ubersuggest — full page list for a completed crawl

**Files:**
- Modify: `src/seo/siteAuditCli.ts` (add `getSiteAuditAllPages`)

**Interfaces:**
- Consumes: `UBERSUGGEST_TOOL_PREFIX`, `callMcpToolOnce`, `cachedUbersuggestCall`, `handleQuotaOrRethrow`-equivalent pattern already in this file.
- Produces: `getSiteAuditAllPages(domain: string): Promise<string[]>` — every URL the last completed crawl discovered, used by `getIndexCoverage` (Task 6) as the set of URLs to inspect.

- [ ] **Step 1: Add `getSiteAuditAllPages`**, below `getSiteAuditIssuePages`, following its exact caching/mock/error conventions:

```ts
const MOCK_ALL_PAGES = ["/", "/blog/retirement-red-zone", "/blog/costly-mistakes", "/about"];

/**
 * Every URL the last completed crawl discovered — unlike getSiteAuditIssuePages
 * (one issue's affected pages), this is the full site map, used as the set of
 * URLs getIndexCoverage inspects via Google's URL Inspection API. Cached like
 * the other read-only site_audit_* calls; a fresh page list only matters after
 * a new crawl, not on every Index Coverage tab open.
 *
 * Shape not yet confirmed against a live call — parse defensively (several
 * plausible key names) and adjust once actually exercised, the same way
 * site_audit_results' real `{result: {breakdown: [...]}}` shape was confirmed
 * against the live tool above.
 */
export async function getSiteAuditAllPages(domain: string): Promise<string[]> {
  if (MOCK_MODE) return MOCK_ALL_PAGES;
  const toolName = `${UBERSUGGEST_TOOL_PREFIX}site_audit_pages`;
  try {
    const parsed = await cachedUbersuggestCall(toolName, { domain }, () =>
      callMcpToolOnce<any>(toolName, directCallInstruction(toolName, `pass domain "${domain}".`), 60_000),
    );
    const raw = parsed?.result ?? parsed ?? {};
    const rows: any[] = raw.pages ?? raw.urls ?? raw.breakdown ?? [];
    return rows
      .map((r) => (typeof r === "string" ? r : r?.url ?? r?.page ?? ""))
      .filter((u: string) => u);
  } catch (err) {
    handleQuotaOrRethrow(err);
  }
}
```

- [ ] **Step 2: Verify manually.** With `MOCK_MODE` on (check `src/seo/fixtures.ts` for how it's toggled — likely an env var), start the dev server and add a temporary one-off script or REPL call to confirm `getSiteAuditAllPages("thriveretire.com")` resolves to `MOCK_ALL_PAGES`. With mock mode off, run a real crawl via the existing "Run Site Audit" button first (so a completed crawl exists), then call this function (e.g. temporarily log its result from an existing route) and inspect the actual raw MCP response shape in the console — adjust the `rows` parsing above if the real key names differ, using the same live-shape-confirmation approach `parseSiteAuditReport`'s comments document.
- [ ] **Step 3: Commit**

```bash
git add src/seo/siteAuditCli.ts
git commit -m "Add getSiteAuditAllPages for full crawled-URL list

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 3: GSC search performance (KPIs, trend, top queries)

**Files:**
- Create: `src/gsc/gscSiteAudit.ts`

**Interfaces:**
- Consumes: `queryGscSearchAnalytics(accessToken, siteUrl, {startDate, endDate, dimensions?, rowLimit?})` from `src/gsc/gscApiClient.ts` (existing).
- Produces: `SearchPerformanceResult` type, `getSearchPerformance(accessToken: string, siteUrl: string, range: "7d" | "28d" | "90d"): Promise<SearchPerformanceResult>` — consumed by Task 6 (routes) and by Task 4 (`getStrikingDistance` takes its `queryRows`).

- [ ] **Step 1: Create the file with date-range math and the two-window fetch**

```ts
// GSC-backed data shaping for the Site Audit tab's Search Performance,
// Index Coverage, and Fix List sections. Keeps gscApiClient.ts a pure fetch
// primitive layer and keeps GSC concerns out of routes/seo.ts, mirroring how
// siteAuditCli.ts sits between Ubersuggest's raw calls and the route layer.
import { queryGscSearchAnalytics, type GscSearchAnalyticsRow } from "./gscApiClient.js";

const RANGE_DAYS: Record<"7d" | "28d" | "90d", number> = { "7d": 7, "28d": 28, "90d": 90 };

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** [startDate, endDate] for the selected window, ending yesterday — GSC data always lags a couple of days, "today" is never complete. */
function currentWindow(days: number): { startDate: string; endDate: string } {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 2);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

/** The equal-length window immediately before currentWindow, for period-over-period deltas. */
function priorWindow(days: number): { startDate: string; endDate: string } {
  const cur = currentWindow(days);
  const end = new Date(cur.startDate);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { startDate: isoDate(start), endDate: isoDate(end) };
}

function summarize(rows: GscSearchAnalyticsRow[]): { clicks: number; impressions: number; ctr: number; position: number } {
  const clicks = rows.reduce((s, r) => s + (r.clicks ?? 0), 0);
  const impressions = rows.reduce((s, r) => s + (r.impressions ?? 0), 0);
  // Impression-weighted average position, not a naive row average — a query
  // with 10,000 impressions at position 5 should outweigh one with 3
  // impressions at position 40.
  const weightedPositionSum = rows.reduce((s, r) => s + (r.position ?? 0) * (r.impressions ?? 0), 0);
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? weightedPositionSum / impressions : 0,
  };
}

export type SearchPerformanceQueryRow = { query: string; clicks: number; impressions: number; ctr: number; position: number };

export type SearchPerformanceResult = {
  totals: { clicks: number; impressions: number; ctr: number; position: number };
  /** Signed deltas, current minus prior — NOT yet sign-flipped for display; position's "negative is good" mapping is a render concern, applied where this is consumed. */
  deltas: { clicks: number; impressions: number; ctr: number; position: number };
  trend: Array<{ date: string; clicks: number; impressions: number }>;
  queries: SearchPerformanceQueryRow[];
};

export async function getSearchPerformance(
  accessToken: string,
  siteUrl: string,
  range: "7d" | "28d" | "90d",
): Promise<SearchPerformanceResult> {
  const days = RANGE_DAYS[range];
  const cur = currentWindow(days);
  const prior = priorWindow(days);

  const [byDate, byQuery, priorRows] = await Promise.all([
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["date"], rowLimit: days }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...cur, dimensions: ["query"], rowLimit: 250 }),
    queryGscSearchAnalytics(accessToken, siteUrl, { ...prior, dimensions: [] }),
  ]);

  const curTotals = summarize(byQuery);
  const priorTotals = summarize(priorRows);

  return {
    totals: curTotals,
    deltas: {
      clicks: curTotals.clicks - priorTotals.clicks,
      impressions: curTotals.impressions - priorTotals.impressions,
      ctr: curTotals.ctr - priorTotals.ctr,
      position: curTotals.position - priorTotals.position,
    },
    trend: byDate.map((r) => ({ date: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0 })),
    queries: byQuery
      .map((r) => ({ query: r.keys?.[0] ?? "", clicks: r.clicks ?? 0, impressions: r.impressions ?? 0, ctr: r.ctr ?? 0, position: r.position ?? 0 }))
      .filter((r) => r.query),
  };
}
```

- [ ] **Step 2: Verify manually.** With a client that has completed GSC OAuth and has search data, temporarily call `getSearchPerformance` from a scratch script (or a `console.log` in an existing route) using `getValidGscAccessTokenById` + the client's `gscConnection.matchedSite`, for `range: "28d"`. Confirm `totals`, `deltas`, `trend.length === 28`, and `queries` are non-empty and numerically sane (e.g. `totals.ctr` between 0 and 1).
- [ ] **Step 3: Commit**

```bash
git add src/gsc/gscSiteAudit.ts
git commit -m "Add GSC search-performance data shaping

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 4: Striking distance + content-gap matching

**Files:**
- Modify: `src/gsc/gscSiteAudit.ts`

**Interfaces:**
- Consumes: `SearchPerformanceQueryRow[]` (Task 3).
- Produces: `StrikingDistanceRow` type, `getStrikingDistance(queryRows: SearchPerformanceQueryRow[], contentGaps: string[]): StrikingDistanceRow[]` — pure function, consumed by Task 6 (routes) and Task 7 (fix list).

- [ ] **Step 1: Add the CTR-band table and the pure filter/match function**

```ts
// Rough "typical CTR for this position band" floor — a query sitting well
// below what's normal for its position is the quick-win signal (real
// impressions, under-performing click-through), not every position 4-20
// query. Starting values, not tuned against real data yet — flagged for
// iteration per the spec.
const TYPICAL_CTR_FLOOR: Array<{ maxPosition: number; floor: number }> = [
  { maxPosition: 6, floor: 0.15 },
  { maxPosition: 10, floor: 0.08 },
  { maxPosition: 20, floor: 0.03 },
];

function typicalCtrFloor(position: number): number {
  return TYPICAL_CTR_FLOOR.find((b) => position <= b.maxPosition)?.floor ?? 0;
}

/** Cheap token-overlap similarity: shared significant words / total unique significant words across both strings. Guards against short-common-word false positives (e.g. "the", "for") by requiring words of length > 3. */
function fuzzyMatchScore(a: string, b: string): number {
  const tokenize = (s: string) => new Set(s.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const w of setA) if (setB.has(w)) shared++;
  return shared / new Set([...setA, ...setB]).size;
}

const MATCH_THRESHOLD = 0.34; // roughly "at least a third of the significant words overlap" — tuned to avoid single-common-word false positives, adjust if real data shows it's too loose/tight.

export type StrikingDistanceRow = SearchPerformanceQueryRow & { matchedGap?: string };

export function getStrikingDistance(queryRows: SearchPerformanceQueryRow[], contentGaps: string[]): StrikingDistanceRow[] {
  return queryRows
    .filter((r) => r.position >= 4 && r.position <= 20 && r.impressions > 0 && r.ctr < typicalCtrFloor(r.position))
    .sort((a, b) => b.impressions - a.impressions)
    .map((r) => {
      let bestGap: string | undefined;
      let bestScore = 0;
      for (const gap of contentGaps) {
        const score = fuzzyMatchScore(r.query, gap);
        if (score > bestScore) {
          bestScore = score;
          bestGap = gap;
        }
      }
      return { ...r, matchedGap: bestScore >= MATCH_THRESHOLD ? bestGap : undefined };
    });
}
```

- [ ] **Step 2: Verify manually.** In a scratch script, call `getStrikingDistance` with a hand-built array including: a query at position 5 with high CTR (should be excluded — not underperforming), a query at position 11 with low CTR and no similar gap keyword (should appear, `matchedGap` undefined), and a query at position 8 with low CTR whose text closely overlaps a content-gap string like `"Social Security Earnings Test"` vs. query `"social security earnings test 2026"` (should appear with `matchedGap` set). Confirm all three behave as described.
- [ ] **Step 3: Commit**

```bash
git add src/gsc/gscSiteAudit.ts
git commit -m "Add striking-distance filtering and content-gap fuzzy match

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 5: CrUX field data

**Files:**
- Create: `src/gsc/cruxApiClient.ts`
- Modify: `src/gsc/gscSiteAudit.ts`

**Interfaces:**
- Produces: `CruxReport` type, `queryCrux(origin: string): Promise<CruxReport | null>` (cruxApiClient.ts); `CruxFieldData` type, `getCruxFieldData(origin: string): Promise<CruxFieldData | null>` (gscSiteAudit.ts) — consumed by Task 6 (routes).

- [ ] **Step 1: Create `src/gsc/cruxApiClient.ts`**

```ts
// Chrome UX Report (CrUX) API — a separate Google API from Search Console
// (its own API key, queried by origin, no OAuth/site-verification needed).
// Returns null (never throws for "no data") whenever CRUX_API_KEY isn't set
// yet or Google has no CrUX history bucket for this origin (common for
// smaller client sites) — see the spec's "CrUX API key setup" section; this
// is expected to return null until that manual step is done.

export type CruxMetricBuckets = { good: number; needsImprovement: number; poor: number };
export type CruxReport = {
  desktop: { lcp: CruxMetricBuckets; cls: CruxMetricBuckets; inp: CruxMetricBuckets } | null;
  mobile: { lcp: CruxMetricBuckets; cls: CruxMetricBuckets; inp: CruxMetricBuckets } | null;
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
  return { lcp: lcp ?? { good: 0, needsImprovement: 0, poor: 0 }, cls: cls ?? { good: 0, needsImprovement: 0, poor: 0 }, inp: inp ?? { good: 0, needsImprovement: 0, poor: 0 } };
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
```

- [ ] **Step 2: Add `getCruxFieldData` to `gscSiteAudit.ts`**, re-exporting the shape the frontend renders directly:

```ts
import { queryCrux } from "./cruxApiClient.js";

export type CruxFieldData = { desktop: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["desktop"]; mobile: NonNullable<Awaited<ReturnType<typeof queryCrux>>>["mobile"] } | null;

export async function getCruxFieldData(origin: string): Promise<CruxFieldData> {
  const report = await queryCrux(origin);
  if (!report) return null;
  return { desktop: report.desktop, mobile: report.mobile };
}
```

- [ ] **Step 3: Verify manually.** With no `CRUX_API_KEY` set (current state), confirm `getCruxFieldData("https://troncosogroup.com")` resolves to `null` (not a throw) — this is the expected state until the manual key-creation step from the spec is done later. Run `npx tsc --noEmit` to confirm both new files type-check cleanly.
- [ ] **Step 4: Commit**

```bash
git add src/gsc/cruxApiClient.ts src/gsc/gscSiteAudit.ts
git commit -m "Add CrUX field-data client, returns null until CRUX_API_KEY exists

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 6: Index coverage with throttled inspection + fix list

**Files:**
- Create: `src/gsc/gscIndexRunState.ts`
- Modify: `src/gsc/gscSiteAudit.ts`
- Modify: `src/gsc/gscApiClient.ts` (add `inspectUrl`)

**Interfaces:**
- Consumes: `getSiteAuditAllPages` (Task 2), `Client.gscIndexInspectionCache`, `updateGscIndexInspectionCache` (Task 1).
- Produces: `IndexCoverageResult` type, `getIndexCoverage(client: Client, knownUrls: string[]): IndexCoverageResult` (sync, reads cache only), `startIndexCoverageRefresh(client: Client, accessToken: string, siteUrl: string, knownUrls: string[]): void` (fire-and-forget, updates run-state + cache as it goes), `getIndexRunState(clientId: string): IndexRunState`, and `computeFixList(...)` — all consumed by Task 8 (routes).

- [ ] **Step 1: Add `inspectUrl` to `src/gsc/gscApiClient.ts`**, alongside `queryGscSearchAnalytics`:

```ts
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
```

- [ ] **Step 2: Create `src/gsc/gscIndexRunState.ts`** — in-memory, session-lifetime run state per client, mirroring `src/seo/siteAuditState.ts`'s pattern:

```ts
// In-memory, per-client Index Coverage refresh progress — same
// session-lifetime tradeoff as siteAuditState.ts's lastRunAt: lost on a
// dev-server restart, which just means the next GET shows cache-only
// until refresh is triggered again. Not persisted, since it's UI progress,
// not data.
export type IndexRunState = {
  running: boolean;
  checked: number;
  total: number;
  throttled: boolean;
  startedAt: string | null;
  completedAt: string | null;
};

const runStates = new Map<string, IndexRunState>();

export function getIndexRunState(clientId: string): IndexRunState {
  return runStates.get(clientId) ?? { running: false, checked: 0, total: 0, throttled: false, startedAt: null, completedAt: null };
}

export function setIndexRunState(clientId: string, state: IndexRunState): void {
  runStates.set(clientId, state);
}
```

- [ ] **Step 3: Add index coverage + fix list to `gscSiteAudit.ts`**

```ts
import type { Client } from "../clients/types.js";
import { updateGscIndexInspectionCache } from "../clients/clientStore.js";
import { inspectUrl } from "./gscApiClient.js";
import { getIndexRunState, setIndexRunState } from "./gscIndexRunState.js";
import type { SiteAuditIssueSummary } from "../seo/siteAuditCli.js";

const CACHE_TTL_MS = 48 * 60 * 60 * 1000;
const INSPECT_DELAY_MS = 150; // keeps well under the ~600/min per-property limit

export type IndexCoverageResult = {
  indexed: number;
  excluded: number;
  total: number;
  exclusionReasons: Array<{ reason: string; count: number; urls: string[] }>;
  runState: ReturnType<typeof getIndexRunState>;
};

function isStale(inspectedAt: string): boolean {
  return Date.now() - new Date(inspectedAt).getTime() > CACHE_TTL_MS;
}

/** Reads cache only — always returns instantly, however fresh or stale, plus the live refresh run-state so the frontend can render partial progress. */
export function getIndexCoverage(client: Client, knownUrls: string[]): IndexCoverageResult {
  const cache = client.gscIndexInspectionCache?.results ?? {};
  let indexed = 0;
  const exclusionMap = new Map<string, string[]>();
  for (const url of knownUrls) {
    const entry = cache[url];
    if (!entry) continue;
    if (entry.verdict === "indexed") indexed++;
    else {
      const reason = entry.reason ?? "Unknown reason";
      exclusionMap.set(reason, [...(exclusionMap.get(reason) ?? []), url]);
    }
  }
  const excluded = [...exclusionMap.values()].reduce((s, urls) => s + urls.length, 0);
  return {
    indexed,
    excluded,
    total: knownUrls.length,
    exclusionReasons: [...exclusionMap.entries()].map(([reason, urls]) => ({ reason, count: urls.length, urls })),
    runState: getIndexRunState(client.id),
  };
}

/** Fire-and-forget: inspects stale/missing URLs at a throttled pace, persisting each result as it lands (not batched at the end) so a mid-run GET sees live partial progress. Stops early and marks throttled on a quota error. */
export function startIndexCoverageRefresh(client: Client, accessToken: string, siteUrl: string, knownUrls: string[]): void {
  const existing = getIndexRunState(client.id);
  if (existing.running) return; // already in progress, don't start a second loop

  const cache = client.gscIndexInspectionCache?.results ?? {};
  const staleOrMissing = knownUrls.filter((url) => !cache[url] || isStale(cache[url].inspectedAt));
  setIndexRunState(client.id, { running: true, checked: 0, total: staleOrMissing.length, throttled: false, startedAt: new Date().toISOString(), completedAt: null });

  void (async () => {
    let checked = 0;
    for (const url of staleOrMissing) {
      try {
        const verdict = await inspectUrl(accessToken, siteUrl, url);
        await updateGscIndexInspectionCache(client.id, { [url]: { ...verdict, inspectedAt: new Date().toISOString() } });
        checked++;
        setIndexRunState(client.id, { ...getIndexRunState(client.id), checked });
      } catch (err) {
        const quotaExhausted = err instanceof Error && /quota|rate/i.test(err.message);
        if (quotaExhausted) {
          setIndexRunState(client.id, { ...getIndexRunState(client.id), running: false, throttled: true, completedAt: new Date().toISOString() });
          return;
        }
        console.error(`[gsc index-coverage] inspection failed for ${url}`, err);
      }
      await new Promise((r) => setTimeout(r, INSPECT_DELAY_MS));
    }
    setIndexRunState(client.id, { ...getIndexRunState(client.id), running: false, completedAt: new Date().toISOString() });
  })();
}

export type FixListRow = {
  rank: number;
  title: string;
  sourceTags: Array<"Technical" | "Search Console" | "Competitor Gap">;
  reason: string;
  impact: "High" | "Medium" | "Low";
  effort: "Easy" | "Moderate" | "High";
};

/**
 * First-pass weighted-score ranking — a starting point, not tuned against
 * real outcome data yet. Weighs: technical issues that also block indexing
 * highest (compounding), then matched striking-distance queries, then
 * high-impact technical fixes, then remaining cleanup.
 */
export function computeFixList(
  issues: SiteAuditIssueSummary[],
  indexCoverage: IndexCoverageResult,
  strikingDistance: StrikingDistanceRow[],
  competitorGapCount: number,
): FixListRow[] {
  const excludedUrlSet = new Set(indexCoverage.exclusionReasons.flatMap((r) => r.urls));
  const rows: Array<FixListRow & { score: number }> = [];

  for (const issue of issues) {
    // No per-issue affected-URL list is passed in here (that's a separate,
    // lazy-fetched call per issue) — this checks the issue's page count
    // against whether ANY excluded URL exists at all, as a coarse signal;
    // routes/gscSiteAudit.ts refines this to true URL overlap once it has
    // both the issue's actual pages (via getSiteAuditIssuePages) and
    // indexCoverage's exclusion URL lists in hand.
    const blocksIndexing = excludedUrlSet.size > 0 && (issue.severity === "error" || issue.severity === "warning");
    const impactScore = issue.impact === "high" ? 3 : issue.impact === "medium" ? 2 : 1;
    const effortPenalty = issue.effort === "hard" ? 0.5 : issue.effort === "moderate" ? 0.8 : 1;
    rows.push({
      rank: 0,
      title: `Fix ${issue.name} (${issue.pageCount} page${issue.pageCount === 1 ? "" : "s"})`,
      sourceTags: blocksIndexing ? ["Technical", "Search Console"] : ["Technical"],
      reason: blocksIndexing
        ? "Technical issue whose affected pages overlap a Google index-exclusion reason — blocks both crawlers and rankings."
        : `${issue.severity} affecting ${issue.pageCount} page(s).`,
      impact: issue.impact === "high" ? "High" : issue.impact === "medium" ? "Medium" : "Low",
      effort: issue.effort === "hard" ? "High" : issue.effort === "moderate" ? "Moderate" : "Easy",
      score: (blocksIndexing ? 100 : 0) + impactScore * effortPenalty,
    });
  }

  for (const q of strikingDistance) {
    if (!q.matchedGap) continue;
    rows.push({
      rank: 0,
      title: `Publish/update content for "${q.query}"`,
      sourceTags: ["Search Console", "Competitor Gap"],
      reason: `Position ${q.position.toFixed(1)} with ${q.impressions} monthly impressions and no strong content answering it — matches content gap: ${q.matchedGap}.`,
      impact: "High",
      effort: "Moderate",
      score: 80 + Math.min(q.impressions / 100, 20),
    });
  }

  return rows
    .sort((a, b) => b.score - a.score)
    .map((r, i) => ({ ...r, rank: i + 1 }))
    .map(({ score: _score, ...r }) => r);
}
```

Add `import type { StrikingDistanceRow } from ...` — actually `StrikingDistanceRow` is already defined earlier in this same file from Task 4, no new import needed since it's the same module.

- [ ] **Step 4: Verify manually.** Scratch-script `getIndexCoverage` against a client with a hand-populated `gscIndexInspectionCache` (a few indexed, a few excluded with different reasons) — confirm counts and `exclusionReasons` grouping are correct. Call `startIndexCoverageRefresh` against a real connected client with a short `knownUrls` list (2-3 real URLs), then poll `getIndexRunState(client.id)` every second from a scratch script and confirm `checked` increments and `running` flips to `false` with `completedAt` set once done; confirm `client.gscIndexInspectionCache` in `data/clients.json` now has fresh entries for those URLs.
- [ ] **Step 5: Commit**

```bash
git add src/gsc/gscApiClient.ts src/gsc/gscIndexRunState.ts src/gsc/gscSiteAudit.ts
git commit -m "Add throttled index-coverage inspection and fix-list ranking

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 7: GSC routes

**Files:**
- Create: `src/routes/gscSiteAudit.ts`
- Modify: `src/server.ts` (mount the new router)

**Interfaces:**
- Consumes: everything from Tasks 3-6, `getActiveClient` and `getValidGscAccessTokenById` (existing).
- Produces: `GET /api/seo/gsc/search-performance?range=`, `GET /api/seo/gsc/vitals-field`, `GET /api/seo/gsc/index-coverage`, `POST /api/seo/gsc/index-coverage/refresh` — consumed by Task 8/9 frontend work.

- [ ] **Step 1: Create `src/routes/gscSiteAudit.ts`**

```ts
import { Router } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { getValidGscAccessTokenById } from "../gsc/gscOAuth.js";
import { getSearchPerformance, getStrikingDistance, getCruxFieldData, getIndexCoverage, startIndexCoverageRefresh, computeFixList } from "../gsc/gscSiteAudit.js";
import { getSiteAuditAllPages, getSiteAuditIssuePages } from "../seo/siteAuditCli.js";

export const gscSiteAuditRouter = Router();

const VALID_RANGES = new Set(["7d", "28d", "90d"]);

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
    const knownUrls = await getSiteAuditAllPages(ctx.client.website ?? "");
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
    const knownUrls = await getSiteAuditAllPages(ctx.client.website ?? "");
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
    const knownUrls = await getSiteAuditAllPages(ctx.client.website ?? "");
    const [perf, coverage] = await Promise.all([
      getSearchPerformance(ctx.accessToken, ctx.siteUrl, (VALID_RANGES.has(range) ? range : "28d") as "7d" | "28d" | "90d"),
      Promise.resolve(getIndexCoverage(ctx.client, knownUrls)),
    ]);
    // Content-gap keywords come from the existing competitor-audit endpoint's
    // gap results — reading them from req.query lets the frontend pass along
    // whatever it already has loaded rather than this route re-deriving them.
    const contentGaps = typeof req.query.contentGaps === "string" ? req.query.contentGaps.split(",").filter(Boolean) : [];
    const striking = getStrikingDistance(perf.queries, contentGaps);
    // Placeholder empty issues array intentionally NOT used here — the real
    // issues list lives in seo.ts's in-memory audit state from the last
    // /api/seo/site-audit run; wiring computeFixList to read it (rather than
    // re-deriving) is Task 8's job once both routers share that state.
    res.json({ ok: true, fixList: computeFixList([], coverage, striking, contentGaps.length) });
  } catch (err) {
    console.error("[gsc fix-list]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
```

- [ ] **Step 2: Mount it in `src/server.ts`**, next to `app.use(seoRouter);`:

```ts
import { gscSiteAuditRouter } from "./routes/gscSiteAudit.js";
// ...
app.use(gscSiteAuditRouter);
```

- [ ] **Step 3: Verify manually.** `npm run dev`, then with a client that has GSC connected:

```bash
curl -k https://localhost:3000/api/seo/gsc/search-performance?range=28d
curl -k https://localhost:3000/api/seo/gsc/vitals-field
curl -k https://localhost:3000/api/seo/gsc/index-coverage
curl -k -X POST https://localhost:3000/api/seo/gsc/index-coverage/refresh
```

Confirm each returns `ok: true` with sane data, and that switching the active client to one without GSC connected makes every route return `{ok: false, reason: "not_connected"}` instead of a 500.

- [ ] **Step 4: Commit**

```bash
git add src/routes/gscSiteAudit.ts src/server.ts
git commit -m "Add GSC-backed Site Audit routes

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 8: Wire the real fix-list issue overlap + expose issues to the GSC router

**Files:**
- Modify: `src/seo/siteAuditState.ts` (expose last-run issues)
- Modify: `src/routes/seo.ts` (record issues into that shared state)
- Modify: `src/routes/gscSiteAudit.ts` (use real issues + real per-issue URL overlap in the fix-list route)

**Interfaces:**
- Produces: `recordLastAuditIssues(issues: SiteAuditIssueSummary[]): void`, `getLastAuditIssues(): SiteAuditIssueSummary[]` in `siteAuditState.ts`.

- [ ] **Step 1: Add shared issue storage to `src/seo/siteAuditState.ts`**, next to the existing `lastRunAt` in-memory state:

```ts
let lastAuditIssues: SiteAuditIssueSummary[] = [];

/** Called once a crawl completes, so the GSC fix-list route can read the same issues the Technical Health section shows, without re-deriving them. */
export function recordLastAuditIssues(issues: SiteAuditIssueSummary[]): void {
  lastAuditIssues = issues;
}

export function getLastAuditIssues(): SiteAuditIssueSummary[] {
  return lastAuditIssues;
}
```

Add `import type { SiteAuditIssueSummary } from "./siteAuditCli.js";` at the top.

- [ ] **Step 2: Call it from `buildSiteAuditPayload` in `src/routes/seo.ts`**, right after `recordSiteAuditRun();`:

```ts
recordSiteAuditRun();
recordLastAuditIssues(report.issues);
```

Add `recordLastAuditIssues` to the existing import from `../seo/siteAuditState.js`.

- [ ] **Step 3: Update the `/api/seo/gsc/fix-list` route** in `src/routes/gscSiteAudit.ts` to use real issues and real per-issue URL overlap instead of the empty-array placeholder from Task 7:

```ts
import { getLastAuditIssues } from "../seo/siteAuditState.js";

// replace the fix-list handler's body from "const knownUrls = ..." onward with:
const knownUrls = await getSiteAuditAllPages(ctx.client.website ?? "");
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
    const pages = await getSiteAuditIssuePages(ctx.client.website ?? "", issue.id);
    const overlaps = pages.some((p) => excludedUrls.has(p));
    return { issue, overlaps };
  }),
);
const contentGaps = typeof req.query.contentGaps === "string" ? req.query.contentGaps.split(",").filter(Boolean) : [];
const striking = getStrikingDistance(perf.queries, contentGaps);
res.json({
  ok: true,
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
      { indexed: 0, excluded: 0, total: 0, exclusionReasons: [], runState: coverage.runState },
      [],
      0,
    ),
  ),
});
```

- [ ] **Step 4: Verify manually.** Run a real "Run Site Audit" first (populates `lastAuditIssues`), then call `curl -k https://localhost:3000/api/seo/gsc/fix-list`. Confirm the returned `fixList` includes real issue titles from that crawl, ranked, and that an issue whose pages genuinely overlap a cached excluded URL (set one up by hand in `data/clients.json` if none occur naturally) ranks above one that doesn't.
- [ ] **Step 5: Commit**

```bash
git add src/seo/siteAuditState.ts src/routes/seo.ts src/routes/gscSiteAudit.ts
git commit -m "Wire real per-issue index-exclusion overlap into the fix list

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 9: Frontend — KPI row, Technical Health filters, Site Speed Field tab

**Files:**
- Modify: `public/seo.js`
- Modify: `public/dashboard.css`
- Modify: `public/index.html` (if the Site Audit tab markup lives there — confirm during implementation; add new DOM containers alongside the existing `auditEls` targets)

**Interfaces:**
- Produces: `seoAuditRenderHealthRing(score)`, `seoAuditRenderIndexedPagesCard(coverage)`, `seoAuditApplyIssueFilter(filter)`, `seoAuditRenderCwvField(data)` — internal to `seo.js`, no other module depends on these names.

- [ ] **Step 1: Replace the `FACE_SVG` health indicator with a progress ring.** In `public/seo.js`, add next to `FACE_SVG`:

```js
function healthRingSvg(score) {
  const band = healthScoreBand(score);
  const color = band === "good" ? "var(--color-green)" : band === "moderate" ? "var(--color-gold)" : "var(--color-terracotta)";
  const label = band === "good" ? "Excellent" : band === "moderate" ? "Good" : "Needs work";
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  return {
    label,
    svg: `<svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="var(--color-border)" stroke-width="5"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 32 32)"/></svg>`,
  };
}
```

In `seoAuditRenderResults` (find the existing `auditEls.healthFace.innerHTML = FACE_SVG[band];` line and the score-writing line near it), replace with:

```js
const ring = healthRingSvg(payload.healthScore ?? 0);
auditEls.healthFace.innerHTML = ring.svg;
auditEls.healthStatusLabel.textContent = ring.label; // new element, add next to the score number in the KPI card markup
```

Add `#seo-audit-health-status-label` to the KPI card's HTML (wherever the health score card markup lives — same file/section as the existing `healthFace`/score elements) and wire it into `auditEls` the same way the other elements are looked up by `document.getElementById`.

- [ ] **Step 2: Add the Indexed Pages KPI card.** Add a 4th card matching the existing 3-card markup pattern (Health Score, Traffic Value, Errors) with `id="seo-audit-kpi-indexed"`, containing a value span and a note span. Add:

```js
async function loadSeoAuditIndexCoverage() {
  const payload = await seoFetchJson("/api/seo/gsc/index-coverage");
  if (!payload.ok) {
    auditEls.indexedValue.textContent = "—";
    auditEls.indexedNote.textContent = payload.reason === "not_connected" ? "Connect Search Console to see this" : "Not available";
    return payload;
  }
  auditEls.indexedValue.textContent = `${payload.indexed} / ${payload.total}`;
  if (payload.runState.running) {
    auditEls.indexedNote.textContent = `Inspecting… ${payload.runState.checked}/${payload.runState.total} checked`;
  } else if (payload.runState.throttled) {
    auditEls.indexedNote.textContent = `Paused — Google's inspection limit reached, ${payload.runState.checked}/${payload.runState.total} checked, resumes after quota resets`;
  } else {
    auditEls.indexedNote.textContent = `${payload.excluded} excluded by Google — see below`;
  }
  return payload;
}
```

Call `loadSeoAuditIndexCoverage()` from `seoAuditRenderResults` alongside the existing `loadSeoAuditVitals()`/`loadSeoAuditCompetitors()` calls, and also trigger `POST /api/seo/gsc/index-coverage/refresh` right after `seoAuditRunClick` starts a new crawl (per the spec: "Run Site Audit" triggers both). While `runState.running` is true, poll `loadSeoAuditIndexCoverage()` every 8s (reuse the same interval constant as `seoAuditPollStatus`) until it reports `running: false`.

- [ ] **Step 3: Add issue filter chips.** Add three buttons (`All`/`Errors`/`Warnings`) above the issues list with `data-filter` attributes. Add:

```js
let auditIssueFilter = "all";
function seoAuditApplyIssueFilter(filter) {
  auditIssueFilter = filter;
  const visible = auditState.issues.filter((i) => filter === "all" || (filter === "errors" && i.severity === "error") || (filter === "warnings" && i.severity === "warning"));
  seoAuditRenderIssueRows(visible); // existing row-rendering function — confirm its exact name during implementation by finding where auditState.issues currently gets rendered into DOM rows, and call it here instead of duplicating row-building logic
}
```

Wire each chip's click handler to call `seoAuditApplyIssueFilter("all"|"errors"|"warnings")`.

- [ ] **Step 4: Add the Site Speed Field/Lab toggle.** Add two buttons (`Lab (PageSpeed)` / `Field (Search Console)`) above the existing pagespeed grid, plus a sibling container for the field view (hidden by default). Add:

```js
function stackedBarRow(label, buckets) {
  if (!buckets) return `<div class="seo-audit-vitals-row"><span class="seo-audit-vitals-label">${label}</span><span class="seo-audit-vitals-value">Not enough data yet</span></div>`;
  const total = buckets.good + buckets.needsImprovement + buckets.poor || 1;
  const pct = (n) => `${((n / total) * 100).toFixed(0)}%`;
  return `
    <div class="seo-audit-vitals-row">
      <span class="seo-audit-vitals-label">${label}</span>
      <div class="seo-cwv-bar">
        <div class="seo-cwv-bar-seg is-good" style="width:${pct(buckets.good)}"></div>
        <div class="seo-cwv-bar-seg is-moderate" style="width:${pct(buckets.needsImprovement)}"></div>
        <div class="seo-cwv-bar-seg is-poor" style="width:${pct(buckets.poor)}"></div>
      </div>
      <span class="seo-audit-vitals-value">${pct(buckets.good)} good</span>
    </div>`;
}

async function loadSeoAuditFieldVitals() {
  const payload = await seoFetchJson("/api/seo/gsc/vitals-field");
  const container = auditEls.fieldVitalsBody; // new element
  if (!payload.ok || !payload.data) {
    container.innerHTML = `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see real-user data here." : "No Chrome-user data available yet for this site — this is common for smaller sites without enough traffic history."}</p>`;
    return;
  }
  container.innerHTML = `
    <h4>Desktop</h4>
    ${stackedBarRow("LCP", payload.data.desktop?.lcp)}
    ${stackedBarRow("CLS", payload.data.desktop?.cls)}
    ${stackedBarRow("INP", payload.data.desktop?.inp)}
    <h4>Mobile</h4>
    ${stackedBarRow("LCP", payload.data.mobile?.lcp)}
    ${stackedBarRow("CLS", payload.data.mobile?.cls)}
    ${stackedBarRow("INP", payload.data.mobile?.inp)}`;
}
```

Wire the Lab/Field toggle buttons to show/hide the two containers and call `loadSeoAuditFieldVitals()` once, lazily, the first time Field is selected.

- [ ] **Step 5: Add CSS for the new elements** to `public/dashboard.css`, next to the existing `.seo-audit-vitals-*` rules:

```css
.seo-cwv-bar { display: flex; height: 8px; border-radius: 4px; overflow: hidden; background: var(--color-border); flex: 1; margin: 0 12px; }
.seo-cwv-bar-seg.is-good { background: var(--color-green); }
.seo-cwv-bar-seg.is-moderate { background: var(--color-gold); }
.seo-cwv-bar-seg.is-poor { background: var(--color-terracotta); }
.seo-audit-empty-note { color: var(--color-text-tertiary); font-size: 0.9em; }
```

(Confirm the actual CSS custom-property names for green/gold/terracotta already defined in `dashboard.css` during implementation and use those exact names rather than inventing new ones.)

- [ ] **Step 6: Verify in browser.** `preview_start` the dev server, open the SEO page, Site Audit tab. Click "Run Site Audit" (or rely on a cached completed run) and confirm: the health score renders as a ring with correct color/label for a real score, the Indexed Pages card shows a value (or connect-prompt/in-progress text if not connected/still inspecting), the All/Errors/Warnings chips filter the issue list, and the Lab/Field toggle switches between the existing PageSpeed grid and the new stacked-bar view (showing the empty state, since no `CRUX_API_KEY` exists yet).
- [ ] **Step 7: Commit**

```bash
git add public/seo.js public/dashboard.css public/index.html
git commit -m "Redesign Site Audit KPI row, issue filters, and add Field CWV view

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 10: Frontend — Search Performance section

**Files:**
- Modify: `public/seo.js`
- Modify: `public/dashboard.css`
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `GET /api/seo/gsc/search-performance?range=` (Task 7).
- Produces: `loadSeoAuditSearchPerformance(range)` internal to `seo.js`.

- [ ] **Step 1: Add the section markup** to `public/index.html`'s Site Audit tab: a card with 7d/28d/90d toggle buttons, a 4-KPI row (Clicks/Impressions/Avg CTR/Avg Position, each with a delta line), an SVG line-chart container, a sortable Top Queries table, and a Striking Distance list — placed after the Site Speed section, matching the mockup order.

- [ ] **Step 2: Add the render logic to `public/seo.js`**

```js
function deltaLabel(value, invert = false) {
  const good = invert ? value < 0 : value > 0;
  const sign = value > 0 ? "+" : "";
  return `<span class="${good ? "is-good" : value === 0 ? "is-neutral" : "is-poor"}">${sign}${value.toFixed(1)}</span>`;
}

function trendPolyline(points, key, width, height) {
  if (points.length === 0) return "";
  const max = Math.max(...points.map((p) => p[key]), 1);
  const step = width / Math.max(points.length - 1, 1);
  return points.map((p, i) => `${(i * step).toFixed(1)},${(height - (p[key] / max) * height).toFixed(1)}`).join(" ");
}

async function loadSeoAuditSearchPerformance(range) {
  const payload = await seoFetchJson(`/api/seo/gsc/search-performance?range=${range}`);
  const el = auditEls.searchPerf; // new container, holds all sub-elements below via querySelector
  if (!payload.ok) {
    el.querySelector(".seo-audit-empty-note")?.remove();
    el.insertAdjacentHTML("beforeend", `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see real search performance here." : "Search performance data isn't available yet."}</p>`);
    return null;
  }
  el.querySelector('[data-field="clicks"]').textContent = payload.totals.clicks.toLocaleString();
  el.querySelector('[data-field="clicks-delta"]').innerHTML = deltaLabel(payload.deltas.clicks);
  el.querySelector('[data-field="impressions"]').textContent = payload.totals.impressions.toLocaleString();
  el.querySelector('[data-field="impressions-delta"]').innerHTML = deltaLabel(payload.deltas.impressions);
  el.querySelector('[data-field="ctr"]').textContent = `${(payload.totals.ctr * 100).toFixed(1)}%`;
  el.querySelector('[data-field="ctr-delta"]').innerHTML = deltaLabel(payload.deltas.ctr);
  el.querySelector('[data-field="position"]').textContent = payload.totals.position.toFixed(1);
  // Avg Position: a NEGATIVE delta means position improved (moved toward #1)
  // — invert=true is what makes deltaLabel render that as good/green.
  el.querySelector('[data-field="position-delta"]').innerHTML = deltaLabel(payload.deltas.position, true);

  const width = 700, height = 160;
  el.querySelector(".seo-perf-chart-impr").setAttribute("points", trendPolyline(payload.trend, "impressions", width, height));
  el.querySelector(".seo-perf-chart-clicks").setAttribute("points", trendPolyline(payload.trend, "clicks", width, height));

  renderSeoAuditTopQueries(payload.queries);
  renderSeoAuditStrikingDistance(payload.queries);
  return payload;
}

let queriesSortField = "clicks";
function renderSeoAuditTopQueries(queries) {
  const sorted = [...queries].sort((a, b) => (queriesSortField === "position" ? a.position - b.position : b[queriesSortField] - a[queriesSortField]));
  auditEls.topQueriesBody.innerHTML = sorted
    .slice(0, 50)
    .map((q) => `<tr><td>${q.query}</td><td>${q.clicks}</td><td>${q.impressions.toLocaleString()}</td><td>${(q.ctr * 100).toFixed(1)}%</td><td>${q.position.toFixed(1)}</td></tr>`)
    .join("");
}

let lastContentGaps = []; // populated by loadSeoAuditCompetitors' existing gap results, read here for matching
function renderSeoAuditStrikingDistance(queryRows) {
  // Striking-distance filtering/matching happens server-side per the spec
  // (getStrikingDistance in gscSiteAudit.ts) — this just re-requests the
  // already-loaded query rows through that same endpoint's logic via the
  // fix-list call's contentGaps param, OR, simpler for this render path,
  // calls a dedicated small client-side filter mirroring the same position/
  // CTR bands purely for display (no fuzzy-match duplicated client-side —
  // matchedGap comes from the fix-list response instead, rendered once that
  // loads). For this task, render position/CTR/impressions only; matchedGap
  // links are added when Task 11 wires the Fix List response in.
  const striking = queryRows.filter((q) => q.position >= 4 && q.position <= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 10);
  auditEls.strikingDistanceBody.innerHTML = striking
    .map((q) => `<div class="seo-striking-row"><strong>${q.query}</strong><span>pos ${q.position.toFixed(1)}</span><span>${q.impressions.toLocaleString()} impr.</span><span>${(q.ctr * 100).toFixed(1)}% CTR</span></div>`)
    .join("");
}
```

Wire the 7d/28d/90d buttons to call `loadSeoAuditSearchPerformance(range)` and re-render; call it once with `"28d"` from `seoAuditRenderResults`. Wire the Top Queries column headers to set `queriesSortField` and re-call `renderSeoAuditTopQueries` on the last-loaded `queries` array (cache it in a module-level variable when `loadSeoAuditSearchPerformance` runs).

- [ ] **Step 3: Add CSS** for `.seo-perf-chart-*` (an `<svg>` with two `<polyline>` elements, blue for impressions/gold for clicks, matching the mockup) and `.seo-striking-row`, `.is-good`/`.is-poor`/`.is-neutral` delta text colors, reusing existing color variables.

- [ ] **Step 4: Verify in browser.** With a GSC-connected client, confirm the KPI row populates with real numbers, the 7d/28d/90d toggle re-fetches and updates, the trend lines render, the Top Queries table sorts by each column, and Avg Position's delta renders green when the position number decreased.

- [ ] **Step 5: Commit**

```bash
git add public/seo.js public/dashboard.css public/index.html
git commit -m "Add Search Performance section powered by GSC Search Analytics

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Task 11: Frontend — Index Coverage, Fix List, Competitive Standing restyle

**Files:**
- Modify: `public/seo.js`
- Modify: `public/dashboard.css`
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `GET /api/seo/gsc/index-coverage`, `GET /api/seo/gsc/fix-list?contentGaps=` (Task 7/8).

- [ ] **Step 1: Add the Index Coverage section markup** (donut placeholder div + exclusion-reason list container + in-progress row) to `public/index.html`, after Search Performance.

- [ ] **Step 2: Render the donut + exclusion reasons in `seo.js`**

```js
function donutSvg(indexed, total) {
  const pct = total > 0 ? indexed / total : 0;
  const r = 42, circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - pct);
  return `<svg viewBox="0 0 100 100" width="100" height="100"><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--color-border)" stroke-width="10"/><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--color-blue)" stroke-width="10" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 50 50)"/></svg>`;
}

function renderIndexCoverageSection(payload) {
  const el = auditEls.indexCoverage;
  if (!payload.ok) {
    el.innerHTML = `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see index coverage." : "Not available yet."}</p>`;
    return;
  }
  const progressLine = payload.runState.running
    ? `<p class="seo-audit-progress-note">Inspecting… ${payload.runState.checked}/${payload.runState.total} checked</p>`
    : payload.runState.throttled
      ? `<p class="seo-audit-progress-note is-paused">Paused — Google's inspection limit reached, ${payload.runState.checked}/${payload.runState.total} checked, resumes after quota resets</p>`
      : "";
  el.innerHTML = `
    <div class="seo-index-donut">${donutSvg(payload.indexed, payload.total)}<div><strong>${payload.indexed}</strong> Indexed <strong>${payload.excluded}</strong> Excluded</div></div>
    ${progressLine}
    <div class="seo-index-reasons">
      ${payload.exclusionReasons.map((r) => `<div class="seo-audit-vitals-row"><span>${r.reason}</span><span>${r.count} page${r.count === 1 ? "" : "s"}</span></div>`).join("")}
    </div>`;
}

async function loadSeoAuditIndexCoverageSection() {
  const payload = await seoFetchJson("/api/seo/gsc/index-coverage");
  renderIndexCoverageSection(payload);
  if (payload.ok && payload.runState.running) {
    setTimeout(loadSeoAuditIndexCoverageSection, 8000);
  }
}
```

Call `loadSeoAuditIndexCoverageSection()` from `seoAuditRenderResults`, replacing the simpler `loadSeoAuditIndexCoverage()` KPI-only call from Task 9 Step 2 (or keep both if the KPI card and this section render from the same payload shape — reuse one fetch, update both, to avoid double-fetching: refactor Task 9's `loadSeoAuditIndexCoverage` to also call `renderIndexCoverageSection` with the same payload rather than fetching twice).

- [ ] **Step 3: Add the Fix List section**

```js
async function loadSeoAuditFixList() {
  const gapKeywords = Object.values(auditState.gapResults).flatMap((g) => g.contentGaps ?? []).map((g) => g.topic ?? g); // shape depends on the existing gap-results structure — confirm exact field name against loadSeoAuditCompetitors' render code during implementation
  const payload = await seoFetchJson(`/api/seo/gsc/fix-list?contentGaps=${encodeURIComponent(gapKeywords.join(","))}`);
  if (!payload.ok) {
    auditEls.fixListBody.innerHTML = `<p class="seo-audit-empty-note">Fix list needs Search Console connected to compute.</p>`;
    return;
  }
  auditEls.fixListBody.innerHTML = payload.fixList
    .map(
      (r) => `<div class="seo-fix-row">
        <span class="seo-fix-rank">${r.rank}</span>
        <div class="seo-fix-body">
          <strong>${r.title}</strong>
          <div class="seo-fix-tags">${r.sourceTags.map((t) => `<span class="dash-badge dash-badge-accent">${t}</span>`).join("")}</div>
          <p>${r.reason}</p>
        </div>
        <div class="seo-fix-labels"><span>${r.impact} impact</span><span>${r.effort} effort</span></div>
      </div>`,
    )
    .join("");
}
```

Call `loadSeoAuditFixList()` last in `seoAuditRenderResults`, after competitors/gap results have loaded (it depends on `auditState.gapResults`).

- [ ] **Step 4: Restyle Competitive Standing.** In the existing peers-table render function, add a small horizontal bar next to each DA number:

```js
function daBar(da) {
  return `<div class="seo-da-bar"><div class="seo-da-bar-fill" style="width:${Math.min(100, da)}%"></div></div>`;
}
```

Insert `daBar(row.domain_authority)` next to the existing DA number cell. In the strengths/weaknesses render, prefix each `<li>` with a check or x icon (`✓`/`✗` as styled `<span>` elements, not raw emoji — small inline SVG checkmark/x, consistent with the "no emoji" rule) instead of plain text bullets.

- [ ] **Step 5: Add CSS** for `.seo-index-donut`, `.seo-index-reasons`, `.seo-audit-progress-note` (`.is-paused` variant in terracotta), `.seo-fix-row`/`.seo-fix-rank`/`.seo-fix-tags`/`.seo-fix-labels`, `.seo-da-bar`/`.seo-da-bar-fill` — 8-10px radius sub-elements per the design system, flat-bordered, no gradients.

- [ ] **Step 6: Verify in browser.** Confirm Index Coverage renders the donut and reason list (or connect-prompt), the progress note appears correctly during/after a refresh, the Fix List renders ranked rows with tags and labels, and Competitive Standing shows DA bars and check/x icons. Compare against the provided mockup screenshots for visual fidelity.

- [ ] **Step 7: Commit**

```bash
git add public/seo.js public/dashboard.css public/index.html
git commit -m "Add Index Coverage and Fix List sections, restyle Competitive Standing

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>"
```

---

## Post-plan manual step (not a task — documented for the user)

Once all tasks land, create the `CRUX_API_KEY` per the spec's "CrUX API key setup" section (Google Cloud Console → enable Chrome UX Report API → create + restrict an API key → add to `.env`/`.env.example`). Until then, the Field CWV tab correctly shows its empty state — nothing above depends on this key existing.
