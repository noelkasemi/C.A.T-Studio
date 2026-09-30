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
