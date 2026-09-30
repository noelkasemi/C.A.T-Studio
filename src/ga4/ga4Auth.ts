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
    super("GA4 is connected, but this Google login can't see a property matching the client's website. Check the website field in the profile, or connect with an account that has access, then reconnect.");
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
