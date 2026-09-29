# Site Audit redesign + Google Search Console integration

Status: approved for planning
Date: 2026-09-29

## Purpose

Redesign the SEO → Site Audit tab to match the app's established dark
design system (already used elsewhere: `#12151A` bg, `#1A1F27` cards,
`#262D38` borders, Fraunces/Space Grotesk/IBM Plex Mono, gold/blue/
terracotta/green accents), and use the Google Search Console (GSC)
connection — currently wired for OAuth only, with no feature built on
top of it — to add real, validated data the Ubersuggest-only version
can't provide: real click/impression/position numbers, real index
status, and real-Chrome-user Core Web Vitals field data.

Every number shown must trace to a real Ubersuggest or GSC call. Where
data isn't available (no CrUX history for a small site, GSC not
connected, Ubersuggest returns no traffic estimate), the UI shows an
honest empty/placeholder state — the same pattern already used for
Traffic Value's "—" — never a fabricated number.

## Non-goals

- Article Generator tab (unrelated, not touched).
- Kit/Mailchimp platform-adapter work (separate, in-flight, unrelated).
- Automated tests beyond what's specified in Testing below — the app
  has no existing test suite, so this doesn't introduce a framework for
  one feature; verification is manual via the dev server.

## Architecture

Three new/changed backend surfaces, layered the same way the existing
Ubersuggest integration is:

1. **`src/gsc/cruxApiClient.ts`** (new) — thin fetch wrapper for the
   Chrome UX Report API, mirroring `gscApiClient.ts`'s style: one
   function, `queryCrux(origin: string): Promise<CruxReport | null>`,
   returns `null` (not zeros/throws) when CrUX has no data bucket for
   that origin. Needs its own API key (`CRUX_API_KEY` env var) — see
   "CrUX API key setup" below, done after the code lands.

2. **`src/gsc/gscSiteAudit.ts`** (new) — all GSC-backed data shaping
   for the Site Audit tab. Keeps `gscApiClient.ts` a pure fetch
   primitive layer and keeps GSC concerns out of `routes/seo.ts`,
   mirroring how `siteAuditCli.ts` sits between Ubersuggest's raw MCP
   calls and the route layer. Exports:

   - `getSearchPerformance(accessToken, siteUrl, range)` — calls
     `queryGscSearchAnalytics` twice (current window + immediately
     prior window of equal length) with `dimensions: ['date']` for the
     trend and `dimensions: ['query']` for the table; computes
     period-over-period deltas. Avg Position's delta color is inverted
     downstream (lower = better) — this function just returns the raw
     signed delta, the sign-to-color mapping is a render concern.
   - `getStrikingDistance(queryRows, contentGaps)` — pure function
     (no I/O): filters `queryRows` to `4 <= position <= 20` and CTR
     below a typical-for-that-position-band threshold (simple lookup
     table, e.g. position 4-6 expects >15% CTR, 7-10 >8%, 11-20 >3% —
     tune later), sorted by impressions descending. For each row,
     fuzzy-matches its query text against the Competitor Audit's
     existing content-gap keyword list (already computed elsewhere in
     `seo.ts`) and attaches `matchedGap?: string` when found.
   - `getCruxFieldData(origin)` — calls `queryCrux`, reshapes into
     `{desktop: {lcp, cls, inp}, mobile: {lcp, cls, inp}} | null`,
     each metric as `{good: pct, needsImprovement: pct, poor: pct}`.
   - `getIndexCoverage(client, knownUrls)` — see "Index coverage &
     throttling" below, the most involved piece.
   - `computeFixList(issues, indexCoverage, strikingDistance,
     competitorGaps)` — pure function. Weighted-score sort:
     technical issues whose affected URLs overlap a GSC exclusion
     reason score highest (compounding: blocks both crawlers and
     rankings), then matched striking-distance queries (real demand +
     existing content gap), then high-impact/high-effort technical
     fixes (e.g. mobile speed), then remaining technical cleanup by
     impact. Ships as a first-pass heuristic — flagged with a comment
     in the code that the weights are a starting point, not tuned.

3. **Routes** — new file `src/routes/gscSiteAudit.ts`, mounted the
   same way `routes/seo.ts` is, so `routes/seo.ts` isn't further
   bloated:
   - `GET /api/seo/gsc/search-performance?clientId=&range=7d|28d|90d`
   - `GET /api/seo/gsc/vitals-field?clientId=`
   - `GET /api/seo/gsc/index-coverage?clientId=` (returns cached state
     immediately; see throttling below for how a re-inspection is
     triggered)
   - `POST /api/seo/gsc/index-coverage/refresh?clientId=` (kicks off
     inspecting stale/missing URLs; same "start, then poll status"
     shape as `POST /api/seo/site-audit` + `GET .../status`)

   Each route resolves `matchedSite` + a valid access token via the
   existing `getValidGscAccessTokenById` path. If the client has no
   `gscConnection.matchedSite`, every route returns
   `{ok: false, reason: 'not_connected'}` uniformly, so the frontend
   renders one shared "Connect Search Console" prompt component instead
   of per-section empty states.

4. **`src/clients/types.ts` / `clientStore.ts`** — add one new
   persisted field to `Client`: `gscIndexInspectionCache?: {
   inspectedAt: Record<url, isoTimestamp>, results: Record<url,
   {verdict: 'indexed'|'excluded', reason?: string}> }`. New
   `updateGscIndexInspectionCache(clientId, cache)` function, following
   the exact pattern `saveGscConnection`/`updateGscTokens` already
   establish (read-modify-write the whole `clients.json`).

## Index coverage & throttling (the tricky part)

There is no bulk "index coverage" API — only the URL Inspection API,
one URL per call, rate-limited (~2000/day, ~600/min per property).
For a ~150-page site, a full inspection pass takes real wall-clock
time and can't reliably finish inside a single request/response cycle.

Design, mirroring the existing crawl "start, then poll" pattern users
already see for `POST /api/seo/site-audit`:

- `gscIndexInspectionCache` entries have a 48h TTL. `getIndexCoverage`
  always returns immediately from cache (partial or full, however
  fresh it is), plus a summary: `{indexed, excluded, total, staleCount,
  lastRefreshStartedAt, lastRefreshCompletedAt}`.
- `POST .../index-coverage/refresh` starts (or resumes) a background
  inspection loop over stale/missing URLs, persisting each URL's
  result to `clientStore` as it completes (not batched at the end) —
  so a page reload or a second `GET` mid-run sees live partial
  progress, not just the last fully-completed run.
- The loop respects the per-minute rate limit (simple delay between
  calls) and stops early if Google returns a quota-exhausted error,
  persisting whatever it completed and setting
  `{throttled: true, remaining: N}` in the in-memory run-state (same
  session-lifetime pattern as `siteAuditState.ts`'s `lastRunAt` — lost
  on dev-server restart, which is fine, a restart just means the next
  `GET` shows cache-only until `refresh` is called again).
- Frontend behavior for this state (this is the part called out
  explicitly to get right): while a refresh is in-flight or was
  throttled mid-run, the Index Coverage section shows the KPI numbers
  it has (from whatever's cached) with a visible "Inspecting… 84/158
  checked" (or "Paused — Google's inspection limit reached, N/158
  checked, resumes after quota resets") progress row instead of
  silently presenting a stale total as if it were complete. This reuses
  the same progress-bar treatment `seoAuditPollStatus()` already
  renders for the Ubersuggest crawl, polling `GET
  .../index-coverage` every ~8s while a refresh is active.
- "Run Site Audit" (the existing button) triggers
  `index-coverage/refresh` alongside the existing Ubersuggest crawl
  start, rather than requiring a separate user action.

## Frontend

All new sections extend `public/seo.js`'s existing Site Audit render
path in place (KPI row → issues list → pagespeed/vitals → competitors
→ new sections), reusing `.seo-card` and `.dash-badge` (+ variants)
from `dashboard.css` rather than inventing new card chrome. New visual
primitives needed (none exist yet): a small SVG circular progress ring
(Health Score), stacked horizontal percentage bars (CWV field data,
Good/Needs Improvement/Poor), and a donut (Index Coverage indexed vs.
excluded) — all built as plain inline SVG, no charting library, sized
like the existing `.seo-audit-vitals-*` treatment.

Section-by-section frontend behavior:

1. **KPI row**: Health Score ring replaces the emoji-face SVG
   (`FACE_SVG`) with a stroke-dasharray ring colored green (≥90) /
   gold (70-89) / terracotta (<70) + status word. New 4th "Indexed
   Pages" card reads from the Index Coverage summary (including its
   in-progress state per above).
2. **Technical Health**: add All/Errors/Warnings filter chips
   (client-side filter over the existing `auditState.issues` array —
   no new endpoint). Existing expand-to-explain behavior unchanged.
   When an issue's affected-URL list (already fetched via
   `/api/seo/site-audit/issue-explain`'s underlying
   `getSiteAuditIssuePages`) overlaps the Index Coverage exclusion
   list for the same URLs, render a small cross-reference line —
   computed client-side once both datasets are loaded, since both are
   already in the page's state by the time either section renders.
3. **Site Speed**: Lab tab unchanged. New Field tab calls
   `/api/seo/gsc/vitals-field`; renders the stacked-bar treatment, or
   the shared empty state when CrUX returns `null` for that origin.
4. **Search Performance** (new): 7d/28d/90d toggle re-fetches
   `/api/seo/gsc/search-performance`; KPI row with deltas (Avg
   Position's delta rendered green when negative — the one inverted
   case); trend chart (reuse whatever line-chart approach
   Search Performance's mockup implies — plain SVG polyline, no new
   dependency); sortable Top Queries table; Striking Distance panel
   showing `matchedGap` links where present.
5. **Index Coverage** (new): donut + exclusion-reason list +
   in-progress row as specified above; cross-reference links back to
   Technical Health issues sharing the same URLs.
6. **Competitive Standing / Competitor Audit**: restyle only — DA bar
   next to the number, check/x icon prefixes on strengths/weaknesses.
   No data or logic changes.
7. **Prioritized Fix List** (new): renders `computeFixList`'s output
   directly — rank, title, source tags, one-line reason, impact/effort
   labels. No client-side computation.

## Error handling

Every new section follows the existing `{ok, degraded}` /
honest-empty-state convention (`buildSiteAuditPayload`, Traffic
Value's "—"). Three distinct states get distinct UI, never collapsed
into one generic error box: not connected to GSC (shared connect-
prompt), GSC connected but no data yet for this metric (e.g. CrUX has
no history — a real, common state for smaller client sites, not an
error), and a transient fetch failure (retry affordance). Index
Coverage's throttled-mid-run state (above) is its own explicit state,
not an error.

## Testing

No test framework exists in this codebase (`**/*.test.ts` /
`**/*.spec.ts` glob under the app's own source returns nothing — only
matches inside `node_modules`). Per YAGNI, this doesn't introduce one
for a single feature. Verification is manual, via `preview_start`
against the dev server: exercising the golden path (client with GSC
connected and data available) and the edge states (no GSC connection,
no CrUX data, mid-throttle index coverage, quota-exhausted Ubersuggest)
by driving the actual UI and confirming rendered output, plus a visual
diff against the provided mockup screenshots for the restyled
sections.

## CrUX API key setup (manual, done by the user after the code lands)

Documented the same way CLAUDE.md documents the mkcert steps, since
it's a one-time credential-creation step an agent shouldn't do
unattended:

1. In Google Cloud Console (reuse the same project as the GSC OAuth
   client, or a new one), enable the "Chrome UX Report API".
2. Create an API key, restrict it to that API.
3. Add `CRUX_API_KEY=...` to `.env` (and a placeholder line in
   `.env.example`).
4. `cruxApiClient.ts` reads `process.env.CRUX_API_KEY` and throws a
   clear startup-time error if missing, same fail-fast style as other
   required env vars in this app.

Until this key exists, `getCruxFieldData` returns `null` (same as "no
CrUX history for this origin") — the Field tab shows the honest empty
state, not a hard error, so the rest of the feature is usable before
the key is created.
