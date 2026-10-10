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
  /** True when the platform can list every send between two dates, so a report period isn't limited to the most recent sends. */
  readonly supportsDateRange?: boolean;
  /** Completed sends whose send date falls in start..end (inclusive, YYYY-MM-DD). Only when supportsDateRange. */
  getSendsBetween?(start: string, end: string): Promise<PlatformSend[]>;
  getSendContent(id: string): Promise<PlatformSendContent>;
  createDraft(args: CreateDraftArgs): Promise<CreateDraftResult>;
  getLinkClicksForSend(id: string): Promise<PlatformLinkClick[]>;
  /** Aggregated click counts per URL across every completed send this account has ever sent. */
  getLinkClickHistory(): Promise<Map<string, number>>;
  getGrowthStats(days: number): Promise<PlatformGrowthStats>;
  /** Sign-ups and cancellations between two dates (inclusive, YYYY-MM-DD), for reports on a finished period. Absent when the platform connection can't answer for a range. */
  getGrowthBetween?(start: string, end: string): Promise<PlatformGrowthStats>;
  getSubscribersForWindow(kind: "new" | "unsubscribed", days: number): Promise<PlatformSubscriberRow[]>;
  getSubscriberCount(): Promise<number>;
  listAudiences(): Promise<PlatformAudience[]>;
  /** The id of the most recently completed send, or null if there isn't one. */
  getLastSendId(): Promise<string | null>;
}
