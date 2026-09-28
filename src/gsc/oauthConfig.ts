/**
 * Google's OAuth app accepts plain HTTP for localhost redirect URIs (an
 * explicit exception in their console, unlike Kit which requires HTTPS
 * everywhere) — but this app already serves HTTPS locally once the mkcert
 * cert exists (see src/server.ts), so GSC reuses that same origin rather
 * than special-casing itself like Mailchimp's 127.0.0.1 requirement does.
 */
export const GSC_OAUTH_CALLBACK_PATH = "/api/gsc/callback";

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || `https://localhost:${PORT}`;

export const GSC_OAUTH_REDIRECT_URI = `${PUBLIC_BASE_URL}${GSC_OAUTH_CALLBACK_PATH}`;

/** Read-only Search Console access, plus the minimum needed to show which Google account is connected. */
export const GSC_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "openid",
].join(" ");
