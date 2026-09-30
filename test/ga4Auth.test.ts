import { test } from "node:test";
import assert from "node:assert/strict";
import { requireGa4, ga4ErrorResponse, Ga4NotConnectedError, Ga4NoPropertyError } from "../src/ga4/ga4Auth.js";
import { GoogleAuthExpiredError } from "../src/google/googleOAuth.js";
import type { Client } from "../src/clients/types.js";

const base = { id: "c1", name: "T", createdAt: "", guidelines: [], platformConnection: { platform: "", status: "not_connected" } } as unknown as Client;
const future = new Date(Date.now() + 3_600_000).toISOString();
const tokens = { accessToken: "a", refreshToken: "r", expiresAt: future };

test("requireGa4: never connected", async () => {
  await assert.rejects(() => requireGa4(base), Ga4NotConnectedError);
});

test("requireGa4: expired status surfaces as GoogleAuthExpiredError without hitting Google", async () => {
  const c = { ...base, ga4Connection: { status: "expired" } } as Client;
  await assert.rejects(() => requireGa4(c), GoogleAuthExpiredError);
});

test("requireGa4: connected but no property selected", async () => {
  const c = { ...base, ga4Tokens: tokens, ga4Connection: { status: "connected", selectedPropertyId: null } } as Client;
  await assert.rejects(() => requireGa4(c), Ga4NoPropertyError);
});

test("requireGa4: returns token + property when healthy", async () => {
  const c = { ...base, ga4Tokens: tokens, ga4Connection: { status: "connected", selectedPropertyId: "123" } } as Client;
  assert.deepEqual(await requireGa4(c), { accessToken: "a", propertyId: "123" });
});

test("ga4ErrorResponse maps typed errors to codes/statuses, passes others through as null", () => {
  assert.deepEqual(ga4ErrorResponse(new Ga4NotConnectedError())?.body.code, "ga4_not_connected");
  assert.equal(ga4ErrorResponse(new Ga4NoPropertyError())?.status, 409);
  const exp = ga4ErrorResponse(new GoogleAuthExpiredError());
  assert.equal(exp?.status, 401);
  assert.equal(exp?.body.code, "connection_expired");
  assert.equal(ga4ErrorResponse(new Error("boom")), null);
});

test("requireGa4: concurrent callers with an expired token share ONE refresh (single-flight)", async () => {
  process.env.GSC_OAUTH_CLIENT_ID = "cid";
  process.env.GSC_OAUTH_CLIENT_SECRET = "secret";
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return new Response('{"access_token":"fresh","expires_in":3600}', { status: 200 });
  }) as typeof fetch;
  try {
    const c = { ...base, id: "no-such-client", ga4Tokens: { ...tokens, expiresAt: new Date(Date.now() - 1000).toISOString() }, ga4Connection: { status: "connected", selectedPropertyId: "9" } } as Client;
    const results = await Promise.all([requireGa4(c), requireGa4(c), requireGa4(c)]);
    assert.equal(calls, 1);
    for (const r of results) assert.deepEqual(r, { accessToken: "fresh", propertyId: "9" });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("requireGa4: a failing persistence step never masks GoogleAuthExpiredError", async () => {
  process.env.GSC_OAUTH_CLIENT_ID = "cid";
  process.env.GSC_OAUTH_CLIENT_SECRET = "secret";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"invalid_grant"}', { status: 400 })) as typeof fetch;
  try {
    // Unknown client id → markGa4Expired throws "Client not found"; the caller must still see the expiry.
    const c = { ...base, id: "no-such-client", ga4Tokens: { ...tokens, expiresAt: new Date(Date.now() - 1000).toISOString() }, ga4Connection: { status: "connected", selectedPropertyId: "9" } } as Client;
    await assert.rejects(() => requireGa4(c), GoogleAuthExpiredError);
  } finally {
    globalThis.fetch = realFetch;
  }
});
