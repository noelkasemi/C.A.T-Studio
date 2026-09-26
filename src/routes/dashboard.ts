import { Router } from "express";
import {
  fetchDashboardSends,
  fetchGrowthStatsForWindow,
  fetchSubscribersForWindow,
  isInSeasonalCrashWindow,
  type BroadcastStat,
} from "../platform/platformData.js";
import { fetchWireframeLog } from "../kit/wireframeLog.js";
import { fetchParsedSheetRows } from "../content/sheet.js";

export const dashboardRouter = Router();

const SEASONAL_BANDS = [
  { label: "Jan dip", start: "01-01", end: "01-31" },
  { label: "May–Jun dip", start: "05-01", end: "06-15" },
  { label: "Aug dip", start: "08-01", end: "08-31" },
];

function pct(raw: number | undefined): number {
  if (raw === undefined) return 0;
  return raw <= 1 ? raw * 100 : raw;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function sendsInWindow(sends: BroadcastStat[], days: number): BroadcastStat[] {
  const cutoff = Date.now() - days * 86_400_000;
  return sends.filter((s) => new Date(s.send_at).getTime() >= cutoff);
}

dashboardRouter.get("/api/dashboard/sends", async (_req, res) => {
  try {
    const sends = await fetchDashboardSends();
    res.json({
      ok: true,
      sends: sends
        .slice()
        .reverse()
        .map((s) => ({
          id: s.id,
          subject: s.subject,
          sendAt: s.send_at,
          clickRate: pct(s.stats.click_rate),
          openRate: pct(s.stats.open_rate),
          dipWeek: isInSeasonalCrashWindow(s.send_at),
        })),
    });
  } catch (err) {
    console.error("[dashboard/sends]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

dashboardRouter.get("/api/dashboard/overview", async (req, res) => {
  const window = typeof req.query.window === "string" ? req.query.window : "latest";
  const sendIdParam = typeof req.query.sendId === "string" ? req.query.sendId : undefined;

  try {
    const sends = await fetchDashboardSends();
    if (sends.length === 0) {
      res.status(404).json({ ok: false, error: "No completed sends yet" });
      return;
    }

    const allTimeAvgClick = avg(sends.map((s) => pct(s.stats.click_rate)));
    const allTimeAvgOpen = avg(sends.map((s) => pct(s.stats.open_rate)));

    const trend = sends.map((s) => ({
      id: s.id,
      subject: s.subject,
      sendAt: s.send_at,
      clickRate: pct(s.stats.click_rate),
      openRate: pct(s.stats.open_rate),
    }));

    let kpis: {
      clickRate: number;
      openRate: number;
      netGrowth: number;
      netGrowthCaption: string;
      badge: { label: string; kind: "positive" | "negative" | "neutral" };
      selectedSendId?: string;
    };

    if (window === "30" || window === "90") {
      const days = Number(window);
      const windowed = sendsInWindow(sends, days);
      const growth = await fetchGrowthStatsForWindow(days);
      const clickRate = avg(windowed.map((s) => pct(s.stats.click_rate)));
      const openRate = avg(windowed.map((s) => pct(s.stats.open_rate)));

      let badge: { label: string; kind: "positive" | "negative" | "neutral" } = { label: "Flat", kind: "neutral" };
      if (growth.netGrowth > 0) badge = { label: "Accelerating", kind: "positive" };
      else if (growth.netGrowth < 0) badge = { label: "Decelerating", kind: "negative" };

      kpis = {
        clickRate,
        openRate,
        netGrowth: growth.netGrowth,
        netGrowthCaption: `${growth.newSubscribers} new vs ${growth.cancellations} cancelled, last ${days} days`,
        badge,
      };
    } else {
      const selected = sendIdParam ? sends.find((s) => s.id === sendIdParam) : sends[sends.length - 1];
      if (!selected) {
        res.status(404).json({ ok: false, error: "Send not found" });
        return;
      }
      const clickRate = pct(selected.stats.click_rate);
      const diff = clickRate - allTimeAvgClick;
      let badge: { label: string; kind: "positive" | "negative" | "neutral" } = { label: "About average", kind: "neutral" };
      if (diff > 1) badge = { label: "Above average", kind: "positive" };
      else if (diff < -1) badge = { label: "Below average", kind: "negative" };

      kpis = {
        clickRate,
        openRate: pct(selected.stats.open_rate),
        netGrowth: 0,
        netGrowthCaption: "Individual subscribes aren't attributed to one send — shown as 0 until send-level tracking is wired in",
        badge,
        selectedSendId: selected.id,
      };
    }

    const recentSends = sends
      .slice(-8)
      .reverse()
      .map((s) => ({
        id: s.id,
        subject: s.subject,
        sendAt: s.send_at,
        openRate: pct(s.stats.open_rate),
        clickRate: pct(s.stats.click_rate),
        dipWeek: isInSeasonalCrashWindow(s.send_at),
      }))
      .sort((a, b) => b.clickRate - a.clickRate);

    let fillerUsage: Array<{ article: string; lastUsed: string }> = [];
    try {
      const rows = await fetchParsedSheetRows();
      const monthCols = rows.length ? Object.keys(rows[0]).filter((c) => c !== "Blog" && c !== "Optimized for SEO?") : [];
      fillerUsage = rows
        .map((row) => {
          let lastUsedCol: string | null = null;
          for (const col of monthCols) {
            if ((row[col] ?? "").trim().toUpperCase() === "TRUE") lastUsedCol = col;
          }
          return { article: row["Blog"], lastUsed: lastUsedCol ? `${lastUsedCol} '26` : "Never" };
        })
        .sort((a, b) => (a.lastUsed === "Never" ? -1 : b.lastUsed === "Never" ? 1 : 0))
        .slice(0, 6);
    } catch {
      fillerUsage = [];
    }

    const wireframeLog = await fetchWireframeLog();
    // Wireframe A/B tracking is a Kit/Compose-template-specific concept —
    // its logged ids are always numeric Kit broadcast ids (see publish.ts),
    // so match against the string send id by value, not type.
    const bySendId = new Map(sends.map((s) => [s.id, s]));
    const wireframeStats = (version: "old" | "new") => {
      const entries = wireframeLog.filter((e) => e.wireframeVersion === version);
      const matched = entries
        .map((e) => bySendId.get(String(e.broadcastId)))
        .filter((s): s is BroadcastStat => !!s);
      return { sends: matched.length, avgOpen: avg(matched.map((s) => pct(s.stats.open_rate))), avgClick: avg(matched.map((s) => pct(s.stats.click_rate))) };
    };
    const oldWireframe = { sends: sends.length, avgOpen: allTimeAvgOpen, avgClick: allTimeAvgClick };
    const newWireframe = wireframeStats("new");
    const wireframeReady = newWireframe.sends >= 3;

    res.json({
      ok: true,
      window,
      kpis,
      trend,
      seasonalBands: SEASONAL_BANDS,
      recentSends,
      fillerUsage,
      wireframeAB: { ready: wireframeReady, old: oldWireframe, new: newWireframe },
      allTimeAvgClick,
      allTimeAvgOpen,
    });
  } catch (err) {
    console.error("[dashboard/overview]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

dashboardRouter.get("/api/dashboard/subscribers", async (req, res) => {
  const filter = typeof req.query.filter === "string" ? req.query.filter : "all";
  const daysParam = typeof req.query.days === "string" ? Number(req.query.days) : 30;
  const days = daysParam === 90 ? 90 : 30;
  try {
    const [newSubs, unsubs] = await Promise.all([
      fetchSubscribersForWindow("new", days),
      fetchSubscribersForWindow("unsubscribed", days),
    ]);
    let rows: Array<{ email: string; name?: string; date: string; kind: "new" | "unsubscribed" }> = [
      ...newSubs.map((s) => ({ ...s, kind: "new" as const })),
      ...unsubs.map((s) => ({ ...s, kind: "unsubscribed" as const })),
    ];
    if (filter === "new") rows = rows.filter((r) => r.kind === "new");
    if (filter === "unsubscribed") rows = rows.filter((r) => r.kind === "unsubscribed");
    rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    res.json({ ok: true, days, rows, counts: { new: newSubs.length, unsubscribed: unsubs.length } });
  } catch (err) {
    console.error("[dashboard/subscribers]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
