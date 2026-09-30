# Monthly Report Generator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Steps use checkbox syntax. *Condensed plan:* this was written and executed in one session by the same engineer, so tasks state interfaces and the tests to write rather than repeating every line of code; the tests below are the contract.

**Goal:** Editable, custom-designed monthly report page (Traffic, Search, Newsletters, LinkedIn, Executive summary) with generated call-outs, MoM/YoY comparisons, saved edits and PDF export.

**Architecture:** `src/reports/*` pure modules (windows, call-outs, brand, shapers, builder with injected collectors, drafts store) + thin collectors over existing GA4/GSC/adapter/LinkedIn code + `routes/reports.ts` + `public/reports.js/css`.

**Tech Stack:** TypeScript/Express, `node:test`, plain JS/CSS, existing `lkCharts` (scoped light theme).

**Spec:** `docs/superpowers/specs/2026-09-30-monthly-report-design.md`

## Global Constraints
- No new dependencies; no AI/agent calls; no network in tests.
- Dates ISO `YYYY-MM-DD`, UTC arithmetic. Months are `YYYY-MM`.
- Every source returns `{available:false, reason}` instead of throwing or zero-filling; connection-expired is a distinct reason.
- `data/reports.json` is written atomically; a corrupt file throws; tests use `REPORTS_STORE_PATH`.
- UI: polished/interactive/readable (memory: polished-custom-uis); all text through `esc`; report scoped under `.rp-paper`.
- Commit per task with the standard Co-Authored-By line. **Do not merge the branch.**

## Review Focus
- Month edge cases (Jan → previous Dec, leap February, current incomplete month, GSC lag).
- Sources partially connected (GA4 expired, GSC missing, LinkedIn empty): the report still renders with clear cards, nothing shows 0 for missing data.
- No call-out is generated from a null/zero prior; percent formatting never NaN/∞.
- Editing/hiding persisted per client+month; switching client or month never shows another client's edits.
- Print output: no app chrome, sections don't split awkwardly, hidden sections absent.

## Tasks
1. **Periods** — `src/reports/period.ts`: `monthWindows(month)` → `{ month, label, current:{start,end}, prior:{start,end,month}, yoy:{start,end,month}, days }`; `recentMonths(today, n)` → newest first `[{month,label}]`; `isPartial(endIso, today, lagDays)`. Tests: Jan/Dec rollover, leap Feb (2024 vs 2025 yoy end), 30/31-day months, `recentMonths` ordering, partial detection.
2. **Call-outs** — `src/reports/callouts.ts`: `pctChange(cur, prev)` (null when prev null/0), `fmtMetric(value, format)`, `metricCallout(section, m)`, `buildCallouts(sections)`, `pickHighlights(callouts, n)`, `risingQueries(cur, prior, n)` (impression gain). Tests: thresholds (5% / 10%), YoY suffix, null/zero priors, ordering/caps, formatting of int/pct/position/seconds, rising queries.
3. **Brand** — `src/reports/brand.ts`: `brandFor(client)` → `{accent, logoUrl}`; first `#RRGGBB` in the latest guidelines (skip near-white/near-black neutrals ≥ #f0f0f0 or ≤ #1f1f1f), default `#4fa3e3`; favicon from website host. Tests: Thrive-style text (#00548b wins over #1e1e1e/#fafafa), none → default, invalid website → no logo.
4. **Window-capable sources** — refactor without behavior change: `summary.ts` gains `buildLinkedinForWindow(cd, win)` (same math as `buildSummary` with an explicit window; `buildSummary` calls it); `ga4Data.ts` exports `ga4Report`, `KPI_METRICS`, and `getCampaignsForWindow(client, {startDate,endDate})` (`getCampaigns` delegates). Tests: LinkedIn explicit-window result equals `buildSummary` for the same window; existing tests stay green.
5. **Shapers** — pure functions in `src/reports/shape.ts`: `shapeTraffic(kpisCur, kpisPrior, kpisYoy, channelsCur, channelsPrior, daily, pages)`, `shapeSearch(totalsCur, totalsPrior, totalsYoy, daily, pages, queriesCur, queriesPrior)`, `shapeNewsletter(sends, prevSends, window, sessionsBySendId)`, `shapeLinkedin(summary)`. Tests with fixtures: metric values/priors/yoy wiring, GSC CTR/position weighting rules (position impression-weighted), newsletter month filtering and averages (recipient-weighted), LinkedIn person/page mapping incl. nulls.
6. **Collectors + builder** — `src/reports/collect.ts` (GA4, GSC, newsletter, LinkedIn collectors returning `Section | Unavailable`, catching errors incl. `GoogleAuthExpiredError` → reason "connection expired") and `src/reports/build.ts`: `buildMonthlyReport(client, month, deps?)` with injectable collectors. Tests (injected fakes): all available → 5 sections with callouts/highlights; a collector throwing/unavailable → that section `available:false` with reason and the rest intact; highlights capped at 4; partial flag passed through.
7. **Drafts + routes** — `src/reports/drafts.ts` (`getDraft/saveDraft`, atomic, corrupt throws, keyed `clientId:month`) and `src/routes/reports.ts`: `GET /api/reports/months`, `GET /api/reports/monthly?month=`, `GET/PUT /api/reports/draft?month=`; register in `server.ts`. Tests: draft round trip, per-client isolation, corrupt file throws, PUT validation (only known section ids, string lengths capped).
8. **Report UI** — `public/reports.js` + `public/reports.css` + sidebar/view wiring: toolbar, branded paper page, KPI tiles with MoM/YoY chips, charts (traffic daily, search daily+clicks, newsletter table with open/click bars, LinkedIn cards), rising queries, editable call-outs with reset, notes, section toggles (persist to draft), unavailable cards, loading/error states, stale-response guard (seq + client), print stylesheet.
9. **Verify** — browser preview with the user's real GA4/GSC for both clients, LinkedIn empty state, month switch, editing persistence, print media emulation check; screenshots.
10. **Final review** — review package + fresh reviewer (Sonnet per user memory), fix pass with TDD, leave branch unmerged, hand-off with rulings.
