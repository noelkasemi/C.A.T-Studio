# LinkedIn tracker — design

## Goal
A per-client LinkedIn tracking tool with no LinkedIn API: the user drags exports into the app, the app recognizes them, stores them with history, and shows polished interactive dashboards. It also becomes a data source for the later monthly report generator.

## Decisions (from the conversation)
- Two tabs: **Profile** (personal accounts + their outreach) and **Page** (company page).
- People per client: Troncoso → **John** (John Troncoso); Thrive → **Tony** (Anthony Watson) and **Mike** (Michael S. Nemick). Seeded on first use, editable (add / rename / aliases) for future clients.
- History is kept and required; re-uploading is safe (de-duplicated).
- UI must be custom-designed, good-looking, interactive, readable (see memory: polished-custom-uis). The page must explain, in-app, what files it expects.
- SEMrush and LinkedIn API are out. YouTube is a separate, later item.

## Files it recognizes (detected by structure, not filename)
| Type | Structure (verified on the user's real exports) | Goes to |
|---|---|---|
| **Waalaxy invitations CSV** | header `Date,Accepted,Sent`; one row per day, dates like `Mon Aug 31 2026`; contains no account name | Profile → person (chosen at upload): outreach daily |
| **Profile analytics** (`AggregateAnalytics_<name>_<from>_<to>.xlsx`) | sheets DISCOVERY (Impressions, Members reached), ENGAGEMENT (Date, Impressions, Engagements), TOP POSTS (two side-by-side lists: by engagements, by impressions; Post URL, Post Publish Date), FOLLOWERS (`Total followers on <date>` + daily New followers), DEMOGRAPHICS / AUDIENCE DEMOGRAPHICS (Category, Value, Percentage), optional CONTENT DEMOGRAPHICS | Profile → person (matched from the name in the filename against person names/aliases; otherwise asked) |
| **Page content export** (`…_content_<ts>.xls`) | sheets Metrics (20 columns: Date, Impressions organic/sponsored/total, Unique impressions, Clicks, Reactions, Comments, Reposts, Engagement rate…) and All posts (Post title, link, type, campaign, posted by, created date, audience, impressions, views, offsite views, clicks, CTR, likes, comments, reposts, follows, engagement rate, content type) | Page tab |
| **Weekly connections tracker** (Troncoso's Google Sheet exported as .xlsx) | Excel tables, one per week, **named like `Week_of_April_21`** (the date lives in the table name, not in a cell); columns Name, Person Linkedin Url, Title, Accepted; each table ends with a `TOTAL SENT / TOTAL ACCEPTED / % ACCEPTED` line followed by the numbers | Profile → person: outreach weekly batches (sent, accepted, %, accepter list) |

Date/number quirks handled by the parsers: LinkedIn dates `MM/DD/YYYY` (content export) and `M/D/YYYY` (profile export), Waalaxy `Dow Mon DD YYYY`; values are strings; `< 1%` percentages; profile exports for overlapping ranges; duplicate files.

### Weekly tracker week-label resolution (needs a review step)
The 75 real tables have no years and some irregular names. Resolution rules:
1. Table order by sheet row = chronological order. Names parsed as `Week_of_<Month>_<day>` / `<day>_<Month>` / `Week_<Month>_<day>` / bare `<Month>_<day>` (case-insensitive, stray underscores tolerated).
2. Year assigned by rolling forward at each December → January boundary, anchored so the **last** table lands on the most recent occurrence not after today (real data: Sep 28, 2026), which makes the first table April 2024, matching the user's 2024/2025/2026 history.
3. A resolved date is **flagged** when it is not a Sunday or Monday, or is out of chronological order relative to its neighbours (real examples: "April 26" between May 19 and June 2 → probably May 26; "July 8" between June 1 and June 15 → probably June 8), or the table has no readable name (real: `Table1`).
4. The import preview lists every flagged week with its resolved date editable; nothing is saved until the user confirms. Confirmed dates are stored, so later uploads only ask about new weeks.

## Data model (per client, JSON file under `data/`, gitignored like clients.json)
```
LinkedinStore[clientId] = {
  people: [{ id, name, aliases[], waalaxyLabel? }],
  page:   { daily: {date → metrics}, posts: {postLink → post}, },
  perPerson[personId] = {
    daily:      { date → { impressions, engagements } },
    followers:  { newByDate: {date → n}, totals: {date → total} },
    posts:      { url → { publishedAt, engagements?, impressions?, asOf } },
    demographics: [{ asOf, from, to, rows: [{category, value, pct}] }],   // snapshots
    outreachDaily:  { date → { sent, accepted } },                        // Waalaxy
    outreachBatches:{ weekStart → { sent, accepted, accepters:[{name,url,title}], source } },
  },
  imports: [{ id, at, fileName, kind, personId?, added, updated, unchanged }]
}
```
Merge rule: per key (person+date, post URL, weekStart), **the newer upload wins** (LinkedIn data is delayed up to 2 days, so the latest days get revised); the preview reports `added / updated / unchanged`. Accepter lists are stored locally only; the tool never sends prospect data anywhere.
Follower series: daily new counts are stored; cumulative totals are reconstructed from the known `Total followers on <date>` snapshots (total(d) = snapshot − new-follower sum after d) inside the covered range.

## API (Express, no new upload dependency)
- `POST /api/linkedin/import/preview?fileName=…&clientId=…` body = raw file bytes (`express.raw`, 20 MB limit). Server detects the type, parses, resolves the person/week labels, computes the diff, keeps the parsed result in memory (10 min, keyed by `previewId`) and returns `{ previewId, kind, person|needsPerson, counts, flaggedWeeks[], warnings[] }`. Unrecognized files return `{ ok:false, error, expected }` listing the four accepted types.
- `POST /api/linkedin/import/commit` body `{ previewId, personId?, weekOverrides? }` → merges, appends to `imports`, returns the new summary.
- `GET /api/linkedin/summary?clientId=&range=7d|28d|90d|all` → everything the two tabs render (KPIs with previous-period deltas, series, tables); `GET/POST /api/linkedin/people` for the small people manager.
- `linkedinSummary(clientId, range)` is a plain function the report generator will reuse.

## UI — new "LinkedIn" sidebar view
- **Header:** client name + range pills (7d / 28d / 90d / All) + **Import** button + last-import chip.
- **Tab "Profile":** person chips (Thrive: Tony · Mike; Troncoso: John) with avatars/initials.
  - KPI cards with prior-period deltas: Followers (+ new in range), Impressions, Members reached, Engagements, Invitations sent, Accepted, Acceptance rate.
  - Charts (inline SVG, hover tooltips): follower growth (cumulative area + daily-new bars); impressions & engagements; outreach — daily sent/accepted bars (Waalaxy) or weekly batches with acceptance-% line.
  - Outreach batch table (week, sent, accepted, %, sortable; row expands to the accepter list with titles) and "top titles among accepters" bars.
  - Top posts (toggle: by engagements / by impressions), audience demographics as grouped horizontal bars (company / location / others present in the export).
  - Empty states per section that name the exact file needed.
- **Tab "Page":** KPI cards (Impressions total/organic, Unique impressions, Clicks, Reactions, Comments, Reposts, Engagement rate) with deltas; daily chart with metric toggle; posts table (sortable, search, text preview + link, impressions / views / clicks / CTR / likes / comments / reposts / follows / engagement rate); best-post highlight.
- **Import drawer (drag & drop):** a large drop zone accepting several files at once; each file becomes a card showing detected type, person (dropdown when it can't decide, e.g. Waalaxy), counts ("+27 new days, 3 updated, 0 unchanged"), warnings, and — for the weekly tracker — the flagged-weeks table with editable dates. "Import all" commits. A permanent **"What this tool expects"** panel documents the four file types (what it is, where it comes from in Waalaxy/LinkedIn/Sheets, what it fills, a mini example of its columns) and the tips (upload as often as you like, newer data overwrites, export sheets as .xlsx to keep week names). Below it: import history.
- All states handled: no data yet, unrecognized file, file for an unknown person, parse errors, very large files.

## Dependency
`xlsx` (SheetJS) **0.20.3 from SheetJS's own CDN tarball** (the npm registry copy is outdated) for .xls/.xlsx. Table names for the weekly tracker are read from the .xlsx zip's `xl/tables/*.xml` (SheetJS does not expose them): parse the zip with the tarball's bundled CFB/zip utilities or a small inflate step — decided in the plan after a spike.

## Testing
Synthetic fixtures generated in tests (never the real files — they contain prospects' personal data): type detection for all four kinds and rejects; date parsers; Waalaxy CSV; profile-export sheets incl. `< 1%`; page metrics/posts; week-label parsing and year rollover with the real irregular names as cases (`Week_June_16`, `Week_of_1_September`, `Table1`, mislabeled April 26 / July 8); merge/dedupe (newer wins, counts); follower total reconstruction; acceptance-rate math with zero sends. Manual verification with the user's real files in the browser preview.

## Out of scope (later)
YouTube analytics; LinkedIn page follower/visitor exports (not among the provided files); Waalaxy messages/visits/follows/response-rate exports (none provided — the drop zone will accept them once a sample is available); the report generator itself.
