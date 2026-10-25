# C.A.T Studio — to do later

Things we decided to leave for later, with enough context to pick each one up cold. Added 2026-10-01.
Tick a box when it's done and move the line to "Done" at the bottom.

## Waiting on something outside the code

- [ ] **Connect Thrive to Kit with OAuth.** Needs the Kit login code from Kit, which hasn't arrived yet.
  Clients page → Thrive → set platform to Kit → Connect. The OAuth code is built and its redirect checked, but the final token
  exchange has never been run against Kit for real, so test it once the login works. After that, Thrive's reports and dashboard
  switch to Kit's API on their own and stop spending Claude usage. Until then Thrive uses the Claude connector (cached, small cost).
- [ ] **Microsoft Copilot citations from Clarity** (see "Copilot citations" below). Clarity was set up on 2026-09-30; let it collect
  data first. Thrive isn't on Clarity yet, so include it when it is.

## Copilot citations (Clarity / Bing Webmaster Tools)

Measured data on how often Microsoft Copilot cites each client's pages. Real, but **Copilot only**, so it must always be labeled
as such and sit beside (not replace) the Ubersuggest, Citation Lab and Page Scorecard views.

- [ ] Build a CSV import in GEO, like the LinkedIn import: grounding queries (citations, share of authority) and cited pages.
  Build it against a real exported file, not a guessed format.
- [ ] Show it in AI Visibility as a clearly labeled "Microsoft Copilot" section (citations, share of authority, cited pages).
- [ ] Put "Cited by Copilot, N times" on the Page Scorecard cards.
- [ ] Use the grounding queries as Citation Lab prompts (they're the real queries AI used), and flag the ones where our share is low.
- [ ] Use real citation counts to check and tune the Page Scorecard score. First look at one 7-day screenshot: `401k-tsp-limits`
  scores 81 but has 6 citations; `tsp-after-separation` scores 68 and has 58. Need more data before changing weights.
- [ ] Decide where to export from. Clarity and Bing Webmaster Tools ("AI Performance") show the same report; find out which keeps
  longer history. Re-check the Clarity Data Export API in case citations get added (as of its Dec 2025 docs it only covers
  traffic and behavior, last 1 to 3 days).
- [ ] Optional, for client reports: a line like "Cited N times by Microsoft Copilot in 7 days".

## Decisions waiting on you

- [ ] **Troncoso subscriber count.** "Subscribers (today)" (652) and net growth add up all five Mailchimp audiences, including the
  19-person "Non-marketing" list and the 18-person "Sullivan Clients" list. Limit both to the audiences actually sent to (about 615)?
- [ ] **Newsletters table, expandable rows.** Click "3 audiences" to see each audience's sent-to count and rates under the combined row.
- [ ] **AI referral sessions in the monthly report**, counted from Google Analytics (visits from Copilot, ChatGPT, Perplexity, Gemini,
  Claude). Automatic, works for both clients now, needs no Clarity data.

## Check before sending to a client

- [ ] **Client report: the Thrive LinkedIn newsletter** (total and new subscribers). Client feedback asked for it. The company-page followers
  export is now imported (`parsePageFollowerSheets`); the newsletter's analytics export still needs a real file to build against.
- [ ] **Client report: count booked calls, not just Calendly clicks.** GA4 now has a `calendly_click` key event on Thrive (created 2026-10-24
  from `click` + `link_domain` contains calendly.com; it counts from then on). That is still link clicks. For booked calls, send Calendly's
  `calendly.event_scheduled` message through GTM. The contact-form submit is not a key event yet. Then add a key-events-by-name card.
- [ ] **Thrive Q3 net subscriber growth is +164 against +2 in Q2** (188 sign-ups vs 9). Looks like a list import or campaign; confirm
  it's real before the report goes out, since the report will generate a huge percentage comparison for it.
- [ ] **LinkedIn impressions** for Tony and Mike were near zero before Q3, which suggests the data only started being imported then.
  Quarter-over-quarter impression changes may be an artifact.
- [ ] **Troncoso article byline.** Briefs flag the author name and credentials as "NEEDS DATA". Add the advisors' names and
  credentials to the client guidelines so briefs can fill them in.
- [ ] **Run the whole article generator once for Troncoso** (keywords, AEO, competitors, research, brief). Only parts were tested.

## GEO ideas, not started

- [ ] **Search Console AI impressions** (Google's June 2026 Generative AI report). Not confirmed to be in the API or on these
  properties. Test with a real call first; skip the feature if it isn't there.
- [ ] Use Search Console queries that read like full AI prompts (e.g. "I own a small business in Ocala, FL and plan to retire...") as a
  Citation Lab prompt source.
- [ ] Share of authority in Citation Lab: aggregate who gets cited across several prompts for a topic, not just one.
- [x] Draft writer and scorer: built as the Article Producer tab (2026-10-06). See `docs/superpowers/specs/2026-10-06-article-producer-design.md`.
- [ ] Content refresh finder (pages losing traffic, from Search Console + Analytics).

## Article Planner / Article Producer

- [ ] Run the Producer on a real brief for each client and read the output; tune `prompts/_shared/article-writing-rules.md` and the score weights (`src/article/scoring.ts`) from what it gets wrong.
- [ ] Producer scorer: the structure part reuses the GEO page analyzer, so its thresholds were calibrated for finished web pages. Check them against a few published articles.

- [ ] Cache the research step per keyword so a repeat brief skips about 3.5 of its 8 minutes.
- [ ] Verify the research facts: open each source URL and confirm the number appears there.
- [ ] Search Console as a keyword source (queries and pages already ranking 8 to 20).
- [ ] Optional: run the brief step at low effort to save usage (currently medium).
- [ ] Longer Kit send history for reports on old periods (Kit's API has no date filter, so reports reach back only about a year).

## Background jobs and the paw

- [ ] A Stop button on a single running job (the cancel endpoint `POST /api/jobs/:id/cancel` exists; today a reload is the way to stop work).
- [ ] The Site Audit crawl runs at Ubersuggest and is only watched by the page's own poll loop; reloading stops the watching, not the crawl.
  Its paw follows the page, not the server.
- [ ] `/api/suggest`, `/api/analyze`, publish and the dashboard reads are not in the server job list (they keep their own response contracts);
  they do not repaint after a reload. Move them onto jobs if that becomes a problem.
- [x] Claude usage-limit message: seen for real (2026-10-14 onwards) and the reset time showed correctly. If its wording ever changes and the time stops showing, update `src/agent/claudeLimit.ts` and its tests.

## Hosting and sharing (parked)

- [ ] Put it on an always-on host (Railway Hobby is about $5 to $7 a month; needs about 1 GB RAM). Needs: a password in front of
  everything (there is no login today and `data/clients.json` holds OAuth tokens), a persistent volume for `data/` and `.cache/`, the
  Claude CLI installed and logged in there (check Anthropic's terms for subscription logins on a server), `PUBLIC_BASE_URL` set, and
  the redirect URLs re-registered in the Kit, Google and Mailchimp apps. Vercel doesn't fit (no persistent disk, request time limits).
- [ ] Review and merge PR #8 (`report-generator` into `master`, 17 commits, https://github.com/noelkasemi/C.A.T-Studio/pull/8).

## Done

(nothing yet)
