import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeTraffic } from "../src/reports/shape.js";
import { metricCallout } from "../src/reports/callouts.js";
import { shapeRankings, placesGained } from "../src/seo/trackedRankings.js";

const kp = { sessions: 10, engagedSessions: 5, engagementRate: 0.5, keyEvents: 0, avgSessionSeconds: 30 };
const base = { cur: kp, prior: kp, yoy: null, channelsCur: [], channelsPrior: [], daily: [], pages: [] };
const goals = (calendlyClicks: number, contactViews: number) => ({ calendlyClicks, contactViews, calendlyByPage: [{ page: "/contact", link: "https://calendly.com/x/call", clicks: calendlyClicks }] });

test("shapeTraffic: goal tiles appear only on a site that has the thing, with prior/yoy baselines", () => {
  const s = shapeTraffic({ ...base, goals: { cur: goals(20, 145), prior: goals(10, 100), yoy: null } });
  const m = (k: string) => s.metrics.find((x) => x.key === k)!;
  assert.deepEqual([m("calendlyClicks").value, m("calendlyClicks").prior, m("calendlyClicks").yoy], [20, 10, null]);
  assert.equal(m("contactViews").value, 145);
  const none = shapeTraffic({ ...base, goals: { cur: goals(0, 0), prior: goals(0, 0), yoy: null } });
  assert.equal(none.metrics.some((x) => x.key === "calendlyClicks" || x.key === "contactViews"), false);
  assert.equal(shapeTraffic({ ...base }).metrics.some((x) => x.key === "calendlyClicks"), false);
});

test("metricCallout: follower changes read as a head-count, not a percentage", () => {
  const c = metricCallout("linkedin", { key: "tony:followers", label: "Tony — followers", value: 1200, prior: 1000, yoy: null, format: "int" })!;
  assert.equal(c.text, "Tony — followers grew from 1,000 to 1,200 (up 200).");
  assert.doesNotMatch(c.text, /%/);
});

test("shapeRankings: counts come from the positions; newly ranking and dropped-out keywords are handled", () => {
  const pos = (position: number | null, date = "2026-09-30", url: string | null = null) => ({ position, date, url });
  const r = shapeRankings({
    keywords: [
      { keyword: "a", volume: 100, old_position: pos(9), new_position: pos(4, "2026-09-30", "https://x/") },
      { keyword: "b", volume: 50, old_position: pos(3), new_position: pos(null) },
      { keyword: "c", volume: 10, old_position: pos(null), new_position: pos(1, "2026-09-23") },
      { keyword: "d", volume: 900, old_position: pos(null), new_position: pos(null) },
    ],
  })!;
  assert.deepEqual([r.tracked, r.ranking, r.top3, r.top10, r.improved, r.declined], [4, 2, 1, 2, 2, 1]);
  assert.deepEqual(r.rows.map((x) => x.keyword), ["c", "a", "d", "b"]); // best position first, then unranked by volume
  assert.equal(r.asOf, "2026-09-30");
  assert.equal(placesGained(r.rows[1]), 5);
  assert.equal(placesGained(r.rows[0]), null);
  assert.equal(shapeRankings({ keywords: [] }), null);
});

import { parseUpload } from "../src/linkedin/detect.js";
import { applyUpload, emptyClient } from "../src/linkedin/store.js";
import { buildPageSummary } from "../src/linkedin/summary.js";
import { seedPeople } from "../src/linkedin/people.js";

test("page followers export: recognised, merged, and read as followers + new followers for a window", () => {
  // A small hand-made export in LinkedIn's layout (header row, MM/DD/YYYY dates; demographic sheets list the current followers).
  const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
  const wb = XLSX.utils.book_new();
  const days = ["09/28/2026", "09/29/2026", "09/30/2026", "10/01/2026", "10/02/2026"];
  const rows = [["Date", "Sponsored followers", "Organic followers", "Auto-invited followers", "Total followers"], ...days.map((d, i) => [d, 0, i === 1 ? 2 : 0, 0, i === 1 ? 2 : 0]), ...[["10/03/2026", 0, 3, 0, 3]]];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "New followers");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Seniority", "Total followers"], ["Senior", 60], ["Entry", 40]]), "Seniority");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xls" }) as Buffer;
  const parsed = parseUpload(buf, "x_followers_1.xls");
  assert.equal(parsed.kind, "pageFollowers");
  const cd = emptyClient(seedPeople("T"));
  applyUpload(cd, parsed, { fileName: "x_followers_1.xls" });
  // The total (100) is dated at the file's last day, 10/03; 3 joined on 10/03 (the only gains after 09/30), so the end of 09/30 was 97.
  const s = buildPageSummary(cd.page, "all", { from: "2026-10-01", to: "2026-10-03", priorFrom: "2026-09-28", priorTo: "2026-09-30", strict: false });
  assert.deepEqual(s.kpis.followers, { value: 100, prior: 97 });
  assert.deepEqual(s.kpis.newFollowers, { value: 3, prior: 2 });
});

test("metricCallout: the change is a bracketed '(up …)' / '(down …)' for rates, positions and counts alike", () => {
  const rate = metricCallout("newsletter", { key: "clickRate", label: "Email click rate", value: 0.14, prior: 0.05, yoy: null, format: "pct" })!;
  assert.equal(rate.text, "Email click rate rose from 5% to 14% (up 9%).");
  const small = metricCallout("search", { key: "ctr", label: "Search click-through rate", value: 0.0091, prior: 0.0065, yoy: 0.0049, format: "pct" })!;
  assert.equal(small.text, "Search click-through rate rose from 0.65% to 0.91% (up 0.26%). Versus a year ago: 0.49% (up 0.42%).");
  const pos = metricCallout("search", { key: "position", label: "Average position", value: 8.5, prior: 10.9, yoy: 18.8, format: "position" })!;
  assert.equal(pos.text, "Average position improved from 10.9 to 8.5 (up 2.4 places). Versus a year ago: 18.8 (up 10.3 places).");
  assert.equal(metricCallout("search", { key: "clicks", label: "Search clicks", value: 80, prior: 100, yoy: null, format: "int" })!.text, "Search clicks fell from 100 to 80 (down 20%).");
});
