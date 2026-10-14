# Background jobs, the cat-paw activity indicator and a clear "usage limit" message — design

Approved in conversation 2026-10-14 (design agreed; this written spec is the next review gate).

## Goal
Long work (keywords, briefs, GEO runs, audits, reports, article writing) keeps going when the person changes SEO sub-tabs, changes tools or
switches browser tabs. Wherever they are, a cat paw shows what is happening: gray and pulsing while working, green when finished, red when
something went wrong. **Reloading the app stops everything that page started** (that is the way to stop a job). When Claude credits run out,
the app says so plainly, with the time they reset, instead of showing what looks like an app error.

## Decisions (from the user)
- Applies to **every** long feature, not a first slice. Phased inside the plan only to keep each step verifiable.
- Paw colors: **gray = working, green = done, red = went wrong / needs attention.**
- Where it shows: next to each tool in the sidebar, on the SEO sub-tabs (Planner, Producer, Site Audit), and in the browser tab itself
  (favicon + title), like Claude's own tab indicator.
- A server restart (including `npm run dev` reloading on a file save) may interrupt a running job. Finished results survive. Accepted.
- **Reload kills the work.** Reloading CAT stops every job that page started, including the running `claude` processes, so nothing keeps
  spending credits with no way to stop it. Finished results are kept and repaint after the reload.
- Nothing may reset on: SEO sub-tab switch, tool switch, browser tab switch. This is verified, not assumed (see Verification).
- The working paw must visibly **pulse** (never motionless), including for people who prefer reduced motion (then a slow fade, no movement).
- The credit message is short and says when it resets: "Claude usage reached · resets at 14:31" (with the day when it is not today).
- Credit exhaustion gets its own explicit message and indicator.

## What exists today (findings)
- Tools are hidden/shown, not destroyed (`switchView` in `public/dashboard.js`), so an in-flight request normally survives a tool or sub-tab
  switch inside one page session. What is lost: reloads, dropped connections (Cloudflare tunnel 524), restarts, and any visibility outside the tab.
- The Article Producer already runs as server jobs the page polls (`startJob` in `src/routes/producer.ts`, `startPolling` in `public/producer.js`).
  This design generalizes that pattern and the Producer adopts it.
- Every Claude call goes through `runAgentCli` (`src/agent/runAgentCli.ts`), so usage-limit errors can be recognized in one place.
- Planner requests are one long HTTP request each; the keyword and brief routes use a heartbeat to survive Cloudflare. Jobs make that unnecessary.

## Server

### Job tracker (`src/jobs/jobs.ts`)
A small module, no dependencies.
```
Job = { id, clientId, owner, tool, tab?, kind, label, stages?, stage, status: "running"|"done"|"error"|"interrupted"|"cancelled",
        errorKind?: "usage_limit"|"overloaded"|"failed", error?, result?, startedAt, finishedAt?, seenAt? }
startJob(meta, run)        // run(advance) returns the payload the old route used to send with res.json
```
- `owner` is the id of the browser page that started the job (see Reload below). Jobs get an `AbortController`; cancelling aborts it.
- Runs in-process. Finished jobs (result included) are saved to `data/jobs.json` (gitignored with `data/`): last 50 per client, pruned after 7 days.
- On boot, any job still marked `running` in the file becomes `interrupted` (red paw: "was interrupted by a restart, run it again").
- **Cancelling kills the real work.** The job's `AbortSignal` is carried to `runAgentCli` through `AsyncLocalStorage` (no signature changes at its
  11 call sites); on abort it kills the `claude` child process. Other long steps (MCP calls, crawls, page fetches) check the signal as well; a step that
  cannot be interrupted finishes, but its result is discarded and the job stays "cancelled".
- `seen`: a job is "unseen" until the person opens its tool (and sub-tab). The paw stays green/red until then.

### Endpoints
- `GET /api/jobs` — active and recent jobs for the active client (without bulky results), plus `claudeLimit` (see below).
- `GET /api/jobs/:id` — one job with its result.
- `POST /api/jobs/seen` `{ tool, tab? }` — marks that scope's finished jobs as seen.
- `POST /api/jobs/cancel` `{ owner }` and `POST /api/jobs/:id/cancel` — stop a page's jobs (used on reload) or one job.
- `jobRoute(router, path, meta, handler)` — wraps an existing POST route: the handler returns the payload it used to send; the route responds
  `{ ok: true, jobId }` immediately. Migration of each route is therefore mechanical: `res.json(x)` becomes `return x`.

### Routes that become jobs (anything that calls Claude or can exceed ~10 s)
| Tool | Routes |
|---|---|
| SEO / Planner | `/api/seo/titles`, `/keywords`, `/prompts`, `/competitors`, `/brief/research`, `/brief` |
| SEO / Producer | write, revise, edit-rescore, find-facts, audit, reaudit (existing jobs move onto the shared tracker) |
| SEO / Site Audit | site-audit start (crawl already runs server-side: registered so the paw reflects it), `issue-explain`, `competitor-analysis`, GSC index refresh |
| GEO | `/api/geo/prompts`, `/run`, `/explain`, `/page/competitor`, `/page/analyze`, visibility refresh |
| Compose | `/api/suggest`, template analysis, publish stays synchronous (outward-facing, short) but is shown by the paw while it runs |
| Analyze | `/api/analyze` |
| Reports | draft generation |
Short reads (context, lists, months) stay plain requests. The keyword/brief heartbeat (`keepAlive`) is removed from migrated routes: polling replaces it.

### Credit exhaustion
- `runAgentCli` recognizes the CLI's usage-limit and overload failures (the CLI returns the reason in its stdout JSON) and throws `ClaudeLimitError`
  with `kind` (`usage_limit` | `overloaded`) and, when the CLI gives one, the reset hint.
- The job records `errorKind` and `resetAt` (parsed from the CLI's text: an epoch like `...limit reached|1760000000` or a clock time like "resets 3pm";
  if no time can be read, the message says "resets soon"). The `error` text is short: "Claude usage reached · resets at 14:31" (with the weekday when
  it is not today, in the computer's local time). Overload: "Claude is busy right now · try again in a minute".
- The tracker keeps `claudeLimit = { kind, hint, at }` and clears it on the next successful Claude call or after 6 hours. `GET /api/jobs` returns it.
- Any non-job route that still calls Claude gets the same friendly message because the error class carries it.

## Front end

### `public/jobs.js` (new, loaded first, global `catJobs`)
- `catJobs.run(url, body, { tool, tab, kind, onStage })` — POSTs, then polls `/api/jobs/:id` (1.5 s while running) and resolves with the payload the
  old call returned, so call sites change by one line. Rejects with the job's friendly error.
- `catJobs.on(kind, { onStage, onDone, onError })` — a feature registers how to paint a result. After a **reload**, finished-unseen jobs are
  re-delivered to these handlers when their tool opens, so the screen comes back with its results.
- **Reload stops work.** Each page load gets a new `pageId`; the previous one is kept in `sessionStorage` (which survives a reload of the same tab).
  On load the page sends `POST /api/jobs/cancel { owner: <previous pageId> }`, so only that tab's jobs stop. Jobs started from another browser
  or tab (for example a teammate using the shared tunnel link) are not touched. Closing a tab does not stop its jobs; they finish and wait with a
  green or red paw.
- `catJobs.latest(kind)` — the newest result for that client, used on init to repaint result screens.
- One poller for the whole page: every 1.5 s while anything runs, every 20 s otherwise (and only while the page is visible, plus one catch-up
  on `visibilitychange`).
- Planner selections (topic, chosen title, primary keyword, which result jobs belong to the screen) are saved in `localStorage` per client and
  restored on load; heavy results come from the persisted jobs.

### The paw (`public/paw.js` + `public/paw.css`)
- One inline SVG paw (pad + four toes). States: **working** gray, the whole paw pulses and the toes lift in turn ("padding"), so it is plain that
  something is happening; **done** green, a soft pulse that repeats until the tool is opened; **problem** red, a short shake, then a slow pulse,
  with the reason as its tooltip. `prefers-reduced-motion`: no movement, but every state keeps a slow opacity fade so it is never static.
- Priority per scope: running beats finished; when nothing runs, an unseen problem beats an unseen done.
- Scopes: each sidebar tool; each SEO sub-tab; the browser tab (favicon is the paw as an SVG data URL in the matching color; title prefix
  "Working… ·", "Done ·" or "Problem ·", cleared when seen).
- Opening a tool (or sub-tab) calls `/api/jobs/seen` and the paw clears; hovering shows what it is ("Keywords for 'family management company': 2 min").

### Usage-limit banner
A slim bar under the page header on every tool, shown while `claudeLimit` is set: "Claude usage reached · resets at 14:31". The red paw's tooltip
says the same. It disappears when the limit clears.

## Verification (the user asked for this explicitly)
Before calling this done, in the browser pane:
1. Fill the Planner (topic, pick a title, select keywords), switch each SEO sub-tab and back: nothing changes.
2. Switch through every tool and back: every screen keeps its state, and the Planner/GEO/Reports results are still there.
3. Switch to another browser tab for a minute and back, with a job running: the job is still running or finished, the paw is right.
4. Reload the page mid-job: the job stops, the `claude` process is gone (checked in the process list), nothing keeps running; after a finished job a
   reload repaints its results. A second browser tab's job is not stopped by the first tab's reload.
5. A server restart mid-job shows the red "interrupted" paw and keeps earlier results.
6. Force a usage-limit error (a fake CLI failure in a test) and see the banner, the red paw and the reset time.
Where something does reset, it is fixed or listed with the reason.
Unit tests: job lifecycle (running to done/error/cancelled), cancel aborts the signal and kills the child, owner-scoped cancel, persistence,
interrupted-on-boot, seen, pruning; limit-error recognition and reset-time parsing for the CLI's failure texts; `jobRoute` response shape.

## Out of scope
- A Stop button on a single running job (the cancel endpoint exists and reload uses it; a button is an easy later add).
- Surviving a server restart mid-job (results already saved are kept; a half-finished job reruns).
- Notifications outside the browser (sound, desktop alerts).

## Risks
- Many call sites change at once. Mitigation: `jobRoute` and `catJobs.run` keep the old payload shapes, and each tool is migrated and verified in turn.
- The CLI's usage-limit wording is not documented; recognition is a pattern match tested against real failure texts and falls back to the raw
  message (never hides an unknown error).
