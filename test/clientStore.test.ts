import { test } from "node:test";
import assert from "node:assert/strict";
import { toPublicClient } from "../src/clients/clientStore.js";
import type { Client } from "../src/clients/types.js";

test("toPublicClient strips every token field including ga4Tokens", () => {
  const tokens = { accessToken: "a", refreshToken: "r", expiresAt: "2030-01-01T00:00:00Z" };
  const client = {
    id: "1", name: "n", createdAt: "", guidelines: [],
    platformConnection: { platform: "", status: "not_connected" },
    kitTokens: tokens, mailchimpTokens: tokens, gscTokens: tokens, ga4Tokens: tokens,
    ga4Connection: { status: "connected" },
  } as unknown as Client;
  const pub = toPublicClient(client) as Record<string, unknown>;
  for (const k of ["kitTokens", "mailchimpTokens", "gscTokens", "ga4Tokens"]) assert.equal(k in pub, false, k);
  assert.deepEqual(pub.ga4Connection, { status: "connected" });
});
