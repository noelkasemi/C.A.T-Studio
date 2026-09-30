import { test } from "node:test";
import assert from "node:assert/strict";
import { brandFor } from "../src/reports/brand.js";
import type { Client } from "../src/clients/types.js";

const client = (over: Partial<Client>): Client => ({ id: "1", name: "C", createdAt: "", guidelines: [], platformConnection: { platform: "", status: "not_connected" }, ...over }) as Client;
const g = (content: string) => [{ id: "g", content, createdAt: "" }];

test("brandFor: first real brand color wins over near-white/near-black neutrals", () => {
  const b = brandFor(client({ guidelines: g("- Brand blue: #00548b | CTA black: #1e1e1e | light card bg: #fafafa / #e3e3e3"), website: "https://www.thriveretire.com/" }));
  assert.equal(b.accent, "#00548b");
  assert.match(b.logoUrl!, /thriveretire\.com/);
});

test("brandFor: uses the latest guidelines snapshot", () => {
  const b = brandFor(client({ guidelines: [{ id: "a", content: "#ff0000", createdAt: "" }, { id: "b", content: "accent #0a66c2", createdAt: "" }] }));
  assert.equal(b.accent, "#0a66c2");
});

test("brandFor: no colors or a bad website falls back gracefully", () => {
  const b = brandFor(client({ guidelines: g("no colors here"), website: "not a url ::" }));
  assert.equal(b.accent, "#4fa3e3");
  assert.equal(b.logoUrl, null);
  assert.equal(brandFor(client({})).accent, "#4fa3e3");
});
