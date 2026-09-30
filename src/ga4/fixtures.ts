// Canned GA4 rows (shaped like the real Thrive/Troncoso reports) for GA4_FIXTURES=1, so the Analytics
// UI can be iterated on without OAuth. Keyed by the report's dimension list. Campaign rows only match
// real sends when their subjects exist in the active client's send history; the rest show as unmatched.
import type { Ga4Row } from "./ga4ApiClient.js";

const day = (n: number) => new Date(Date.now() - (30 - n) * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");

const FIXTURES: Record<string, Ga4Row[]> = {
  "": [{ dims: [], metrics: [3164, 1055, 41, 53] }],
  date: Array.from({ length: 28 }, (_, i) => ({ dims: [day(i + 2)], metrics: [70 + ((i * 37) % 90), 25 + ((i * 17) % 40)] })),
  sessionDefaultChannelGroup: [
    { dims: ["Direct"], metrics: [1657, 134, 9, 5] },
    { dims: ["Organic Search"], metrics: [1138, 670, 21, 109] },
    { dims: ["Email"], metrics: [310, 189, 8, 64] },
    { dims: ["Referral"], metrics: [84, 58, 3, 120] },
  ],
  sessionCampaignName: [
    { dims: ["Thrive Retirement Insights: How to Buy a Home Without Selling Your Investments - 23280873"], metrics: [180, 114, 5] },
    { dims: ["Thrive Retirement Insights: Should You Worry About Your Bonds as Rates Rise? - 23472231"], metrics: [130, 75, 2] },
    { dims: ["(direct)"], metrics: [1657, 134, 9] },
  ],
  landingPage: [
    { dims: ["/blog/how-to-buy-a-home"], metrics: [420, 260, 6] },
    { dims: ["/"], metrics: [388, 120, 4] },
    { dims: ["/blog/bonds-and-rates"], metrics: [201, 130, 3] },
    { dims: ["/about"], metrics: [95, 40, 1] },
  ],
};

export function ga4Fixture(dimensionKey: string): Ga4Row[] {
  return FIXTURES[dimensionKey] ?? [];
}
