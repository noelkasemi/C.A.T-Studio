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
 * Per-URL Google URL Inspection results, cached because the Inspection API is
 * one call per URL with a daily/per-minute quota — re-inspecting every known
 * URL on every audit run isn't viable for a ~150-page site. Entries older
 * than 48h are treated as stale by getIndexCoverage and re-inspected on the
 * next refresh.
 */
export type GscIndexInspectionCache = {
  results: Record<string, { verdict: "indexed" | "excluded"; reason?: string; inspectedAt: string }>;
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
  platformConnection: PlatformConnection;
  kitTokens?: KitTokens;
  mailchimpTokens?: MailchimpTokens;
  gscIndexInspectionCache?: GscIndexInspectionCache;
  /**
   * Exactly one client is active at a time — the one Compose/Dashboard/
   * Analyze/SEO currently operate against, since those pages don't yet have
   * their own per-page client picker (see CLAUDE.md step 5, not yet built).
   */
  isActive?: boolean;
};

/** The shape returned to the browser — same as Client but with tokens stripped. */
export type PublicClient = Omit<Client, "kitTokens" | "mailchimpTokens">;
