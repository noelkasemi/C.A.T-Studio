import { getClient, updateKitTokens } from "../clients/clientStore.js";
import type { Client, KitTokens } from "../clients/types.js";
import { KIT_OAUTH_REDIRECT_URI } from "./oauthConfig.js";
import { API_KEY_PREFIX } from "./kitApiClient.js";

const KIT_AUTHORIZE_URL = "https://api.kit.com/v4/oauth/authorize";
const KIT_TOKEN_URL = "https://api.kit.com/v4/oauth/token";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set — see .env.example`);
  return value;
}

/**
 * `state` carries the client id through Kit's redirect so the callback
 * knows which client record to attach the resulting tokens to. It's
 * regenerated per login attempt and only ever used within one browser
 * round trip, so a bare client id is sufficient here — there's no server
 * session to correlate it against.
 */
export function buildKitAuthorizeUrl(clientId: string): string {
  const url = new URL(KIT_AUTHORIZE_URL);
  url.searchParams.set("client_id", requireEnv("KIT_OAUTH_CLIENT_ID"));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", KIT_OAUTH_REDIRECT_URI);
  url.searchParams.set("state", clientId);
  return url.toString();
}

type KitTokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number; // seconds
};

/** Kit's token endpoint expects client_id/client_secret in the JSON body, not HTTP Basic Auth — confirmed with Kit support. */
async function postToken(body: Record<string, string>): Promise<KitTokenResponse> {
  const res = await fetch(KIT_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Kit token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<KitTokenResponse>;
}

function toKitTokens(resp: KitTokenResponse): KitTokens {
  return {
    accessToken: resp.access_token,
    refreshToken: resp.refresh_token,
    // Refresh a minute early rather than racing an exact-expiry request.
    expiresAt: new Date(Date.now() + (resp.expires_in - 60) * 1000).toISOString(),
  };
}

export async function exchangeCodeForTokens(code: string): Promise<KitTokens> {
  const resp = await postToken({
    client_id: requireEnv("KIT_OAUTH_CLIENT_ID"),
    client_secret: requireEnv("KIT_OAUTH_CLIENT_SECRET"),
    grant_type: "authorization_code",
    code,
    redirect_uri: KIT_OAUTH_REDIRECT_URI,
  });
  return toKitTokens(resp);
}

async function refreshTokens(refreshToken: string): Promise<KitTokens> {
  const resp = await postToken({
    client_id: requireEnv("KIT_OAUTH_CLIENT_ID"),
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  return toKitTokens(resp);
}

/**
 * Returns a Kit access token guaranteed valid for immediate use, silently
 * refreshing and persisting a new one first if the stored token has
 * expired. Throws if this client has never completed Kit OAuth.
 */
export async function getValidKitAccessToken(client: Client): Promise<string> {
  if (!client.kitTokens) {
    throw new Error(`${client.name} has not connected Kit yet`);
  }
  if (client.kitTokens.apiKey) return API_KEY_PREFIX + client.kitTokens.accessToken;
  if (new Date(client.kitTokens.expiresAt) > new Date()) {
    return client.kitTokens.accessToken;
  }
  const fresh = await refreshTokens(client.kitTokens.refreshToken);
  await updateKitTokens(client.id, fresh);
  return fresh.accessToken;
}

/** Re-reads the client from disk before refreshing, so it always sees the latest stored tokens rather than a possibly-stale in-memory copy. */
export async function getValidKitAccessTokenById(clientId: string): Promise<string> {
  const client = await getClient(clientId);
  if (!client) throw new Error("Client not found");
  return getValidKitAccessToken(client);
}
