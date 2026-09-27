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

  async getRecentSends(opts: { perPage?: number } = {}): Promise<PlatformSend[]> {
    const campaigns = await mc.listCampaigns(this.tokens, { status: "sent", count: opts.perPage ?? 25 });
    const reports = await Promise.all(campaigns.map((c) => mc.getCampaignReport(this.tokens, c.id).catch(() => null)));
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

  private async primaryListId(): Promise<string | null> {
    const lists = await mc.listAudiences(this.tokens);
    return lists[0]?.id ?? null;
  }

  async getGrowthStats(days: number): Promise<PlatformGrowthStats> {
    const listId = await this.primaryListId();
    if (!listId) return { newSubscribers: 0, cancellations: 0 };
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const [newMembers, unsubbed] = await Promise.all([
      mc.listMembersSince(this.tokens, listId, { status: "subscribed", since }),
      mc.listMembersSince(this.tokens, listId, { status: "unsubscribed", since }),
    ]);
    return { newSubscribers: newMembers.length, cancellations: unsubbed.length };
  }

  async getSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<PlatformSubscriberRow[]> {
    const listId = await this.primaryListId();
    if (!listId) return [];
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const members = await mc.listMembersSince(this.tokens, listId, {
      status: kind === "new" ? "subscribed" : "unsubscribed",
      since,
    });
    return members.map((m) => ({ email: m.email_address, name: m.merge_fields?.FNAME, date: m.timestamp_opt }));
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
