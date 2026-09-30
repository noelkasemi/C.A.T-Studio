import { getClient, markGscExpired, updateGscTokens } from "../clients/clientStore.js";
import type { Client, GscTokens } from "../clients/types.js";
import { GSC_OAUTH_REDIRECT_URI, GSC_OAUTH_SCOPES } from "./oauthConfig.js";
import { buildAuthorizeUrl, exchangeCode, GoogleAuthExpiredError, refreshAccessToken } from "../google/googleOAuth.js";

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
  try {
    const fresh = await refreshAccessToken(client.gscTokens.refreshToken);
    await updateGscTokens(client.id, fresh);
    return fresh.accessToken;
  } catch (err) {
    // Testing-mode Google apps expire refresh tokens after ~7 days — persist that so screens show Reconnect.
    if (err instanceof GoogleAuthExpiredError) await markGscExpired(client.id);
    throw err;
  }
}

/** Maps an expired Google connection to the JSON contract the frontend renders; null means "not a connection problem". */
export function gscErrorResponse(err: unknown): { status: number; body: { ok: false; code: string; error: string } } | null {
  if (err instanceof GoogleAuthExpiredError) {
    return { status: 401, body: { ok: false, code: "connection_expired", error: "Google Search Console connection expired, please reconnect." } };
  }
  return null;
}

/** Re-reads the client from disk before refreshing, so it always sees the latest stored tokens rather than a possibly-stale in-memory copy. */
export async function getValidGscAccessTokenById(clientId: string): Promise<string> {
  const client = await getClient(clientId);
  if (!client) throw new Error("Client not found");
  return getValidGscAccessToken(client);
}
