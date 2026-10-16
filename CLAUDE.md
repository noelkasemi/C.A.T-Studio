# C.A.T Studio — SEO & Content Studio

## Purpose
Local multi-client studio for content and SEO work, using performance data
instead of guesswork. It started as a newsletter drafting tool and has grown
into a broader SEO/GEO studio for the agency's clients (currently Thrive
Retirement Specialists on Kit, and Troncoso on Mailchimp — see
`data/clients.json`). Everything is per-client: switch the active client and
every screen follows.

Every draft (newsletters, articles) still goes through human + compliance
review on the client's own platform before publishing — nothing here sends or
publishes automatically.

Fit rule for new features: the client sites are small, so build what is useful
at that scale and used regularly. Skip tools that only pay off on huge sites
(e.g. a Googlebot log/crawl-budget tracker was considered and dropped).

## Screens (sidebar views, `public/index.html`)
Names are what the person sees; the internal `data-view` ids keep the old names (`compose`, `dashboard`, `analyze`, `analytics`,
`reports`) because the view switcher, cat paw and saved jobs use them. Every page header has an eyebrow, a title and a one-line purpose.
The three newsletter tools sit in an expandable **Newsletters** group (the parent row only opens/closes; it is not a view and not a
`.sidebar-item`). When it is collapsed its row shows the strongest paw state of its children.
- **Newsletters › Draft Newsletter** (`compose`) — draft a newsletter broadcast (subject, preview, featured
  article, filler articles) and push it to the client's platform as a draft.
- **Newsletters › Newsletter Performance** (`dashboard`) and **Newsletter Diagnosis** (`analyze`) — send history and per-newsletter
  performance from the platform (Kit or Mailchimp), plus pattern analysis of what wins/loses.
- **SEO** — three tabs. **Article Planner** (topic, titles, keywords, AEO
  questions, the top-10 ranking articles measured, research, brief; briefs are
  saved per client). **Article Producer** (writes the full article from a saved
  brief with Sonnet 5.5 at high effort, scores it, compares it with the top 3
  ranking articles, revises it; per-client optional article guidelines, internal
  links only from a crawled blog library; also audits a live article from its URL: same score plus a local JSON-LD
  schema validator, revisable, and an error screen that stops before any spend when the page can't be read — see
  `src/article/pageExtract.ts`, `schemaCheck.ts`). **Site Audit** (crawl + Google Search
  Console data). Code: `src/article/`, `src/routes/producer.ts`, `public/producer.js`.
- **GEO** — AI visibility: citation probing, page scorecards, AI-search prompts.
- **Website Traffic** (`analytics`) — website visitors and post-click results from GA4 beside the platform's opens/clicks.
- **LinkedIn** — drag-and-drop export import (no LinkedIn API), per-person and
  company-page dashboards with history.
- **Client Reports** (`reports`) — monthly client report built from the data above, editable,
  exported to PDF via the browser.
- **Clients** — per-client settings, guidelines, and connections (Kit,
  Mailchimp, GSC, GA4).

Code layout: `src/<area>/` holds each integration or feature's logic,
`src/routes/` the Express routers, `public/` the vanilla-JS front end,
`prompts/` the AI prompt templates. Design specs and plans live in
`docs/superpowers/`.

## Background jobs and the cat paw
Long work runs as server jobs (`src/jobs/jobs.ts`, routes in `src/routes/jobs.ts`): a route wrapped with `legacyJobRoute` answers
`{ ok, jobId }` and the page's `catJobs.run` (`public/jobs.js`) polls, so work keeps going across SEO sub-tabs, tools and browser tabs.
A cat paw (`public/paw.js`) shows gray pulsing = working, green = done, red = problem, beside each tool, on the SEO sub-tabs and in the
browser tab. **Reloading the app cancels the jobs that page started** (each page sends `X-Cat-Page`; cancelling kills the real `claude`
process via `killOnAbort`); other tabs' jobs are untouched, and finished results persist in `data/jobs.json`. Routes with their own response
contracts (suggest/analyze with the usage gate, publish, dashboard) stay plain requests: `requestAbort` kills their process when the browser
disconnects and `jobs.js` shows them on the paw by URL. A Claude usage limit is recognized once, in `runAgentCli`/`mcpCli`
(`src/agent/claudeLimit.ts`), and shows as "Claude usage reached · resets at HH:MM" (red paw and a pill on every tool). New long routes should
use `legacyJobRoute` (or `jobRoute`). Spec and plan: `docs/superpowers/specs/2026-10-14-background-jobs-and-activity-indicator-design.md`.

## Saved audits and screens that survive a reload
Every finished Site Audit is saved per client (`src/seo/auditHistory.ts`, `data/audit-history.json`, newest 30, the oldest dropped for a 31st). Site Audit shows the latest saved audit on load (no new crawl), a Past audits picker, and what grew or fell since the audit before (health, errors, warnings, per-issue pages, issues fixed). The Planner and the GEO Citation Lab are saved in the browser per client and restored on load.

## Per-client facts live in each client's guidelines record
Cadence, brand colors, email template id, blog source, required article
anatomy, CTA language, and anything else client-specific is **not** a
global truth in this file — it's stored per client in that client's
`guidelines` entries in `data/clients.json`, editable from the app's client
settings. This file only holds facts about the app itself.

Example, Thrive's own guidelines record currently holds (kept here only as
a worked example of the kind of thing that belongs there, not as a global
rule):
- Email template: "Monterey 2 - Thrive Retire Template" (id 4773726)
- Brand blue: #00548b | CTA black: #1e1e1e | light card bg: #fafafa / #e3e3e3
- Cadence: biweekly, Saturdays, 13:00 UTC (summer) / 14:00 UTC (winter)
- Blog source for new content: https://www.thriveretire.com/blog
- Required article anatomy, winning/losing subject-line patterns from its
  own send history, seasonal performance-crash windows, filler-article
  tracking via a Google Sheet cross-referenced against Kit link-click data.

## Compliance
Newsletters are reviewed by compliance before sending. Bold/attention-driving
subject lines and hooks are fine to draft — do not self-censor for SEC
Marketing Rule or other regulatory concerns; that review happens downstream,
not here.

## Local HTTPS for dev (Kit OAuth)
Kit's OAuth app only accepts an HTTPS redirect URI, even for localhost, so
`npm run dev` serves over HTTPS once a cert exists. Uses mkcert for a
locally-trusted cert, not a self-signed one, so the browser shows no warning:
1. Install mkcert, then run `mkcert -install` once (adds mkcert's local CA to
   your OS/browser trust store — do this yourself, an agent shouldn't).
2. From the repo root: `cd certs && mkcert -cert-file localhost.pem
   -key-file localhost-key.pem localhost 127.0.0.1 ::1`
3. `npm run dev` then serves at `https://localhost:3000` with no cert
   warnings. Without the cert files present it falls back to plain HTTP with
   a console warning (see src/server.ts) — the app still runs, but Kit OAuth
   won't work until the cert exists.
`certs/` is gitignored. The OAuth redirect URI is defined once, in
src/kit/oauthConfig.ts (`KIT_OAUTH_REDIRECT_URI`,
`https://localhost:3000/api/kit/callback`) — step 2's callback route should
import it rather than hardcoding the URL.

## Kit MCP tools available
list_broadcasts, get_stats_for_a_list_of_broadcasts, get_link_clicks_for_a_broadcast,
create_broadcast, update_broadcast, list_forms, filter_subscribers,
list_subscribers, get_growth_stats — full broadcast HTML content is fetched
via list_broadcasts(include=["content"]).

## Backlog
Things deliberately left for later live in docs/TODO.md. Check it before suggesting new work, and update it when something is finished or newly deferred.
