// Kit and Mailchimp both embed a send reference in utm_campaign at send time (we add no tags):
//   Mailchimp: "<10-hex campaign id>-<title>"  → the id is the Mailchimp API campaign id.
//   Kit:       "<subject> - <number>"          → the number is Kit's internal id and does NOT equal
//                                                the API broadcast id, so Kit is matched by subject.
// Verified against real GA4 reports for both clients and confirmed with the user.
export type SendPlatform = "Kit" | "Mailchimp";

export type CampaignRow = { campaign: string; sessions: number; engagedSessions: number; keyEvents: number };
export type SendRef = { id: string; subject: string; sendAt: string; clickRate?: number; recipients?: number };
export type JoinedSend = { send: SendRef; sessions: number; engagedSessions: number; keyEvents: number; engagementRate: number | null; campaigns: string[] };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function resolveSendId(platform: SendPlatform, campaign: string, sends: SendRef[]): string | null {
  if (platform === "Mailchimp") return campaign.match(/^([0-9a-f]{10})-/)?.[1] ?? null;
  const subject = campaign.match(/^(.*\S)\s+-\s+\d{6,}\s*$/)?.[1];
  if (!subject) return null;
  const key = norm(subject);
  // ponytail: same-subject resends collapse onto the most recent send; add date disambiguation if a client resends a subject.
  const hits = sends.filter((s) => norm(s.subject) === key).sort((a, b) => b.sendAt.localeCompare(a.sendAt));
  return hits[0]?.id ?? null;
}

export function joinCampaignsToSends(platform: SendPlatform, rows: CampaignRow[], sends: SendRef[]): { matched: JoinedSend[]; unmatched: CampaignRow[] } {
  const byId = new Map(sends.map((s) => [s.id, s]));
  const acc = new Map<string, JoinedSend>();
  const unmatched: CampaignRow[] = [];
  for (const row of rows) {
    const id = resolveSendId(platform, row.campaign, sends);
    const send = id ? byId.get(id) : undefined;
    if (!id || !send) {
      unmatched.push(row);
      continue;
    }
    const cur = acc.get(id) ?? { send, sessions: 0, engagedSessions: 0, keyEvents: 0, engagementRate: null, campaigns: [] };
    cur.sessions += row.sessions;
    cur.engagedSessions += row.engagedSessions;
    cur.keyEvents += row.keyEvents;
    cur.campaigns.push(row.campaign);
    acc.set(id, cur);
  }
  const matched = [...acc.values()].map((j) => ({ ...j, engagementRate: j.sessions > 0 ? j.engagedSessions / j.sessions : null }));
  return { matched, unmatched };
}
