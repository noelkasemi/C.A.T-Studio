# Grouped sidebar and clearer tool names Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every tool's purpose clear from the sidebar and page header: an expandable "Newsletters" group, clearer names, and a consistent eyebrow + title + one-line purpose on every page.

**Architecture:** Frontend only. The three newsletter items become children of one collapsible parent in `public/index.html`, wired in `public/dashboard.js` (toggle, auto-open) and `public/paw.js` (roll-up). Internal view ids do not change. One pure helper is unit-tested; the DOM parts have no test harness in this repo and are verified in the browser preview.

**Tech Stack:** Vanilla JS, plain CSS (existing tokens), `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-10-16-sidebar-groups-and-clear-names-design.md` (its "Names and copy" table is the source for every label, eyebrow, one-liner and tooltip; copy from it, do not invent).

## Global Constraints

- Internal ids stay: `compose`, `dashboard`, `analyze`, `analytics`, `reports` (`data-view`, `#view-*`, job `tool` ids, `cat-view` restore).
- The group's parent button must **not** have class `sidebar-item` and must never get `is-active`: `dashboard.js` (`sidebarItems`, click handler), `jobs.js` `currentScope()` (`.sidebar-item.is-active`) and `paw.js` all select by that class.
- Only Newsletters is a group. localStorage key `cat-nav-newsletters` (`"open"`/`"closed"`), every access in try/catch; default open.
- No new libraries; reuse existing dark tokens; honor `prefers-reduced-motion`; no backend changes.

## Review Focus

- Clicking the parent never changes the screen or the active tool (a `switchView(undefined)` would blank every view).
- localStorage unavailable or throwing: the group still opens/closes and defaults to open.
- Group collapsed, then code calls `switchView("analyze")` (client-switch restore): it opens, and the saved choice is not overwritten.
- Collapsed parent shows the strongest child paw state with the child's name in its tooltip; open parent shows none; opening a child still clears its paw.
- Header regressions: Compose's usage widget and Publish button, Website Traffic's dynamic property name, SEO's title still the client's name.

---

### Task 1: Strongest-state helper

**Files:**
- Modify: `public/jobs.js` (next to `catIndicatorState`, line ~7; export list line 28; window exposure line ~229)
- Test: `test/jobsIndicator.test.ts`

**Interfaces:**
- Produces: `catStrongestState(states: Array<"idle"|"working"|"done"|"problem">): "idle"|"working"|"done"|"problem"`, in `module.exports` and `window.catStrongestState`. Order: working > problem > done > idle; empty array is `"idle"`.

- [ ] **Step 1: Failing tests** in `test/jobsIndicator.test.ts`, loaded from the same sandbox export as `catIndicatorState`: `"strongest state: working beats problem beats done beats idle"` (assert all four pairings, e.g. `["done","problem"]` → `"problem"`, `["idle","done","working"]` → `"working"`) and `"strongest state of nothing is idle"` (`[]` → `"idle"`).
- [ ] **Step 2:** Run `npx tsx --test test/jobsIndicator.test.ts`. Expected: new tests FAIL (not a function).
- [ ] **Step 3:** Implement `catStrongestState` in `public/jobs.js` using a priority list; add it to `module.exports` and to the `window.catStrongestState = …` block.
- [ ] **Step 4:** Re-run the same command. Expected: all PASS.
- [ ] **Step 5: Commit** `git add public/jobs.js test/jobsIndicator.test.ts` — "Paw: strongest-state helper for grouped sidebar items".

### Task 2: Newsletters group in the sidebar (markup, styles, behavior, names)

**Files:**
- Modify: `public/index.html` (sidebar, lines 26-92), `public/dashboard.css` (after `.sidebar-item.is-active`, line ~114), `public/dashboard.js` (`switchView` and the click-handler block, lines 16-62)

**Interfaces:**
- Produces: parent `<button type="button" id="nav-newsletters-toggle" class="sidebar-group-toggle" data-paw-group="compose dashboard analyze" aria-expanded aria-controls="nav-newsletters">` and child container `<div id="nav-newsletters" class="sidebar-group-children">`; the toggle fires `document.dispatchEvent(new CustomEvent("cat-nav-toggle"))` after every open/close (Task 3 listens).

- [ ] **Step 1: Markup.** Wrap the three existing `compose`/`dashboard`/`analyze` buttons (keep them `.sidebar-item` with their `data-view`) in `#nav-newsletters`, preceded by the parent toggle (mail icon, label "Newsletters", chevron). Rename labels per the spec table: Draft Newsletter, Newsletter Performance, Newsletter Diagnosis, Website Traffic (`analytics`), Client Reports (`reports`). Add the spec's tooltip text as `title` on every sidebar button and on the parent.
- [ ] **Step 2: Styles** in `dashboard.css`: `.sidebar-group-toggle` looks like `.sidebar-item` plus a chevron that rotates when `aria-expanded="true"`; `.sidebar-group-toggle.has-active-child` uses the active look (amber left border, `#1A1F27`); children indented (~14px) with 15px icons; open/close is a short height/opacity transition, none under `@media (prefers-reduced-motion: reduce)`; collapsed uses the `hidden` attribute so children leave the tab order.
- [ ] **Step 3: Behavior** in `dashboard.js`: `setNewsletterGroup(open: boolean, persist: boolean): void` (sets `hidden`, `aria-expanded`, optionally writes the localStorage key in try/catch, dispatches `cat-nav-toggle`); on load read the key (try/catch, default open); toggle click calls it with `persist=true`; in `switchView`, `const inGroup = Boolean(groupEl.querySelector(\`[data-view="${view}"]\`))`, toggle `has-active-child` accordingly and, when `inGroup`, call `setNewsletterGroup(true, false)`. The existing `sidebarItems` code is unchanged because the parent is not a `.sidebar-item`.
- [ ] **Step 4: Verify in the preview** (`preview_start thrive-newsletter-cms`): parent click toggles and never changes the visible screen; reload keeps the choice; with the group collapsed run `switchView("analyze")` in the console, expecting the group to open and "Newsletter Diagnosis" active; with localStorage blocked (`Storage.prototype.getItem = () => { throw 1 }` before load) the group still toggles; Tab skips collapsed children.
- [ ] **Step 5: Commit** `public/index.html public/dashboard.css public/dashboard.js` — "Sidebar: expandable Newsletters group and clearer tool names".

### Task 3: Paw roll-up on the group

**Files:**
- Modify: `public/paw.js` (slot setup line ~17, `render` line ~66), `public/paw.css` (line 4)

**Interfaces:**
- Consumes: `window.catStrongestState`, `window.catIndicatorState`, the `cat-nav-toggle` event and `#nav-newsletters-toggle[data-paw-group]` from Task 2.

- [ ] **Step 1:** In `paw.js`, add a paw slot to the parent toggle (scope `group:newsletters`, `margin-left:auto` in `paw.css` like `.sidebar-item .cat-paw-slot`). Keep `lastJobs`/`lastLimit` from the latest `render` call so `cat-nav-toggle` can re-run `render(lastJobs, lastLimit)` (the paw otherwise only redraws when jobs change).
- [ ] **Step 2:** In `render`, for the group slot: if the group is open set state `"idle"`; otherwise state = `catStrongestState` of `catIndicatorState(jobs, {tool})` for each id in `data-paw-group`; tooltip = the sidebar label of the child that has that state + the existing `tooltip(...)` text.
- [ ] **Step 3: Verify in the preview:** with the group collapsed and the job tracker holding a running `compose` job (use the `AI suggestion` route or inject via `window.catJobs` in the console), the parent shows the gray paw and its tooltip names "Draft Newsletter"; opening the group removes the parent paw and shows it on the child; opening the child clears it as before.
- [ ] **Step 4: Commit** `public/paw.js public/paw.css` — "Paw: roll up the Newsletters children when the group is collapsed".

### Task 4: Page headers

**Files:**
- Modify: `public/dashboard.css` (new `.dash-eyebrow` beside `.dash-title`, line ~196), `public/index.html` (Compose brand block lines 104-107, Dashboard 296-299, Analyze 419-422, SEO 486-489, Clients 766-769), `public/analytics.js` (lines 46-50 and 137), `public/linkedin.js` (lines 44-49 and ~125), `public/reports.js` (line 72 and wherever `#rp-sub` is set)

**Interfaces:**
- Produces: `.dash-eyebrow` (mono caps ~10.5px, `var(--dash-text-faint)`, small accent dot, no animation), used as `<div class="dash-eyebrow">…</div>` above the `<h1>`.

- [ ] **Step 1:** Add `.dash-eyebrow` in `dashboard.css`, copying the look of `.geo-eyebrow` in `public/geo.css` (line 8) without the ping animation.
- [ ] **Step 2:** In `index.html`, give Compose, Dashboard, Analyze, SEO and Clients the eyebrow, title and one-line purpose from the spec table. Titles: "Draft Newsletter", "Newsletter Performance", "Newsletter Diagnosis"; SEO and Clients keep their current titles (SEO's is set from code, leave `id="seo-client-title"`). Leave Compose's usage widget, mode toggle and Publish button exactly as they are.
- [ ] **Step 3:** In `analytics.js`, `linkedin.js` and `reports.js` add the eyebrow and change the title to "Website Traffic" / "LinkedIn" / "Client Reports". Where JS rewrites the subtitle (`#an-subtitle`, `#lk-subtitle`, `#rp-sub`) it must keep its dynamic part (property name, client name, period) and gain the spec's purpose line: Website Traffic reads "<purpose> · Google Analytics 4 · <property name>".
- [ ] **Step 4: Verify in the preview**, for each of the nine tools: eyebrow, title and one-liner visible, no page titled "C.A.T Studio" (the sidebar wordmark stays), Compose's usage widget and Publish button present, SEO title still the active client's name, no console errors.
- [ ] **Step 5: Commit** the changed files — "Page headers: eyebrow, real title and one-line purpose on every tool".

### Task 5: Docs and final check

**Files:**
- Modify: `CLAUDE.md` (the "Screens" list, lines ~18-45)

- [ ] **Step 1:** Update the Screens list in `CLAUDE.md` to the new names and the Newsletters group (Draft Newsletter, Newsletter Performance, Newsletter Diagnosis under Newsletters; Website Traffic; Client Reports), and add one sentence that the ids in `data-view` keep the old names (`compose`, `dashboard`, `analyze`, `analytics`, `reports`) because jobs and the paw use them. `docs/TODO.md` needs no change (its "Analytics" mentions mean Google Analytics).
- [ ] **Step 2:** Run `npm test` and `npm run typecheck`. Expected: all pass, no errors.
- [ ] **Step 3:** Walk the spec's Verification list in the preview, per client (switch client once to exercise the `cat-view` restore); fix anything that fails in the owning task's files.
- [ ] **Step 4: Commit** `CLAUDE.md` — "Docs: new tool names and the Newsletters group".
