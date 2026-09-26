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

/**
 * The one interface every platform (Kit, Mailchimp, ...) implements. Every
 * data-fetching route (Compose, Dashboard, Analyze, SEO) should go through
 * an adapter resolved for the currently active client — see
 * resolveAdapter.ts — rather than importing a platform's raw client
 * directly. That's the fix for the bug where a Mailchimp-connected client
 * still showed Kit/Thrive's data: those routes had never been taught to
 * resolve per-client at all.
 */
export interface PlatformAdapter {
  /** Recent completed sends, newest-fetchable-window first — callers apply their own sort/filter/ranking. */
  getRecentSends(opts?: { perPage?: number }): Promise<PlatformSend[]>;
  getSendContent(id: string): Promise<PlatformSendContent>;
  createDraft(args: CreateDraftArgs): Promise<CreateDraftResult>;
  getLinkClicksForSend(id: string): Promise<PlatformLinkClick[]>;
  /** Aggregated click counts per URL across every completed send this account has ever sent. */
  getLinkClickHistory(): Promise<Map<string, number>>;
  getGrowthStats(days: number): Promise<PlatformGrowthStats>;
  getSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<PlatformSubscriberRow[]>;
  getSubscriberCount(): Promise<number>;
  listAudiences(): Promise<PlatformAudience[]>;
  /** The id of the most recently completed send, or null if there isn't one. */
  getLastSendId(): Promise<string | null>;
}
