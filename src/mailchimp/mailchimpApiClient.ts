/**
 * Direct REST calls to Mailchimp's v3.0 Marketing API, per
 * https://mailchimp.com/developer/marketing/api/. Every call targets the
 * connected account's own datacenter-prefixed host — never a shared
 * constant, see mailchimpApiBase() in mailchimpOAuth.ts.
 */
import type { MailchimpTokens } from "../clients/types.js";
import { mailchimpApiBase, mailchimpAuthHeader } from "./mailchimpOAuth.js";

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mailchimp's API sits behind Akamai's edge, which occasionally returns a
 * transient 503 ("akamai_error_message") under normal request volume — not
 * a real account/auth problem, just noise worth a short retry rather than
 * surfacing a raw edge error to the user. Exponential backoff, 3 attempts.
 */
async function mcFetch<T>(tokens: MailchimpTokens, path: string, init?: RequestInit): Promise<T> {
  let lastError: Error = new Error("Mailchimp API request failed");
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(`${mailchimpApiBase(tokens)}${path}`, {
      ...init,
      headers: {
        ...mailchimpAuthHeader(tokens),
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (res.ok) return res.json() as Promise<T>;

    const text = await res.text().catch(() => "");
    lastError = new Error(`Mailchimp API ${init?.method ?? "GET"} ${path} returned ${res.status}: ${text.slice(0, 300)}`);
    if (!RETRYABLE_STATUSES.has(res.status) || attempt === MAX_RETRIES) break;
    await sleep(300 * 2 ** attempt);
  }
  throw lastError;
}

export type MailchimpCampaign = {
  id: string;
  status: string;
  send_time?: string;
  settings: { subject_line: string; title: string };
  recipients: { list_id: string; recipient_count?: number };
};

export async function listCampaigns(
  tokens: MailchimpTokens,
  opts: { status?: string; count?: number; sinceSendTime?: string; beforeSendTime?: string } = {},
): Promise<MailchimpCampaign[]> {
  const params = new URLSearchParams({
    count: String(opts.count ?? 25),
    sort_field: "send_time",
    sort_dir: "DESC",
  });
  if (opts.status) params.set("status", opts.status);
  // Mailchimp filters on send time natively (ISO 8601), so a report period never has to be dug out of "the latest N".
  if (opts.sinceSendTime) params.set("since_send_time", opts.sinceSendTime);
  if (opts.beforeSendTime) params.set("before_send_time", opts.beforeSendTime);
  const parsed = await mcFetch<{ campaigns: MailchimpCampaign[] }>(tokens, `/campaigns?${params}`);
  return parsed.campaigns;
}

/** Every campaign in a send-time range, paging through Mailchimp's 1,000-per-page cap (a safety stop at 5,000). */
export async function listCampaignsInRange(
  tokens: MailchimpTokens,
  opts: { status: string; sinceSendTime: string; beforeSendTime: string },
): Promise<MailchimpCampaign[]> {
  const pageSize = 500;
  const out: MailchimpCampaign[] = [];
  for (let offset = 0; offset < 5000; offset += pageSize) {
    const params = new URLSearchParams({
      count: String(pageSize),
      offset: String(offset),
      sort_field: "send_time",
      sort_dir: "DESC",
      status: opts.status,
      since_send_time: opts.sinceSendTime,
      before_send_time: opts.beforeSendTime,
    });
    const page = await mcFetch<{ campaigns: MailchimpCampaign[] }>(tokens, `/campaigns?${params}`);
    out.push(...page.campaigns);
    if (page.campaigns.length < pageSize) break;
  }
  return out;
}

export async function getCampaignContent(tokens: MailchimpTokens, id: string): Promise<{ html: string }> {
  return mcFetch<{ html: string }>(tokens, `/campaigns/${id}/content`);
}

export async function getCampaign(tokens: MailchimpTokens, id: string): Promise<MailchimpCampaign> {
  return mcFetch<MailchimpCampaign>(tokens, `/campaigns/${id}`);
}

export type MailchimpList = {
  id: string;
  name: string;
  stats: { member_count: number };
  campaign_defaults: { from_name: string; from_email: string; subject: string; language: string };
};

export async function listAudiences(tokens: MailchimpTokens): Promise<MailchimpList[]> {
  const parsed = await mcFetch<{ lists: MailchimpList[] }>(tokens, "/lists?count=100");
  return parsed.lists;
}

/**
 * Creates a draft campaign. Falls back to the account's first/primary
 * audience and its default from-name/email when the caller doesn't specify
 * one — Mailchimp requires an audience per campaign, unlike Kit — but a
 * multi-variant client (see src/manifest/types.ts Variant) passes its own
 * audienceId/fromName/fromEmail/campaignTitle for each variant's draft.
 */
export async function createCampaignDraft(
  tokens: MailchimpTokens,
  args: {
    subject: string;
    previewText: string;
    content: string;
    audienceId?: string;
    fromName?: string;
    fromEmail?: string;
    campaignTitle?: string;
  },
): Promise<{ id: string; subject: string; content: string }> {
  let listId = args.audienceId;
  let fromName = args.fromName;
  let fromEmail = args.fromEmail;
  if (!listId || !fromName || !fromEmail) {
    const lists = await listAudiences(tokens);
    if (lists.length === 0) throw new Error("This Mailchimp account has no audience to send a campaign to");
    const list = lists[0];
    listId = listId ?? list.id;
    fromName = fromName ?? list.campaign_defaults.from_name;
    fromEmail = fromEmail ?? list.campaign_defaults.from_email;
  }

  const campaign = await mcFetch<MailchimpCampaign>(tokens, "/campaigns", {
    method: "POST",
    body: JSON.stringify({
      type: "regular",
      recipients: { list_id: listId },
      settings: {
        subject_line: args.subject,
        preview_text: args.previewText,
        title: args.campaignTitle ?? args.subject,
        from_name: fromName,
        reply_to: fromEmail,
      },
    }),
  });

  await mcFetch(tokens, `/campaigns/${campaign.id}/content`, {
    method: "PUT",
    body: JSON.stringify({ html: args.content }),
  });

  return { id: campaign.id, subject: args.subject, content: args.content };
}

export type MailchimpReport = {
  emails_sent: number;
  opens: { open_rate: number };
  clicks: { click_rate: number };
  unsubscribed: number;
  send_time: string;
};

export async function getCampaignReport(tokens: MailchimpTokens, id: string): Promise<MailchimpReport> {
  return mcFetch<MailchimpReport>(tokens, `/reports/${id}`);
}

export type MailchimpClickDetail = { url: string; total_clicks: number };

export async function getCampaignClickDetails(tokens: MailchimpTokens, id: string): Promise<MailchimpClickDetail[]> {
  const parsed = await mcFetch<{ urls_clicked: MailchimpClickDetail[] }>(tokens, `/reports/${id}/click-details?count=100`);
  return parsed.urls_clicked;
}

export type MailchimpMember = { email_address: string; merge_fields?: { FNAME?: string }; timestamp_opt: string; last_changed?: string };

/**
 * Members of a list who joined (status=subscribed, by opt-in time) or left (status=unsubscribed, by the time their status last
 * changed) since a given timestamp. Opt-in time is the wrong clock for people who left: it says when they joined, not when they left.
 */
export async function listMembersSince(
  tokens: MailchimpTokens,
  listId: string,
  opts: { status: "subscribed" | "unsubscribed"; since: string },
): Promise<MailchimpMember[]> {
  const params = new URLSearchParams({
    status: opts.status,
    count: "1000",
    sort_field: "last_changed",
    sort_dir: "DESC",
  });
  params.set(opts.status === "unsubscribed" ? "since_last_changed" : "since_timestamp_opt", opts.since);
  const parsed = await mcFetch<{ members: MailchimpMember[] }>(tokens, `/lists/${listId}/members?${params}`);
  return parsed.members;
}

/** How many members match a filter, read from Mailchimp's total_items so thousands of members never have to be paged through. */
async function countMembers(tokens: MailchimpTokens, listId: string, filters: Record<string, string>): Promise<number> {
  const params = new URLSearchParams({ count: "1", fields: "total_items", ...filters });
  const parsed = await mcFetch<{ total_items?: number }>(tokens, `/lists/${listId}/members?${params}`);
  return parsed.total_items ?? 0;
}

/**
 * Sign-ups and unsubscribes for one list between two instants. New = everyone who opted in during the range (including people who
 * have since left again, who still joined). Cancellations = people now unsubscribed whose status last changed in the range, which is
 * when they left unless their record was edited afterwards.
 */
export async function countGrowthInRange(
  tokens: MailchimpTokens,
  listId: string,
  range: { since: string; before: string },
): Promise<{ newSubscribers: number; cancellations: number }> {
  const optin = { since_timestamp_opt: range.since, before_timestamp_opt: range.before };
  const [stillSubscribed, leftAgain, left] = await Promise.all([
    countMembers(tokens, listId, { status: "subscribed", ...optin }),
    countMembers(tokens, listId, { status: "unsubscribed", ...optin }),
    countMembers(tokens, listId, { status: "unsubscribed", since_last_changed: range.since, before_last_changed: range.before }),
  ]);
  return { newSubscribers: stillSubscribed + leftAgain, cancellations: left };
}
