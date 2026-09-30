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
