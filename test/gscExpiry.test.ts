import { test } from "node:test";
import assert from "node:assert/strict";
import { gscErrorResponse } from "../src/gsc/gscOAuth.js";
import { GoogleAuthExpiredError } from "../src/google/googleOAuth.js";

test("gscErrorResponse: expired Google token maps to a 401 connection_expired payload", () => {
  const r = gscErrorResponse(new GoogleAuthExpiredError());
  assert.equal(r?.status, 401);
  assert.equal(r?.body.ok, false);
  assert.equal(r?.body.code, "connection_expired");
});

test("gscErrorResponse: any other error is not a connection problem", () => {
  assert.equal(gscErrorResponse(new Error("boom")), null);
});
