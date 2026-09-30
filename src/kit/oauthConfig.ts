/**
 * Kit's OAuth app requires an HTTPS redirect URI even for localhost — see
 * the mkcert-based dev HTTPS setup in src/server.ts. The Kit OAuth callback route
 * (src/routes/kitOAuth.ts) registers at this same path and
 * should build its redirect_uri from this constant rather than a literal
 * string, so the two can't drift apart.
 */
export const KIT_OAUTH_CALLBACK_PATH = "/api/kit/callback";

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

/**
 * PUBLIC_BASE_URL overrides the redirect URI's origin — set this to a
 * cloudflared tunnel URL (e.g. https://random-words.trycloudflare.com) to
 * test whether Kit's OAuth server rejects "localhost" specifically, without
 * touching the localhost HTTPS setup used the rest of the time. Must match
 * whatever redirect URI is actually registered in Kit's app settings.
 */
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || `https://localhost:${PORT}`;

export const KIT_OAUTH_REDIRECT_URI = `${PUBLIC_BASE_URL}${KIT_OAUTH_CALLBACK_PATH}`;
