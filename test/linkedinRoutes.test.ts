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

import { choosePerson } from "../src/routes/linkedin.js";
import type { ParsedUpload } from "../src/linkedin/types.js";

const john = [{ id: "john", name: "John", aliases: ["John Troncoso"] }];
const profile = (nameHint: string | null): ParsedUpload => ({ kind: "profile", nameHint, from: "2026-09-01", to: "2026-09-30", daily: {}, newFollowers: {}, followerTotal: null, discovery: null, posts: [], demographics: [] });

test("choosePerson: a profile export naming someone else is never attributed to the only person", () => {
  assert.equal(choosePerson(john, profile("John Troncoso, CFP®"))?.id, "john");
  assert.equal(choosePerson(john, profile("Someone Else"))?.id ?? null, null);
  assert.equal(choosePerson(john, profile(null)), null);
});

test("choosePerson: files with no name inside default to the client's only person", () => {
  assert.equal(choosePerson(john, { kind: "waalaxy", outreachDaily: {} })?.id, "john");
  assert.equal(choosePerson(john, { kind: "weekly", batches: [], warnings: [] })?.id, "john");
  const two = [...john, { id: "mike", name: "Mike", aliases: [] }];
  assert.equal(choosePerson(two, { kind: "waalaxy", outreachDaily: {} }), null);
});
