# GA4 integration — design

## Goal
Show post-click results (sessions, engagement, key events) for each newsletter next to the platform's own opens/clicks, per client, using each client's GA4 property. Connection lives in the client profile like every other platform.

## Decisions already made (from the requirements)
- Per-client connection with its own `ga4Connection` + tokens, separate connect button; GSC untouched. Property picker. `ga4` added to the existing `POST /api/clients/:id/disconnect` handler map.
- Reuses `GSC_OAUTH_CLIENT_ID` / `GSC_OAUTH_CLIENT_SECRET`; redirect URI `https://localhost:3000/api/ga4/callback`; scope `analytics.readonly` (+ `userinfo.email`, `openid`). Google Cloud side is done (Data API + Admin API enabled).
- App is in Google "Testing" mode → refresh tokens expire ~7 days → explicit expired/reconnect UX everywhere GA4 data appears. No silent zeros or blanks.
- Custom UTM tags from our tool were requested; findings show the platforms already embed the send id in `utm_campaign`, so I recommend not adding tags to link HTML (see UTM findings). **Nothing about publish behavior changes until you approve.**
- Before writing any campaign-matching logic, list real `utm_campaign` values from a connected client's GA4.

## Existing code this builds on
- `src/gsc/gscOAuth.ts`, `oauthConfig.ts`, `src/routes/gscOAuth.ts`: authorize URL (state = client id, `access_type=offline`, `prompt=consent`), code exchange, silent refresh via `getValidGscAccessToken`. GA4 is the same flow with a different scope and redirect.
- `saveGscConnection` / `disconnectGsc` / `toPublicClient` in `src/clients/clientStore.ts`; `GscConnection` in `types.ts`; the GSC tile + redirect-param handling in `public/profile.js`.
- `PlatformAdapter` (`src/platform/`) gives normalized sends (`id, subject, sendAt`) for both Kit and Mailchimp; Dashboard reads them via `fetchDashboardSends` (`src/routes/dashboard.ts`).
- Publish path: `src/routes/publish.ts` → `createDraftForActiveClient` → adapter `createDraft`. Variants publish several drafts per compose, each with its own `campaignTitle`.

## Components
1. **Shared Google OAuth helper.** Extract the parameterized parts of `gscOAuth.ts` (authorize URL, exchange, refresh, token shape) so GSC and GA4 are thin configs (scope list, redirect URI, which client field holds the tokens). GSC behavior unchanged; no duplicated OAuth code.
2. **`src/ga4/`** — `oauthConfig.ts` (callback path, scopes), `ga4ApiClient.ts` (Admin API: `accountSummaries` → properties, data streams for site match; Data API `runReport`), `ga4Data.ts` (shaping + campaign join).
3. **`src/routes/ga4OAuth.ts`** — `GET /api/ga4/authorize?clientId=`, `GET /api/ga4/callback`, `POST /api/clients/:id/ga4/property` (choose property). Same try/catch-around-`requireEnv` pattern as the GSC route.
4. **Client store/types** — `Ga4Connection`, `Ga4Tokens` (stripped from `PublicClient`), `saveGa4Connection`, `updateGa4Tokens`, `selectGa4Property`, `disconnectGa4`, `markGa4Expired`.
5. **Profile UI** — GA4 tile: connected account, property dropdown, status, Connect/Reconnect/Disconnect.
6. **Dashboard strip** — see below.

## Data model
```
ga4Connection: {
  status: "not_connected" | "connected" | "expired",
  accountEmail?,
  properties?: { id, name, accountName, siteUri? }[],   // all the Google login can see (reference only)
  selectedPropertyId?                                     // the only thing data reads use
}
```
Same leak guard as GSC: one agency login sees every client's properties, so nothing reads the raw `properties` list. At connect time, auto-select a property whose web data stream URI matches the client's `website` (via `matchGscSite`-style host normalization); otherwise leave unselected and require the picker.

## Expired connections
- Refresh failure with Google `invalid_grant` (or a 401 that survives one refresh) → persist `status: "expired"` and throw a typed `ConnectionExpiredError`.
- API routes return `{ ok:false, code:"connection_expired", platform:"ga4" }` (HTTP 401), never an empty payload.
- One shared frontend helper renders "GA4 connection expired, please reconnect" + Reconnect button (which hits `/api/ga4/authorize`). Used by the profile tile and the Dashboard strip.
- Retrofit GSC with the same typed error and helper (same Testing-mode limit). Small follow-up inside this project, done after GA4 works.
- Other "no data" states are distinct, not zeros: not connected; connected but no property selected; property selected but campaign not found for this send; GA4 processing lag (data for a send under ~48h old is labeled "still processing").

## Data pulled (Data API `runReport`)
Metrics: `sessions`, `engagedSessions`, `engagementRate`, `keyEvents`.
- **By campaign:** dimensions `sessionCampaignName`, `sessionSource`, `sessionMedium`; date range = selected window; filter `sessionMedium = email` for the Dashboard join, unfiltered for the discovery listing.
- **By landing page:** dimension `landingPage`, top 50 by sessions. (Phase 2 consumer: article picker / Site Audit.)
Session-scoped dimensions are used on purpose (not first-user), so a returning visitor's email visit is attributed to the email campaign. Results cached in memory per client+range (15 min) to stay far below Data API quotas.

## Campaign discovery (required first, before any join code)
Temporary dev route `GET /api/ga4/campaigns?clientId=&days=90` returns raw `sessionCampaignName / source / medium / sessions` rows for a connected client. We run it for Thrive and Troncoso and **you review the real values**. The join rule is written from that output. This route stays as a small diagnostics endpoint (it is also the fallback for showing unmatched campaigns).

## UTM tagging — findings (from your GA4 reports and the Mailchimp settings screen)
Both platforms already tag every send, and **both embed the platform's own send id in `utm_campaign`**, so an exact join needs no tagging from us:

| Client / platform | Real `utm_campaign` values seen | Join key |
|---|---|---|
| Troncoso / Mailchimp (Google Analytics link tracking is on) | `c2b35e1cf2-EMAIL_CAMPAIGN_26_08_2026`, `834a310895-EMAIL_CAMPAIGN_Shindleman_8_26_2026` | leading 10-hex prefix = the Mailchimp campaign id (matches the API id format; to be confirmed in discovery) |
| Thrive / Kit | `Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873` | trailing number = the Kit broadcast id (to be confirmed in discovery) |

- The Mailchimp settings screen shows the title part defaults to `EMAIL_CAMPAIGN_<creation timestamp>` (e.g. `EMAIL_CAMPAIGN_2026_09_29_03_16`) — the draft's creation time, not the send date or subject. Ugly in GA4, but harmless for the join. Our `createCampaignDraft` sends no `tracking` block today, which is why the default applies.
- Nothing in our code appends `utm_*`, so there is **no double-tagging today**. If we added our own tags to link HTML we would create the conflict the requirements ask us to avoid (platform tagging is enabled in Mailchimp), for no join benefit.

**Recommendation (Option B+):** do not append UTM tags to link HTML. Join on the id parsed from `utm_campaign`. One optional, tiny publish change for Mailchimp only: set `tracking.google_analytics` (the "Title for email" field) at draft creation to a readable slug (`<client-slug>-<yyyymmdd>-<subject-slug>`, `-<variantId>` for variants) so GA4 shows readable names; the id prefix still leads, so the join is unaffected. Kit's tagging isn't controllable from our API calls as far as I know, so Kit stays as is. **This change is not made until you approve it.**
If you still want our own `utm_source/medium/campaign` in link HTML (Option A), say so: the slug would be stored in a local map and verified with a test send that the platform neither overwrites nor duplicates it.

Join implementation (after the discovery stop): a regex per platform (`^([0-9a-f]{10})-` for Mailchimp, `-s*(d+)$` for Kit) checked against real send ids; rows that don't parse are listed as "unmatched", not dropped. Data notes from the reports: Troncoso's email volume is tiny (1–2 sessions per send), so the UI shows small counts plainly instead of percentages that imply precision; both accounts have `(not set)` and referral-spam rows (e.g. `trafficheap.cc`), which are excluded because only parsed ids are matched.

## Where it shows and how it's used (proposal — needs your approval)
1. **Dashboard, per selected send:** a "Post-click results" strip: sessions, engagement rate, key events, alongside opens/clicks. Also a small "kit/mailchimp clicks vs GA4 sessions" ratio, which flags likely bot/prefetch clicks.
2. **Dashboard, table:** last ~10 sends × sessions / engagement rate / key events; unmatched campaigns listed instead of hidden.
3. **Later (not in this spec's first build):** feed post-click metrics into Analyze prompts; top-landing-pages list in Site Audit / article picker.

## Testing
`node:test` fixtures, no network: Mailchimp/Kit `utm_campaign` id parsing (real values above as fixtures); slug builder (if approved); `runReport` response → normalized rows; send↔campaign join incl. unmatched and variant cases; `invalid_grant` → `expired` classification; `ga4Tokens` absent from `PublicClient`; property auto-match by host. Live OAuth verified manually with the agency Google account.

## Build order (each ends with a stop for your review where noted)
1. Shared Google OAuth helper + GA4 connect/disconnect/property picker + expired state in the profile tile. (GSC still works — regression check.)
2. Campaign discovery route → **stop: you review real `utm_campaign` values.**
3. **Stop:** you decide on the UTM recommendation (no HTML tags + optional Mailchimp readable title) or Option A.
4. Data functions + join + Dashboard strip with all states.
5. GSC expired-state retrofit.

## Out of scope
Analyze-prompt integration, landing-page UI, Site Audit changes, GA4 write/admin operations, any automatic sending.

## Approved decisions (2026-09-30)
- No UTM tags appended to link HTML; no change to Mailchimp titles or any publish behavior. The app must recognize the platforms' existing `utm_campaign` values (id parsed per platform) reliably.
- Dashboard scope is open: design and build the most useful GA4 views, not only email results — e.g. newsletter post-click results, traffic-by-channel overview and trend, top landing pages/content by engagement, organic (SEO) landing pages, key-event conversions, email-vs-other-channel comparison. Surfaces: Dashboard (email), and a GA4 section alongside Site Audit for SEO/site-wide data. All states (expired, no property, no data, processing lag) handled explicitly.
- UI must be polished, interactive (range selector, sortable tables, hover tooltips, sparklines/charts) and readable, matching the existing app styling.
- Stops kept: connection first, then real `utm_campaign` values shown to the user before join code is finalized.
- No property picker (user decision, after the first connect): the GA4 property is auto-matched to the client's website exactly as GSC matches a site; when nothing matches, the profile says so. Only the matched property's id/name is stored — the login's other properties are never saved or sent to the browser.
