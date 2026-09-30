# GA4 integration — design

## Goal
Show post-click results (sessions, engagement, key events) for each newsletter next to the platform's own opens/clicks, per client, using each client's GA4 property. Connection lives in the client profile like every other platform.

## Decisions already made (from the requirements)
- Per-client connection with its own `ga4Connection` + tokens, separate connect button; GSC untouched. Property picker. `ga4` added to the existing `POST /api/clients/:id/disconnect` handler map.
- Reuses `GSC_OAUTH_CLIENT_ID` / `GSC_OAUTH_CLIENT_SECRET`; redirect URI `https://localhost:3000/api/ga4/callback`; scope `analytics.readonly` (+ `userinfo.email`, `openid`). Google Cloud side is done (Data API + Admin API enabled).
- App is in Google "Testing" mode → refresh tokens expire ~7 days → explicit expired/reconnect UX everywhere GA4 data appears. No silent zeros or blanks.
- Custom UTM tags from our tool: `utm_source=newsletter&utm_medium=email&utm_campaign=<stable per-broadcast slug>`. **Findings must be shown and approved before publish behavior changes** (see UTM findings).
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

## UTM tagging — findings so far and open questions
What the code does today (verified in source):
- `publish.ts` injects field values and URLs into the template HTML and calls `createDraft`. Nothing adds or rewrites `utm_*` on links. The only `utm_` reference in the repo is `siteAuditCli.ts`, which *ignores* utm URLs.
- Mailchimp draft creation (`mailchimpApiClient.createCampaignDraft`) sends no `settings.tracking` block, so campaign-level Google Analytics tagging is whatever the account default is. Kit draft creation likewise sets nothing.

Not verifiable from code — must be tested against the real platforms before deciding (I will do these and report, without changing publish behavior):
1. What each platform's auto-tagging actually appends, and to what: Mailchimp's Google Analytics link tracking / Kit's UTM setting — parameter names and the `utm_campaign` value (campaign title? id? subject?).
2. Whether the platform **skips, overwrites, or duplicates** links that already carry `utm_*` (double-tag/conflict check). Method: create a draft in each client's platform with a pre-tagged link and an untagged link, send a test email to the agency inbox, and inspect the final click-through URLs.
3. Whether `settings.tracking` on Mailchimp drafts can set the campaign value through the API (so both tagging layers agree instead of one winning).

Decision options once findings are in (you choose):
- **A. Our tags win:** append our params in the draft HTML; if the platform overwrites, set the platform's campaign value to the same slug or disable its auto-tagging for our drafts.
- **B. Platform tags win:** we add nothing and read whatever the platform generates from GA4, matching by the discovered pattern.
Regardless of A/B, if we tag: slug = `<client-slug>-<yyyymmdd>-<subject-slug>` (+ `-<variantId>` for variants), generated at publish, and stored in a local map `broadcastId → utm_campaign` (in `data/`) so the join is exact and unaffected by later edits on the platform. Historical sends (no map entry) use the pattern found in discovery.

## Where it shows and how it's used (proposal — needs your approval)
1. **Dashboard, per selected send:** a "Post-click results" strip: sessions, engagement rate, key events, alongside opens/clicks. Also a small "kit/mailchimp clicks vs GA4 sessions" ratio, which flags likely bot/prefetch clicks.
2. **Dashboard, table:** last ~10 sends × sessions / engagement rate / key events; unmatched campaigns listed instead of hidden.
3. **Later (not in this spec's first build):** feed post-click metrics into Analyze prompts; top-landing-pages list in Site Audit / article picker.

## Testing
`node:test` fixtures, no network: slug builder; `runReport` response → normalized rows; send↔campaign join incl. unmatched and variant cases; `invalid_grant` → `expired` classification; `ga4Tokens` absent from `PublicClient`; property auto-match by host. Live OAuth verified manually with the agency Google account.

## Build order (each ends with a stop for your review where noted)
1. Shared Google OAuth helper + GA4 connect/disconnect/property picker + expired state in the profile tile. (GSC still works — regression check.)
2. Campaign discovery route → **stop: you review real `utm_campaign` values.**
3. UTM findings tests on Kit and Mailchimp → **stop: you choose A or B.**
4. Data functions + join + Dashboard strip with all states.
5. GSC expired-state retrofit.

## Out of scope
Analyze-prompt integration, landing-page UI, Site Audit changes, GA4 write/admin operations, any automatic sending.
