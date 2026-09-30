import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeTraffic, shapeSearch, shapeNewsletter, shapeLinkedin, totalsFromRows } from "../src/reports/shape.js";
import { buildLinkedinForWindow } from "../src/linkedin/summary.js";
import { emptyClient, emptyPerson } from "../src/linkedin/store.js";

const k = (sessions: number, engaged: number, keyEvents = 0, avg = 60) => ({ sessions, engagedSessions: engaged, engagementRate: sessions > 0 ? engaged / sessions : null, keyEvents, avgSessionSeconds: avg });
const metric = (s: { metrics: Array<{ key: string; value: number | null; prior: number | null; yoy: number | null }> }, key: string) => s.metrics.find((m) => m.key === key)!;

test("shapeTraffic: metrics wire value/prior/yoy; channels carry prior sessions; unknown baselines stay null", () => {
  const s = shapeTraffic({
    cur: k(200, 100, 4), prior: k(100, 40, 0), yoy: null,
    channelsCur: [{ channel: "Email", sessions: 60, engagedSessions: 40, keyEvents: 1 }, { channel: "Direct", sessions: 100, engagedSessions: 20, keyEvents: 0 }],
    channelsPrior: [{ channel: "Email", sessions: 30, engagedSessions: 10, keyEvents: 0 }],
    daily: [{ date: "2026-09-01", sessions: 5, engagedSessions: 2 }],
    pages: [{ path: "/a", sessions: 50, engagedSessions: 25, keyEvents: 1 }],
  });
  assert.equal(s.available, true);
  assert.deepEqual([metric(s, "sessions").value, metric(s, "sessions").prior, metric(s, "sessions").yoy], [200, 100, null]);
  assert.equal(metric(s, "engagementRate").value, 0.5);
  const email = (s.channels as Array<{ channel: string; sessions: number; priorSessions: number | null; engagementRate: number | null }>).find((c) => c.channel === "Email")!;
  assert.deepEqual([email.sessions, email.priorSessions, email.engagementRate], [60, 30, 40 / 60]);
  assert.equal((s.channels as Array<{ channel: string; priorSessions: number | null }>).find((c) => c.channel === "Direct")!.priorSessions, null);
  assert.equal((s.pages as Array<{ engagementRate: number }>)[0].engagementRate, 0.5);
});

test("totalsFromRows: sums clicks/impressions, ctr from them, position weighted by impressions; empty → null", () => {
  const t = totalsFromRows([{ clicks: 10, impressions: 100, position: 5 }, { clicks: 0, impressions: 300, position: 9 }])!;
  assert.deepEqual([t.clicks, t.impressions, t.ctr, t.position], [10, 400, 0.025, 8]);
  assert.equal(totalsFromRows([]), null);
  assert.equal(totalsFromRows([{ clicks: 0, impressions: 0, position: 0 }])!.ctr, null);
});

test("shapeSearch: metrics, top lists capped at 10, rising queries, partial passthrough", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ keys: [`q${i}`], clicks: n - i, impressions: 100 + i, ctr: 0.01, position: 10 }));
  const s = shapeSearch({
    totalsCur: [{ clicks: 511, impressions: 10000, position: 10.9 }], totalsPrior: [{ clicks: 395, impressions: 9000, position: 12 }], totalsYoy: [],
    daily: [{ keys: ["2026-09-01"], clicks: 3, impressions: 90 }], pages: rows(15), queriesCur: rows(15), queriesPrior: [], partial: true,
  });
  assert.equal(metric(s, "clicks").value, 511);
  assert.equal(metric(s, "clicks").prior, 395);
  assert.equal(metric(s, "clicks").yoy, null);
  assert.equal(metric(s, "ctr").value, 511 / 10000);
  assert.equal((s.topPages as unknown[]).length, 10);
  assert.equal((s.topQueries as unknown[]).length, 10);
  assert.equal(s.partial, true);
  assert.equal((s.risingQueries as unknown[]).length, 5);
  assert.deepEqual(s.daily, [{ date: "2026-09-01", clicks: 3, impressions: 90 }]);
});

const send = (id: string, sendAt: string, recipients: number, openRate: number, clickRate: number) => ({ id, subject: `S${id}`, sendAt, status: "sent", recipients, openRate, clickRate });

test("shapeNewsletter: only sends inside the month, recipient-weighted rates, GA4 sessions joined by id", () => {
  const s = shapeNewsletter({
    sends: [send("1", "2026-09-05T13:00:00Z", 100, 0.5, 0.1), send("2", "2026-09-19T13:00:00Z", 300, 0.3, 0.05), send("3", "2026-08-29T13:00:00Z", 100, 0.9, 0.9)],
    prevSends: [send("3", "2026-08-29T13:00:00Z", 100, 0.4, 0.2)],
    window: { start: "2026-09-01", end: "2026-09-30" }, prevWindow: { start: "2026-08-01", end: "2026-08-31" },
    sessionsBySendId: { "1": 40 }, subscribers: 1207, netGrowth: 10,
  });
  assert.equal((s.sends as unknown[]).length, 2);
  assert.equal(metric(s, "sends").value, 2);
  assert.equal(metric(s, "openRate").value, (100 * 0.5 + 300 * 0.3) / 400);
  assert.equal(metric(s, "openRate").prior, 0.4);
  assert.equal(metric(s, "sessions").value, 40);
  assert.equal(metric(s, "subscribers").value, 1207);
  const listed = s.sends as Array<{ id: string; sessions: number | null }>;
  assert.deepEqual(listed.map((x) => [x.id, x.sessions]), [["1", 40], ["2", null]]);
});

test("shapeNewsletter: no sends in the month is unavailable, not zeros", () => {
  const s = shapeNewsletter({ sends: [], prevSends: [], window: { start: "2026-09-01", end: "2026-09-30" }, prevWindow: { start: "2026-08-01", end: "2026-08-31" }, sessionsBySendId: {}, subscribers: null, netGrowth: null });
  assert.equal(s.available, false);
  assert.match(String(s.reason), /no newsletters/i);
});

test("shapeLinkedin: per-person and page metrics from an explicit window; empty store is unavailable", () => {
  const cd = emptyClient([{ id: "john", name: "John", aliases: [] }]);
  cd.persons["john"] = { ...emptyPerson(), daily: { "2026-09-10": { impressions: 100, engagements: 5 }, "2026-08-10": { impressions: 50, engagements: 1 }, "2026-08-01": { impressions: 0, engagements: 0 } }, followerTotals: { "2026-09-30": 3903 }, newFollowers: { "2026-09-10": 4 } };
  const win = { from: "2026-09-01", to: "2026-09-30", priorFrom: "2026-08-01", priorTo: "2026-08-31" };
  const s = shapeLinkedin(buildLinkedinForWindow(cd, win));
  assert.equal(s.available, true);
  const people = s.people as Array<{ name: string; metrics: Array<{ key: string; value: number | null; prior: number | null }> }>;
  const imp = people[0].metrics.find((m) => m.key === "impressions")!;
  assert.deepEqual([imp.value, imp.prior], [100, 50]);
  assert.ok(s.metrics.some((m) => m.key === "john:impressions"));
  const none = shapeLinkedin(buildLinkedinForWindow(emptyClient([{ id: "x", name: "X", aliases: [] }]), win));
  assert.equal(none.available, false);
  assert.match(String(none.reason), /import/i);
});

test("shapeNewsletter: per-audience copies of one send (same subject, same day) count as one newsletter", () => {
  const s = shapeNewsletter({
    sends: [
      send("a", "2026-09-23T13:00:00Z", 100, 0.6, 0.1), send("b", "2026-09-23T13:05:00Z", 300, 0.2, 0.02), send("c", "2026-09-23T13:10:00Z", 100, 0.4, 0.05),
      { ...send("d", "2026-09-30T13:00:00Z", 50, 0.5, 0.1), subject: "Different subject" },
    ].map((x) => (x.id === "d" ? x : { ...x, subject: "Weekly Wealth Navigator" })),
    prevSends: [], window: { start: "2026-09-01", end: "2026-09-30" }, prevWindow: { start: "2026-08-01", end: "2026-08-31" },
    sessionsBySendId: { a: 10, b: 5 }, subscribers: null, netGrowth: null,
  });
  const rows = s.sends as Array<{ subject: string; recipients: number; openRate: number; sessions: number | null; variants: number }>;
  assert.equal(rows.length, 2);
  assert.equal(metric(s, "sends").value, 2);
  const grouped = rows.find((r) => r.subject === "Weekly Wealth Navigator")!;
  assert.equal(grouped.variants, 3);
  assert.equal(grouped.recipients, 500);
  assert.equal(grouped.openRate, (100 * 0.6 + 300 * 0.2 + 100 * 0.4) / 500);
  assert.equal(grouped.sessions, 15);
});

import { toFraction } from "../src/reports/shape.js";

test("toFraction: Kit reports percents (55.17), Mailchimp fractions (0.5517) — the report always works in fractions", () => {
  assert.equal(toFraction("Kit", 55.17), 0.5517);
  assert.equal(toFraction("Kit", 0.8), 0.008); // a 0.8% click rate is NOT 80%
  assert.equal(toFraction("Mailchimp", 0.5517), 0.5517);
  assert.equal(toFraction("Kit", undefined), undefined);
  assert.equal(toFraction("Mailchimp", Number.NaN), undefined);
});

test("shapeNewsletter: a month older than the fetched send history is unavailable, and a partly-covered prior month gives no baseline", () => {
  const base = { prevWindow: { start: "2026-08-01", end: "2026-08-31" }, sessionsBySendId: {}, subscribers: null, netGrowth: null, prevSends: [send("9", "2026-08-20T13:00:00Z", 100, 0.4, 0.1)] };
  const tooOld = shapeNewsletter({ ...base, sends: [send("1", "2026-08-20T13:00:00Z", 100, 0.5, 0.1)], window: { start: "2026-07-01", end: "2026-07-31" }, historyStart: "2026-08-20" });
  assert.equal(tooOld.available, false);
  assert.match(String(tooOld.reason), /history|reach/i);
  const partialPrior = shapeNewsletter({ ...base, sends: [send("2", "2026-09-05T13:00:00Z", 100, 0.5, 0.1)], window: { start: "2026-09-01", end: "2026-09-30" }, historyStart: "2026-08-20" });
  assert.equal(partialPrior.available, true);
  assert.equal(metric(partialPrior, "sends").prior, null);
  assert.equal(metric(partialPrior, "openRate").prior, null);
  const complete = shapeNewsletter({ ...base, sends: [send("2", "2026-09-05T13:00:00Z", 100, 0.5, 0.1)], window: { start: "2026-09-01", end: "2026-09-30" }, historyStart: null });
  assert.equal(metric(complete, "sends").prior, 1);
});
