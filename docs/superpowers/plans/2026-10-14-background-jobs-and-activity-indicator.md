# Background jobs, cat-paw indicator and usage-limit message Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every long feature runs as a server job that survives tab and tool switches, a cat paw shows working/done/problem everywhere, reloading the app kills that page's jobs, and a Claude usage limit shows "Claude usage reached · resets at HH:MM".

**Architecture:** One in-process job tracker (`src/jobs/jobs.ts`) with an `AsyncLocalStorage` abort signal that every `claude` child process honours. A `jobRoute` wrapper turns an existing POST route into `{ ok, jobId }`; a front-end `catJobs.run` polls and resolves with the old payload, so call sites change by one line. A small paw component renders the state per sidebar tool, SEO sub-tab and browser tab.

**Tech Stack:** TypeScript, Express, `node:test` via `tsx --test`, vanilla JS front end.

**Spec:** `docs/superpowers/specs/2026-10-14-background-jobs-and-activity-indicator-design.md`

**Commits:** none of these steps commit; the user decides when (project rule). Run `npm test` and `npx tsc --noEmit` at the end of every task.

## Global Constraints

- Paw colors: gray = working, green = done, red = problem. The working paw must always pulse; with `prefers-reduced-motion` it fades slowly and does not move.
- Credit message text, exactly: `Claude usage reached · resets at 14:31` (24-hour local time; `resets Thu 14:31` when the day is not today; `resets soon` when no time can be read). Overload: `Claude is busy right now · try again in a minute`.
- Reload cancels only jobs whose `owner` is that tab's previous `pageId`; other tabs and browsers are untouched. Closing a tab cancels nothing.
- Finished jobs persist to `data/jobs.json` (last 50 per client, 7 days). A `running` job found on boot becomes `interrupted`.
- Job result = exactly the JSON the old route sent with `res.json`.
- Poll every 1.5 s while any job runs, every 20 s otherwise, only while the page is visible; one catch-up poll on `visibilitychange`.
- Tools are `compose dashboard analyze seo geo analytics linkedin reports clients`; SEO tabs are `generator producer audit` (the existing `data-seo-tab` values).
- Short reads (context, lists, months) stay plain requests.

## Review Focus

- Two people on the shared tunnel: tab B reloading must not cancel tab A's job (Task 1, Task 3 tests).
- Server restart with a persisted `running` job: it must show `interrupted`, never run forever (Task 1 test).
- Usage-limit text with no readable time, or an unknown error: "resets soon" for the first, the raw message unchanged for the second (Task 2 tests).
- Switching the active client while a job runs: its result must never paint into the other client's screen (Task 6 check, Task 4 filter).
- Persisting a result must never fail or crash a job (oversized or write error): the job still ends `done` (Task 1 test).

## File Structure

- Create `src/jobs/jobs.ts` — tracker, persistence, abort context, `killOnAbort`.
- Create `src/agent/claudeLimit.ts` — `ClaudeLimitError`, `classifyClaudeFailure`, `limitMessage`.
- Create `src/routes/jobs.ts` — `jobsRouter` and `jobRoute`.
- Modify `src/agent/runAgentCli.ts`, `src/mcp/mcpCli.ts`, `src/kit/kitCli.ts` — abort + limit classification.
- Modify `src/server.ts` — mount `jobsRouter`, call `jobs.init()`.
- Create `public/jobs.js`, `public/paw.js`, `public/paw.css`; modify `public/index.html`, `public/dashboard.js`, `public/seo.js`.
- Modify per tool: routes in `src/routes/*.ts`, call sites in `public/*.js` (Tasks 6 to 11).
- Tests in `test/jobs.test.ts`, `test/claudeLimit.test.ts`, `test/jobsRoutes.test.ts`, `test/jobsIndicator.test.ts`.

---

### Task 1: Job tracker

**Files:** Create `src/jobs/jobs.ts`; Test `test/jobs.test.ts`

**Interfaces:**
- Produces:
  - `type ToolId = "compose"|"dashboard"|"analyze"|"seo"|"geo"|"analytics"|"linkedin"|"reports"|"clients"`
  - `type JobMeta = { clientId: string; owner: string; tool: ToolId; tab?: string; kind: string; label: string; stages?: string[] }`
  - `type Job = JobMeta & { id: string; stage: number; status: "running"|"done"|"error"|"interrupted"|"cancelled"; errorKind?: "usage_limit"|"overloaded"|"failed"; error?: string; resetAt?: number; result?: unknown; startedAt: number; finishedAt?: number; seen: boolean }`
  - `createJobStore(filePath?: string): JobStore` and `export const jobs = createJobStore()`
  - `JobStore`: `init(): Promise<void>`, `start(meta: JobMeta, run: (ctx: { advance(stage: number): void; signal: AbortSignal }) => Promise<unknown>): Job`, `get(id): Job|undefined`, `list(clientId): Job[]`, `cancel(id): boolean`, `cancelOwner(owner: string): number`, `markSeen(clientId: string, tool: ToolId, tab?: string): void`, `claudeLimit(): { kind: "usage_limit"|"overloaded"; resetAt?: number; at: number } | null`, `settled(id): Promise<void>` (resolves when the job ends; for tests)
  - `noteClaudeOk(): void` (clears `claudeLimit`; `claudeLimit()` also returns null 6 hours after `at`)
  - `currentSignal(): AbortSignal | undefined`, `killOnAbort(child: ChildProcess): void`

- [ ] **Step 1: Write failing tests** in `test/jobs.test.ts` (temp file path per test): `start resolves to done with result`; `a throwing run ends error with the message`; `cancel aborts the signal and ends cancelled, discarding a late result`; `cancelOwner cancels only that owner's jobs (owner A and B)`; `init marks persisted running jobs interrupted`; `a persistence write failure still ends the job done`; `markSeen flips seen for matching tool and tab only`; `list returns only the client's jobs, newest first, pruned to 50`; `killOnAbort kills a spawned child when the current signal aborts` (spawn `node -e "setInterval(()=>{},1000)"`, expect it to exit after `cancel`); `claudeLimit is set by a ClaudeLimitError and cleared by noteClaudeOk() or after 6 hours`.
- [ ] **Step 2:** `npx tsx --test test/jobs.test.ts` fails (module missing).
- [ ] **Step 3: Implement** `src/jobs/jobs.ts`. `AsyncLocalStorage<AbortSignal>` wraps `run`; writes to `data/jobs.json` are queued like `articleStore` and wrapped in try/catch (log, never throw); results over 2 MB are stored as `{ truncated: true }`; export `noteClaudeOk()` and have `start` record `claudeLimit` when `run` rejects with `ClaudeLimitError` (import from Task 2's module, created next; put the type-only import behind the class check by `err?.name === "ClaudeLimitError"` to avoid a cycle).
- [ ] **Step 4:** the test file passes; `npx tsc --noEmit` clean.

### Task 2: Claude limit detection, and abort in every `claude` spawn

**Files:** Create `src/agent/claudeLimit.ts`; Modify `src/agent/runAgentCli.ts`, `src/mcp/mcpCli.ts`, `src/kit/kitCli.ts`; Test `test/claudeLimit.test.ts`

**Interfaces:**
- Produces: `class ClaudeLimitError extends Error { name: "ClaudeLimitError"; kind: "usage_limit"|"overloaded"; resetAt?: number }`; `classifyClaudeFailure(text: string, now?: number): { kind: "usage_limit"|"overloaded"; resetAt?: number } | null`; `limitMessage(kind, resetAt?: number, now?: number): string`.
- Consumes: `killOnAbort` from Task 1.

- [ ] **Step 1: Failing tests:** `limitMessage formats resets at 14:31 for today and "Thu 14:31" for another day` (fixed `now`, local time); `limitMessage says resets soon with no time`; `classify reads an epoch after the pipe ("Claude usage limit reached|1760448660")`; `classify reads "resets 3pm" as the next 3pm`; `classify recognizes "You've hit your limit" and "overloaded_error"/"Overloaded"`; `classify returns null for an unrelated error and for empty text`.
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3: Implement** the module (pattern list: `/usage limit|hit your limit|limit reached|credit balance is too low/i` => usage_limit; `/overloaded|529/i` => overloaded). In `runAgentCli`, call `jobs.noteClaudeOk()` on success and `killOnAbort(child)` right after `spawn`, and in both rejection paths that carry the CLI's reason, `const c = classifyClaudeFailure(reason)`; when set reject `new ClaudeLimitError(c.kind, c.resetAt)` (message from `limitMessage`), else the existing error unchanged. Same two changes in `runClaudeStreamJson` (`mcpCli.ts`) and the spawn in `kitCli.ts`.
- [ ] **Step 4:** tests pass; existing `npm test` still green.

### Task 3: Jobs routes and `jobRoute`

**Files:** Create `src/routes/jobs.ts`; Modify `src/server.ts`; Test `test/jobsRoutes.test.ts`

**Interfaces:**
- Consumes: Task 1 `jobs`.
- Produces: `jobsRouter`; `jobRoute(router: Router, path: string, opts: { method?: "post"|"get"; meta: (req: Request) => Pick<JobMeta, "tool"|"tab"|"kind"|"label"|"stages">; validate?: (req: Request) => string | null }, handler: (req: Request, ctx: { advance(n: number): void; signal: AbortSignal; clientId: string }) => Promise<unknown>): void` — owner is read from header `X-Cat-Page` (missing: `"anonymous"`).

- [ ] **Step 1: Failing tests** (build a tiny Express app on an ephemeral port with `jobRoute` + `jobsRouter`): `POST returns { ok, jobId } immediately and GET /api/jobs/:id later returns the handler payload as result`; `validate failure answers 400 { ok:false, error } and starts no job`; `GET /api/jobs omits results, includes claudeLimit`; `POST /api/jobs/cancel { owner: "A" } leaves owner B's job running`; `POST /api/jobs/seen marks seen`; `a handler that throws ClaudeLimitError yields status error, errorKind usage_limit, error "Claude usage reached · resets …"`.
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3: Implement** routes per Interfaces; the active client comes from `getActiveClient()` at request time. In `server.ts` mount `jobsRouter` before the other routers and `await jobs.init()` before `listen`.
- [ ] **Step 4:** tests pass; `npx tsc --noEmit` clean.

### Task 4: Front-end `catJobs`

**Files:** Create `public/jobs.js`; Modify `public/index.html` (load it before every other script); Test `test/jobsIndicator.test.ts`

**Interfaces:**
- Produces (globals): `catJobs.run(url: string, body: object, opts: { tool: string; tab?: string; kind: string; label?: string; onStage?: (stage: number, job: object) => void }): Promise<object>`; `catJobs.on(kind: string, h: { onDone?(result: object, job: object): void; onError?(msg: string, job: object): void }): void`; `catJobs.trackLocal(promise: Promise<unknown>, opts: { tool: string; tab?: string; label: string }): Promise<unknown>`; `catJobs.openScope(tool: string, tab?: string): void`; `catJobs.subscribe(fn: (jobs: object[], claudeLimit: object|null) => void): void`; `catJobs.pageId: string`.
- Produces (pure, also `module.exports`): `catIndicatorState(jobs: object[], scope: { tool: string; tab?: string }): "idle"|"working"|"done"|"problem"` — working if any job running in scope; else problem if any unseen error/interrupted; else done if any unseen done; ignores `cancelled`.

- [ ] **Step 1: Failing tests** in `test/jobsIndicator.test.ts` (load `public/jobs.js` through `createRequire`; guard browser globals): `working beats done and problem`; `unseen problem beats unseen done`; `seen jobs are idle`; `tab scope only counts that tab, tool scope counts every tab`; `cancelled is idle`.
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3: Implement** `jobs.js`. On load: `const prev = sessionStorage.getItem("cat.pageId")`; set a new `pageId`; if `prev`, `fetch("/api/jobs/cancel", { method: "POST", keepalive: true, body: { owner: prev } })`. Every `run` sends `X-Cat-Page`. One poller (cadences in Global Constraints). `openScope` delivers finished-unseen results to `on` handlers for the active client only, then posts `/api/jobs/seen`. Jobs from another client are never delivered.
- [ ] **Step 4:** tests pass.

### Task 5: The paw, sidebar, sub-tab, browser-tab and banner

**Files:** Create `public/paw.js`, `public/paw.css`; Modify `public/index.html` (paw slots in the nine sidebar items and three SEO tabs, `<link id="cat-favicon" rel="icon">`, `<div id="cat-limit-banner" hidden>` as the first child of `<main>`, script and css tags), `public/dashboard.js` (`switchView` calls `catJobs.openScope(view)`), `public/seo.js` (`openSeoTab` calls `catJobs.openScope("seo", name)`)

**Interfaces:**
- Consumes: `catJobs.subscribe`, `catIndicatorState`.
- Produces: `catPaw.html(state): string` (inline SVG, class `cat-paw is-<state>`); mounting by `data-paw-scope="tool:seo"` / `"tab:seo:generator"` slots.

- [ ] **Step 1: Implement** paw SVG (pad plus four toes, `currentColor`) and CSS: `.is-working` gray `#8a929c`, whole-paw pulse (scale 1 to 1.12, 1.1 s) plus toes lifting in turn; `.is-done` green `#2fb36d`, soft pulse; `.is-problem` red `#e5484d`, one shake then slow pulse; `@media (prefers-reduced-motion: reduce)` replaces movement with a 2.2 s opacity fade for all three. Tooltip (`title`) lists the scope's newest relevant job label and elapsed time.
- [ ] **Step 2:** `subscribe` renders every slot; favicon is an SVG data URL of the paw in the matching color for the whole page (working > problem > done); `document.title` gets the prefix `Working… · `, `Problem · ` or `Done · ` and is restored when idle.
- [ ] **Step 3:** banner shows `Claude usage reached · resets at 14:31` text from the server's `claudeLimit` message while it is set; the red tooltip repeats it.
- [ ] **Step 4: Verify in the browser pane** by creating a job through `/api/jobs` demo: use `catJobs.trackLocal(new Promise(r => setTimeout(r, 8000)), { tool: "seo", tab: "generator", label: "demo" })` from the console; check gray pulsing paw on the SEO sidebar item and Planner tab, tab title and favicon change; after it ends, green paw on both until opening SEO then Planner; screenshot each state.

### Task 6: Planner on jobs, and Planner keeps its place

**Files:** Modify `src/routes/seo.ts`, `public/seo.js`, `public/seo-brief.js`; Test `test/jobsRoutes.test.ts` (route shape for `/api/seo/titles`)

**Interfaces:**
- Consumes: `jobRoute`, `catJobs.run`.
- Routes converted (each keeps its handler body, returning the payload instead of `res.json`; the keyword and brief `keepAlive` heartbeat is removed): `/api/seo/titles`, `/keywords`, `/prompts`, `/competitors`, `/brief/research`, `/brief`; `meta`: `{ tool: "seo", tab: "generator", kind: "seo.titles" | "seo.keywords" | …, label: e.g. "Keywords for “<topic>”" }`, `stages` only for `/brief` (reuse the existing four stage labels).

- [ ] **Step 1:** write the failing test `titles route answers { ok, jobId } and its job result is { ok, titles }` using a stubbed handler.
- [ ] **Step 2:** convert the six routes; `validate` replaces the existing 400 checks.
- [ ] **Step 3:** in `seo.js` and `seo-brief.js` replace each `seoFetchJson`/`post` to those routes with `catJobs.run(url, body, { tool: "seo", tab: "generator", kind, onStage })`; the brief loader's progress bar uses `onStage` instead of its fake timer where a real stage exists.
- [ ] **Step 4: Planner keeps its place.** On every state change save `localStorage["cat.planner." + clientId] = { topic, selectedTitle, primaryKey, jobIds: { titles, keywords, prompts, competitors, brief } }`; on init fetch each job (`GET /api/jobs/:id`) and run the same render function the live path uses; ignore the snapshot when `clientId` differs from the active client.
- [ ] **Step 5: Verify in the browser pane** (use the app's mock/fixture mode or a cheap real topic; a real run is acceptable once): start keywords, switch SEO sub-tabs and tools and back, switch to another browser tab for a minute and back; results and loader intact; reload mid-job: job stops and its `claude` process is gone (`Get-Process claude`); reload after a finished job: results repaint.

### Task 7: Article Producer on the shared tracker

**Files:** Modify `src/routes/producer.ts`, `public/producer.js`

**Interfaces:**
- Consumes: `jobs.start`. The existing `startJob(clientId, kind, stages, run)` becomes a thin wrapper over `jobs.start` with `{ tool: "seo", tab: "producer", kind: "producer."+kind, label: <article title> }` and `result = { articleId, versionId }`; `GET /api/producer/jobs/:id` keeps its response shape (`publicJob`) built from the tracker.

- [ ] **Step 1:** swap the in-memory `Map` for the tracker, remove the 60-minute delete timer.
- [ ] **Step 2:** in `producer.js` remove the `sessionStorage` resume of a running job (reload now cancels it); keep polling while the tab is open.
- [ ] **Step 3:** run the full suite; **verify** one write job in the browser (green paw on the Producer tab while elsewhere, cleared when opened).

### Task 8: Site Audit, issue explainer, competitors and index refresh

**Files:** Modify `src/routes/seo.ts`, `src/routes/gscSiteAudit.ts`, `public/seo.js`

- [ ] **Step 1:** `/api/seo/site-audit/issue-explain` and `/site-audit/competitor-analysis` become `jobRoute`s (`tab: "audit"`).
- [ ] **Step 2:** the crawl and the GSC index refresh stay where they run; register an observer job when they start (`jobs.start` whose `run` polls `getSiteAuditStatus` / `getIndexRunState` every 5 s until finished or `signal.aborted`), so the paw reflects them. Cancelling an observer stops watching only; say so in its label tooltip ("keeps running at Ubersuggest").
- [ ] **Step 3:** call sites in `seo.js` use `catJobs.run`; the audit's own progress UI is unchanged.
- [ ] **Step 4: Verify** that switching tabs mid-audit keeps the progress bar and that the paw shows on Site Audit.

### Task 9: GEO

**Files:** Modify `src/routes/geo.ts`, `src/routes/geoPages.ts`, `public/geo.js`, `public/geo-scorecard.js`

- [ ] **Step 1:** convert `POST /api/geo/prompts`, `/run`, `/explain`, `/page/competitor`, `/page/analyze` and `GET /api/geo/visibility` (refresh) with `jobRoute` (`tool: "geo"`, `tab` omitted).
- [ ] **Step 2:** in `geo.js` the local `api(url, body)` helper routes the converted URLs through `catJobs.run` and returns `job.result` (its error handling stays); `geo-scorecard.js` uses the same helper.
- [ ] **Step 3: Verify** a GEO run survives switching to SEO and back, with the paw shown on the GEO sidebar item while away.

### Task 10: Compose, Analyze, Reports, Dashboard

**Files:** Modify `src/routes/suggest.ts`, `src/routes/legacySuggest.ts`, `src/routes/templateManifest.ts`, `src/routes/analyze.ts`, `src/routes/dashboard.ts`, `src/routes/reports.ts`, `public/app.js`, `public/app-legacy.js`, `public/analyze.js`, `public/dashboard.js`, `public/reports.js`

- [ ] **Step 1:** `jobRoute`s: `POST /api/suggest`, the legacy suggest, `POST /api/template-manifest/analyze`, `POST /api/analyze`; `GET` jobs (`method: "get"`) for `/api/dashboard/overview`, `/api/dashboard/sends`, `/api/reports/monthly`, `/api/reports/draft` (the routes that reach Claude or the Kit connector).
- [ ] **Step 2:** call sites switch to `catJobs.run`; `POST /api/publish` and the legacy publish stay synchronous and are wrapped client-side with `catJobs.trackLocal` so the paw shows while they run.
- [ ] **Step 3: Verify** Analyze and Reports each complete while another tool is open; dashboard still loads.

### Task 11: State-preservation sweep and cleanup

**Files:** Modify as findings require; Modify `CLAUDE.md`, `docs/TODO.md`

- [ ] **Step 1: Sweep in the browser pane**, recording pass/fail per item in the final report: Planner fields kept across every SEO sub-tab; every tool keeps its screen across a full round of tool switches; Producer open article kept; GEO prompt list and run results kept; Reports month and draft kept; Compose draft kept; browser tab switch (new tab, one minute, back); reload behavior per Task 6 Step 5. Fix any reset found (or list it with its cause).
- [ ] **Step 2: Usage-limit check:** run a job whose handler throws `new ClaudeLimitError("usage_limit", Date.now() + 90 * 60_000)`; confirm the red paw, the banner text `Claude usage reached · resets at HH:MM` and that the next successful Claude job clears it.
- [ ] **Step 3:** remove `keepAlive` if now unused; add a short "Background jobs and the paw" paragraph to `CLAUDE.md`; note in `docs/TODO.md` the deferred items (Stop button for a single job, cancelling a remote Ubersuggest crawl).
- [ ] **Step 4:** `npm test` all green, `npx tsc --noEmit` clean.
