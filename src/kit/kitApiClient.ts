/**
 * Direct REST calls to Kit's v4 API using an OAuth access token, per
 * https://developers.kit.com/api-reference. This is the real replacement
 * for the MCP-connector shell-out in kitCli.ts — used once a client has
 * completed its own Kit OAuth login (see kitActiveClient.ts, which picks
 * between the two per client).
 */
import type { KitBroadcast } from "./kitCli.js";

const KIT_API_BASE = "https://api.kit.com/v4";

/** getValidKitAccessToken tags pasted API keys with this prefix so every call here sends the right header. */
export const API_KEY_PREFIX = "apikey:";

async function kitFetch<T>(accessToken: string, path: string, init?: RequestInit): Promise<T> {
  const auth: Record<string, string> = accessToken.startsWith(API_KEY_PREFIX)
    ? { "X-Kit-Api-Key": accessToken.slice(API_KEY_PREFIX.length) }
    : { Authorization: `Bearer ${accessToken}` };
  const res = await fetch(`${KIT_API_BASE}${path}`, {
    ...init,
    headers: {
      ...auth,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Kit API ${init?.method ?? "GET"} ${path} returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

export type KitAccount = {
  user: { email: string; id: number };
  account: { id: number; name: string };
};

export async function getCurrentAccount(accessToken: string): Promise<KitAccount> {
  return kitFetch<KitAccount>(accessToken, "/account");
}

export async function getBroadcast(accessToken: string, id: number): Promise<KitBroadcast> {
  const parsed = await kitFetch<{ broadcast: KitBroadcast }>(accessToken, `/broadcasts/${id}`);
  return parsed.broadcast;
}

export async function createBroadcast(
  accessToken: string,
  args: { subject: string; previewText: string; content: string; emailTemplateId: number },
): Promise<{ id: number; confirmUrl: string; subject: string; content: string }> {
  const parsed = await kitFetch<{ broadcast: KitBroadcast }>(accessToken, "/broadcasts", {
    method: "POST",
    body: JSON.stringify({
      subject: args.subject,
      preview_text: args.previewText,
      content: args.content,
      description: args.subject,
      email_template_id: args.emailTemplateId,
      public: false,
      send_at: null,
      subscriber_filter: [],
    }),
  });
  return {
    id: parsed.broadcast.id,
    // Kit's REST API has no separate "confirm" URL the way the MCP tool
    // response did — the broadcast's own dashboard edit URL is the closest
    // equivalent for "open this draft in Kit".
    confirmUrl: `https://app.kit.com/broadcasts/${parsed.broadcast.id}/edit`,
    subject: parsed.broadcast.subject,
    content: parsed.broadcast.content,
  };
}

export type KitBroadcastStats = {
  recipients: number;
  emails_opened: number;
  open_rate: number;
  total_clicks: number;
  click_rate: number;
};

export async function getBroadcastStats(accessToken: string, id: number): Promise<KitBroadcastStats> {
  const parsed = await kitFetch<{ broadcast: { id: number; stats: KitBroadcastStats } }>(
    accessToken,
    `/broadcasts/${id}/stats`,
  );
  return parsed.broadcast.stats;
}

export type KitLinkClick = { url: string; unique_clicks: number };

export async function getBroadcastLinkClicks(accessToken: string, id: number): Promise<KitLinkClick[]> {
  const parsed = await kitFetch<{ broadcast: { clicks: KitLinkClick[] } }>(accessToken, `/broadcasts/${id}/clicks`);
  return parsed.broadcast.clicks;
}

export type KitBroadcastListEntry = KitBroadcast & { status: string; send_at: string | null };

export async function listBroadcasts(
  accessToken: string,
  opts: { status?: string; perPage?: number } = {},
): Promise<KitBroadcastListEntry[]> {
  const params = new URLSearchParams();
  if (opts.status) params.set("status", opts.status);
  params.set("per_page", String(opts.perPage ?? 100));
  const parsed = await kitFetch<{ broadcasts: KitBroadcastListEntry[] }>(accessToken, `/broadcasts?${params}`);
  return parsed.broadcasts;
}

/** Per-broadcast stats for every broadcast in one call — Kit's REST API has no bulk "stats for a list" endpoint, so this fetches the list then each broadcast's /stats. */
export async function listBroadcastsWithStats(
  accessToken: string,
  opts: { status?: string; perPage?: number } = {},
): Promise<(KitBroadcastListEntry & { stats: KitBroadcastStats })[]> {
  const broadcasts = await listBroadcasts(accessToken, opts);
  return Promise.all(
    broadcasts.map(async (b) => ({ ...b, stats: await getBroadcastStats(accessToken, b.id) })),
  );
}

export type KitGrowthStats = {
  cancellations: number;
  net_new_subscribers: number;
  new_subscribers: number;
  subscribers: number;
};

export async function getGrowthStats(
  accessToken: string,
  opts: { starting?: string; ending?: string } = {},
): Promise<KitGrowthStats> {
  const params = new URLSearchParams();
  if (opts.starting) params.set("starting", opts.starting);
  if (opts.ending) params.set("ending", opts.ending);
  const parsed = await kitFetch<{ stats: KitGrowthStats }>(accessToken, `/account/growth_stats?${params}`);
  return parsed.stats;
}

export type KitSubscriber = { id: number; first_name: string | null; email_address: string; created_at: string };

export async function filterSubscribers(
  accessToken: string,
  body: Record<string, unknown>,
): Promise<KitSubscriber[]> {
  const parsed = await kitFetch<{ subscribers: KitSubscriber[] }>(accessToken, "/subscribers/filter", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return parsed.subscribers;
}

export type KitSegment = { id: number; name: string };

export async function listSegments(accessToken: string): Promise<KitSegment[]> {
  const parsed = await kitFetch<{ segments: KitSegment[] }>(accessToken, "/segments?per_page=100");
  return parsed.segments;
}
