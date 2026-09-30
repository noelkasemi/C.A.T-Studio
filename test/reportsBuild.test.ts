import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMonthlyReport, type Collectors } from "../src/reports/build.js";
import { GoogleAuthExpiredError } from "../src/google/googleOAuth.js";
import { Ga4NotConnectedError } from "../src/ga4/ga4Auth.js";
import type { Client } from "../src/clients/types.js";
import type { Metric, Section } from "../src/reports/types.js";

const client = { id: "c1", name: "Thrive", website: "https://www.thriveretire.com/", createdAt: "", guidelines: [{ id: "g", content: "Brand #00548b", createdAt: "" }], platformConnection: { platform: "Kit", status: "connected" } } as unknown as Client;
const m = (key: string, value: number, prior: number): Metric => ({ key, label: key, value, prior, yoy: null, format: "int" });
const ok = (id: Section["id"], metrics: Metric[]): Section => ({ id, title: id, available: true, metrics });
const collectors = (over: Partial<Collectors> = {}): Collectors => ({
  traffic: async () => ok("traffic", [m("a", 150, 100), m("b", 130, 100)]),
  search: async () => ok("search", [m("c", 300, 100), m("d", 70, 100)]),
  newsletter: async () => ok("newsletter", [m("e", 120, 100)]),
  linkedin: async () => ok("linkedin", [m("f", 200, 100)]),
  ...over,
});

test("buildMonthlyReport: four sections, call-outs, at most four highlights, brand and labels", async () => {
  const r = await buildMonthlyReport(client, "2026-09", collectors(), new Date("2026-10-05T12:00:00Z"));
  assert.deepEqual(r.sections.map((s) => s.id), ["traffic", "search", "newsletter", "linkedin"]);
  assert.equal(r.monthLabel, "September 2026");
  assert.deepEqual(r.compare, { priorLabel: "August 2026", yoyLabel: "September 2025" });
  assert.equal(r.brand.accent, "#00548b");
  assert.ok(r.callouts.length >= 5);
  assert.equal(r.highlights.length, 4);
  assert.equal(r.client.name, "Thrive");
});

test("buildMonthlyReport: a failing source degrades to an unavailable section with a reason; the rest survive", async () => {
  const r = await buildMonthlyReport(client, "2026-09", collectors({
    traffic: async () => { throw new GoogleAuthExpiredError(); },
    search: async () => { throw new Ga4NotConnectedError(); },
    newsletter: async () => { throw new Error("Kit API returned 500: boom"); },
  }));
  const by = Object.fromEntries(r.sections.map((s) => [s.id, s]));
  assert.equal(by.traffic.available, false);
  assert.match(String(by.traffic.reason), /expired/i);
  assert.match(String(by.search.reason), /connect/i);
  assert.match(String(by.newsletter.reason), /boom/);
  assert.equal(by.linkedin.available, true);
  assert.ok(r.callouts.every((c) => c.section === "linkedin"));
});

test("buildMonthlyReport: rejects a malformed month", async () => {
  await assert.rejects(() => buildMonthlyReport(client, "2026-13", collectors()), /month/i);
});

import { reasonFor } from "../src/reports/build.js";

test("reasonFor: platform outages read as temporary, not as raw error dumps", () => {
  assert.match(reasonFor(new Error('Mailchimp API GET /campaigns returned 503: {"type":"akamai_error_message"}')), /temporarily unavailable/i);
  assert.match(reasonFor(new Error("Kit API returned 502: bad gateway")), /temporarily unavailable/i);
  assert.match(reasonFor(new Error("something odd")), /something odd/);
});

test("buildMonthlyReport: a month-to-date report makes no call-outs against complete months", async () => {
  const mtd = await buildMonthlyReport(client, "2026-09", collectors(), new Date("2026-09-12T12:00:00Z"));
  assert.equal(mtd.monthToDate, true);
  assert.deepEqual(mtd.callouts, []);
  assert.deepEqual(mtd.highlights, []);
  const done = await buildMonthlyReport(client, "2026-09", collectors(), new Date("2026-10-05T12:00:00Z"));
  assert.equal(done.monthToDate, false);
  assert.ok(done.callouts.length > 0);
});
