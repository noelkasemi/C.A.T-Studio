# LinkedIn client integration — phase 1 design

## Goal
Connect LinkedIn per client, from the client profile, and build the data-gathering layer that the later "LinkedIn" studio tool (compose, schedule, analytics UI) will use. Phase 1 covers **connection + data layer only**. No studio tool UI, no posting UI, no scheduler.

## Context
- Modeled on Google Search Console: an independent data source with its own tokens and connection record on the client, separate from `platformConnection` (the newsletter platform). See `src/gsc/*`, `src/routes/gscOAuth.ts`, `saveGscConnection`/`disconnectGsc` in `src/clients/clientStore.ts`.
- Dev HTTPS at `https://localhost:3000` already exists (mkcert), so an HTTPS redirect URI works.
- The user is unsure which LinkedIn API access they hold. Design supports two tiers.

## API reality (constraints)
- **Base tier (free, no approval):** `openid profile w_member_social` — identify the member, post to their personal profile.
- **Pages tier (Community Management API, manual approval, needs a verified company page):** `r_organization_admin`, `rw_organization_admin`, `r_organization_social`, `w_organization_social` — list administered pages, post as a page, page/post analytics.
- LinkedIn rejects an authorization request containing scopes the app isn't approved for, so page scopes are requested only when `LINKEDIN_TIER=pages`.
- No personal-profile analytics in the API. Analytics are page-only; not faked.
- Access tokens last ~60 days. Refresh tokens are only issued to approved apps; base-tier clients must reconnect on expiry.
- No native scheduling endpoint. Scheduling (later phase) = local queue + publish when due.

## Components
- `src/linkedin/oauthConfig.ts` — `LINKEDIN_OAUTH_CALLBACK_PATH = "/api/linkedin/callback"`, redirect URI built like `KIT_OAUTH_REDIRECT_URI` (honors `PUBLIC_BASE_URL`), `scopesForTier()`.
- `src/linkedin/linkedinOAuth.ts` — build auth URL (with `state`), exchange code, refresh token when a refresh token exists.
- `src/linkedin/linkedinApiClient.ts` — REST wrapper adding `Authorization` and `LinkedIn-Version`/`X-Restli-Protocol-Version` headers; auto-refresh on 401 when possible; typed errors.
- `src/routes/linkedinOAuth.ts` — `GET /api/linkedin/connect?clientId=`, `GET /api/linkedin/callback`, `POST /api/clients/:id/linkedin/disconnect`, `POST /api/clients/:id/linkedin/page` (select active page). Registered in `src/server.ts`.
- `src/clients/types.ts` — `LinkedinTokens { accessToken, refreshToken?, expiresAt }`; `Client.linkedinTokens?`, `Client.linkedinConnection?`.
- `src/clients/clientStore.ts` — `saveLinkedinConnection`, `updateLinkedinTokens`, `disconnectLinkedin`, `selectLinkedinPage`; `linkedinTokens` stripped in the `PublicClient` builder alongside the other token fields.
- `public/profile.js` (+ `styles.css`) — LinkedIn connection card in the client profile: status, member name, page picker, capability badges, connect/disconnect.

## Data model
```
linkedinConnection: {
  status: "not_connected" | "connected" | "expired",
  memberName?, memberUrn?,
  pages?: { id, urn, name, vanityName }[],
  selectedPageUrn?,
  capabilities: { postProfile, postPage, pageAnalytics }
}
```
`capabilities` is derived from the scopes LinkedIn actually granted (returned by the token exchange), not from the env tier.

## Data-gathering functions (no UI consumer yet)
`getProfile()`, `listAdminPages()`, `getPageFollowers(pageUrn)`, `getPagePostStats(pageUrn, range)`, `getPostStats(postUrn)`. Page functions throw a typed `CapabilityUnavailable` when `pageAnalytics` is false. Results cached per client (pattern: `src/kit/cache.ts`).

## Error handling
- Denied consent / bad `state` → redirect to profile with an error flag, no partial save.
- Unapproved-scope error from LinkedIn → surfaced as "page access not approved for this app", connection falls back to base tier.
- Expired token, no refresh → `status: "expired"`, card shows Reconnect.
- Rate limit (429) → typed error, no retry loop.

## Testing
Fixture-based checks (no network): auth URL + scope selection per tier, capability derivation from granted scopes, response parsers for profile/pages/stats, `linkedinTokens` never present in `PublicClient`. Live OAuth needs the user's app credentials.

## Prerequisites from the user
- Create a LinkedIn developer app; add products "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" (and apply for Community Management API for pages).
- Register redirect URI `https://localhost:3000/api/linkedin/callback`.
- Provide `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` (env), and `LINKEDIN_TIER=pages` once approved.

## Out of scope (later phases)
Studio "LinkedIn" tool, compose/post UI, scheduling queue + publisher, analytics dashboards, media/image upload.
