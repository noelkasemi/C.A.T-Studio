import type { Client } from "../clients/types.js";
import type { PlatformAdapter } from "./adapter.js";
import type {
  PlatformSend,
  PlatformSendContent,
  PlatformLinkClick,
  PlatformGrowthStats,
  PlatformSubscriberRow,
  PlatformAudience,
  CreateDraftArgs,
  CreateDraftResult,
} from "./types.js";
import { callKitToolOnce, callKitToolMany, KIT_TOOL_PREFIX, fetchBroadcastExact, createDraftBroadcastExact } from "../kit/kitCli.js";
import { getValidKitAccessToken } from "../kit/kitOAuth.js";
import * as kitApiClient from "../kit/kitApiClient.js";

/**
 * Kit implementation of PlatformAdapter. Dual-path per instance: once
 * `client.kitTokens` exists (a real Kit OAuth login has completed) every
 * method calls Kit's REST API directly with that client's own token.
 * Until then, it falls back to the original MCP-connector path — this is
 * Thrive's only working Kit access today, tied to whoever's logged into
 * Claude.ai on this machine, and can't be converted into OAuth tokens
 * automatically since the two are separate credential systems.
 */
/** Kit reports cancellations as a negative number (net_new_subscribers = new_subscribers + cancellations); the app always works with a plain count. */
const asCount = (n: number): number => Math.abs(n);

export class KitAdapter implements PlatformAdapter {
  constructor(private client: Client) {}

  private async accessToken(): Promise<string> {
    return getValidKitAccessToken(this.client);
  }

  async getRecentSends(opts: { perPage?: number } = {}): Promise<PlatformSend[]> {
    if (this.client.kitTokens) {
      const token = await this.accessToken();
      const broadcasts = await kitApiClient.listBroadcastsWithStats(token, {
        status: "completed",
        perPage: opts.perPage ?? 25,
      });
      return broadcasts.map((b) => ({
        id: String(b.id),
        subject: b.subject,
        sendAt: b.send_at,
        status: b.status,
        recipients: b.stats.recipients,
        openRate: b.stats.open_rate,
        clickRate: b.stats.click_rate,
      }));
    }

    const toolName = `${KIT_TOOL_PREFIX}get_stats_for_a_list_of_broadcasts`;
    const parsed = await callKitToolOnce<{
      broadcasts: {
        id: number;
        subject: string;
        send_at: string;
        stats: { click_rate: number; open_rate?: number; recipients?: number; total_recipients?: number };
      }[];
    }>(
      toolName,
      `Call the Kit get_stats_for_a_list_of_broadcasts tool with status="completed" and per_page=${opts.perPage ?? 25}. Make only that one tool call, then stop.`,
      60_000,
    );
    return parsed.broadcasts.map((b) => ({
      id: String(b.id),
      subject: b.subject,
      sendAt: b.send_at,
      status: "completed",
      recipients: b.stats.recipients ?? b.stats.total_recipients,
      openRate: b.stats.open_rate,
      clickRate: b.stats.click_rate,
    }));
  }

  async getSendContent(id: string): Promise<PlatformSendContent> {
    const numId = Number(id);
    const broadcast = this.client.kitTokens
      ? await kitApiClient.getBroadcast(await this.accessToken(), numId)
      : await fetchBroadcastExact(numId);
    return {
      id: String(broadcast.id),
      subject: broadcast.subject,
      previewText: broadcast.preview_text,
      content: broadcast.content,
      emailTemplateId: broadcast.email_template?.id,
    };
  }

  async createDraft(args: CreateDraftArgs): Promise<CreateDraftResult> {
    const created = this.client.kitTokens
      ? await kitApiClient.createBroadcast(await this.accessToken(), {
          subject: args.subject,
          previewText: args.previewText,
          content: args.content,
          emailTemplateId: args.emailTemplateId ?? 4773726,
        })
      : await createDraftBroadcastExact({
          subject: args.subject,
          previewText: args.previewText,
          content: args.content,
          emailTemplateId: args.emailTemplateId ?? 4773726,
        });
    return { id: String(created.id), confirmUrl: created.confirmUrl, subject: created.subject, content: created.content };
  }

  async getLinkClicksForSend(id: string): Promise<PlatformLinkClick[]> {
    const numId = Number(id);
    if (this.client.kitTokens) {
      const clicks = await kitApiClient.getBroadcastLinkClicks(await this.accessToken(), numId);
      return clicks.map((c) => ({ url: c.url, clicks: c.unique_clicks })).sort((a, b) => b.clicks - a.clicks);
    }

    const toolName = `${KIT_TOOL_PREFIX}get_link_clicks_for_a_broadcast`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit get_link_clicks_for_a_broadcast tool for broadcast id ${numId} with per_page=100. Make only that one tool call, then stop.`,
      30_000,
    );
    const links: Array<{ url?: string; unique_clicks?: number; clicks?: number; click_count?: number }> =
      parsed.broadcast?.clicks ?? parsed.clicks ?? parsed.links ?? [];
    return links
      .filter((l) => !!l.url)
      .map((l) => ({ url: l.url as string, clicks: l.unique_clicks ?? l.clicks ?? l.click_count ?? 0 }))
      .sort((a, b) => b.clicks - a.clicks);
  }

  private async listCompletedSendIds(): Promise<{ id: string; sendAt: string | null }[]> {
    if (this.client.kitTokens) {
      const token = await this.accessToken();
      const broadcasts = await kitApiClient.listBroadcasts(token, { status: "completed", perPage: 100 });
      return broadcasts.map((b) => ({ id: String(b.id), sendAt: b.send_at }));
    }
    const toolName = `${KIT_TOOL_PREFIX}list_broadcasts`;
    const parsed = await callKitToolOnce<{ broadcasts: { id: number; send_at: string | null }[] }>(
      toolName,
      `Call the Kit list_broadcasts tool with status="completed" and per_page=100. Make only that one tool call, then stop.`,
      60_000,
    );
    return parsed.broadcasts.map((b) => ({ id: String(b.id), sendAt: b.send_at }));
  }

  async getLinkClickHistory(): Promise<Map<string, number>> {
    const sends = await this.listCompletedSendIds();
    const history = new Map<string, number>();
    if (sends.length === 0) return history;

    if (this.client.kitTokens) {
      const token = await this.accessToken();
      const perSend = await Promise.all(sends.map((s) => kitApiClient.getBroadcastLinkClicks(token, Number(s.id))));
      for (const clicks of perSend) {
        for (const c of clicks) history.set(c.url, (history.get(c.url) ?? 0) + c.unique_clicks);
      }
      return history;
    }

    const toolName = `${KIT_TOOL_PREFIX}get_link_clicks_for_a_broadcast`;
    const ids = sends.map((s) => Number(s.id));
    const instruction =
      `Call the Kit get_link_clicks_for_a_broadcast tool once for each of these broadcast ids, with per_page=100 ` +
      `each time: ${JSON.stringify(ids)}. Make exactly one call per id, in any order, then stop — no summary needed.`;
    const calls = await callKitToolMany(toolName, instruction, 240_000);
    for (const call of calls) {
      let parsed: any;
      try {
        parsed = JSON.parse(call.resultText);
      } catch {
        continue;
      }
      const links: Array<{ url?: string; unique_clicks?: number; clicks?: number; click_count?: number }> =
        parsed.broadcast?.clicks ?? parsed.clicks ?? parsed.links ?? [];
      for (const link of links) {
        if (!link.url) continue;
        const clicks = link.unique_clicks ?? link.clicks ?? link.click_count ?? 0;
        history.set(link.url, (history.get(link.url) ?? 0) + clicks);
      }
    }
    return history;
  }

  /**
   * Kit's growth endpoint takes a start and end date, so any period can be answered exactly. Over OAuth that's a direct API call;
   * until a client has connected, it goes through the Claude connector instead (one headless call, which spends Claude usage —
   * the report caches the result so a finished period is only ever fetched once).
   */
  async getGrowthBetween(start: string, end: string): Promise<PlatformGrowthStats> {
    if (this.client.kitTokens) {
      const stats = await kitApiClient.getGrowthStats(await this.accessToken(), { starting: start, ending: end });
      return { newSubscribers: stats.new_subscribers, cancellations: asCount(stats.cancellations) };
    }
    const toolName = `${KIT_TOOL_PREFIX}get_growth_stats`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit get_growth_stats tool for the date range from ${start} to ${end}, both inclusive (use whatever ` +
        `arguments this tool's schema has for the start and end dates, e.g. starting / ending). Make only that one tool call, then stop.`,
      60_000,
    );
    const stats = parsed.stats ?? parsed;
    const newSubscribers = stats.new_subscribers ?? stats.new_subscriber_count;
    const cancellations = stats.cancellations ?? stats.unsubscribes ?? stats.cancelled;
    // A reply without these numbers must read as "unknown", not as zero growth.
    if (typeof newSubscribers !== "number" || typeof cancellations !== "number") {
      throw new Error("Kit's growth stats reply didn't include new subscribers and cancellations");
    }
    return { newSubscribers, cancellations: asCount(cancellations) };
  }

  async getGrowthStats(days: number): Promise<PlatformGrowthStats> {
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    if (this.client.kitTokens) {
      const stats = await kitApiClient.getGrowthStats(await this.accessToken(), {
        starting: start.toISOString().slice(0, 10),
        ending: end.toISOString().slice(0, 10),
      });
      return { newSubscribers: stats.new_subscribers, cancellations: asCount(stats.cancellations) };
    }

    const toolName = `${KIT_TOOL_PREFIX}get_growth_stats`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit get_growth_stats tool for the ${days}-day period from ${start.toISOString().slice(0, 10)} to ` +
        `${end.toISOString().slice(0, 10)} (starting_date / ending_date, or the tool's closest equivalent date-range ` +
        `arguments — use whatever this tool's schema calls them). Make only that one tool call, then stop.`,
      30_000,
    );
    const stats = parsed.stats ?? parsed;
    const newSubscribers = stats.new_subscribers ?? stats.subscribers ?? stats.new_subscriber_count ?? 0;
    const cancellations = stats.cancellations ?? stats.unsubscribes ?? stats.cancelled ?? 0;
    return { newSubscribers, cancellations: asCount(cancellations) };
  }

  async getSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<PlatformSubscriberRow[]> {
    const end = new Date();
    const start = new Date(end.getTime() - days * 86_400_000);
    const startStr = start.toISOString().slice(0, 10);
    const endStr = end.toISOString().slice(0, 10);

    if (this.client.kitTokens) {
      const token = await this.accessToken();
      const filter =
        kind === "new"
          ? { all: [{ type: "subscribed", after: startStr, before: endStr }] }
          : { all: [{ type: "subscriber_state", states: ["cancelled"] }, { type: "subscribed", after: startStr, before: endStr }] };
      const subs = await kitApiClient.filterSubscribers(token, filter);
      return subs.map((s) => ({ email: s.email_address, name: s.first_name ?? undefined, date: s.created_at }));
    }

    const toolName = `${KIT_TOOL_PREFIX}filter_subscribers`;
    const statusInstruction =
      kind === "new"
        ? `subscribers created between ${startStr} and ${endStr}`
        : `subscribers with a cancelled/unsubscribed status, whose cancellation date falls between ${startStr} and ${endStr}`;
    const parsed = await callKitToolOnce<any>(
      toolName,
      `Call the Kit filter_subscribers tool for ${statusInstruction}, with per_page=100. Make only that one tool call, then stop.`,
      60_000,
    );
    const subs: any[] = parsed.subscribers ?? [];
    const startMs = start.getTime();
    const endMs = end.getTime();
    return subs
      .map((s) => ({
        email: s.email_address ?? s.email ?? "",
        name: s.first_name ?? s.name ?? undefined,
        date: s.created_at ?? s.cancelled_at ?? s.date ?? "",
      }))
      .filter((s) => {
        const ms = new Date(s.date).getTime();
        return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
      });
  }

  async getSubscriberCount(): Promise<number> {
    if (this.client.kitTokens) {
      const stats = await kitApiClient.getGrowthStats(await this.accessToken());
      return stats.subscribers;
    }
    const toolName = `${KIT_TOOL_PREFIX}get_growth_stats`;
    const parsed = await callKitToolOnce<{ stats: { subscribers: number } }>(
      toolName,
      `Call the Kit get_growth_stats tool with no date range arguments (use its defaults). Make only that one tool call, then stop.`,
      30_000,
    );
    return parsed.stats.subscribers;
  }

  async listAudiences(): Promise<PlatformAudience[]> {
    if (this.client.kitTokens) {
      const segments = await kitApiClient.listSegments(await this.accessToken());
      return segments.map((s) => ({ id: String(s.id), name: s.name }));
    }
    const toolName = `${KIT_TOOL_PREFIX}list_segments`;
    const parsed = await callKitToolOnce<{ segments: { id: number; name: string }[] }>(
      toolName,
      `Call the Kit list_segments tool with per_page=100. Make only that one tool call, then stop.`,
      30_000,
    ).catch(() => ({ segments: [] }));
    return parsed.segments.map((s) => ({ id: String(s.id), name: s.name }));
  }

  async getLastSendId(): Promise<string | null> {
    const sends = await this.listCompletedSendIds();
    const withDates = sends.filter((s) => s.sendAt);
    if (withDates.length === 0) return null;
    withDates.sort((a, b) => new Date(b.sendAt as string).getTime() - new Date(a.sendAt as string).getTime());
    return withDates[0].id;
  }
}
