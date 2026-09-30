import { test } from "node:test";
import assert from "node:assert/strict";
import { createPreviewCache } from "../src/routes/linkedin.js";

test("preview cache: entries expire, are client-bound and deletable", () => {
  let now = 1000;
  const cache = createPreviewCache(500, () => now);
  const id = cache.put({ clientId: "c1", value: 1 });
  assert.equal(cache.take(id)?.clientId, "c1");
  cache.delete(id);
  assert.equal(cache.take(id), undefined);
  const id2 = cache.put({ clientId: "c2" });
  now += 501;
  assert.equal(cache.take(id2), undefined);
  assert.equal(cache.take("nope"), undefined);
});
