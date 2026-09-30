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
