import { parseLinkedinDate } from "./dates.js";
import type { Day, PageDay, PagePost, ParsedUpload } from "./types.js";

function indexer(header: string[]) {
  const idx = new Map(header.map((h, i) => [String(h).trim().toLowerCase(), i]));
  return (row: string[], name: string): string => {
    const i = idx.get(name.toLowerCase());
    return i === undefined ? "" : String(row[i] ?? "").trim();
  };
}
const n = (s: string) => (s === "" || Number.isNaN(Number(s)) ? 0 : Number(s));
const nn = (s: string): number | null => (s === "" || Number.isNaN(Number(s)) ? null : Number(s));

/**
 * The company page's followers export (…_followers_….xls): daily new followers, plus demographic sheets that each list the current
 * followers. The export carries no date for those, so the follower total is dated at the last day of the daily sheet (the same way a
 * profile export is read), which lets the days before it be walked back from that total.
 * The total is the Seniority sheet's sum (a short, complete list); Location is the fallback.
 */
export function parsePageFollowerSheets(sheets: Record<string, string[][]>): Extract<ParsedUpload, { kind: "pageFollowers" }> | null {
  const added = sheets["New followers"];
  if (!added || !String(added[0]?.[4] ?? "").toLowerCase().includes("total followers")) return null;
  const newFollowers: Record<Day, number> = {};
  for (const r of added.slice(1)) {
    const d = parseLinkedinDate(String(r[0] ?? "").trim());
    if (d) newFollowers[d] = n(String(r[4] ?? "").trim());
  }
  if (Object.keys(newFollowers).length === 0) return null;
  const listed = sheets["Seniority"] ?? sheets["Location"];
  const total = listed ? listed.slice(1).reduce((a, r) => a + n(String(r[1] ?? "").trim()), 0) : 0;
  return { kind: "pageFollowers", newFollowers, followerTotal: total > 0 ? { date: Object.keys(newFollowers).sort().pop()!, total } : null };
}

export function parsePageSheets(sheets: Record<string, string[][]>): Extract<ParsedUpload, { kind: "page" }> | null {
  const metrics = sheets["Metrics"], posts = sheets["All posts"];
  if (!metrics || !posts) return null;

  const m = indexer(metrics[1] ?? []);
  const daily: Record<Day, PageDay> = {};
  for (const r of metrics.slice(2)) {
    const d = parseLinkedinDate(m(r, "Date"));
    if (!d) continue;
    daily[d] = {
      impressionsTotal: n(m(r, "Impressions (total)")),
      impressionsOrganic: n(m(r, "Impressions (organic)")),
      uniqueImpressions: n(m(r, "Unique impressions (organic)")),
      clicks: n(m(r, "Clicks (total)")),
      reactions: n(m(r, "Reactions (total)")),
      comments: n(m(r, "Comments (total)")),
      reposts: n(m(r, "Reposts (total)")),
      engagementRate: nn(m(r, "Engagement rate (total)")),
    };
  }

  const p = indexer(posts[1] ?? []);
  const out: PagePost[] = [];
  for (const r of posts.slice(2)) {
    const link = p(r, "Post link");
    if (!link) continue;
    out.push({
      link, title: p(r, "Post title"), type: p(r, "Post type"), postedBy: p(r, "Posted by"),
      createdAt: parseLinkedinDate(p(r, "Created date")), audience: p(r, "Audience"),
      impressions: nn(p(r, "Impressions")), views: nn(p(r, "Views")), clicks: nn(p(r, "Clicks")), ctr: nn(p(r, "Click through rate (CTR)")),
      likes: nn(p(r, "Likes")), comments: nn(p(r, "Comments")), reposts: nn(p(r, "Reposts")), follows: nn(p(r, "Follows")),
      engagementRate: nn(p(r, "Engagement rate")), contentType: p(r, "Content Type"),
    });
  }
  // Right sheet names but nothing readable (layout changed?) is an error, not an empty import.
  if (Object.keys(daily).length === 0 && out.length === 0) return null;
  return { kind: "page", daily, posts: out };
}
