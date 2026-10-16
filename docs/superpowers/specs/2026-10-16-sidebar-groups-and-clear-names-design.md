# Clearer tool names and a grouped sidebar — design

Approved in conversation 2026-10-16 (design agreed; this written spec is the next review gate).

## Goal
Someone opening C.A.T Studio, or the user coming back a month later, can tell what every tool is for **from the sidebar and the page header
alone**, without clicking around. SEO and GEO already work this way (the name says the topic, each tab says its purpose). The newsletter
tools and a few others don't: "Compose", "Dashboard" and "Analyze" are all email tools and nothing says so, "Analytics" is only website
traffic, and four pages show "C.A.T Studio" as their big title. This change is **frontend only**: names, grouping and headers.

## Decisions (from the user)
- The three newsletter tools become **children of an expandable "Newsletters" group** in the sidebar (accordion style), each still its own
  screen. Not tabs inside one tool.
- **Only Newsletters is a group.** SEO, GEO, LinkedIn, Website Traffic, Client Reports and Clients stay single items. SEO and GEO are already
  self-explanatory and keep their own inner tabs.
- Rename for meaning (table below). Internal ids (`compose`, `dashboard`, `analyze`, `analytics`, `reports`) **stay as they are**; the user
  does not care about them, only about the frontend being easier to understand and friendlier.
- Match the existing dark design tokens and GEO's header look. No new libraries.

## What exists today (findings)
- Sidebar: nine flat `<button class="sidebar-item" data-view="…">` items in `public/index.html`; styles in `public/dashboard.css` (`.sidebar-item`,
  208px wide, active item gets an amber left border).
- `switchView(view)` in `public/dashboard.js` shows one `#view-<id>` and hides the rest. It is also called from code (`dashboard.js`,
  `analytics.js`, `clients.js`, `profile.js`) and restores the last view after a client switch (`sessionStorage` key `cat-view`).
- The cat paw (`public/paw.js`) puts a slot in every `.sidebar-item[data-view]`, scoped `tool:<id>`; job records saved in `data/jobs.json` carry
  the same ids (`compose`, `analyze`, …). This is why the ids must not change.
- Page headers are inconsistent: Compose, Dashboard and Analyze show "C.A.T Studio" as the title; SEO shows the client's name (set by
  `refreshActiveClientBadge`); Analytics, LinkedIn, Reports and Clients show their own name; GEO has its own hero (eyebrow, title, one-line purpose).

## Design

### Sidebar
```
C.A.T Studio
▾ Newsletters                  ← parent row: mail icon, chevron, paw roll-up
     Draft Newsletter          ← data-view="compose"
     Newsletter Performance    ← data-view="dashboard"
     Newsletter Diagnosis      ← data-view="analyze"
  SEO
  GEO
  Website Traffic              ← data-view="analytics"
  LinkedIn
  Client Reports               ← data-view="reports"
  Clients
```
- **Parent row** is a `<button>` with `aria-expanded` and `aria-controls`, not a view. Clicking it only opens or closes the group; it never
  changes the screen. The three children sit in a nested list, indented, with the same item style and a smaller icon.
- **Open by default** on first visit. The user's choice is remembered in `localStorage` (`cat-nav-newsletters`, wrapped in try/catch; the page
  works with it unavailable).
- **Auto-open:** whenever `switchView` activates a child, the group opens, whatever the saved choice, so the active item is never hidden (this
  covers code-driven jumps and the post-client-switch restore). It does not rewrite the saved choice.
- **Collapsed + a child is active:** the parent row shows the active look (amber border, light background) so the user still sees where they are.
- **Animation:** opening fades/slides in over ~150ms and closing is instant; none under `prefers-reduced-motion`.
- **Width:** the sidebar grows from 208px to 260px so the longest child names ("Newsletter Performance", "Newsletter Diagnosis") fit on one line
  beside a paw. All three children use the word "Newsletter" so the group reads consistently (a parent of "Emails" was rejected: it suggests an inbox).
- **Tooltips:** every sidebar item gets a `title` with its one-line purpose (copy in the table), so the sidebar explains itself on hover.
- **Keyboard:** the parent is a normal button (Enter/Space toggles); children stay normal buttons in tab order, skipped while collapsed (`hidden`).

### Names and copy
Final copy. Sidebar label = header title for the renamed tools.

| id (unchanged) | Sidebar label | Header eyebrow | Header one-liner | Hover tooltip |
|---|---|---|---|---|
| (group) | **Newsletters** | — | — | Write, track and diagnose your email newsletters |
| `compose` | **Draft Newsletter** | NEWSLETTERS · WRITE | Write the subject, preview and articles, then push it to your email platform as a draft. | Write a newsletter and send it to your email platform as a draft |
| `dashboard` | **Newsletter Performance** | NEWSLETTERS · PERFORMANCE | How your sent newsletters performed: opens, clicks and subscriber growth. | See how each newsletter performed |
| `analyze` | **Newsletter Diagnosis** | NEWSLETTERS · DIAGNOSIS | Pick one email to see why it did well or badly. Read-only: nothing here edits copy. | Find out why one email did well or badly |
| `seo` | **SEO** (unchanged) | SEO · SEARCH ENGINE OPTIMIZATION | Plan and write articles that rank, and keep the site technically healthy. | Plan and write articles that rank, and audit the site |
| `geo` | **GEO** (unchanged) | (already has one) | (already has one) | See whether AI assistants mention and cite the client |
| `analytics` | **Website Traffic** | WEBSITE · GOOGLE ANALYTICS 4 | Where visitors come from and what they do after clicking a newsletter. | Website visitors and what readers did after each send |
| `linkedin` | **LinkedIn** (unchanged) | LINKEDIN · SOCIAL | Import LinkedIn exports and track profile and company-page performance over time. | Track LinkedIn profile and company-page performance |
| `reports` | **Client Reports** | REPORTS · MONTHLY | Build the monthly client report from the data above, edit it, export to PDF. | Build and export the monthly client report |
| `clients` | **Clients** (unchanged) | CLIENTS · SETTINGS | Guidelines and platform connections for each client. | Client settings, guidelines and connections |

Copy may be tightened while building, but the **meaning and the parent/child names above are fixed**.

### Page headers
- New shared class `.dash-eyebrow` in `public/dashboard.css`, a copy of GEO's `.geo-eyebrow` (mono caps, small, faint, with the accent dot but
  without the pinging animation), so every tool opens the same way: eyebrow, title, one-line purpose.
- The headers that say "C.A.T Studio" (Compose, Dashboard, Analyze) get the real title and the purpose line. Compose keeps its usage widget,
  mode toggle and Publish button exactly where they are; only the brand block changes.
- SEO's title stays the client's name (it is set from code); the eyebrow and purpose line are added above and below it.
- Website Traffic keeps its dynamic "Google Analytics 4 · <property name>" text, now as the second half of the purpose line.
- GEO's own hero is left alone. It already does this.
- The browser tab title and the wordmark ("C.A.T Studio") stay.

### Cat paw on the group
- The parent row gets a paw slot. While **collapsed**, it shows the strongest state of its three children (working, then problem, then done,
  otherwise idle) and its tooltip names the child ("Newsletter Performance · …"). While **open**, the slot is empty because each child shows its own.
- Done in `paw.js`: the parent slot carries `data-paw-group="compose dashboard analyze"`; `render` reads each id with `catIndicatorState` and
  takes the strongest. Opening a child still clears its paw through `openScope`, unchanged.

### Not changing
Routes, APIs, job `tool` ids, `data/jobs.json`, SEO and GEO internals and their tabs, the `cat-view` restore, the client badge, colors and fonts.
Not building: a collapse-the-whole-sidebar button, a responsive/mobile sidebar (it isn't responsive today), or a second group.

## Files
`public/index.html` (sidebar markup, Compose/Dashboard/Analyze/SEO headers), `public/dashboard.css` (group, child, eyebrow styles),
`public/dashboard.js` (group toggle, auto-open in `switchView`), `public/paw.js` (group roll-up), `public/analytics.js`, `public/linkedin.js`,
`public/reports.js` (header markup), `public/clients.js`/`index.html` Clients header, plus `CLAUDE.md` (screen names) and `docs/TODO.md` if it
mentions the old names.

## Verification (in the browser preview, per client)
- Group opens, closes and remembers its state across a reload; arrow/Enter/Space work; collapsed group hides children from tab order.
- Clicking each child opens the right screen and highlights the child; collapsing while a child is active keeps the parent highlighted.
- Auto-open: switching client (which restores the view through `cat-view`) while the group is collapsed opens it on the active child.
- Paw: with the group collapsed, a running Compose or Analyze job shows on the parent; opening the child clears it as before.
- Every page header shows eyebrow, title and purpose; no page still says "C.A.T Studio" as its title; Compose's usage widget and Publish button
  are untouched.
- No console errors; no regression in switching to SEO, GEO and Clients; looks right at the app's normal window widths.
