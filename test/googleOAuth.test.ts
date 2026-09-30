import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuthorizeUrl, refreshAccessToken, GoogleAuthExpiredError } from "../src/google/googleOAuth.js";

process.env.GSC_OAUTH_CLIENT_ID = "cid";
process.env.GSC_OAUTH_CLIENT_SECRET = "secret";

test("buildAuthorizeUrl: carries scopes, state, offline access and forced consent", () => {
  const url = new URL(buildAuthorizeUrl({ redirectUri: "https://localhost:3000/cb", scopes: "a b" }, "client-1"));
  assert.equal(url.searchParams.get("scope"), "a b");
  assert.equal(url.searchParams.get("state"), "client-1");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("redirect_uri"), "https://localhost:3000/cb");
});

test("refreshAccessToken: invalid_grant becomes GoogleAuthExpiredError", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"invalid_grant"}', { status: 400 })) as typeof fetch;
  try {
    await assert.rejects(() => refreshAccessToken("r"), GoogleAuthExpiredError);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("refreshAccessToken: keeps the existing refresh token when Google omits one", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"access_token":"new","expires_in":3600}', { status: 200 })) as typeof fetch;
  try {
    const t = await refreshAccessToken("keep-me");
    assert.equal(t.accessToken, "new");
    assert.equal(t.refreshToken, "keep-me");
  } finally {
    globalThis.fetch = realFetch;
  }
});
