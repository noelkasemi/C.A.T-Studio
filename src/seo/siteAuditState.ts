import type { SiteAuditIssueSummary } from "./siteAuditCli.js";

// Session-lifetime state for the Site Audit tab — same in-memory,
// no-DB-needed pattern as keywordFallbackState.ts. Last-run timestamp only
// needs to survive this process's lifetime (the dev server restarts wipe
// it, same as every other session-scoped flag in this app).
let lastRunAt: string | null = null;

export function getLastSiteAuditRun(): { lastRunAt: string | null } {
  return { lastRunAt };
}

export function recordSiteAuditRun(): void {
  lastRunAt = new Date().toISOString();
}

let lastAuditIssues: SiteAuditIssueSummary[] = [];

/** Called once a crawl completes, so the GSC fix-list route can read the same issues the Technical Health section shows, without re-deriving them. */
export function recordLastAuditIssues(issues: SiteAuditIssueSummary[]): void {
  lastAuditIssues = issues;
}

export function getLastAuditIssues(): SiteAuditIssueSummary[] {
  return lastAuditIssues;
}

// Small, explicitly-extensible allowlist rather than an inline domain check
// scattered across the competitor-rendering logic — adding a new partner
// (e.g. a referral relationship) later is a one-line edit here, not a
// five-place hunt.
const PARTNER_DOMAINS = new Set(["whitecoatinvestor.com"]);

export function isPartnerDomain(domain: string): boolean {
  return PARTNER_DOMAINS.has(domain.toLowerCase().replace(/^www\./, ""));
}
