import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSendId, joinCampaignsToSends } from "../src/ga4/campaignId.js";
import { sendPlatformFor } from "../src/platform/resolveAdapter.js";
import type { Client } from "../src/clients/types.js";

const kitSends = [
  { id: "25872784", subject: "Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments", sendAt: "2026-09-12T13:00:00Z" },
  { id: "23943300", subject: " Thrive Retirement Insights: How Long Can Bad Markets Last in Retirement?", sendAt: "2026-05-02T13:00:00Z" },
];

test("Mailchimp: leading 10-hex id (real Troncoso values)", () => {
  assert.equal(resolveSendId("Mailchimp", "c2b35e1cf2-EMAIL_CAMPAIGN_26_08_2026", []), "c2b35e1cf2");
  assert.equal(resolveSendId("Mailchimp", "9fadc5b239-EMAIL_CAMPAIGN_7_22_2026_COPY_01", []), "9fadc5b239");
  assert.equal(resolveSendId("Mailchimp", "834a310895-EMAIL_CAMPAIGN_Shindelman_8_26_2026", []), "834a310895");
});

test("Kit: subject before ' - <number>' matches the send; the trailing number is NOT the API id", () => {
  const c = "Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873";
  assert.equal(resolveSendId("Kit", c, kitSends), "25872784");
});

test("Kit: whitespace-insensitive (leading space in send subject)", () => {
  assert.equal(resolveSendId("Kit", "Thrive Retirement Insights: How Long Can Bad Markets Last in Retirement? - 22000001", kitSends), "23943300");
});

test("Kit: duplicate subjects resolve to the most recent send", () => {
  const dupes = [
    { id: "1", subject: "Same subject", sendAt: "2026-01-01T00:00:00Z" },
    { id: "2", subject: "Same subject", sendAt: "2026-06-01T00:00:00Z" },
  ];
  assert.equal(resolveSendId("Kit", "Same subject - 22222222", dupes), "2");
});

test("non-send traffic never resolves", () => {
  for (const v of ["(direct)", "(organic)", "(referral)", "(not set)", "trafficheap.cc", "(ai-assistant)", "leads", "article", ""]) {
    assert.equal(resolveSendId("Kit", v, kitSends), null, v);
    assert.equal(resolveSendId("Mailchimp", v, []), null, v);
  }
});

test("join: sums rows per send, computes engagement, keeps unknown campaigns and non-sends unmatched", () => {
  const rows = [
    { campaign: "Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873", sessions: 100, engagedSessions: 60, keyEvents: 3 },
    { campaign: "Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280874", sessions: 80, engagedSessions: 54, keyEvents: 1 },
    { campaign: "Old Send - 11111111", sessions: 5, engagedSessions: 1, keyEvents: 0 },
    { campaign: "(direct)", sessions: 999, engagedSessions: 10, keyEvents: 0 },
  ];
  const { matched, unmatched } = joinCampaignsToSends("Kit", rows, kitSends);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].sessions, 180);
  assert.equal(matched[0].keyEvents, 4);
  assert.equal(matched[0].engagementRate, 114 / 180);
  assert.deepEqual(unmatched.map((r) => r.campaign), ["Old Send - 11111111", "(direct)"]);
});

test("join: engagementRate is null (not 0) when a send has zero sessions", () => {
  const sends = [{ id: "834a310895", subject: "s", sendAt: "2026-09-23T00:00:00Z" }];
  const { matched } = joinCampaignsToSends("Mailchimp", [{ campaign: "834a310895-X", sessions: 0, engagedSessions: 0, keyEvents: 0 }], sends);
  assert.equal(matched[0].engagementRate, null);
});

test("sendPlatformFor mirrors the adapter choice: Mailchimp only with tokens, else Kit", () => {
  const t = { accessToken: "a", refreshToken: "r", expiresAt: "" };
  const mk = (platform: string, tokens: boolean) => ({ id: "1", name: "n", platformConnection: { platform, status: "connected" }, ...(tokens ? { mailchimpTokens: t } : {}) }) as unknown as Client;
  assert.equal(sendPlatformFor(mk("Mailchimp", true)), "Mailchimp");
  assert.equal(sendPlatformFor(mk("Mailchimp", false)), "Kit");
  assert.equal(sendPlatformFor(mk("Kit", false)), "Kit");
});
