# Thrive Retirement Insights — Newsletter CMS

## Purpose
Local tool to help draft biweekly newsletter broadcasts for Thrive Retirement
Specialists in Kit, using performance data instead of guesswork. Every draft
still goes through human + compliance review in Kit before sending — nothing
here sends automatically.

## Kit account facts
- Email template: "Monterey 2 - Thrive Retire Template" (id 4773726)
- Brand blue: #00548b | CTA black: #1e1e1e | light card bg: #fafafa / #e3e3e3
- Cadence: biweekly, Saturdays, 13:00 UTC (summer) / 14:00 UTC (winter)
- Blog source for new content: https://www.thriveretire.com/blog

## Two wireframes in play
1. **Old (proven, 21 sends of data)**: featured article (2-col image+text) →
   3 equal-weight full article blocks → CTA buried at the bottom.
2. **New (untested draft, broadcast id 25943220 in Kit)**: featured article
   (stacked image-on-top layout) → single dominant "Schedule a Call" CTA
   directly under it → 3 filler articles as small cards → advisor
   photos/LinkedIn → disclaimer (white bg for contrast) → footer.
   IMPORTANT: has zero real send data. Do not treat it as "winning" until
   it's actually been sent and compared. Needs an A/B period first.

## What we learned analyzing 21 past broadcasts
- 3 recurring performance crashes: early-mid Jan, mid-May–mid-June, August.
  Same content structure both in and out of these windows — this is
  audience-receptivity/seasonality, NOT a content or CTA problem. Don't let
  analysis "learn" bad patterns from data inside these windows.
- Winning subject lines: specific + named concept + mild loss-aversion
  ("Retirement Red Zone", "7 Behavioral Biases", "Costly Mistakes").
  Losing subject lines: soft/lifestyle framing, generic listicle titles
  with no stakes ("3 Withdrawal Strategies").
- Link-click data (get_link_clicks_for_a_broadcast) is a better signal for
  "is this article good" than nothing at all — high-engagement sends show
  clicks spread evenly across all links; low ones concentrate narrowly on
  the one clearly relevant link.

## Compliance
Newsletters are reviewed by compliance before sending. Bold/attention-driving
subject lines and hooks are fine to draft — do not self-censor for SEC
Marketing Rule concerns; that review happens downstream, not here.

## Filler-article tracking
User maintains a Google Sheet ("Blog optimizations and blogs used for
newsletters 2026") logging which blog was used as filler each month. Cross-
reference this against Kit's historical link click data (when a blog URL
appeared as a link in any past broadcast) to find good-but-not-recently-used
candidates. No blog performance source beyond Kit exists yet (no GSC
connector currently available).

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
