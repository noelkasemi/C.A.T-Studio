# GA4 Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect each client's GA4 property from the client profile, match GA4 sessions to Kit/Mailchimp sends, and add polished dashboards (newsletter post-click results, site-wide traffic, channels, top pages, organic/SEO pages) with explicit expired/empty states.

**Architecture:** Mirror the Google Search Console flow. A shared Google OAuth helper (extracted from `src/gsc/gscOAuth.ts`) serves GSC and GA4. New `src/ga4/` holds the API client, auth wrapper, campaign-id parsing/join and fixtures; new routes expose connect + data; a new "Analytics" sidebar view plus a strip in the existing Dashboard render the data. Newsletter sends are joined to GA4 by the send id that Kit and Mailchimp already embed in `utm_campaign` (no tagging by us).

**Tech Stack:** TypeScript (tsx, NodeNext ESM), Express 4, plain browser JS/CSS (no build step, hand-rolled SVG charts), `node:test` via `tsx --test` (`npm test`), Google Analytics Admin + Data APIs (v1beta).

**Spec:** `docs/superpowers/specs/2026-09-30-ga4-integration-design.md` (see its "Approved decisions" section).

## Global Constraints

- Reuse `GSC_OAUTH_CLIENT_ID` / `GSC_OAUTH_CLIENT_SECRET`; no new env vars required. Optional dev flag `GA4_FIXTURES=1` (Task 8) only.
- Redirect URI `https://localhost:3000/api/ga4/callback` (same origin logic as `src/gsc/oauthConfig.ts`, honoring `PORT` / `PUBLIC_BASE_URL`).
- Scopes: `https://www.googleapis.com/auth/analytics.readonly`, `https://www.googleapis.com/auth/userinfo.email`, `openid`.
- `ga4Tokens` must never reach the browser (`PublicClient` omits it; `toPublicClient` strips it).
- Connection status values: `"not_connected" | "connected" | "expired"`. Data routes never return empty/zero payloads for a connection problem; they return `{ ok:false, code, error }` with codes `ga4_not_connected` (409), `ga4_no_property` (409), `connection_expired` (401).
- No UTM tags are appended to link HTML; no change to publish behavior, campaign titles, or any Kit/Mailchimp draft creation.
- One agency Google login sees many clients' properties: data reads use only `selectedPropertyId`, never the raw property list.
- Match GA4 rows to sends only by parsed id; unparsed/unknown campaigns are returned as `unmatched`, not merged or dropped.
- GSC behavior must not regress (its exports `buildGscAuthorizeUrl`, `exchangeCodeForTokens`, `getValidGscAccessToken`, `getValidGscAccessTokenById` keep their signatures).
- Frontend: reuse existing `dash-*` classes and CSS variables in `public/dashboard.css` (`--dash-card`, `--dash-card-border`, `--dash-accent`, `--dash-text-*`, `--dash-good`, `--dash-negative`, `--font-*`); charts are inline SVG; UI must be interactive (range pills, sortable tables, hover tooltips) and readable.
- Commit after each task. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- Refresh token rejected with `invalid_grant` (Google Testing-mode 7-day expiry): connection becomes `expired`, UI shows Reconnect, no zeros.
- Agency Google login sees many properties but none match this client's website: must require the picker, never default to another client's property.
- Send with no GA4 row yet (sent < ~48h ago or zero email sessions): show "still processing"/"no sessions recorded", not 0% rates.
- GA4 rows with `(not set)`, `(direct)`, `(organic)`, referral spam (e.g. `trafficheap.cc`): must never match a send.
- Tiny volumes (Troncoso: 1–2 sessions per send): show plain counts; engagement rate with `sessions === 0` is `null`, rendered "—".
- Data API returns `rows` undefined for an empty report: parser returns `[]`.
- Client switched (active client changes) while a Analytics request is in flight: response must not paint into the new client's view.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/google/googleOAuth.ts` (new) | Shared authorize URL, code exchange, refresh, `GoogleAuthExpiredError` |
| `src/gsc/gscOAuth.ts` (modify) | Thin GSC wrappers over the shared helper |
| `src/gsc/gscApiClient.ts` (modify) | Export `normalizeHost` |
| `src/clients/types.ts`, `src/clients/clientStore.ts` (modify) | `Ga4Connection`, `Ga4Tokens`, store functions, token stripping |
| `src/ga4/oauthConfig.ts` (new) | Callback path, redirect URI, scopes |
| `src/ga4/ga4ApiClient.ts` (new) | Admin API property listing, Data API `runReport`, pure parsers, property matcher |
| `src/ga4/ga4Auth.ts` (new) | `requireGa4(client)` → valid token + property id; typed errors; expired marking |
| `src/ga4/campaignId.ts` (new) | Parse send id from `utm_campaign`; join rows to sends |
| `src/ga4/ga4Data.ts` (new) | Report builders (overview, channels, campaigns, pages), cache, fixtures switch |
| `src/ga4/fixtures.ts` (new) | Canned rows for `GA4_FIXTURES=1` UI iteration |
| `src/routes/ga4OAuth.ts` (new) | `/api/ga4/authorize`, callback, property select |
| `src/routes/ga4Data.ts` (new) | `/api/ga4/overview|campaigns|pages|discovery` |
| `src/routes/clients.ts` (modify) | `ga4` disconnect handler |
| `src/server.ts` (modify) | Register routers |
| `public/profile.js` (modify) | GA4 tile, property picker panel, expired banner, redirect params |
| `public/analytics.js`, `public/analytics.css` (new) | Analytics view |
| `public/dashboard.js`, `public/index.html` (modify) | Sidebar item, view container, Dashboard post-click strip |
| `test/*.test.ts` | Fixture-based tests per module |

---

### Task 1: Shared Google OAuth helper

**Files:**
- Create: `src/google/googleOAuth.ts`
- Modify: `src/gsc/gscOAuth.ts`
- Test: `test/googleOAuth.test.ts`

**Interfaces:**
- Consumes: `GscTokens` from `src/clients/types.ts`.
- Produces:
  - `type GoogleOAuthConfig = { redirectUri: string; scopes: string }`
  - `class GoogleAuthExpiredError extends Error`
  - `buildAuthorizeUrl(cfg: GoogleOAuthConfig, state: string): string`
  - `exchangeCode(cfg: GoogleOAuthConfig, code: string): Promise<GscTokens>`
  - `refreshAccessToken(refreshToken: string): Promise<GscTokens>` (throws `GoogleAuthExpiredError` when Google answers `invalid_grant`)

- [ ] **Step 1: Write the failing test** — `test/googleOAuth.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuthorizeUrl, refreshAccessToken, GoogleAuthExpiredError } from "../src/google/googleOAuth.js";

process.env.GSC_OAUTH_CLIENT_ID = "cid";
process.env.GSC_OAUTH_CLIENT_SECRET = "secret";

test("buildAuthorizeUrl: carries scopes, state, offline access and forced consent", () => {
  const url = new URL(buildAuthorizeUrl({ redirectUri: "https://localhost:3000/cb", scopes: "a b" }, "client-1"));
  assert.equal(url.searchParams.get("scope"), "a b");
  assert.equal(url.searchParams.get("state"), "client-1");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("redirect_uri"), "https://localhost:3000/cb");
});

test("refreshAccessToken: invalid_grant becomes GoogleAuthExpiredError", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"invalid_grant"}', { status: 400 })) as typeof fetch;
  try {
    await assert.rejects(() => refreshAccessToken("r"), GoogleAuthExpiredError);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("refreshAccessToken: keeps the existing refresh token when Google omits one", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"access_token":"new","expires_in":3600}', { status: 200 })) as typeof fetch;
  try {
    const t = await refreshAccessToken("keep-me");
    assert.equal(t.accessToken, "new");
    assert.equal(t.refreshToken, "keep-me");
  } finally {
    globalThis.fetch = realFetch;
  }
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find module `../src/google/googleOAuth.js`.

- [ ] **Step 3: Implement** — `src/google/googleOAuth.ts` (logic moved from `gscOAuth.ts`, plus expiry detection)

```ts
import type { GscTokens } from "../clients/types.js";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

export type GoogleOAuthConfig = { redirectUri: string; scopes: string };

/** Google rejected the refresh token (revoked, or expired — Testing-mode apps expire refresh tokens after ~7 days). The user must reconnect. */
export class GoogleAuthExpiredError extends Error {
  constructor(message = "Google connection expired — reconnect") {
    super(message);
    this.name = "GoogleAuthExpiredError";
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — see .env.example`);
  return value;
}

/** `state` carries the client id through Google's redirect the same way Kit's OAuth does — see src/kit/kitOAuth.ts. */
export function buildAuthorizeUrl(cfg: GoogleOAuthConfig, state: string): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", requireEnv("GSC_OAUTH_CLIENT_ID"));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("scope", cfg.scopes);
  url.searchParams.set("state", state);
  // access_type=offline is required to get a refresh_token at all; prompt=consent forces
  // Google to reissue one even on a second connect attempt by the same Google account,
  // where it would otherwise silently omit it (already-granted consent isn't re-prompted).
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

type GoogleTokenResponse = { access_token: string; refresh_token?: string; expires_in: number };

async function postToken(body: Record<string, string>): Promise<GoogleTokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    if (text.includes("invalid_grant")) throw new GoogleAuthExpiredError();
    throw new Error(`Google token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<GoogleTokenResponse>;
}

function toTokens(resp: GoogleTokenResponse, existingRefreshToken?: string): GscTokens {
  const refreshToken = resp.refresh_token || existingRefreshToken;
  if (!refreshToken) {
    throw new Error("Google didn't return a refresh token — try disconnecting in Google Account settings and reconnecting.");
  }
  return {
    accessToken: resp.access_token,
    refreshToken,
    expiresAt: new Date(Date.now() + (resp.expires_in - 60) * 1000).toISOString(),
  };
}

export async function exchangeCode(cfg: GoogleOAuthConfig, code: string): Promise<GscTokens> {
  return toTokens(
    await postToken({
      client_id: requireEnv("GSC_OAUTH_CLIENT_ID"),
      client_secret: requireEnv("GSC_OAUTH_CLIENT_SECRET"),
      grant_type: "authorization_code",
      code,
      redirect_uri: cfg.redirectUri,
    }),
  );
}

export async function refreshAccessToken(refreshToken: string): Promise<GscTokens> {
  return toTokens(
    await postToken({
      client_id: requireEnv("GSC_OAUTH_CLIENT_ID"),
      client_secret: requireEnv("GSC_OAUTH_CLIENT_SECRET"),
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
    refreshToken,
  );
}
```

Replace the body of `src/gsc/gscOAuth.ts` with thin wrappers (keep the `getValidGscAccessToken*` logic identical):

```ts
import { getClient, updateGscTokens } from "../clients/clientStore.js";
import type { Client, GscTokens } from "../clients/types.js";
import { GSC_OAUTH_REDIRECT_URI, GSC_OAUTH_SCOPES } from "./oauthConfig.js";
import { buildAuthorizeUrl, exchangeCode, refreshAccessToken } from "../google/googleOAuth.js";

const cfg = { redirectUri: GSC_OAUTH_REDIRECT_URI, scopes: GSC_OAUTH_SCOPES };

export function buildGscAuthorizeUrl(clientId: string): string {
  return buildAuthorizeUrl(cfg, clientId);
}

export function exchangeCodeForTokens(code: string): Promise<GscTokens> {
  return exchangeCode(cfg, code);
}

/** Returns a GSC access token guaranteed valid for immediate use, silently refreshing and persisting a new one first if expired. Throws if this client has never connected GSC. */
export async function getValidGscAccessToken(client: Client): Promise<string> {
  if (!client.gscTokens) {
    throw new Error(`${client.name} has not connected Google Search Console yet`);
  }
  if (new Date(client.gscTokens.expiresAt) > new Date()) {
    return client.gscTokens.accessToken;
  }
  const fresh = await refreshAccessToken(client.gscTokens.refreshToken);
  await updateGscTokens(client.id, fresh);
  return fresh.accessToken;
}

/** Re-reads the client from disk before refreshing, so it always sees the latest stored tokens rather than a possibly-stale in-memory copy. */
export async function getValidGscAccessTokenById(clientId: string): Promise<string> {
  const client = await getClient(clientId);
  if (!client) throw new Error("Client not found");
  return getValidGscAccessToken(client);
}
```

- [ ] **Step 4: Run tests + typecheck**

Run: `npm test && npm run typecheck`
Expected: all PASS, no type errors (GSC routes still import the same names).

- [ ] **Step 5: Commit**

```bash
git add src/google src/gsc/gscOAuth.ts test/googleOAuth.test.ts
git commit -m "Extract shared Google OAuth helper; detect invalid_grant as expired

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: GA4 types, client store functions, token stripping

**Files:**
- Modify: `src/clients/types.ts`, `src/clients/clientStore.ts`, `src/gsc/gscApiClient.ts` (export `normalizeHost`)
- Create: `src/ga4/oauthConfig.ts`
- Test: `test/clientStore.test.ts`

**Interfaces:**
- Produces (types): `Ga4Property = { id: string; name: string; accountName: string; siteUris: string[] }`, `Ga4Connection = { status: "not_connected"|"connected"|"expired"; accountEmail?: string; properties?: Ga4Property[]; selectedPropertyId?: string | null }`, `Ga4Tokens = GscTokens`; `Client.ga4Connection?`, `Client.ga4Tokens?`.
- Produces (store): `saveGa4Connection(clientId, tokens, accountEmail, properties, selectedPropertyId): Promise<Client>`, `updateGa4Tokens(clientId, tokens): Promise<void>`, `selectGa4Property(clientId, propertyId): Promise<Client>` (throws if id not among the client's `properties`), `markGa4Expired(clientId): Promise<void>`, `disconnectGa4(clientId): Promise<Client>`.
- Produces (config): `GA4_OAUTH_CALLBACK_PATH = "/api/ga4/callback"`, `GA4_OAUTH_REDIRECT_URI`, `GA4_OAUTH_SCOPES`.

- [ ] **Step 1: Write the failing test** — `test/clientStore.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { toPublicClient } from "../src/clients/clientStore.js";
import type { Client } from "../src/clients/types.js";

test("toPublicClient strips every token field including ga4Tokens", () => {
  const tokens = { accessToken: "a", refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" };
  const client = {
    id: "1", name: "n", createdAt: "", guidelines: [],
    platformConnection: { platform: "", status: "not_connected" },
    kitTokens: tokens, mailchimpTokens: tokens, gscTokens: tokens, ga4Tokens: tokens,
    ga4Connection: { status: "connected" },
  } as unknown as Client;
  const pub = toPublicClient(client) as Record<string, unknown>;
  for (const k of ["kitTokens", "mailchimpTokens", "gscTokens", "ga4Tokens"]) assert.equal(k in pub, false, k);
  assert.deepEqual(pub.ga4Connection, { status: "connected" });
});
```

- [ ] **Step 2: Run** — `npm test` → FAIL (`ga4Tokens` still present).

- [ ] **Step 3: Implement**

`src/clients/types.ts` — add above `Client`:

```ts
/** GA4 tokens have the same shape as GSC's — both are Google OAuth tokens. */
export type Ga4Tokens = GscTokens;

export type Ga4Property = {
  /** Numeric property id, e.g. "123456789" (the "properties/" prefix is stripped). */
  id: string;
  name: string;
  accountName: string;
  /** Default URIs of the property's web data streams, used to auto-match the client's website. */
  siteUris: string[];
};

/**
 * Google Analytics 4 is an independent data source, like GSC. `status: "expired"` means
 * Google rejected the refresh token (Testing-mode apps expire them ~weekly) — the UI shows Reconnect.
 */
export type Ga4Connection = {
  status: "not_connected" | "connected" | "expired";
  accountEmail?: string;
  /** Every property the connected Google login can see — reference only; data reads use selectedPropertyId. */
  properties?: Ga4Property[];
  selectedPropertyId?: string | null;
};
```

Add to `Client`: `ga4Connection?: Ga4Connection; ga4Tokens?: Ga4Tokens;`. Change `PublicClient` to `Omit<Client, "kitTokens" | "mailchimpTokens" | "gscTokens" | "ga4Tokens">`.

`src/clients/clientStore.ts` — import `Ga4Property, Ga4Tokens`; change `toPublicClient` destructure to also drop `ga4Tokens: _ga4Tokens`; append:

```ts
async function mutateClient(clientId: string, fn: (c: Client) => void): Promise<Client> {
  const clients = await listClients();
  const client = clients.find((c) => c.id === clientId);
  if (!client) throw new Error("Client not found");
  fn(client);
  await writeAll(clients);
  return client;
}

/** Called once, after the GA4 OAuth callback. Independent of platformConnection, like GSC. */
export function saveGa4Connection(
  clientId: string,
  tokens: Ga4Tokens,
  accountEmail: string,
  properties: Ga4Property[],
  selectedPropertyId: string | null,
): Promise<Client> {
  return mutateClient(clientId, (c) => {
    c.ga4Tokens = tokens;
    c.ga4Connection = { status: "connected", accountEmail, properties, selectedPropertyId };
  });
}

/** Called by the refresh flow after silently renewing an expired GA4 access token. */
export async function updateGa4Tokens(clientId: string, tokens: Ga4Tokens): Promise<void> {
  await mutateClient(clientId, (c) => {
    c.ga4Tokens = tokens;
  });
}

export function selectGa4Property(clientId: string, propertyId: string): Promise<Client> {
  return mutateClient(clientId, (c) => {
    const known = c.ga4Connection?.properties?.some((p) => p.id === propertyId);
    if (!c.ga4Connection || !known) throw new Error("That property isn't available to this client's Google login");
    c.ga4Connection.selectedPropertyId = propertyId;
  });
}

/** Google rejected the refresh token — keep the property list/selection so a reconnect restores everything, but drop the dead tokens. */
export async function markGa4Expired(clientId: string): Promise<void> {
  await mutateClient(clientId, (c) => {
    delete c.ga4Tokens;
    c.ga4Connection = { ...(c.ga4Connection ?? {}), status: "expired" };
  });
}

export function disconnectGa4(clientId: string): Promise<Client> {
  return mutateClient(clientId, (c) => {
    delete c.ga4Tokens;
    c.ga4Connection = { status: "not_connected" };
  });
}
```

`src/gsc/gscApiClient.ts`: change `function normalizeHost` to `export function normalizeHost`.

`src/ga4/oauthConfig.ts`:

```ts
export const GA4_OAUTH_CALLBACK_PATH = "/api/ga4/callback";

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || `https://localhost:${PORT}`;

export const GA4_OAUTH_REDIRECT_URI = `${PUBLIC_BASE_URL}${GA4_OAUTH_CALLBACK_PATH}`;

/** Read-only Analytics access, plus the minimum needed to show which Google account is connected. */
export const GA4_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
].join(" ");
```

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "Add GA4 connection model, store functions, token stripping

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: GA4 API client (properties, reports, parsers)

**Files:**
- Create: `src/ga4/ga4ApiClient.ts`
- Test: `test/ga4ApiClient.test.ts`

**Interfaces:**
- Consumes: `Ga4Property` (Task 2), `normalizeHost` (Task 2), `GoogleAuthExpiredError` (Task 1).
- Produces:
  - `type Ga4Row = { dims: string[]; metrics: number[] }`
  - `parseReportResponse(json: unknown): Ga4Row[]` (pure; missing `rows` → `[]`)
  - `matchGa4Property(properties: Ga4Property[], website: string | undefined): string | null` (pure; host match against `siteUris`)
  - `type Ga4ReportRequest = { startDate: string; endDate: string; dimensions: string[]; metrics: string[]; limit?: number; orderByMetric?: string; dimensionFilter?: { field: string; value: string } }`
  - `listGa4Properties(accessToken): Promise<Ga4Property[]>`
  - `runGa4Report(accessToken, propertyId, req): Promise<Ga4Row[]>`

- [ ] **Step 1: Write the failing test** — `test/ga4ApiClient.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReportResponse, matchGa4Property } from "../src/ga4/ga4ApiClient.js";

test("parseReportResponse: maps dimension/metric values, numbers parsed", () => {
  const rows = parseReportResponse({
    rows: [{ dimensionValues: [{ value: "(organic)" }, { value: "google" }], metricValues: [{ value: "429" }, { value: "0.5245" }] }],
  });
  assert.deepEqual(rows, [{ dims: ["(organic)", "google"], metrics: [429, 0.5245] }]);
});

test("parseReportResponse: empty report has no rows key", () => {
  assert.deepEqual(parseReportResponse({}), []);
  assert.deepEqual(parseReportResponse(null), []);
});

const props = [
  { id: "1", name: "Thrive", accountName: "A", siteUris: ["https://www.thriveretire.com"] },
  { id: "2", name: "Troncoso", accountName: "B", siteUris: ["https://troncosogroup.com"] },
];

test("matchGa4Property: matches by host regardless of www/scheme; never falls back to another client's property", () => {
  assert.equal(matchGa4Property(props, "https://thriveretire.com/blog"), "1");
  assert.equal(matchGa4Property(props, "troncosogroup.com"), "2");
  assert.equal(matchGa4Property(props, "https://unknown.com"), null);
  assert.equal(matchGa4Property(props, undefined), null);
});
```

- [ ] **Step 2: Run** — `npm test` → FAIL (module missing).

- [ ] **Step 3: Implement** — `src/ga4/ga4ApiClient.ts`

```ts
// Minimal Google Analytics 4 wrapper: Admin API (which properties can this login see) and
// Data API (runReport). Pure parsers are exported separately so tests need no network.
import type { Ga4Property } from "../clients/types.js";
import { normalizeHost } from "../gsc/gscApiClient.js";
import { GoogleAuthExpiredError } from "../google/googleOAuth.js";

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";

async function ga4Fetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
  });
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

/** The one property whose web stream's site host matches the client's own `website`. Null → the UI must make the user pick; never guess another client's property. */
export function matchGa4Property(properties: Ga4Property[], website: string | undefined): string | null {
  if (!website) return null;
  const target = normalizeHost(website);
  return properties.find((p) => p.siteUris.some((u) => normalizeHost(u) === target))?.id ?? null;
}

type AccountSummariesResponse = {
  accountSummaries?: Array<{ displayName?: string; propertySummaries?: Array<{ property: string; displayName?: string }> }>;
  nextPageToken?: string;
};

export async function listGa4Properties(accessToken: string): Promise<Ga4Property[]> {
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

  // One small call per property to learn its site — needed to auto-match by website. Failures leave siteUris empty.
  await Promise.all(
    out.map(async (p) => {
      try {
        const streams = await ga4Fetch<{ dataStreams?: Array<{ type?: string; webStreamData?: { defaultUri?: string } }> }>(
          `${ADMIN}/properties/${p.id}/dataStreams`,
          accessToken,
        );
        p.siteUris = (streams.dataStreams ?? []).map((s) => s.webStreamData?.defaultUri ?? "").filter(Boolean);
      } catch (err) {
        if (err instanceof GoogleAuthExpiredError) throw err;
      }
    }),
  );
  return out;
}

export type Ga4ReportRequest = {
  startDate: string; // "2026-09-01" or GA4 relative like "28daysAgo"
  endDate: string;
  dimensions: string[];
  metrics: string[];
  limit?: number;
  orderByMetric?: string;
  dimensionFilter?: { field: string; value: string };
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
      filter: { fieldName: req.dimensionFilter.field, stringFilter: { matchType: "EXACT", value: req.dimensionFilter.value } },
    };
  }
  const json = await ga4Fetch<unknown>(`${DATA}/properties/${propertyId}:runReport`, accessToken, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return parseReportResponse(json);
}
```

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ga4/ga4ApiClient.ts test/ga4ApiClient.test.ts
git commit -m "Add GA4 Admin/Data API client with pure parsers and property matcher

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: GA4 auth wrapper, OAuth routes, property select, disconnect

**Files:**
- Create: `src/ga4/ga4Auth.ts`, `src/routes/ga4OAuth.ts`
- Modify: `src/routes/clients.ts` (disconnect map), `src/server.ts` (register router)
- Test: `test/ga4Auth.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3 exports.
- Produces:
  - `class Ga4NotConnectedError`, `class Ga4NoPropertyError`
  - `requireGa4(client: Client): Promise<{ accessToken: string; propertyId: string }>` — throws `Ga4NotConnectedError` (no tokens and status not expired), `GoogleAuthExpiredError` (status expired, or refresh rejected — also persists `expired`), `Ga4NoPropertyError` (no selected property)
  - `ga4ErrorResponse(err): { status: number; body: { ok: false; code: string; error: string } } | null` (maps the three errors; null for anything else)
  - Routes: `GET /api/ga4/authorize?clientId=`, `GET /api/ga4/callback`, `POST /api/clients/:id/ga4/property` body `{ propertyId }`

- [ ] **Step 1: Write the failing test** — `test/ga4Auth.test.ts` (pure error mapping and the no-network branches)

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { requireGa4, ga4ErrorResponse, Ga4NotConnectedError, Ga4NoPropertyError } from "../src/ga4/ga4Auth.js";
import { GoogleAuthExpiredError } from "../src/google/googleOAuth.js";
import type { Client } from "../src/clients/types.js";

const base = { id: "c1", name: "T", createdAt: "", guidelines: [], platformConnection: { platform: "", status: "not_connected" } } as unknown as Client;
const future = new Date(Date.now() + 3_600_000).toISOString();
const tokens = { accessToken: "a", refreshToken: "r", expiresAt: future };

test("requireGa4: never connected", async () => {
  await assert.rejects(() => requireGa4(base), Ga4NotConnectedError);
});

test("requireGa4: expired status surfaces as GoogleAuthExpiredError without hitting Google", async () => {
  const c = { ...base, ga4Connection: { status: "expired" } } as Client;
  await assert.rejects(() => requireGa4(c), GoogleAuthExpiredError);
});

test("requireGa4: connected but no property selected", async () => {
  const c = { ...base, ga4Tokens: tokens, ga4Connection: { status: "connected", selectedPropertyId: null } } as Client;
  await assert.rejects(() => requireGa4(c), Ga4NoPropertyError);
});

test("requireGa4: returns token + property when healthy", async () => {
  const c = { ...base, ga4Tokens: tokens, ga4Connection: { status: "connected", selectedPropertyId: "123" } } as Client;
  assert.deepEqual(await requireGa4(c), { accessToken: "a", propertyId: "123" });
});

test("ga4ErrorResponse maps typed errors to codes/statuses, passes others through as null", () => {
  assert.deepEqual(ga4ErrorResponse(new Ga4NotConnectedError())?.body.code, "ga4_not_connected");
  assert.equal(ga4ErrorResponse(new Ga4NoPropertyError())?.status, 409);
  const exp = ga4ErrorResponse(new GoogleAuthExpiredError());
  assert.equal(exp?.status, 401);
  assert.equal(exp?.body.code, "connection_expired");
  assert.equal(ga4ErrorResponse(new Error("boom")), null);
});
```

- [ ] **Step 2: Run** — `npm test` → FAIL (module missing).

- [ ] **Step 3: Implement**

`src/ga4/ga4Auth.ts`:

```ts
import { markGa4Expired, updateGa4Tokens } from "../clients/clientStore.js";
import type { Client } from "../clients/types.js";
import { GoogleAuthExpiredError, refreshAccessToken } from "../google/googleOAuth.js";

export class Ga4NotConnectedError extends Error {
  constructor() {
    super("GA4 isn't connected for this client — connect it from the client's profile.");
    this.name = "Ga4NotConnectedError";
  }
}

export class Ga4NoPropertyError extends Error {
  constructor() {
    super("GA4 is connected but no property is selected — pick one in the client's profile.");
    this.name = "Ga4NoPropertyError";
  }
}

/** A valid access token plus the client's selected property. Persists `expired` when Google rejects the refresh token, so every screen shows Reconnect instead of blanks. */
export async function requireGa4(client: Client): Promise<{ accessToken: string; propertyId: string }> {
  const conn = client.ga4Connection;
  if (conn?.status === "expired") throw new GoogleAuthExpiredError();
  if (!client.ga4Tokens || conn?.status !== "connected") throw new Ga4NotConnectedError();
  if (!conn.selectedPropertyId) throw new Ga4NoPropertyError();

  let accessToken = client.ga4Tokens.accessToken;
  if (new Date(client.ga4Tokens.expiresAt) <= new Date()) {
    try {
      const fresh = await refreshAccessToken(client.ga4Tokens.refreshToken);
      await updateGa4Tokens(client.id, fresh);
      accessToken = fresh.accessToken;
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) await markGa4Expired(client.id);
      throw err;
    }
  }
  return { accessToken, propertyId: conn.selectedPropertyId };
}

/** Maps GA4 connection problems to the JSON contract the frontend renders; null means "not a connection problem — treat as a normal 500". */
export function ga4ErrorResponse(err: unknown): { status: number; body: { ok: false; code: string; error: string } } | null {
  if (err instanceof GoogleAuthExpiredError) return { status: 401, body: { ok: false, code: "connection_expired", error: "GA4 connection expired, please reconnect." } };
  if (err instanceof Ga4NotConnectedError) return { status: 409, body: { ok: false, code: "ga4_not_connected", error: err.message } };
  if (err instanceof Ga4NoPropertyError) return { status: 409, body: { ok: false, code: "ga4_no_property", error: err.message } };
  return null;
}
```

`src/routes/ga4OAuth.ts`:

```ts
import { Router } from "express";
import { buildAuthorizeUrl, exchangeCode } from "../google/googleOAuth.js";
import { getGoogleAccountEmail } from "../gsc/gscApiClient.js";
import { listGa4Properties, matchGa4Property } from "../ga4/ga4ApiClient.js";
import { getClient, saveGa4Connection, selectGa4Property, toPublicClient } from "../clients/clientStore.js";
import { GA4_OAUTH_CALLBACK_PATH, GA4_OAUTH_REDIRECT_URI, GA4_OAUTH_SCOPES } from "../ga4/oauthConfig.js";

export const ga4OAuthRouter = Router();
const cfg = { redirectUri: GA4_OAUTH_REDIRECT_URI, scopes: GA4_OAUTH_SCOPES };

/** Full-page redirect (same pattern as GSC). try/catch matters: requireEnv throws synchronously when the env vars are missing, and an async Express 4 handler that throws crashes the process. */
ga4OAuthRouter.get("/api/ga4/authorize", async (req, res) => {
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId : "";
  const client = clientId ? await getClient(clientId) : undefined;
  if (!client) {
    res.status(400).send("Unknown client — save the client first, then connect Google Analytics.");
    return;
  }
  try {
    res.redirect(buildAuthorizeUrl(cfg, clientId));
  } catch (err) {
    console.error("[ga4-oauth-authorize]", err);
    res.status(500).send(`Could not start Google Analytics connect: ${err instanceof Error ? err.message : "Unknown error"}`);
  }
});

ga4OAuthRouter.get(GA4_OAUTH_CALLBACK_PATH, async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const clientId = typeof req.query.state === "string" ? req.query.state : "";
  const oauthError = typeof req.query.error === "string" ? req.query.error : "";
  if (oauthError) return res.redirect(`/?ga4ConnectError=${encodeURIComponent(oauthError)}`);
  if (!code || !clientId) return res.status(400).send("Missing code or state from Google's OAuth redirect.");
  const client = await getClient(clientId);
  if (!client) return res.status(400).send("That client no longer exists.");

  try {
    const tokens = await exchangeCode(cfg, code);
    const [email, properties] = await Promise.all([getGoogleAccountEmail(tokens.accessToken), listGa4Properties(tokens.accessToken)]);
    // Auto-select only an exact website match; otherwise the profile shows the picker.
    await saveGa4Connection(clientId, tokens, email, properties, matchGa4Property(properties, client.website));
    res.redirect(`/?ga4Connected=${encodeURIComponent(clientId)}`);
  } catch (err) {
    console.error("[ga4-oauth-callback]", err);
    res.redirect(`/?ga4ConnectError=${encodeURIComponent(err instanceof Error ? err.message : "Unknown error")}`);
  }
});

ga4OAuthRouter.post("/api/clients/:id/ga4/property", async (req, res) => {
  const propertyId = typeof req.body?.propertyId === "string" ? req.body.propertyId : "";
  try {
    const client = await selectGa4Property(req.params.id, propertyId);
    res.json({ ok: true, client: toPublicClient(client) });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Could not select property" });
  }
});
```

`src/routes/clients.ts`: import `disconnectGa4`, add `ga4: disconnectGa4` to `DISCONNECT_HANDLERS`, and change the error text to `"platform must be one of: kit, mailchimp, gsc, ga4"`.

`src/server.ts`: `import { ga4OAuthRouter } from "./routes/ga4OAuth.js";` and `app.use(ga4OAuthRouter);` after `gscOAuthRouter`.

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "Add GA4 OAuth routes, auth wrapper with expiry handling, property select, disconnect

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Profile UI — GA4 tile, property picker, expired banner

**Files:**
- Modify: `public/profile.js`, `public/styles.css` (small panel styles)
- No new automated test (browser code, no test harness); verify via steps below.

**Interfaces:**
- Consumes: `client.ga4Connection` (public shape), `POST /api/clients/:id/ga4/property`, `POST /api/clients/:id/disconnect {platform:"ga4"}`, `GET /api/ga4/authorize`.
- Produces: `window.renderReconnectBanner(container, platformLabel, authorizeUrl)` — shared expired-state renderer reused by Tasks 9–10 (define it in `profile.js`, which loads before `analytics.js`; confirm script order in `index.html`).

- [ ] **Step 1: Add the GA4 platform entry and authorize URL**

In `PLATFORMS` add after the `gsc` line:
```js
    { key: "ga4", label: "Google Analytics", live: true, standalone: true, domain: "analytics.google.com", accent: "#F9AB00" },
```
In `LIVE_OAUTH_AUTHORIZE_URL` add `ga4: "/api/ga4/authorize",`.

- [ ] **Step 2: Generalize standalone status and click handling**

Add helper near `renderPlatformGrid`:
```js
  function standaloneConn(key) {
    return key === "gsc" ? client.gscConnection : key === "ga4" ? client.ga4Connection : undefined;
  }
```
In `renderPlatformGrid`, replace the `if (p.standalone && p.key === "gsc") {…}` chain head with two branches — keep the existing GSC branch body unchanged and add before it:
```js
      if (p.standalone && p.key === "ga4") {
        const c = client.ga4Connection || { status: "not_connected" };
        const prop = (c.properties || []).find((x) => x.id === c.selectedPropertyId);
        active = c.status === "connected" && !!prop;
        if (c.status === "expired") statusText = "Connection expired — click to reconnect";
        else if (c.status === "connected") statusText = prop ? `Connected as ${c.accountEmail || "…"} — ${prop.name}` : `Connected as ${c.accountEmail || "…"} — choose a property below`;
        else statusText = "Not connected";
        if (c.status === "expired") tile.classList.add("is-expired");
      } else if (p.standalone && p.key === "gsc") {
```
(and change the following `} else if (p.live && isThisOne …` chain to continue from that `else if`).

In `handlePlatformClick`, replace the `if (platform.standalone) { … }` block with:
```js
    if (platform.standalone) {
      const conn = standaloneConn(platform.key);
      // Expired: the useful action is Reconnect, not Disconnect.
      if (conn?.status === "connected") {
        await disconnectPlatform(platform);
        return;
      }
      window.location.href = `${LIVE_OAUTH_AUTHORIZE_URL[platform.key]}?clientId=${encodeURIComponent(client.id)}`;
      return;
    }
```

- [ ] **Step 3: Add the panel and shared banner**

Append inside the IIFE, and call `renderGa4Panel()` at the end of `renderPlatformGrid()`:
```js
  window.renderReconnectBanner = function renderReconnectBanner(container, label, authorizeUrl) {
    container.innerHTML = `
      <div class="reconnect-banner" role="alert">
        <div><strong>${label} connection expired</strong><span>Google access needs to be renewed — this takes a few seconds.</span></div>
        <a class="dash-pill-btn" href="${authorizeUrl}">Reconnect</a>
      </div>`;
  };

  function renderGa4Panel() {
    let panel = document.getElementById("profile-ga4-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "profile-ga4-panel";
      panel.className = "profile-ga4-panel";
      els.platformGrid.insertAdjacentElement("afterend", panel);
    }
    const c = client.ga4Connection;
    panel.hidden = !c || c.status === "not_connected";
    if (panel.hidden) return;
    const authUrl = `/api/ga4/authorize?clientId=${encodeURIComponent(client.id)}`;
    if (c.status === "expired") {
      window.renderReconnectBanner(panel, "Google Analytics", authUrl);
      return;
    }
    const options = (c.properties || [])
      .map((p) => `<option value="${p.id}" ${p.id === c.selectedPropertyId ? "selected" : ""}>${p.name} — ${p.accountName} (${p.id})</option>`)
      .join("");
    panel.innerHTML = `
      <label class="profile-ga4-label" for="profile-ga4-select">GA4 property for ${client.name}</label>
      <select id="profile-ga4-select" class="dash-send-picker">
        <option value="" ${c.selectedPropertyId ? "" : "selected"} disabled>Choose a property…</option>${options}
      </select>
      <span class="profile-ga4-hint">${c.selectedPropertyId ? "Analytics and Dashboard read only from this property." : "No property matched this client's website automatically — pick the right one."}</span>`;
    panel.querySelector("select").addEventListener("change", async (e) => {
      try {
        const data = await api(`/api/clients/${client.id}/ga4/property`, "POST", { propertyId: e.target.value });
        client = data.client;
        render();
      } catch (err) {
        window.alert(err.message || "Could not select property");
      }
    });
  }
```

- [ ] **Step 4: Redirect params** — generalize `handleGscRedirectParams`: change its param handling to also cover `ga4Connected` / `ga4ConnectError`:
```js
    const connectedClientId = params.get("gscConnected") || params.get("ga4Connected");
    const connectError = params.get("gscConnectError") || params.get("ga4ConnectError");
    const which = params.get("ga4ConnectError") || params.get("ga4Connected") ? "Google Analytics" : "Google Search Console";
```
and use `which` in the alert text; extend the bottom regex to `(gscConnected|gscConnectError|ga4Connected|ga4ConnectError)`.

- [ ] **Step 5: Styles** — append to `public/styles.css`:
```css
.profile-ga4-panel { margin-top: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--dash-card-border); border-radius: 10px; background: var(--dash-card); }
.profile-ga4-label { font-size: 13px; color: var(--dash-text-secondary); }
.profile-ga4-hint { flex-basis: 100%; font-size: 12px; color: var(--dash-text-faint); }
.profile-platform-tile.is-expired { border-color: var(--dash-negative); }
.reconnect-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 12px 14px; border: 1px solid var(--dash-negative-border); background: var(--dash-negative-bg); border-radius: 10px; }
.reconnect-banner strong { display: block; color: var(--dash-text-primary); font-size: 14px; }
.reconnect-banner span { font-size: 12px; color: var(--dash-text-secondary); }
```

- [ ] **Step 6: Verify in the browser** — start the dev server with `preview_start` (create `.claude/launch.json` entry running `npm run dev` on port 3000 if none exists; it serves HTTPS when `certs/` exists). Open the Profile view. Check: a "Google Analytics" tile renders with "Not connected"; no console errors (`read_console_messages`); GSC tile unchanged. Then, with the user's Google account, click the tile → consent → return to Profile: tile shows the account, property auto-selected or picker shown; changing the picker persists after reload; clicking the tile again offers Disconnect. Expired state: edit `data/clients.json` locally to set `ga4Connection.status` to `"expired"` and confirm the banner and red tile, then restore.

- [ ] **Step 7: Commit**

```bash
git add public
git commit -m "Add GA4 tile, property picker and expired banner to client profile

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Campaign discovery route — then STOP for user review

**Files:**
- Create: `src/routes/ga4Data.ts` (initial version with the discovery route only), `src/ga4/ga4Data.ts` (initial: `discoverCampaigns`)
- Modify: `src/server.ts`
- Test: none new (thin glue over tested pieces).

**Interfaces:**
- Consumes: `requireGa4`, `ga4ErrorResponse`, `runGa4Report`, `getActiveClient`.
- Produces: `GET /api/ga4/discovery?days=90` → `{ ok:true, rows: { campaign, source, medium, sessions }[] }` for the active client; `withGa4(res, fn)` route helper (reused by Task 8).

- [ ] **Step 1: Implement** — `src/ga4/ga4Data.ts`:

```ts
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
```

`src/routes/ga4Data.ts`:

```ts
import { Router, type Response } from "express";
import { getActiveClient } from "../clients/clientStore.js";
import { ga4ErrorResponse } from "../ga4/ga4Auth.js";
import { discoverCampaigns } from "../ga4/ga4Data.js";

export const ga4DataRouter = Router();

/** Runs a GA4 handler, mapping connection problems to the structured contract and everything else to a 500. */
export async function withGa4(res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    res.json({ ok: true, ...(await fn() as object) });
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
```

Register in `src/server.ts` (`import { ga4DataRouter } …; app.use(ga4DataRouter);`).

- [ ] **Step 2: Typecheck** — `npm run typecheck` → PASS.

- [ ] **Step 3: Commit**

```bash
git add src
git commit -m "Add GA4 campaign discovery route

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: STOP — user review.** With each client active in turn (Thrive, Troncoso), run in the browser console `fetch("/api/ga4/discovery?days=90").then(r=>r.json())` (or `curl -k https://localhost:3000/api/ga4/discovery`), and show the user the `campaign/source/medium` values plus the matching recent send ids from `GET /api/dashboard/sends`. Confirm together that Mailchimp values start with the 10-hex campaign id and Kit values end with the broadcast id. **Do not start Task 7 until the user confirms the parse rules.** If the observed formats differ from the spec, revise Task 7's regexes and fixtures first.

---

### Task 7: Campaign id parsing and send join

**Files:**
- Create: `src/ga4/campaignId.ts`
- Test: `test/campaignId.test.ts`

**Interfaces:**
- Produces:
  - `parseCampaignSendId(platform: "Kit" | "Mailchimp", campaign: string): string | null`
  - `type CampaignRow = { campaign: string; sessions: number; engagedSessions: number; keyEvents: number }`
  - `type SendRef = { id: string; subject: string; sendAt: string; clickRate?: number; recipients?: number }`
  - `type JoinedSend = { send: SendRef; sessions: number; engagedSessions: number; keyEvents: number; engagementRate: number | null; campaigns: string[] }`
  - `joinCampaignsToSends(platform, rows: CampaignRow[], sends: SendRef[]): { matched: JoinedSend[]; unmatched: CampaignRow[] }` — rows sharing a send id are summed; `engagementRate = engaged/sessions` (null when sessions is 0); rows that don't parse OR parse to an id not in `sends` go to `unmatched`.

- [ ] **Step 1: Write the failing test** — `test/campaignId.test.ts` (real values from the user's GA4 reports)

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCampaignSendId, joinCampaignsToSends } from "../src/ga4/campaignId.js";

test("Mailchimp: leading 10-hex id", () => {
  assert.equal(parseCampaignSendId("Mailchimp", "c2b35e1cf2-EMAIL_CAMPAIGN_26_08_2026"), "c2b35e1cf2");
  assert.equal(parseCampaignSendId("Mailchimp", "834a310895-EMAIL_CAMPAIGN_Shindleman_8_26_2026"), "834a310895");
});

test("Kit: trailing numeric broadcast id", () => {
  assert.equal(parseCampaignSendId("Kit", "Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873"), "23280873");
});

test("non-send traffic never parses", () => {
  for (const v of ["(direct)", "(organic)", "(referral)", "(not set)", "trafficheap.cc", "(ai-assistant)", ""]) {
    assert.equal(parseCampaignSendId("Kit", v), null, v);
    assert.equal(parseCampaignSendId("Mailchimp", v), null, v);
  }
});

test("join: sums rows per send, computes engagement, keeps unknown ids and non-parsing rows unmatched", () => {
  const sends = [{ id: "23280873", subject: "How to Buy a Home", sendAt: "2026-09-12T13:00:00Z" }];
  const rows = [
    { campaign: "Thrive Retirement Insights: How to Buy a Home - 23280873", sessions: 100, engagedSessions: 60, keyEvents: 3 },
    { campaign: "Thrive Retirement Insights: How to Buy a Home - 23280873 ", sessions: 80, engagedSessions: 54, keyEvents: 1 },
    { campaign: "Old Send - 11111111", sessions: 5, engagedSessions: 1, keyEvents: 0 },
    { campaign: "(direct)", sessions: 999, engagedSessions: 10, keyEvents: 0 },
  ];
  const { matched, unmatched } = joinCampaignsToSends("Kit", rows, sends);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].sessions, 180);
  assert.equal(matched[0].keyEvents, 4);
  assert.equal(matched[0].engagementRate, 114 / 180);
  assert.deepEqual(unmatched.map((r) => r.campaign), ["Old Send - 11111111", "(direct)"]);
});

test("join: engagementRate is null (not 0) when a send has zero sessions", () => {
  const sends = [{ id: "834a310895", subject: "s", sendAt: "2026-09-23T00:00:00Z" }];
  const { matched } = joinCampaignsToSends("Mailchimp", [{ campaign: "834a310895-X", sessions: 0, engagedSessions: 0, keyEvents: 0 }], sends);
  assert.equal(matched[0].engagementRate, null);
});
```

- [ ] **Step 2: Run** — `npm test` → FAIL (module missing).

- [ ] **Step 3: Implement** — `src/ga4/campaignId.ts`

```ts
// Kit and Mailchimp both embed their own send id in utm_campaign at send time (we add no tags):
//   Mailchimp: "<10-hex campaign id>-<title>"     Kit: "<subject> - <numeric broadcast id>"
// Verified against real GA4 reports; confirmed with the user in the Task 6 review.
export type SendPlatform = "Kit" | "Mailchimp";

export function parseCampaignSendId(platform: SendPlatform, campaign: string): string | null {
  const m = platform === "Mailchimp" ? campaign.match(/^([0-9a-f]{10})-/) : campaign.match(/-\s*(\d{6,})\s*$/);
  return m ? m[1] : null;
}

export type CampaignRow = { campaign: string; sessions: number; engagedSessions: number; keyEvents: number };
export type SendRef = { id: string; subject: string; sendAt: string; clickRate?: number; recipients?: number };
export type JoinedSend = { send: SendRef; sessions: number; engagedSessions: number; keyEvents: number; engagementRate: number | null; campaigns: string[] };

export function joinCampaignsToSends(platform: SendPlatform, rows: CampaignRow[], sends: SendRef[]): { matched: JoinedSend[]; unmatched: CampaignRow[] } {
  const byId = new Map(sends.map((s) => [s.id, s]));
  const acc = new Map<string, JoinedSend>();
  const unmatched: CampaignRow[] = [];
  for (const row of rows) {
    const id = parseCampaignSendId(platform, row.campaign);
    const send = id ? byId.get(id) : undefined;
    if (!id || !send) {
      unmatched.push(row);
      continue;
    }
    const cur = acc.get(id) ?? { send, sessions: 0, engagedSessions: 0, keyEvents: 0, engagementRate: null, campaigns: [] };
    cur.sessions += row.sessions;
    cur.engagedSessions += row.engagedSessions;
    cur.keyEvents += row.keyEvents;
    cur.campaigns.push(row.campaign);
    acc.set(id, cur);
  }
  const matched = [...acc.values()].map((j) => ({ ...j, engagementRate: j.sessions > 0 ? j.engagedSessions / j.sessions : null }));
  return { matched, unmatched };
}
```

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ga4/campaignId.ts test/campaignId.test.ts
git commit -m "Add send-id parsing and campaign-to-send join for GA4

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: GA4 data endpoints (overview, channels, campaigns, pages) with fixtures

**Files:**
- Modify: `src/ga4/ga4Data.ts`, `src/routes/ga4Data.ts`
- Create: `src/ga4/fixtures.ts`
- Test: `test/ga4Data.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 7; `fetchDashboardSends` (`src/platform/platformData.ts`) for `BroadcastStat` (`id, subject, send_at, stats.click_rate, stats.recipients?`).
- Produces (all `range: "7d" | "28d" | "90d"`, default `28d`):
  - `GET /api/ga4/overview?range=` → `{ range, totals: Kpis, prior: Kpis, deltas: {sessions, engagedSessions, engagementRate|null, keyEvents}, trend: {date, sessions, engagedSessions}[], channels: {channel, sessions, engagedSessions, engagementRate|null, keyEvents}[] }` where `Kpis = { sessions, engagedSessions, engagementRate: number|null, keyEvents, avgSessionSeconds }`
  - `GET /api/ga4/campaigns?range=` → `{ matched: (JoinedSend & { clicksToSessions: number|null; processing: boolean })[], unmatched: CampaignRow[] }` sorted by `send.sendAt` desc. `processing` = sent less than 48h ago.
  - `GET /api/ga4/pages?range=&scope=all|organic` → `{ pages: { path, sessions, engagedSessions, engagementRate|null, keyEvents }[] }` (top 50 by sessions)
  - Pure exports for testing: `computeKpis(rows)`, `deltaOf(cur, prior)`, `rangeDates(range)`.
- Fixture mode: when `process.env.GA4_FIXTURES === "1"`, `requireGa4Safe` is bypassed and `runGa4Report` results come from `fixtures.ts` (keyed by dimension signature), so UI work needs no OAuth.

- [ ] **Step 1: Write the failing test** — `test/ga4Data.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeKpis, deltaOf, rangeDates } from "../src/ga4/ga4Data.js";

test("computeKpis: engagement rate is engaged/sessions and null with zero sessions", () => {
  const k = computeKpis([{ dims: [], metrics: [200, 90, 5, 40] }]); // sessions, engagedSessions, keyEvents, avgSessionDuration
  assert.equal(k.sessions, 200);
  assert.equal(k.engagementRate, 0.45);
  assert.equal(k.avgSessionSeconds, 40);
  assert.equal(computeKpis([]).engagementRate, null);
});

test("deltaOf: signed difference, null when either side is null", () => {
  assert.equal(deltaOf(10, 4), 6);
  assert.equal(deltaOf(null, 0.4), null);
  assert.equal(deltaOf(0.5, null), null);
});

test("rangeDates: current and prior windows are adjacent, equal length", () => {
  const r = rangeDates("7d", new Date("2026-09-30T12:00:00Z"));
  assert.deepEqual(r.current, { startDate: "2026-09-23", endDate: "2026-09-29" });
  assert.deepEqual(r.prior, { startDate: "2026-09-16", endDate: "2026-09-22" });
});
```

- [ ] **Step 2: Run** — `npm test` → FAIL (exports missing).

- [ ] **Step 3: Implement** — extend `src/ga4/ga4Data.ts`:

```ts
import { fetchDashboardSends } from "../platform/platformData.js";
import { joinCampaignsToSends, type CampaignRow, type SendPlatform } from "./campaignId.js";
import type { Ga4Row } from "./ga4ApiClient.js";
import { ga4Fixture } from "./fixtures.js";

export type Range = "7d" | "28d" | "90d";
const RANGE_DAYS: Record<Range, number> = { "7d": 7, "28d": 28, "90d": 90 };
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Current window ends yesterday (GA4 data for "today" is partial); prior is the adjacent equal-length window. */
export function rangeDates(range: Range, now = new Date()) {
  const days = RANGE_DAYS[range];
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  const priorEnd = new Date(start);
  priorEnd.setUTCDate(priorEnd.getUTCDate() - 1);
  const priorStart = new Date(priorEnd);
  priorStart.setUTCDate(priorStart.getUTCDate() - (days - 1));
  return {
    current: { startDate: iso(start), endDate: iso(end) },
    prior: { startDate: iso(priorStart), endDate: iso(priorEnd) },
  };
}

export type Kpis = { sessions: number; engagedSessions: number; engagementRate: number | null; keyEvents: number; avgSessionSeconds: number };

/** Metrics order for KPI reports: sessions, engagedSessions, keyEvents, averageSessionDuration. */
export function computeKpis(rows: Ga4Row[]): Kpis {
  const m = rows[0]?.metrics ?? [0, 0, 0, 0];
  return { sessions: m[0], engagedSessions: m[1], engagementRate: m[0] > 0 ? m[1] / m[0] : null, keyEvents: m[2], avgSessionSeconds: m[3] };
}

export function deltaOf(cur: number | null, prior: number | null): number | null {
  return cur === null || prior === null ? null : cur - prior;
}

const KPI_METRICS = ["sessions", "engagedSessions", "keyEvents", "averageSessionDuration"];
const TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** In fixture mode reports never touch Google — UI iteration without OAuth. */
async function report(client: Client, key: string, req: Omit<Parameters<typeof runGa4Report>[2], never>): Promise<Ga4Row[]> {
  if (process.env.GA4_FIXTURES === "1") return ga4Fixture(req.dimensions.join(","));
  const { accessToken, propertyId } = await requireGa4(client);
  return cached(`${client.id}:${propertyId}:${key}:${JSON.stringify(req)}`, () => runGa4Report(accessToken, propertyId, req));
}

export async function getOverview(client: Client, range: Range) {
  const { current, prior } = rangeDates(range);
  const [curRows, priorRows, byDate, byChannel] = await Promise.all([
    report(client, "kpi", { ...current, dimensions: [], metrics: KPI_METRICS }),
    report(client, "kpi", { ...prior, dimensions: [], metrics: KPI_METRICS }),
    report(client, "date", { ...current, dimensions: ["date"], metrics: ["sessions", "engagedSessions"], limit: 100 }),
    report(client, "channel", { ...current, dimensions: ["sessionDefaultChannelGroup"], metrics: KPI_METRICS, orderByMetric: "sessions", limit: 20 }),
  ]);
  const totals = computeKpis(curRows);
  const priorTotals = computeKpis(priorRows);
  return {
    range,
    totals,
    prior: priorTotals,
    deltas: {
      sessions: totals.sessions - priorTotals.sessions,
      engagedSessions: totals.engagedSessions - priorTotals.engagedSessions,
      engagementRate: deltaOf(totals.engagementRate, priorTotals.engagementRate),
      keyEvents: totals.keyEvents - priorTotals.keyEvents,
    },
    trend: byDate
      .map((r) => ({ date: `${r.dims[0].slice(0, 4)}-${r.dims[0].slice(4, 6)}-${r.dims[0].slice(6, 8)}`, sessions: r.metrics[0], engagedSessions: r.metrics[1] }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    channels: byChannel.map((r) => ({
      channel: r.dims[0],
      sessions: r.metrics[0],
      engagedSessions: r.metrics[1],
      engagementRate: r.metrics[0] > 0 ? r.metrics[1] / r.metrics[0] : null,
      keyEvents: r.metrics[2],
    })),
  };
}

export async function getCampaigns(client: Client, range: Range) {
  const platform = client.platformConnection?.platform as SendPlatform;
  if (platform !== "Kit" && platform !== "Mailchimp") {
    throw new Error("Connect Kit or Mailchimp for this client to see newsletter results.");
  }
  const { current } = rangeDates(range);
  const [rows, sends] = await Promise.all([
    report(client, "campaign", { ...current, dimensions: ["sessionCampaignName"], metrics: ["sessions", "engagedSessions", "keyEvents"], orderByMetric: "sessions", limit: 500 }),
    fetchDashboardSends(),
  ]);
  const campaignRows: CampaignRow[] = rows.map((r) => ({ campaign: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], keyEvents: r.metrics[2] }));
  const refs = sends.map((s) => ({ id: s.id, subject: s.subject, sendAt: s.send_at, clickRate: s.stats.click_rate, recipients: s.stats.recipients }));
  const { matched, unmatched } = joinCampaignsToSends(platform, campaignRows, refs);
  const now = Date.now();
  return {
    matched: matched
      .map((j) => {
        const recipients = j.send.recipients;
        const platformClicks = recipients && j.send.clickRate !== undefined ? Math.round((j.send.clickRate <= 1 ? j.send.clickRate : j.send.clickRate / 100) * recipients) : null;
        return {
          ...j,
          clicksToSessions: platformClicks && platformClicks > 0 ? j.sessions / platformClicks : null,
          processing: now - new Date(j.send.sendAt).getTime() < 48 * 3_600_000,
        };
      })
      .sort((a, b) => b.send.sendAt.localeCompare(a.send.sendAt)),
    unmatched: unmatched.filter((r) => !/^\(.*\)$/.test(r.campaign)).slice(0, 25),
  };
}

export async function getPages(client: Client, range: Range, scope: "all" | "organic") {
  const { current } = rangeDates(range);
  const rows = await report(client, `pages:${scope}`, {
    ...current,
    dimensions: ["landingPage"],
    metrics: ["sessions", "engagedSessions", "keyEvents"],
    orderByMetric: "sessions",
    limit: 50,
    dimensionFilter: scope === "organic" ? { field: "sessionDefaultChannelGroup", value: "Organic Search" } : undefined,
  });
  return {
    pages: rows.map((r) => ({ path: r.dims[0], sessions: r.metrics[0], engagedSessions: r.metrics[1], engagementRate: r.metrics[0] > 0 ? r.metrics[1] / r.metrics[0] : null, keyEvents: r.metrics[2] })),
  };
}
```
(also import `runGa4Report` in the existing import line of `ga4Data.ts`.)

`src/ga4/fixtures.ts` — canned rows shaped like the user's real reports, keyed by `dimensions.join(",")`:

```ts
import type { Ga4Row } from "./ga4ApiClient.js";

const day = (n: number) => {
  const d = new Date(Date.now() - (30 - n) * 86_400_000);
  return d.toISOString().slice(0, 10).replaceAll("-", "");
};

const FIXTURES: Record<string, Ga4Row[]> = {
  "": [{ dims: [], metrics: [3164, 1055, 41, 53] }],
  date: Array.from({ length: 28 }, (_, i) => ({ dims: [day(i + 2)], metrics: [70 + ((i * 37) % 90), 25 + ((i * 17) % 40)] })),
  sessionDefaultChannelGroup: [
    { dims: ["Direct"], metrics: [1657, 134, 9, 5] },
    { dims: ["Organic Search"], metrics: [1138, 670, 21, 109] },
    { dims: ["Email"], metrics: [310, 189, 8, 64] },
    { dims: ["Referral"], metrics: [84, 58, 3, 120] },
  ],
  sessionCampaignName: [
    { dims: ["Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873"], metrics: [180, 114, 5] },
    { dims: ["Thrive Retirement Insights: Should You Worry About Your Bonds as Rates Rise? - 23472231"], metrics: [130, 75, 2] },
    { dims: ["(direct)"], metrics: [1657, 134, 9] },
  ],
  landingPage: [
    { dims: ["/blog/how-to-buy-a-home"], metrics: [420, 260, 6] },
    { dims: ["/"], metrics: [388, 120, 4] },
    { dims: ["/blog/bonds-and-rates"], metrics: [201, 130, 3] },
    { dims: ["/about"], metrics: [95, 40, 1] },
  ],
};

export function ga4Fixture(dimensionKey: string): Ga4Row[] {
  return FIXTURES[dimensionKey] ?? [];
}
```
(In fixture mode `getCampaigns` still calls `fetchDashboardSends`, so matching needs real send ids; unmatched rows still render — acceptable for visual iteration, noted in the file header comment.)

Add routes to `src/routes/ga4Data.ts`:

```ts
import { getOverview, getCampaigns, getPages, type Range } from "../ga4/ga4Data.js";

const range = (v: unknown): Range => (v === "7d" || v === "90d" ? v : "28d");

ga4DataRouter.get("/api/ga4/overview", (req, res) => withGa4(res, async () => getOverview(await getActiveClient(), range(req.query.range))));
ga4DataRouter.get("/api/ga4/campaigns", (req, res) => withGa4(res, async () => getCampaigns(await getActiveClient(), range(req.query.range))));
ga4DataRouter.get("/api/ga4/pages", (req, res) =>
  withGa4(res, async () => getPages(await getActiveClient(), range(req.query.range), req.query.scope === "organic" ? "organic" : "all")),
);
```

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Commit**

```bash
git add src test
git commit -m "Add GA4 overview/campaigns/pages endpoints with cache and fixture mode

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Analytics view (UI)

**Files:**
- Create: `public/analytics.js`, `public/analytics.css`
- Modify: `public/index.html` (sidebar item, `#view-analytics` container, link CSS/JS), `public/dashboard.js` (`switchView`)
- Verification: browser (no harness for DOM code).

**Interfaces:**
- Consumes: Task 8 endpoints; `window.renderReconnectBanner` (Task 5); existing `dash-*` classes/variables.
- Produces: `window.initAnalyticsPage()` called from `switchView("analytics")`; shared `window.ga4Fetch(url)` that resolves to `{ ok:true,… }` or `{ ok:false, code, error }` (never throws on structured errors) — reused by Task 10.

**Page design (what the implementer builds):**
1. **Header** ("Analytics", subtitle "GA4 · <property name>") + range pills 7d / 28d / 90d (`dash-toggle-btn`).
2. **KPI row** (4 `dash-card dash-kpi`): Sessions, Engaged sessions, Engagement rate, Key events — each with a delta badge vs prior period (green/red via `--dash-good` / `--dash-negative`; "—" when delta is null; engagement-rate delta shown in percentage points).
3. **Trend chart card**: SVG area/line of sessions with a second lighter line for engaged sessions; hover shows a vertical guide, dots and a tooltip (date, sessions, engaged). Uses the same `viewBox` + `padL/padR/padT/padB` approach as `renderTrend` in `dashboard.js`.
4. **Channels card**: horizontal bars sorted by sessions; hovering a bar shows sessions / engagement rate / key events; bar color intensity encodes engagement rate; "Email" and "Organic Search" rows get an accent outline since they are the ones the studio influences.
5. **Newsletter performance card** (from `/api/ga4/campaigns`): sortable table (click headers): Send (subject + date), Sessions, Engaged %, Key events, "Clicks→sessions" ratio; a "still processing" chip for sends under 48h; small-count rows show plain integers; below the table a collapsed "Unmatched campaigns (n)" `<details>` list so nothing is hidden.
6. **Top landing pages card** (from `/api/ga4/pages`): All / Organic toggle, search box filtering paths client-side, sortable table with an inline bar for sessions; Organic view is the SEO-relevant lens (subtitle explains it).
7. **States**: `ga4_not_connected` → card "Connect Google Analytics in this client's profile" with a button that calls `switchView("profile")`; `ga4_no_property` → same pointing at the property picker; `connection_expired` → `renderReconnectBanner(container, "Google Analytics", "/api/ga4/authorize?clientId=…")`; loading → `loading-cat.gif` as in Dashboard; per-section errors isolated so one failing card doesn't blank the page; guard against stale responses with a request token (`const token = ++seq;` ignore results where `token !== seq`, and re-init on client change).

- [ ] **Step 1: Wire the view** — `index.html`: add a sidebar button after SEO:
```html
      <button type="button" class="sidebar-item" data-view="analytics">
        <svg class="sidebar-item-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M4 20 V10 M10 20 V4 M16 20 V13 M22 20 H2" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <span class="sidebar-item-label">Analytics</span>
      </button>
```
add `<div id="view-analytics" class="app-view" hidden><div id="analytics-root" class="dash-page"></div></div>` next to the other views, `<link rel="stylesheet" href="/analytics.css" />` in `<head>`, and `<script src="/analytics.js"></script>` after `profile.js`. In `dashboard.js` add `const viewAnalytics = document.getElementById("view-analytics");`, `viewAnalytics.hidden = view !== "analytics";` in `switchView`, and `if (view === "analytics" && window.initAnalyticsPage) window.initAnalyticsPage();`.

- [ ] **Step 2: Implement `public/analytics.js`** — an IIFE that (a) defines `window.ga4Fetch`, (b) renders the skeleton into `#analytics-root` (header, pills, five cards), (c) loads the four endpoints in parallel per range with the stale-response token, (d) renders each card via small pure functions (`renderKpis`, `renderTrend`, `renderChannels`, `renderCampaigns`, `renderPages`) returning HTML strings, escaping all GA4-derived text with an `escapeHtml` helper (campaign names and page paths are untrusted), and (e) attaches interactions (pill click → reload; table header sort; pages scope toggle + search; SVG hover). Number formats: `toLocaleString()` for counts, `(x*100).toFixed(1)+"%"` for rates, `m:ss` for durations. Reuse `escapeHtml`, `fmtDateShort` if `dashboard.js` exposes them globally (it declares them at top level — confirm with `grep -n "function escapeHtml\|function fmtDateShort" public/*.js`; otherwise define local copies).

- [ ] **Step 3: Styles `public/analytics.css`** — scoped under `#analytics-root` (grid for the two-column chart/channels row collapsing to one column under 900px; `.an-delta.is-up/.is-down`; `.an-bar` track/fill; sortable header cursor + arrow; sticky table header; chip styles; tooltip using `position:absolute` inside the chart card). Use existing variables only.

- [ ] **Step 4: Verify with fixtures** — run the dev server with `GA4_FIXTURES=1` (add an env line in a temporary shell: `GA4_FIXTURES=1 npm run dev` via `preview_start` with `env` in `.claude/launch.json`). Because fixture mode still requires an active client with `platformConnection.platform` of `Kit`/`Mailchimp` for the campaigns card, use the Thrive client. Check: Analytics view opens from the sidebar; KPI row, trend chart (hover tooltip works), channels bars, newsletter table (sort by each column), landing pages (All/Organic toggle, search) all render; `read_console_messages` shows no errors; resize to mobile preset (`resize_window`) and confirm the layout stacks and nothing overflows; take screenshots to share.

- [ ] **Step 5: Verify states** — without `GA4_FIXTURES`: a client with no GA4 shows the connect card; set `ga4Connection.status:"expired"` in `data/clients.json` (restore after) and confirm the reconnect banner appears in the Analytics view; with a real connection (user's Google account) confirm numbers match the GA4 UI for the same date range (spot-check sessions and one landing page).

- [ ] **Step 6: Commit**

```bash
git add public
git commit -m "Add Analytics view: KPIs, trend, channels, newsletter results, landing pages

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Dashboard "Post-click results" strip

**Files:**
- Modify: `public/index.html` (strip container inside `#dash-content`, after the KPI row), `public/dashboard.js` (render + hook into the existing overview load), `public/analytics.css` (strip styles; loaded globally)
- Verification: browser.

**Interfaces:**
- Consumes: `window.ga4Fetch`, `window.renderReconnectBanner`, `GET /api/ga4/campaigns?range=90d`, and the selected send id already tracked in `dashboard.js` (`kpis.selectedSendId`).
- Produces: a strip with cards for Sessions, Engagement rate, Key events, Clicks→sessions for the selected send.

- [ ] **Step 1: Markup** — add `<div id="dash-ga4-strip" class="dash-ga4-strip"></div>` right after the `.dash-kpi-row` in `#dash-content`.

- [ ] **Step 2: Render logic** — in `dashboard.js` add `renderPostClickStrip(sendId)`: calls `window.ga4Fetch("/api/ga4/campaigns?range=90d")` (cached per client in a module-level variable, invalidated when the active client changes), finds `matched` by `send.id === sendId`, and renders one of: metrics cards (sessions as integer, engagement rate `—` when null, key events, clicks→sessions as "0.62 sessions per platform click" with a tooltip explaining that a low ratio can indicate bot/prefetch clicks); **processing** chip when `processing` is true and no row exists yet ("Sent under 48h ago — GA4 is still processing"); **no sessions** message when the send is older than 48h and unmatched ("No GA4 sessions recorded for this send"); the shared reconnect banner on `connection_expired`; a quiet "Connect Google Analytics to see post-click results" link on `ga4_not_connected`/`ga4_no_property` (never an error box for a client who simply hasn't connected). Call it wherever the dashboard re-renders for a selected send; when the window is not "latest" (aggregate view), show the average sessions per send over the sends shown, clearly labeled.

- [ ] **Step 2b: Guard stale responses** — ignore the result when the send selection or client changed while the request was in flight.

- [ ] **Step 3: Verify** — fixtures run: pick the send whose id matches a fixture campaign and confirm the numbers; pick another and confirm the "no sessions"/"processing" states; expired banner via `clients.json` edit; not-connected client shows the quiet link; screenshot for the user. Confirm the existing Dashboard KPIs, chart and table are unaffected.

- [ ] **Step 4: Commit**

```bash
git add public
git commit -m "Add GA4 post-click results strip to Dashboard

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 11: GSC expired-state retrofit

**Files:**
- Modify: `src/gsc/gscOAuth.ts`, `src/routes/gscSiteAudit.ts`, `public/profile.js`, `public/seo.js` (where GSC sections render)
- Test: `test/gscExpiry.test.ts`

**Interfaces:**
- Produces: on `GoogleAuthExpiredError` during a GSC refresh, `markGscExpired(clientId)` persists `gscConnection.status = "expired"` and `gscSiteAudit` routes answer `401 { ok:false, code:"connection_expired" }`; the profile tile and the Site Audit GSC sections render the shared reconnect banner.

- [ ] **Step 1: Write the failing test** — `test/gscExpiry.test.ts` for the pure route-error mapping: export `gscErrorResponse(err)` from `src/gsc/gscOAuth.ts` returning `{status:401, body:{ok:false, code:"connection_expired", error:string}}` for `GoogleAuthExpiredError` and `null` otherwise; assert both branches.

- [ ] **Step 2: Run** — `npm test` → FAIL (export missing).

- [ ] **Step 3: Implement** — extend `GscConnection.status` in `types.ts` to `"not_connected" | "connected" | "expired"`; add `markGscExpired` to `clientStore.ts` (same shape as `markGa4Expired`, deleting `gscTokens`, keeping `sites`/`matchedSite`); in `getValidGscAccessToken` wrap the refresh in try/catch that calls `markGscExpired` on `GoogleAuthExpiredError` then rethrows; in `src/routes/gscSiteAudit.ts` catch blocks use `gscErrorResponse(err)` before the generic 500; in `profile.js` add an `expired` branch to the GSC tile status ("Connection expired — click to reconnect") and treat clicking an expired GSC tile as reconnect (already true: only `"connected"` disconnects); in `seo.js` where a GSC request fails with `code === "connection_expired"`, call `window.renderReconnectBanner(container, "Google Search Console", "/api/gsc/authorize?clientId=…")`.

- [ ] **Step 4: Run** — `npm test && npm run typecheck` → PASS.

- [ ] **Step 5: Verify in browser** — set `gscConnection.status:"expired"` locally, confirm the profile tile and the Site Audit Search Performance section show the reconnect banner (not blanks/zeros); restore the data; confirm a healthy GSC connection still loads all Site Audit GSC sections.

- [ ] **Step 6: Commit**

```bash
git add src public test
git commit -m "Show reconnect state when GSC refresh token expires

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Self-Review (run against the spec)

- **Spec coverage:** shared OAuth helper (T1) ✔; connection model/store/stripping (T2) ✔; Admin/Data clients + property match (T3) ✔; connect/callback/picker/disconnect + expiry (T4) ✔; profile tile/picker/banner (T5) ✔; discovery + user stop (T6) ✔; id parsing/join (T7) ✔; data endpoints, cache, states, fixtures (T8) ✔; Analytics view + broader dashboards incl. organic/landing pages (T9) ✔; Dashboard post-click strip (T10) ✔; GSC expired retrofit (T11) ✔. Explicit non-goals honored: no UTM tags, no publish/title changes.
- **Placeholders:** Tasks 9–10 describe UI composition in prose with exact endpoints, contracts, classes, states and verification rather than full DOM code, because the markup is design-heavy and must be verified visually against the live app; every contract they rely on (endpoint shapes, `ga4Fetch`, `renderReconnectBanner`) is defined in code in earlier tasks. If the executing reviewer wants full code, expand Task 9 Step 2 first.
- **Type consistency:** `Ga4Property`/`Ga4Connection`/`Ga4Tokens` (T2) used in T3–T5; `requireGa4`/`ga4ErrorResponse` (T4) used in T6/T8; `withGa4` (T6) reused in T8; `CampaignRow`/`SendRef`/`JoinedSend`/`joinCampaignsToSends` (T7) used in T8; `Range`, `getOverview/getCampaigns/getPages` (T8) match the routes and UI contracts.
- **Review Focus coverage:** expired refresh (T1 test, T4 tests, T5/T9/T10/T11 UI checks); property auto-match guard (T3 test); processing/no-row sends (T8 `processing`, T10 states); `(not set)`/spam never match (T7 test); tiny volumes/null rate (T7, T8 tests); empty report (T3 test); stale in-flight responses (T9/T10 guards).
