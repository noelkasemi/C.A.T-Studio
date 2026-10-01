# C.A.T Studio — Newsletter Studio

## Purpose
Local tool to help draft biweekly-or-whatever-cadence newsletter broadcasts
for multiple clients (currently Thrive Retirement Specialists on Kit, and
Troncoso on Mailchimp — see `data/clients.json`), using performance data
instead of guesswork. Every draft still goes through human + compliance
review on the client's own platform before sending — nothing here sends
automatically.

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
