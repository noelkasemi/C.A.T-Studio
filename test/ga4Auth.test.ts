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
