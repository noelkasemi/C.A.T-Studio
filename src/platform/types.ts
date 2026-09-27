/**
 * Normalized shapes every PlatformAdapter (Kit, Mailchimp, ...) returns,
 * so the rest of the app (Dashboard, Analyze, SEO, Compose) reads one
 * consistent shape regardless of which platform the active client uses.
 * Rates are always a raw fraction (0–1), matching Kit's own convention —
 * each adapter normalizes its platform's native shape onto this at the edge.
 */

export type PlatformSend = {
  id: string;
  subject: string;
  sendAt: string | null;
  status: string;
  recipients?: number;
  openRate?: number;
  clickRate?: number;
};

export type PlatformSendContent = {
  id: string;
  subject: string;
  previewText: string;
  content: string;
  emailTemplateId?: number;
};

export type PlatformLinkClick = { url: string; clicks: number };

export type PlatformGrowthStats = { newSubscribers: number; cancellations: number };

export type PlatformSubscriberRow = { email: string; name?: string; date: string };

export type PlatformAudience = { id: string; name: string };

export type CreateDraftArgs = {
  subject: string;
  previewText: string;
  content: string;
  emailTemplateId?: number;
  /** Which audience/list to send to — an adapter that ignores per-audience targeting (Kit) can leave this unused. */
  audienceId?: string;
  fromName?: string;
  fromEmail?: string;
  /** The draft's own internal campaign/broadcast name, distinct from the subject line — an adapter without that concept can fall back to the subject. */
  campaignTitle?: string;
};

export type CreateDraftResult = { id: string; confirmUrl: string; subject: string; content: string };
