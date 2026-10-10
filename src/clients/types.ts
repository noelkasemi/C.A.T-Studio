/**
 * Client data model — one record per agency client. See CLAUDE.md / the
 * multi-client generalization plan: step 1 (data model) and step 2 (Kit
 * OAuth) are done. Platform adapters (step 3), generalized templates
 * (step 4) and segment targeting (step 5) all read from this record once
 * they exist.
 */

export type GuidelinesSnapshot = {
  id: string;
  content: string;
  createdAt: string;
};

export type PlatformConnection = {
  platform: string;
  status: "not_connected" | "connected";
  /** The connected account's display name (e.g. Kit's account.name), once OAuth has completed. */
  accountName?: string;
  /** How Kit was connected: a pasted API key or the OAuth login. */
  method?: "api-key" | "oauth";
};

/**
 * OAuth tokens for this client's Kit account. Never sent to the browser —
 * routes/clients.ts strips this field before returning a Client over the
 * API. See src/kit/kitOAuth.ts for the authorize/exchange/refresh flow.
 */
export type KitTokens = {
  accessToken: string;
  refreshToken: string;
  /** ISO timestamp; refresh proactively once this has passed. */
  expiresAt: string;
  /** True when accessToken is a pasted Kit API key (sent as X-Kit-Api-Key, never refreshed) rather than an OAuth token. */
  apiKey?: boolean;
};

/**
 * OAuth token for this client's Mailchimp account. Never sent to the
 * browser — same stripping as kitTokens. No refresh token/expiry: unlike
 * Kit, Mailchimp access tokens don't expire unless the user revokes access.
 * `dc` (the account's datacenter, e.g. "us21") has no fixed value across
 * accounts and must prefix every API call's host — see
 * src/mailchimp/mailchimpOAuth.ts.
 */
export type MailchimpTokens = {
  accessToken: string;
  dc: string;
};

/**
 * OAuth tokens for this client's Google Search Console access. Never sent to
 * the browser — same stripping as kitTokens. Uses the read-only Search
 * Console scope only (no write access is needed anywhere in this app).
 */
export type GscTokens = {
  accessToken: string;
  refreshToken: string;
  /** ISO timestamp; refresh proactively once this has passed. */
  expiresAt: string;
};

/**
 * Google Search Console, unlike Kit/Mailchimp, isn't a newsletter-sending
 * platform and isn't exclusive with one — a client can have both a
 * PlatformConnection (Kit or Mailchimp) and a GscConnection at once, so this
 * is tracked as its own field rather than folded into platformConnection.
 */
export type GscConnection = {
  status: "not_connected" | "connected" | "expired";
  /** The connected Google account's email, shown in the UI the same way Kit's account name is. */
  accountEmail?: string;
  /**
   * Every verified Search Console property the connected Google account can read, e.g.
   * "https://example.com/" — fetched once at connect time. Kept for reference only; since
   * one Google login can see many different clients' properties, nothing should read GSC
   * data from this raw list — use `matchedSite` instead.
   */
  sites?: string[];
  /** The one property in `sites` (if any) whose domain matches this client's own `website` field — see matchGscSite in src/gsc/gscApiClient.ts. Null when connected but no property matched. */
  matchedSite?: string | null;
};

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
  /** The one property whose web stream matches this client's own website (see matchGa4Property); null when the Google login can't see one. The login's other properties are never stored. */
  selectedPropertyId?: string | null;
  propertyName?: string;
};

export type Client = {
  id: string;
  name: string;
  createdAt: string;
  /**
   * The client's own site. Used today to auto-derive the avatar shown in
   * the sidebar (via the site's favicon) so it's obvious at a glance which
   * client is active; also the natural thing for a future AI pass to read
   * directly to understand a client's brand/voice/business, once that's built.
   */
  website?: string;
  guidelines: GuidelinesSnapshot[];
  /** Optional rules for how this client's long-form articles are written (separate from brand guidelines). Empty = the universal default rules apply. Versioned like `guidelines`. */
  articleGuidelines?: GuidelinesSnapshot[];
  platformConnection: PlatformConnection;
  kitTokens?: KitTokens;
  /** Opt-in: serve this client's Kit data through the machine's Claude.ai Kit connector (one account only). Without it, a Kit client with no tokens gets an error instead of someone else's data. */
  kitViaMcp?: boolean;
  mailchimpTokens?: MailchimpTokens;
  gscConnection?: GscConnection;
  gscTokens?: GscTokens;
  gscIndexInspectionCache?: GscIndexInspectionCache;
  ga4Connection?: Ga4Connection;
  ga4Tokens?: Ga4Tokens;
  /**
   * Exactly one client is active at a time — the one Compose/Dashboard/
   * Analyze/SEO currently operate against, since those pages don't yet have
   * their own per-page client picker (see CLAUDE.md step 5, not yet built).
   */
  isActive?: boolean;
};

/** The shape returned to the browser — same as Client but with tokens stripped. */
export type PublicClient = Omit<Client, "kitTokens" | "mailchimpTokens" | "gscTokens" | "ga4Tokens">;
