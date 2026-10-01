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
import * as mc from "../mailchimp/mailchimpApiClient.js";

/**
 * Mailchimp implementation of PlatformAdapter — real API calls for every
 * method this time, not just the OAuth login. No MCP fallback path exists
 * for Mailchimp (there's no legacy shared connection the way Kit/Thrive
 * has), so every method requires `client.mailchimpTokens` to already exist.
 */
export class MailchimpAdapter implements PlatformAdapter {
  private tokens: NonNullable<Client["mailchimpTokens"]>;

  constructor(client: Client) {
    if (!client.mailchimpTokens) {
      throw new Error(`${client.name} has not connected Mailchimp yet`);
    }
    this.tokens = client.mailchimpTokens;
  }

  readonly supportsDateRange = true;

  private async toSends(campaigns: mc.MailchimpCampaign[]): Promise<PlatformSend[]> {
    // At most 5 report calls in flight: a year of weekly sends is ~100 reports, and Mailchimp rejects bursts beyond 10 connections.
    const reports: Array<mc.MailchimpReport | null> = new Array(campaigns.length).fill(null);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(5, campaigns.length) }, async () => {
        while (next < campaigns.length) {
          const i = next++;
          reports[i] = await mc.getCampaignReport(this.tokens, campaigns[i].id).catch(() => null);
        }
      }),
    );
    return campaigns.map((c, i) => {
      const report = reports[i];
      return {
        id: c.id,
        subject: c.settings.subject_line,
        sendAt: c.send_time ?? null,
        status: c.status,
        recipients: report?.emails_sent ?? c.recipients.recipient_count,
        openRate: report?.opens.open_rate,
        clickRate: report?.clicks.click_rate,
      };
    });
  }

  async getRecentSends(opts: { perPage?: number } = {}): Promise<PlatformSend[]> {
    return this.toSends(await mc.listCampaigns(this.tokens, { status: "sent", count: opts.perPage ?? 25 }));
  }

  async getSendsBetween(start: string, end: string): Promise<PlatformSend[]> {
    const dayAfter = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return this.toSends(
      await mc.listCampaignsInRange(this.tokens, { status: "sent", sinceSendTime: `${start}T00:00:00+00:00`, beforeSendTime: `${dayAfter}T00:00:00+00:00` }),
    );
  }

  async getSendContent(id: string): Promise<PlatformSendContent> {
    const [campaign, content] = await Promise.all([
      mc.getCampaign(this.tokens, id),
      mc.getCampaignContent(this.tokens, id),
    ]);
    return {
      id: campaign.id,
      subject: campaign.settings.subject_line,
      previewText: "",
      content: content.html,
    };
  }

  async createDraft(args: CreateDraftArgs): Promise<CreateDraftResult> {
    const created = await mc.createCampaignDraft(this.tokens, {
      subject: args.subject,
      previewText: args.previewText,
      content: args.content,
      audienceId: args.audienceId,
      fromName: args.fromName,
      fromEmail: args.fromEmail,
      campaignTitle: args.campaignTitle,
    });
    return {
      id: created.id,
      confirmUrl: `https://${this.tokens.dc}.admin.mailchimp.com/campaigns/edit?id=${created.id}`,
      subject: created.subject,
      content: created.content,
    };
  }

  async getLinkClicksForSend(id: string): Promise<PlatformLinkClick[]> {
    const clicks = await mc.getCampaignClickDetails(this.tokens, id);
    return clicks.map((c) => ({ url: c.url, clicks: c.total_clicks })).sort((a, b) => b.clicks - a.clicks);
  }

  async getLinkClickHistory(): Promise<Map<string, number>> {
    const campaigns = await mc.listCampaigns(this.tokens, { status: "sent", count: 100 });
    const history = new Map<string, number>();
    const perCampaign = await Promise.all(
      campaigns.map((c) => mc.getCampaignClickDetails(this.tokens, c.id).catch(() => [])),
    );
    for (const clicks of perCampaign) {
      for (const c of clicks) history.set(c.url, (history.get(c.url) ?? 0) + c.total_clicks);
    }
    return history;
  }

  /** Every audience on the account. A client that sends to several audiences (Troncoso has three) is counted across all of them, matching getSubscriberCount. */
  private async listIds(): Promise<string[]> {
    return (await mc.listAudiences(this.tokens)).map((l) => l.id);
  }

  async getGrowthBetween(start: string, end: string): Promise<PlatformGrowthStats> {
    const dayAfter = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const range = { since: `${start}T00:00:00+00:00`, before: `${dayAfter}T00:00:00+00:00` };
    const perList = await Promise.all((await this.listIds()).map((id) => mc.countGrowthInRange(this.tokens, id, range)));
    return { newSubscribers: perList.reduce((a, g) => a + g.newSubscribers, 0), cancellations: perList.reduce((a, g) => a + g.cancellations, 0) };
  }

  async getGrowthStats(days: number): Promise<PlatformGrowthStats> {
    const today = new Date();
    const start = new Date(today.getTime() - days * 86_400_000);
    return this.getGrowthBetween(start.toISOString().slice(0, 10), today.toISOString().slice(0, 10));
  }

  async getSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<PlatformSubscriberRow[]> {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const perList = await Promise.all(
      (await this.listIds()).map((id) => mc.listMembersSince(this.tokens, id, { status: kind === "new" ? "subscribed" : "unsubscribed", since })),
    );
    return perList
      .flat()
      .map((m) => ({ email: m.email_address, name: m.merge_fields?.FNAME, date: kind === "new" ? m.timestamp_opt : m.last_changed ?? m.timestamp_opt }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async getSubscriberCount(): Promise<number> {
    const lists = await mc.listAudiences(this.tokens);
    return lists.reduce((sum, l) => sum + l.stats.member_count, 0);
  }

  async listAudiences(): Promise<PlatformAudience[]> {
    const lists = await mc.listAudiences(this.tokens);
    return lists.map((l) => ({ id: l.id, name: l.name }));
  }

  async getLastSendId(): Promise<string | null> {
    const campaigns = await mc.listCampaigns(this.tokens, { status: "sent", count: 1 });
    return campaigns[0]?.id ?? null;
  }
}
