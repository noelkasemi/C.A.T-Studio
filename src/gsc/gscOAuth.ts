import { getClient, updateGscTokens } from "../clients/clientStore.js";
import type { Client, GscTokens } from "../clients/types.js";
import { GSC_OAUTH_REDIRECT_URI, GSC_OAUTH_SCOPES } from "./oauthConfig.js";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — see .env.example`);
  return value;
}

/** `state` carries the client id through Google's redirect the same way Kit's OAuth does — see src/kit/kitOAuth.ts. */
export function buildGscAuthorizeUrl(clientId: string): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", requireEnv("GSC_OAUTH_CLIENT_ID"));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", GSC_OAUTH_REDIRECT_URI);
  url.searchParams.set("scope", GSC_OAUTH_SCOPES);
  url.searchParams.set("state", clientId);
  // access_type=offline is required to get a refresh_token at all; prompt=consent forces
  // Google to reissue one even on a second connect attempt by the same Google account,
  // where it would otherwise silently omit it (already-granted consent isn't re-prompted).
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

type GoogleTokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number; // seconds
};

async function postToken(body: Record<string, string>): Promise<GoogleTokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Google token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<GoogleTokenResponse>;
}

function toGscTokens(resp: GoogleTokenResponse, existingRefreshToken?: string): GscTokens {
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

export async function exchangeCodeForTokens(code: string): Promise<GscTokens> {
  const resp = await postToken({
    client_id: requireEnv("GSC_OAUTH_CLIENT_ID"),
    client_secret: requireEnv("GSC_OAUTH_CLIENT_SECRET"),
    grant_type: "authorization_code",
    code,
    redirect_uri: GSC_OAUTH_REDIRECT_URI,
  });
  return toGscTokens(resp);
}

async function refreshTokens(refreshToken: string): Promise<GscTokens> {
  const resp = await postToken({
    client_id: requireEnv("GSC_OAUTH_CLIENT_ID"),
    client_secret: requireEnv("GSC_OAUTH_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  return toGscTokens(resp, refreshToken);
}

/** Returns a GSC access token guaranteed valid for immediate use, silently refreshing and persisting a new one first if expired. Throws if this client has never connected GSC. */
export async function getValidGscAccessToken(client: Client): Promise<string> {
  if (!client.gscTokens) {
    throw new Error(`${client.name} has not connected Google Search Console yet`);
  }
  if (new Date(client.gscTokens.expiresAt) > new Date()) {
    return client.gscTokens.accessToken;
  }
  const fresh = await refreshTokens(client.gscTokens.refreshToken);
  await updateGscTokens(client.id, fresh);
  return fresh.accessToken;
}

/** Re-reads the client from disk before refreshing, so it always sees the latest stored tokens rather than a possibly-stale in-memory copy. */
export async function getValidGscAccessTokenById(clientId: string): Promise<string> {
  const client = await getClient(clientId);
  if (!client) throw new Error("Client not found");
  return getValidGscAccessToken(client);
}
