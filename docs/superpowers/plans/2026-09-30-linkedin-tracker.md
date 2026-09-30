# LinkedIn Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-client LinkedIn tracker (Profile + Page tabs) fed by drag-and-dropped exports (Waalaxy CSV, LinkedIn profile analytics, LinkedIn page content export, Troncoso's weekly connections sheet), stored with history and shown as polished interactive dashboards.

**Architecture:** Pure parsers (`src/linkedin/*`) turn each file type into a normalized `ParsedUpload`; a merge layer folds it into a per-client JSON store (`data/linkedin.json`, newer wins, counts of added/updated/unchanged); a pure `summary` builder computes what the UI renders (KPIs with prior-period values, series, tables). Two-step import API (`preview` → `commit`) with raw-body uploads (no upload library). Frontend is plain JS/CSS in a new sidebar view, reusing the dashboard design tokens.

**Tech Stack:** TypeScript (tsx, NodeNext ESM), Express 4, `xlsx` (SheetJS 0.20.3 official tarball) for .xls/.xlsx/.csv, `node:test` via `npm test`, hand-rolled SVG charts.

**Spec:** `docs/superpowers/specs/2026-09-30-linkedin-tracker-design.md`

## Global Constraints

- No LinkedIn or Waalaxy API calls; everything is file import. No prospect/accepter data leaves the machine.
- Dependency: `xlsx` from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` only (npm registry copy is outdated). No upload library: `express.raw({ type: "application/octet-stream", limit: "20mb" })` on the import preview route only.
- Storage file `data/linkedin.json` (data/ is gitignored). Dates are stored as ISO `YYYY-MM-DD` strings; all arithmetic in UTC.
- Merge rule: per key (person+date, post URL, weekStart) the newer upload wins; every import reports `added / updated / unchanged`.
- Tests use **synthetic** fixtures only (the user's real files contain prospects' personal data and are never committed). Real files are used for manual browser verification.
- Percent fields from LinkedIn (`Engagement rate`, `CTR`) are **fractions** (0.0185 = 1.85%), may exceed 1; audience percentages are whole percents with `< 1%` stored as 0.5.
- Person seed data: client name containing "thrive" → people `Tony` (aliases: Tony, Anthony Watson) and `Mike` (aliases: Mike, Michael Nemick); "troncoso" → `John` (aliases: John, John Troncoso). Other clients start with none and use the people manager.
- UI: custom-designed, polished, interactive, readable (memory: polished-custom-uis); reuse `dash-*` classes and CSS variables from `public/dashboard.css`; charts are inline SVG; every section has an explicit empty state naming the file it needs.
- Commit after each task; commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- Re-uploading the same file (and overlapping ranges, e.g. John's two exports): nothing duplicates; counts say "unchanged".
- A file that isn't one of the four types (or a renamed/corrupt one): a clear error listing what is expected, never a crash or a half-saved import.
- A profile export whose filename doesn't identify anyone, or names someone unknown: the user is asked; nothing is silently attributed to the wrong person.
- The weekly sheet's mislabeled/unnamed tables (real: `Table1`, "April 26" between May 19 and June 2, "July 8" between June 1 and June 15): flagged, suggested date offered, saved only after confirmation.
- Zero sends / zero impressions: rates are `null` and render "—", never `NaN`/`0%`.
- Follower series across exports with gaps: reconstruction never invents data outside a covered range.
- Client switched while an import preview or summary request is in flight: results must not paint into the other client's view or commit to the wrong client.
- Very large or hostile input (20 MB cap; HTML in post text or names): escaped in the UI, capped by the server.

## File Structure

| File | Responsibility |
|---|---|
| `src/linkedin/dates.ts` | Parse LinkedIn/Waalaxy dates to ISO; `addDays`, `weekday`, `todayIso` |
| `src/linkedin/types.ts` | Store + parsed-upload + summary types |
| `src/linkedin/waalaxy.ts` | Waalaxy invitations CSV parser |
| `src/linkedin/profileExport.ts` | Profile analytics workbook parser (+ filename name hint) |
| `src/linkedin/pageExport.ts` | Page content export parser |
| `src/linkedin/weeklyTracker.ts` | Week-label parsing/year resolution/flags + table segmentation |
| `src/linkedin/detect.ts` | Read bytes with SheetJS, detect file kind, dispatch to a parser |
| `src/linkedin/people.ts` | Seed people, match a name hint to a person |
| `src/linkedin/store.ts` | JSON store I/O, merge with counts |
| `src/linkedin/summary.ts` | Range windows, KPIs, series, follower reconstruction |
| `src/routes/linkedin.ts` | import preview/commit, summary, people endpoints |
| `public/linkedin.js`, `public/linkedin.css` | LinkedIn view: shell, Profile tab, Page tab, import drawer |
| `test/linkedin*.test.ts` | Fixture tests per module |

---

### Task 1: Dependency and date utilities

**Files:**
- Modify: `package.json` (dependency)
- Create: `src/linkedin/dates.ts`
- Test: `test/linkedinDates.test.ts`

**Interfaces:**
- Produces: `parseLinkedinDate(s: string): string | null` (accepts `MM/DD/YYYY`, `M/D/YYYY`, `Dow Mon DD YYYY`, `YYYY-MM-DD`; invalid → null), `addDays(iso, n): string`, `weekday(iso): number` (0=Sun), `todayIso(now?: Date): string`, `daysBetween(a, b): number`.

- [ ] **Step 1: Install the dependency**

Run: `npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`
Expected: `package.json` gains `"xlsx": "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz"`; `node -e "import('xlsx').then(m=>console.log(m.version))"` prints `0.20.3`.

- [ ] **Step 2: Write the failing test** — `test/linkedinDates.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLinkedinDate, addDays, weekday, daysBetween } from "../src/linkedin/dates.js";

test("parseLinkedinDate: all real export formats", () => {
  assert.equal(parseLinkedinDate("08/30/2026"), "2026-08-30");
  assert.equal(parseLinkedinDate("9/3/2026"), "2026-09-03");
  assert.equal(parseLinkedinDate("Mon Aug 31 2026"), "2026-08-31");
  assert.equal(parseLinkedinDate("2026-09-30"), "2026-09-30");
});

test("parseLinkedinDate: rejects garbage and impossible dates", () => {
  for (const bad of ["", "Total", "13/40/2026", "Mon Foo 31 2026", "2026-02-31"]) assert.equal(parseLinkedinDate(bad), null, bad);
});

test("addDays / weekday / daysBetween are UTC-safe", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(weekday("2026-04-26"), 0); // Sunday
  assert.equal(daysBetween("2026-09-01", "2026-09-30"), 29);
});
```

- [ ] **Step 3: Run to verify it fails** — `npm test` → FAIL (module missing).

- [ ] **Step 4: Implement** — `src/linkedin/dates.ts`

```ts
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** LinkedIn (`MM/DD/YYYY`, `M/D/YYYY`), Waalaxy (`Mon Aug 31 2026`) and ISO dates → `YYYY-MM-DD`, or null. */
export function parseLinkedinDate(s: string): string | null {
  const t = String(s ?? "").trim();
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return iso(+m[3], +m[1], +m[2]);
  m = t.match(/^[A-Za-z]{3}\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})$/);
  if (m) {
    const mi = MONTHS.indexOf(m[1].toLowerCase());
    return mi < 0 ? null : iso(+m[3], mi + 1, +m[2]);
  }
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  return null;
}

const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number): string => new Date(ms(d) + n * 86_400_000).toISOString().slice(0, 10);
export const weekday = (d: string): number => new Date(ms(d)).getUTCDay();
export const daysBetween = (a: string, b: string): number => Math.round((ms(b) - ms(a)) / 86_400_000);
export const todayIso = (now = new Date()): string => now.toISOString().slice(0, 10);
```

- [ ] **Step 5: Run** — `npm test && npm run typecheck` → PASS.
- [ ] **Step 6: Commit** — `git add package.json package-lock.json src/linkedin test && git commit -m "Add xlsx dependency and LinkedIn date utilities"`

---

### Task 2: Types and the Waalaxy CSV parser

**Files:**
- Create: `src/linkedin/types.ts`, `src/linkedin/waalaxy.ts`
- Test: `test/linkedinWaalaxy.test.ts`

**Interfaces:**
- Produces (types.ts):
```ts
export type Day = string; // ISO YYYY-MM-DD
export type OutreachDay = { sent: number; accepted: number };
export type Accepter = { name: string; url: string; title: string };
export type OutreachBatch = { weekStart: Day; sent: number; accepted: number; accepters: Accepter[] };
export type PersonDay = { impressions: number; engagements: number };
export type PersonPost = { url: string; publishedAt: Day | null; engagements?: number; impressions?: number; asOf: Day };
export type Discovery = { from: Day; to: Day; impressions: number; membersReached: number };
export type DemoRow = { category: string; value: string; pct: number };
export type DemoSnapshot = { asOf: Day; from: Day; to: Day; rows: DemoRow[] };
export type PersonData = {
  daily: Record<Day, PersonDay>;
  newFollowers: Record<Day, number>;
  followerTotals: Record<Day, number>;
  discovery: Discovery[];
  posts: Record<string, PersonPost>;
  demographics: DemoSnapshot[];
  outreachDaily: Record<Day, OutreachDay>;
  outreachBatches: Record<Day, OutreachBatch>;
};
export type PageDay = { impressionsTotal: number; impressionsOrganic: number; uniqueImpressions: number; clicks: number; reactions: number; comments: number; reposts: number; engagementRate: number | null };
export type PagePost = { link: string; title: string; type: string; postedBy: string; createdAt: Day | null; audience: string; impressions: number | null; views: number | null; clicks: number | null; ctr: number | null; likes: number | null; comments: number | null; reposts: number | null; follows: number | null; engagementRate: number | null; contentType: string };
export type PageData = { daily: Record<Day, PageDay>; posts: Record<string, PagePost> };
export type Person = { id: string; name: string; aliases: string[] };
export type ImportRecord = { id: string; at: string; fileName: string; kind: ParsedKind; personId?: string; added: number; updated: number; unchanged: number };
export type ClientLinkedin = { people: Person[]; persons: Record<string, PersonData>; page: PageData; imports: ImportRecord[] };
export type LinkedinStore = Record<string, ClientLinkedin>;

export type ParsedKind = "waalaxy" | "profile" | "page" | "weekly";
export type WeekBatch = { label: string; weekStart: Day | null; suggested: Day | null; flags: string[]; sent: number; accepted: number; accepters: Accepter[] };
export type ParsedUpload =
  | { kind: "waalaxy"; outreachDaily: Record<Day, OutreachDay> }
  | { kind: "profile"; nameHint: string | null; from: Day; to: Day; daily: Record<Day, PersonDay>; newFollowers: Record<Day, number>; followerTotal: { date: Day; total: number } | null; discovery: Discovery | null; posts: PersonPost[]; demographics: DemoRow[] }
  | { kind: "page"; daily: Record<Day, PageDay>; posts: PagePost[] }
  | { kind: "weekly"; batches: WeekBatch[]; warnings: string[] };
```
- `parseWaalaxy(rows: string[][]): { outreachDaily: Record<Day, OutreachDay> } | null` — null when the header isn't exactly `Date, Accepted, Sent` (case/space-insensitive).

- [ ] **Step 1: Write the failing test** — `test/linkedinWaalaxy.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWaalaxy } from "../src/linkedin/waalaxy.js";

const rows = [
  ["Date", "Accepted", "Sent"],
  ["Mon Aug 31 2026", "5", "95"],
  ["Tue Sep 01 2026", "1", "98"],
  ["Wed Sep 02 2026", "0", "0"],
];

test("parseWaalaxy: daily sent/accepted keyed by ISO date", () => {
  assert.deepEqual(parseWaalaxy(rows)?.outreachDaily, {
    "2026-08-31": { sent: 95, accepted: 5 },
    "2026-09-01": { sent: 98, accepted: 1 },
    "2026-09-02": { sent: 0, accepted: 0 },
  });
});

test("parseWaalaxy: not a Waalaxy file → null; bad rows skipped", () => {
  assert.equal(parseWaalaxy([["Name", "Url"]]), null);
  assert.equal(parseWaalaxy([]), null);
  const withJunk = [...rows, ["Total", "6", "193"], ["", "", ""]];
  assert.equal(Object.keys(parseWaalaxy(withJunk)!.outreachDaily).length, 3);
});
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/types.ts` (exactly the block above) and `src/linkedin/waalaxy.ts`:

```ts
import { parseLinkedinDate } from "./dates.js";
import type { Day, OutreachDay } from "./types.js";

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

export function parseWaalaxy(rows: string[][]): { outreachDaily: Record<Day, OutreachDay> } | null {
  const h = (rows[0] ?? []).map(norm);
  if (h.length < 3 || h[0] !== "date" || h[1] !== "accepted" || h[2] !== "sent") return null;
  const outreachDaily: Record<Day, OutreachDay> = {};
  for (const r of rows.slice(1)) {
    const date = parseLinkedinDate(r[0]);
    if (!date) continue;
    outreachDaily[date] = { accepted: Number(r[1]) || 0, sent: Number(r[2]) || 0 };
  }
  return { outreachDaily };
}
```
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Commit** "Add LinkedIn types and Waalaxy parser".

---

### Task 3: Profile analytics parser

**Files:** Create `src/linkedin/profileExport.ts`; Test `test/linkedinProfile.test.ts`

**Interfaces:**
- Produces: `parseProfileSheets(sheets: Record<string, string[][]>, fileName: string): Extract<ParsedUpload, {kind:"profile"}> | null` (null unless sheets `DISCOVERY`, `ENGAGEMENT`, `FOLLOWERS` exist); `nameHintFromFileName(fileName): string | null` (from `AggregateAnalytics_<name>_<from>_<to>…`); `parsePct(s): number` (`"5%"`→5, `"< 1%"`→0.5).
- Sheet layouts (real): DISCOVERY rows `["Overall Performance","9/3/2026 - 9/30/2026"]`,`["Impressions","666"]`,`["Members reached","299"]`; ENGAGEMENT `["Date","Impressions","Engagements"]`+rows; FOLLOWERS `["Total followers on 9/30/2026","2261"]`,`[]`,`["Date","New followers"]`+rows; TOP POSTS header row index 2 `["Post URL","Post Publish Date","Engagements","","Post URL","Post Publish Date","Impressions"]` with data from index 3 (cols A-C = by engagements, E-G = by impressions); DEMOGRAPHICS **or** AUDIENCE DEMOGRAPHICS `["Top Demographics","Value","Percentage"]`+`[Category,Value,Pct]` (CONTENT DEMOGRAPHICS ignored).

- [ ] **Step 1: Failing test** — `test/linkedinProfile.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProfileSheets, nameHintFromFileName, parsePct } from "../src/linkedin/profileExport.js";

const sheets = {
  DISCOVERY: [["Overall Performance", "9/3/2026 - 9/30/2026"], ["Impressions", "666"], ["Members reached", "299"]],
  ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["9/3/2026", "10", "1"], ["9/4/2026", "20", "0"]],
  "TOP POSTS": [
    ["Maximum of 50 posts available to include in this list", "", "", "", "", "", ""],
    ["", "", "", "", "", "", ""],
    ["Post URL", "Post Publish Date", "Engagements", "", "Post URL", "Post Publish Date", "Impressions"],
    ["https://li/a", "9/22/2026", "3", "", "https://li/b", "9/10/2026", "85"],
    ["https://li/b", "9/10/2026", "2", "", "https://li/a", "9/22/2026", "40"],
  ],
  FOLLOWERS: [["Total followers on 9/30/2026", "2261"], [], ["Date", "New followers"], ["9/3/2026", "4"], ["9/4/2026", "0"]],
  DEMOGRAPHICS: [["Top Demographics", "Value", "Percentage"], ["Company", "Acme", "5%"], ["Location", "Tampa", "< 1%"]],
};

test("parseProfileSheets: every section", () => {
  const p = parseProfileSheets(sheets, "AggregateAnalytics_Anthony Watson, CFA_2026-09-03_2026-09-30.xlsx")!;
  assert.equal(p.from, "2026-09-03");
  assert.equal(p.to, "2026-09-30");
  assert.deepEqual(p.daily["2026-09-03"], { impressions: 10, engagements: 1 });
  assert.deepEqual(p.newFollowers, { "2026-09-03": 4, "2026-09-04": 0 });
  assert.deepEqual(p.followerTotal, { date: "2026-09-30", total: 2261 });
  assert.deepEqual(p.discovery, { from: "2026-09-03", to: "2026-09-30", impressions: 666, membersReached: 299 });
  const a = p.posts.find((x) => x.url === "https://li/a")!;
  assert.equal(a.engagements, 3);
  assert.equal(a.impressions, 40);
  assert.equal(a.publishedAt, "2026-09-22");
  assert.deepEqual(p.demographics, [{ category: "Company", value: "Acme", pct: 5 }, { category: "Location", value: "Tampa", pct: 0.5 }]);
});

test("nameHintFromFileName and parsePct", () => {
  assert.equal(nameHintFromFileName("AggregateAnalytics_Michael S_ Nemick, CFP®_2026-09-03_2026-09-30 (1).xlsx"), "Michael S_ Nemick, CFP®");
  assert.equal(nameHintFromFileName("random.xlsx"), null);
  assert.equal(parsePct("17%"), 17);
  assert.equal(parsePct("< 1%"), 0.5);
});

test("parseProfileSheets: wrong workbook → null", () => {
  assert.equal(parseProfileSheets({ Metrics: [] }, "x.xlsx"), null);
});
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/profileExport.ts`

```ts
import { parseLinkedinDate } from "./dates.js";
import type { DemoRow, Day, ParsedUpload, PersonDay, PersonPost } from "./types.js";

export const parsePct = (s: string): number => (/^\s*<\s*1/.test(String(s)) ? 0.5 : Number(String(s).replace(/[^0-9.]/g, "")) || 0);

export function nameHintFromFileName(fileName: string): string | null {
  const m = fileName.match(/^AggregateAnalytics_(.+?)_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}/);
  return m ? m[1] : null;
}

const num = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

export function parseProfileSheets(sheets: Record<string, string[][]>, fileName: string): Extract<ParsedUpload, { kind: "profile" }> | null {
  const disc = sheets["DISCOVERY"], eng = sheets["ENGAGEMENT"], fol = sheets["FOLLOWERS"];
  if (!disc || !eng || !fol) return null;

  const daily: Record<Day, PersonDay> = {};
  for (const r of eng.slice(1)) {
    const d = parseLinkedinDate(r[0]);
    if (d) daily[d] = { impressions: num(r[1]), engagements: num(r[2]) };
  }

  const newFollowers: Record<Day, number> = {};
  for (const r of fol.slice(3)) {
    const d = parseLinkedinDate(r[0]);
    if (d) newFollowers[d] = num(r[1]);
  }
  const totalMatch = String(fol[0]?.[0] ?? "").match(/Total followers on (\S+)/);
  const totalDate = totalMatch ? parseLinkedinDate(totalMatch[1]) : null;
  const followerTotal = totalDate ? { date: totalDate, total: num(fol[0][1]) } : null;

  const dates = Object.keys(daily).sort();
  const rangeMatch = String(disc[0]?.[1] ?? "").match(/(\S+)\s*-\s*(\S+)/);
  const from = (rangeMatch && parseLinkedinDate(rangeMatch[1])) || dates[0] || totalDate || "";
  const to = (rangeMatch && parseLinkedinDate(rangeMatch[2])) || dates[dates.length - 1] || totalDate || "";
  if (!from || !to) return null;

  const find = (label: string) => disc.find((r) => String(r[0]).trim().toLowerCase() === label);
  const discovery = { from, to, impressions: num(find("impressions")?.[1]), membersReached: num(find("members reached")?.[1]) };

  const byUrl = new Map<string, PersonPost>();
  for (const r of (sheets["TOP POSTS"] ?? []).slice(3)) {
    if (r[0]) {
      const p = byUrl.get(r[0]) ?? { url: r[0], publishedAt: parseLinkedinDate(r[1]), asOf: to };
      p.engagements = num(r[2]);
      byUrl.set(r[0], p);
    }
    if (r[4]) {
      const p = byUrl.get(r[4]) ?? { url: r[4], publishedAt: parseLinkedinDate(r[5]), asOf: to };
      p.impressions = num(r[6]);
      byUrl.set(r[4], p);
    }
  }

  const demoSheet = sheets["DEMOGRAPHICS"] ?? sheets["AUDIENCE DEMOGRAPHICS"] ?? [];
  const demographics: DemoRow[] = demoSheet.slice(1).filter((r) => r[0] && r[1]).map((r) => ({ category: r[0], value: r[1], pct: parsePct(r[2]) }));

  return { kind: "profile", nameHint: nameHintFromFileName(fileName), from, to, daily, newFollowers, followerTotal, discovery, posts: [...byUrl.values()], demographics };
}
```
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Commit** "Add LinkedIn profile analytics parser".

---

### Task 4: Page content export parser

**Files:** Create `src/linkedin/pageExport.ts`; Test `test/linkedinPage.test.ts`

**Interfaces:** `parsePageSheets(sheets: Record<string, string[][]>): Extract<ParsedUpload,{kind:"page"}> | null` (null unless sheets `Metrics` and `All posts` exist). Both sheets have a description line at row 0, the header at row 1, data from row 2. Columns are looked up **by header name** (`Date`, `Impressions (organic)`, `Impressions (total)`, `Unique impressions (organic)`, `Clicks (total)`, `Reactions (total)`, `Comments (total)`, `Reposts (total)`, `Engagement rate (total)`; posts: `Post title`, `Post link`, `Post type`, `Posted by`, `Created date`, `Audience`, `Impressions`, `Views`, `Clicks`, `Click through rate (CTR)`, `Likes`, `Comments`, `Reposts`, `Follows`, `Engagement rate`, `Content Type`). Blank cell → `null` for post numeric fields.

- [ ] **Step 1: Failing test** — `test/linkedinPage.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePageSheets } from "../src/linkedin/pageExport.js";

const mHead = ["Date", "Impressions (organic)", "Impressions (sponsored)", "Impressions (total)", "Unique impressions (organic)", "Clicks (organic)", "Clicks (sponsored)", "Clicks (total)", "Reactions (organic)", "Reactions (sponsored)", "Reactions (total)", "Comments (organic)", "Comments (sponsored)", "Comments (total)", "Reposts (organic)", "Reposts (sponsored)", "Reposts (total)", "Engagement rate (organic)", "Engagement rate (sponsored)", "Engagement rate (total)"];
const pHead = ["Post title", "Post link", "Post type", "Campaign name", "Posted by", "Created date", "Campaign start date", "Campaign end date", "Audience", "Impressions", "Views", "Offsite Views", "Clicks", "Click through rate (CTR)", "Likes", "Comments", "Reposts", "Follows", "Engagement rate", "Content Type"];
const sheets = {
  Metrics: [["Aggregated engagement metrics…"], mHead, ["09/01/2026", "54", "0", "54", "28", "1", "0", "1", "2", "0", "2", "0", "0", "0", "0", "0", "0", "0.0185", "0", "0.0185"]],
  "All posts": [["Engagement metrics for individual posts…"], pHead, ["Hello world", "https://li/p1", "Organic", "", "Someone", "09/15/2026", "", "", "All followers", "56", "125", "", "4", "0.0714", "3", "1", "0", "2", "0.107", "Article"], ["No views post", "https://li/p2", "Organic", "", "Someone", "09/23/2026", "", "", "All followers", "8", "", "", "0", "0", "0", "0", "0", "", "0", ""]],
};

test("parsePageSheets: daily metrics by header name", () => {
  const p = parsePageSheets(sheets)!;
  assert.deepEqual(p.daily["2026-09-01"], { impressionsTotal: 54, impressionsOrganic: 54, uniqueImpressions: 28, clicks: 1, reactions: 2, comments: 0, reposts: 0, engagementRate: 0.0185 });
});

test("parsePageSheets: posts, blanks become null", () => {
  const p = parsePageSheets(sheets)!;
  assert.equal(p.posts.length, 2);
  const a = p.posts.find((x) => x.link === "https://li/p1")!;
  assert.equal(a.createdAt, "2026-09-15");
  assert.equal(a.views, 125);
  assert.equal(a.ctr, 0.0714);
  assert.equal(a.contentType, "Article");
  const b = p.posts.find((x) => x.link === "https://li/p2")!;
  assert.equal(b.views, null);
  assert.equal(b.follows, null);
});

test("parsePageSheets: not a page export → null", () => {
  assert.equal(parsePageSheets({ DISCOVERY: [] }), null);
});
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/pageExport.ts`

```ts
import { parseLinkedinDate } from "./dates.js";
import type { Day, PageDay, PagePost, ParsedUpload } from "./types.js";

function indexer(header: string[]) {
  const idx = new Map(header.map((h, i) => [String(h).trim().toLowerCase(), i]));
  return (row: string[], name: string): string => {
    const i = idx.get(name.toLowerCase());
    return i === undefined ? "" : String(row[i] ?? "").trim();
  };
}
const n = (s: string) => (s === "" || Number.isNaN(Number(s)) ? 0 : Number(s));
const nn = (s: string): number | null => (s === "" || Number.isNaN(Number(s)) ? null : Number(s));

export function parsePageSheets(sheets: Record<string, string[][]>): Extract<ParsedUpload, { kind: "page" }> | null {
  const metrics = sheets["Metrics"], posts = sheets["All posts"];
  if (!metrics || !posts) return null;

  const m = indexer(metrics[1] ?? []);
  const daily: Record<Day, PageDay> = {};
  for (const r of metrics.slice(2)) {
    const d = parseLinkedinDate(m(r, "Date"));
    if (!d) continue;
    daily[d] = {
      impressionsTotal: n(m(r, "Impressions (total)")),
      impressionsOrganic: n(m(r, "Impressions (organic)")),
      uniqueImpressions: n(m(r, "Unique impressions (organic)")),
      clicks: n(m(r, "Clicks (total)")),
      reactions: n(m(r, "Reactions (total)")),
      comments: n(m(r, "Comments (total)")),
      reposts: n(m(r, "Reposts (total)")),
      engagementRate: nn(m(r, "Engagement rate (total)")),
    };
  }

  const p = indexer(posts[1] ?? []);
  const out: PagePost[] = [];
  for (const r of posts.slice(2)) {
    const link = p(r, "Post link");
    if (!link) continue;
    out.push({
      link, title: p(r, "Post title"), type: p(r, "Post type"), postedBy: p(r, "Posted by"),
      createdAt: parseLinkedinDate(p(r, "Created date")), audience: p(r, "Audience"),
      impressions: nn(p(r, "Impressions")), views: nn(p(r, "Views")), clicks: nn(p(r, "Clicks")), ctr: nn(p(r, "Click through rate (CTR)")),
      likes: nn(p(r, "Likes")), comments: nn(p(r, "Comments")), reposts: nn(p(r, "Reposts")), follows: nn(p(r, "Follows")),
      engagementRate: nn(p(r, "Engagement rate")), contentType: p(r, "Content Type"),
    });
  }
  return { kind: "page", daily, posts: out };
}
```
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Commit** "Add LinkedIn page export parser".

---

### Task 5: Weekly tracker — week labels and table segmentation

**Files:** Create `src/linkedin/weeklyTracker.ts`; Test `test/linkedinWeekly.test.ts`

**Interfaces:**
- Produces:
  - `type TableDef = { name: string; ref: string }` (`ref` like `A19:D40`)
  - `resolveWeekLabels(names: string[], today: string): Array<{ resolved: Day | null; suggested: Day | null; weekStart: Day | null; flags: string[] }>` — names in **sheet order**.
  - `parseWeeklyTables(tables: TableDef[], rows: (string | number)[][], today: string): { batches: WeekBatch[]; warnings: string[] }`.
- Rules (from the spec): month/day parsed from the table name after replacing `_` with space (case-insensitive month names; day is the first 1–2 digit number; handles `Week of April 21`, `Week of 1 September`, `Week June 16`, `September 21`); unreadable → `resolved:null`, flag `"unreadable"`; year: roll +1 only when the previous readable month is ≥ Oct and the current is ≤ Mar; anchor so the **last** readable table is the latest occurrence of that month/day not after `today`; flags: `"weekday"` when not Sun/Mon, `"out_of_order"` when the date is before the previous readable date or after the next readable date; `suggested` = previous readable weekStart + 7 (else null); `weekStart` = `suggested` when flagged `unreadable` or `out_of_order`, else `resolved`.
- Table segmentation: `ref` rows (1-based) → header is the first row; person rows until a row whose col A equals `TOTAL SENT` (case-insens.); the next row = `[sent, accepted, pct]`; accepters = person rows with a name whose column D is `Yes` (case-insens.); if no TOTAL row: `sent: 0`, `accepted: accepters.length` plus a warning.

- [ ] **Step 1: Failing test** — `test/linkedinWeekly.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveWeekLabels, parseWeeklyTables } from "../src/linkedin/weeklyTracker.js";

test("resolveWeekLabels: years roll at Dec→Jan and anchor to the last table", () => {
  const r = resolveWeekLabels(["Week_of_April_21", "Week_of_December_22", "Week_of_January_5", "Week_of_September_28"], "2026-09-30");
  assert.equal(r[3].resolved, "2026-09-28");
  assert.equal(r[2].resolved, "2026-01-05");
  assert.equal(r[1].resolved, "2025-12-22");
  assert.equal(r[0].resolved, "2025-04-21");
});

test("resolveWeekLabels: irregular real names parse", () => {
  const r = resolveWeekLabels(["Week_of_1_September", "week_of_22_september", "Week_June_16", "September_21"], "2026-09-30");
  assert.deepEqual(r.map((x) => x.resolved?.slice(5)), ["09-01", "09-22", "06-16", "09-21"]);
});

test("resolveWeekLabels: mislabeled / unnamed tables are flagged with a suggestion", () => {
  const r = resolveWeekLabels(["Week_of_May_19", "Week_of_April_26", "Week_of_June_2", "Table1", "Week_of_June_16"], "2026-06-30");
  assert.ok(r[1].flags.includes("out_of_order"));
  assert.equal(r[1].suggested, "2026-05-26");
  assert.equal(r[1].weekStart, "2026-05-26");
  assert.ok(r[3].flags.includes("unreadable"));
  assert.equal(r[3].resolved, null);
  assert.equal(r[3].suggested, "2026-06-09");
  assert.deepEqual(r[0].flags, []);
});

const rows: (string | number)[][] = [
  ["Name", "Person Linkedin Url", "Title", "Accepted "],
  ["Ann", "http://li/ann", "Owner", "Yes"],
  ["Bob", "http://li/bob", "CEO", "Yes"],
  ["Cy", "http://li/cy", "Dev", ""],
  ["TOTAL SENT", "TOTAL ACCEPTED", "% ACCEPTED", ""],
  [200, 14, 0.07, ""],
  ["", "", "", ""],
  ["Name", "Person Linkedin Url", "Title", "Accepted "],
  ["Dee", "http://li/dee", "Boss", "Yes"],
];

test("parseWeeklyTables: totals row wins; accepters are the 'Yes' rows; missing totals warn", () => {
  const { batches, warnings } = parseWeeklyTables(
    [{ name: "Week_of_September_21", ref: "A1:D6" }, { name: "Week_of_September_28", ref: "A8:D9" }],
    rows,
    "2026-09-30",
  );
  assert.equal(batches[0].sent, 200);
  assert.equal(batches[0].accepted, 14);
  assert.deepEqual(batches[0].accepters.map((a) => a.name), ["Ann", "Bob"]);
  assert.equal(batches[0].weekStart, "2026-09-21");
  assert.equal(batches[1].sent, 0);
  assert.equal(batches[1].accepted, 1);
  assert.ok(warnings.some((w) => /Week_of_September_28/.test(w)));
});
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/weeklyTracker.ts`

```ts
import { addDays, todayIso, weekday } from "./dates.js";
import type { Accepter, Day, WeekBatch } from "./types.js";

export type TableDef = { name: string; ref: string };
type Resolution = { resolved: Day | null; suggested: Day | null; weekStart: Day | null; flags: string[] };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function monthDay(name: string): { m: number; d: number } | null {
  const t = name.replace(/_/g, " ").toLowerCase();
  const mo = MONTHS.findIndex((x) => t.includes(x));
  const dm = t.match(/\b(\d{1,2})\b/);
  if (mo < 0 || !dm) return null;
  const d = Number(dm[1]);
  return d >= 1 && d <= 31 ? { m: mo, d } : null;
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

export function resolveWeekLabels(names: string[], today: string): Resolution[] {
  const parsed = names.map(monthDay);
  // 1) year offsets: roll only at a real Oct–Dec → Jan–Mar boundary, so a mislabeled month never flips the year.
  const offsets: number[] = [];
  let off = 0;
  let prev: number | null = null;
  parsed.forEach((p, i) => {
    if (p) {
      if (prev !== null && prev >= 9 && p.m <= 2) off++;
      prev = p.m;
    }
    offsets[i] = off;
  });
  // 2) anchor: the last readable table is the latest occurrence of its month/day not after today.
  const lastIdx = parsed.map((p, i) => (p ? i : -1)).filter((i) => i >= 0).pop();
  const out: Resolution[] = names.map(() => ({ resolved: null, suggested: null, weekStart: null, flags: [] }));
  if (lastIdx === undefined) return out.map((o) => ({ ...o, flags: ["unreadable"] }));
  const last = parsed[lastIdx]!;
  const ty = Number(today.slice(0, 4));
  const lastYear = iso(ty, last.m, last.d) <= today ? ty : ty - 1;
  const startYear = lastYear - offsets[lastIdx];
  parsed.forEach((p, i) => {
    out[i].resolved = p ? iso(startYear + offsets[i], p.m, p.d) : null;
  });
  // 3) flags + suggestions (neighbours are the nearest readable dates before/after)
  let prevReadable: Day | null = null;
  out.forEach((o, i) => {
    if (o.resolved === null) {
      o.flags.push("unreadable");
    } else {
      if (![0, 1].includes(weekday(o.resolved))) o.flags.push("weekday");
      const next = out.slice(i + 1).find((x) => x.resolved !== null)?.resolved ?? null;
      if ((prevReadable && o.resolved < prevReadable) || (next && o.resolved > next)) o.flags.push("out_of_order");
    }
    o.suggested = prevReadable ? addDays(prevReadable, 7) : null;
    const bad = o.flags.includes("unreadable") || o.flags.includes("out_of_order");
    o.weekStart = bad ? o.suggested : o.resolved;
    // Only well-placed dates anchor the next suggestion.
    if (o.resolved !== null && !o.flags.includes("out_of_order")) prevReadable = o.resolved;
    else if (o.weekStart) prevReadable = o.weekStart;
  });
  return out;
}

function refRows(ref: string): { start: number; end: number } {
  const m = ref.match(/[A-Z]+(\d+):[A-Z]+(\d+)/);
  return m ? { start: Number(m[1]), end: Number(m[2]) } : { start: 1, end: 0 };
}

export function parseWeeklyTables(tables: TableDef[], rows: (string | number)[][], today = todayIso()): { batches: WeekBatch[]; warnings: string[] } {
  const ordered = tables.map((t) => ({ ...t, ...refRows(t.ref) })).sort((a, b) => a.start - b.start);
  const res = resolveWeekLabels(ordered.map((t) => t.name), today);
  const batches: WeekBatch[] = [];
  const warnings: string[] = [];
  ordered.forEach((t, i) => {
    const accepters: Accepter[] = [];
    let sent = 0, accepted = 0, foundTotal = false;
    for (let r = t.start + 1; r <= t.end; r++) {
      const row = rows[r - 1] ?? [];
      const a = String(row[0] ?? "").trim();
      if (a.toUpperCase() === "TOTAL SENT") {
        const nums = rows[r] ?? [];
        sent = Number(nums[0]) || 0;
        accepted = Number(nums[1]) || 0;
        foundTotal = true;
        break;
      }
      if (a && String(row[3] ?? "").trim().toLowerCase() === "yes") accepters.push({ name: a, url: String(row[1] ?? ""), title: String(row[2] ?? "") });
    }
    if (!foundTotal) {
      accepted = accepters.length;
      warnings.push(`${t.name}: no TOTAL SENT line found — sent set to 0, accepted counted from the "Yes" rows.`);
    }
    batches.push({ label: t.name, weekStart: res[i].weekStart, suggested: res[i].suggested, flags: res[i].flags, sent, accepted, accepters });
  });
  return { batches, warnings };
}
```
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. If the mislabeled-date test fails, fix the neighbour logic (not the test). **Step 5: Commit** "Add weekly tracker week-label resolution and table parsing".

---

### Task 6: Detection, workbook reading, people matching

**Files:** Create `src/linkedin/detect.ts`, `src/linkedin/people.ts`; Test `test/linkedinDetect.test.ts`

**Interfaces:**
- Consumes: parsers from Tasks 2–5.
- Produces:
  - `EXPECTED_KINDS: Array<{ kind: ParsedKind; label: string }>`
  - `parseUpload(buf: Buffer, fileName: string, today?: string): ParsedUpload` — throws `UnrecognizedFileError` (message lists the four accepted file types) when nothing matches.
  - `readTableDefs(files: Record<string, { content?: Uint8Array | number[] | string }> | undefined): TableDef[]` (pure; parses `xl/tables/*.xml` `name` + `ref`, only tables whose columns include `Person Linkedin Url`).
  - people.ts: `seedPeople(clientName: string): Person[]`, `matchPerson(people: Person[], nameHint: string | null): Person | null` (person matches when **all tokens of any alias** appear among the hint's tokens; tokens = lowercase alphanumeric runs, so `Michael S_ Nemick, CFP®` contains `michael`,`nemick`; if two people match → null).

- [ ] **Step 1: Failing test** — `test/linkedinDetect.test.ts` (fixtures built with SheetJS `aoa_to_sheet` + `write`)

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { parseUpload, readTableDefs, UnrecognizedFileError } from "../src/linkedin/detect.js";
import { seedPeople, matchPerson } from "../src/linkedin/people.js";

const xlsxBuf = (sheets: Record<string, (string | number)[][]>) => {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
};

test("parseUpload: Waalaxy CSV", () => {
  const csv = Buffer.from("Date,Accepted,Sent\nMon Aug 31 2026,5,95\n");
  const p = parseUpload(csv, "invitations (2).csv");
  assert.equal(p.kind, "waalaxy");
});

test("parseUpload: profile workbook and page workbook are told apart", () => {
  const profile = xlsxBuf({
    DISCOVERY: [["Overall Performance", "9/3/2026 - 9/30/2026"], ["Impressions", "1"], ["Members reached", "1"]],
    ENGAGEMENT: [["Date", "Impressions", "Engagements"], ["9/3/2026", 1, 0]],
    FOLLOWERS: [["Total followers on 9/30/2026", 10], [], ["Date", "New followers"], ["9/3/2026", 1]],
  });
  assert.equal(parseUpload(profile, "AggregateAnalytics_John Troncoso_2026-09-03_2026-09-30.xlsx").kind, "profile");
  const page = xlsxBuf({ Metrics: [["x"], ["Date"]], "All posts": [["x"], ["Post link"]] });
  assert.equal(parseUpload(page, "x_content_1.xlsx").kind, "page");
});

test("parseUpload: unrecognized file lists what is expected", () => {
  const junk = xlsxBuf({ Sheet1: [["a", "b"], [1, 2]] });
  assert.throws(() => parseUpload(junk, "junk.xlsx"), (e) => e instanceof UnrecognizedFileError && /Waalaxy/.test(e.message) && /weekly/i.test(e.message));
});

test("readTableDefs: only tracker tables (Person Linkedin Url column), names and refs", () => {
  const files = {
    "xl/tables/table1.xml": { content: Buffer.from('<table ref="A1:D17" displayName="Week_of_April_21" name="Week_of_April_21"><tableColumns count="4"><tableColumn name="Name"/><tableColumn name="Person Linkedin Url"/></tableColumns></table>') },
    "xl/tables/table2.xml": { content: Buffer.from('<table ref="A1:B3" name="Other"><tableColumns count="2"><tableColumn name="A"/><tableColumn name="B"/></tableColumns></table>') },
    "xl/sharedStrings.xml": { content: Buffer.from("x") },
  };
  assert.deepEqual(readTableDefs(files), [{ name: "Week_of_April_21", ref: "A1:D17" }]);
});

test("people: seeding and name matching against real export names", () => {
  const thrive = seedPeople("Thrive Retirement Specialists");
  assert.deepEqual(thrive.map((p) => p.name), ["Tony", "Mike"]);
  assert.equal(matchPerson(thrive, "Anthony Watson, CFA, CFP®, RICP®")?.name, "Tony");
  assert.equal(matchPerson(thrive, "Michael S_ Nemick, CFP®")?.name, "Mike");
  assert.equal(matchPerson(thrive, "Somebody Else"), null);
  assert.equal(matchPerson(thrive, null), null);
  assert.deepEqual(seedPeople("Troncoso").map((p) => p.name), ["John"]);
  assert.deepEqual(seedPeople("Acme"), []);
});
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**

`src/linkedin/people.ts`:
```ts
import type { Person } from "./types.js";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const tokens = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []));

export function seedPeople(clientName: string): Person[] {
  const n = clientName.toLowerCase();
  const mk = (name: string, aliases: string[]): Person => ({ id: slug(name), name, aliases });
  if (n.includes("thrive")) return [mk("Tony", ["Tony", "Anthony Watson"]), mk("Mike", ["Mike", "Michael Nemick"])];
  if (n.includes("troncoso")) return [mk("John", ["John", "John Troncoso"])];
  return [];
}

export function matchPerson(people: Person[], nameHint: string | null): Person | null {
  if (!nameHint) return null;
  const hint = tokens(nameHint);
  const hits = people.filter((p) => p.aliases.some((a) => [...tokens(a)].every((t) => hint.has(t))));
  return hits.length === 1 ? hits[0] : null;
}
```

`src/linkedin/detect.ts`:
```ts
import * as XLSX from "xlsx";
import { parseWaalaxy } from "./waalaxy.js";
import { parseProfileSheets } from "./profileExport.js";
import { parsePageSheets } from "./pageExport.js";
import { parseWeeklyTables, type TableDef } from "./weeklyTracker.js";
import { todayIso } from "./dates.js";
import type { ParsedKind, ParsedUpload } from "./types.js";

export const EXPECTED_KINDS: Array<{ kind: ParsedKind; label: string }> = [
  { kind: "waalaxy", label: "Waalaxy invitations CSV (columns Date, Accepted, Sent)" },
  { kind: "profile", label: "LinkedIn profile analytics export (AggregateAnalytics_….xlsx)" },
  { kind: "page", label: "LinkedIn page content export (…_content_….xls)" },
  { kind: "weekly", label: "Weekly connections tracker (.xlsx export of the Google Sheet with one 'Week of …' table per week)" },
];

export class UnrecognizedFileError extends Error {
  constructor() {
    super(`This file isn't one the tracker knows. Expected one of: ${EXPECTED_KINDS.map((k) => k.label).join("; ")}.`);
    this.name = "UnrecognizedFileError";
  }
}

const dec = (c: unknown): string => (typeof c === "string" ? c : Buffer.from(c as Uint8Array).toString("utf8"));

/** Excel tables that belong to the weekly tracker: name + range, read from the .xlsx zip (SheetJS doesn't expose them). */
export function readTableDefs(files: Record<string, { content?: unknown }> | undefined): TableDef[] {
  const out: TableDef[] = [];
  for (const [path, f] of Object.entries(files ?? {})) {
    if (!/^xl\/tables\/table\d+\.xml$/.test(path) || f.content === undefined) continue;
    const xml = dec(f.content);
    if (!xml.includes("Person Linkedin Url")) continue;
    const name = /\sname="([^"]+)"/.exec(xml)?.[1];
    const ref = /\sref="([^"]+)"/.exec(xml)?.[1];
    if (name && ref) out.push({ name, ref });
  }
  return out;
}

export function parseUpload(buf: Buffer, fileName: string, today = todayIso()): ParsedUpload {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "buffer", bookFiles: true });
  } catch {
    throw new UnrecognizedFileError();
  }
  const sheets: Record<string, string[][]> = {};
  for (const name of wb.SheetNames) {
    sheets[name] = XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, raw: false, defval: "" });
  }

  const first = sheets[wb.SheetNames[0]] ?? [];
  const waalaxy = parseWaalaxy(first);
  if (waalaxy) return { kind: "waalaxy", ...waalaxy };

  const profile = parseProfileSheets(sheets, fileName);
  if (profile) return profile;

  const page = parsePageSheets(sheets);
  if (page) return page;

  const tables = readTableDefs(wb.files as Record<string, { content?: unknown }> | undefined);
  if (tables.length > 0) {
    // Raw values (numbers stay numbers) from the first sheet, which holds the tracker tables.
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
    return { kind: "weekly", ...parseWeeklyTables(tables, rows, today) };
  }
  throw new UnrecognizedFileError();
}
```
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. (Page detection fixture has minimal sheets; `parsePageSheets` returns an object even with empty rows, which is intended: sheet names decide the kind.) **Step 5: Manual smoke with the real files** (never committed): `npx tsx -e "import('./src/linkedin/detect.ts').then(async m=>{const fs=await import('node:fs');for(const f of process.argv.slice(1)){const p=m.parseUpload(fs.readFileSync(f),f.split(/[\\\\/]/).pop()!);console.log(f.split(/[\\\\/]/).pop(),'→',p.kind)}})" "C:/Users/noelk/Downloads/invitations (2).csv" "C:/Users/noelk/Downloads/Weekly LinkedIn Connections Tracking.xlsx" "C:/Users/noelk/Downloads/thrive-retirement-specialists_content_1790736137385.xls"` — Expected: `waalaxy`, `weekly`, `page`. **Step 6: Commit** "Add LinkedIn file detection, table reading and people matching".

---

### Task 7: Store and merge

**Files:** Create `src/linkedin/store.ts`; Test `test/linkedinStore.test.ts`

**Interfaces:**
- Produces:
  - `emptyClient(people: Person[]): ClientLinkedin`, `emptyPerson(): PersonData`
  - `applyUpload(cd: ClientLinkedin, parsed: ParsedUpload, opts: { personId?: string; weekDates?: Record<string, Day>; fileName: string; now?: Date }): { added: number; updated: number; unchanged: number }` — mutates `cd`, appends an `ImportRecord`; throws if a person-scoped kind has no `personId` or the person is unknown. `weekDates` maps a batch `label` → confirmed ISO date (overrides `weekStart`); a batch with no resolvable date throws.
  - `loadStore(): Promise<LinkedinStore>`, `saveStore(s): Promise<void>` (file `data/linkedin.json`, same pattern as clientStore), `getClientData(store, clientId, clientName): ClientLinkedin` (creates + seeds people when missing).
- Merge semantics: per record key compare `JSON.stringify(old)` with the new value → `unchanged`; missing → `added`; different → `updated`. Follower totals stored at `followerTotals[date]`; discovery snapshots keyed by `from|to`; demographics appended as a snapshot only when rows differ from the latest snapshot; posts merge field-wise (an upload with only `engagements` must not erase `impressions`).

- [ ] **Step 1: Failing test** — `test/linkedinStore.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyClient, applyUpload } from "../src/linkedin/store.js";
import type { ParsedUpload } from "../src/linkedin/types.js";

const people = [{ id: "tony", name: "Tony", aliases: ["Tony"] }];
const waalaxy = (sent: number): ParsedUpload => ({ kind: "waalaxy", outreachDaily: { "2026-09-01": { sent, accepted: 1 }, "2026-09-02": { sent: 5, accepted: 0 } } });

test("re-uploading the same file changes nothing; a revised day counts as updated", () => {
  const cd = emptyClient(people);
  assert.deepEqual(applyUpload(cd, waalaxy(10), { personId: "tony", fileName: "a.csv" }), { added: 2, updated: 0, unchanged: 0 });
  assert.deepEqual(applyUpload(cd, waalaxy(10), { personId: "tony", fileName: "a.csv" }), { added: 0, updated: 0, unchanged: 2 });
  assert.deepEqual(applyUpload(cd, waalaxy(12), { personId: "tony", fileName: "a.csv" }), { added: 0, updated: 1, unchanged: 1 });
  assert.equal(cd.persons["tony"].outreachDaily["2026-09-01"].sent, 12);
  assert.equal(cd.imports.length, 3);
});

test("person-scoped uploads require a known person", () => {
  const cd = emptyClient(people);
  assert.throws(() => applyUpload(cd, waalaxy(1), { fileName: "a.csv" }), /person/i);
  assert.throws(() => applyUpload(cd, waalaxy(1), { personId: "nobody", fileName: "a.csv" }), /person/i);
});

test("profile post fields merge instead of overwrite", () => {
  const cd = emptyClient(people);
  const base = { kind: "profile" as const, nameHint: null, from: "2026-09-01", to: "2026-09-30", daily: {}, newFollowers: {}, followerTotal: null, discovery: null, demographics: [] };
  applyUpload(cd, { ...base, posts: [{ url: "u", publishedAt: "2026-09-10", engagements: 3, asOf: "2026-09-30" }] }, { personId: "tony", fileName: "p.xlsx" });
  applyUpload(cd, { ...base, posts: [{ url: "u", publishedAt: "2026-09-10", impressions: 85, asOf: "2026-09-30" }] }, { personId: "tony", fileName: "p.xlsx" });
  assert.deepEqual(cd.persons["tony"].posts["u"], { url: "u", publishedAt: "2026-09-10", engagements: 3, impressions: 85, asOf: "2026-09-30" });
});

test("weekly batches: confirmed dates are required and applied", () => {
  const cd = emptyClient(people);
  const weekly: ParsedUpload = { kind: "weekly", warnings: [], batches: [{ label: "Table1", weekStart: null, suggested: null, flags: ["unreadable"], sent: 200, accepted: 5, accepters: [] }] };
  assert.throws(() => applyUpload(cd, weekly, { personId: "tony", fileName: "w.xlsx" }), /date/i);
  const res = applyUpload(cd, weekly, { personId: "tony", fileName: "w.xlsx", weekDates: { Table1: "2026-06-09" } });
  assert.equal(res.added, 1);
  assert.equal(cd.persons["tony"].outreachBatches["2026-06-09"].accepted, 5);
});
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/store.ts`

```ts
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedPeople } from "./people.js";
import type { ClientLinkedin, LinkedinStore, ParsedUpload, Person, PersonData } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_PATH = path.join(__dirname, "..", "..", "data", "linkedin.json");

export const emptyPerson = (): PersonData => ({ daily: {}, newFollowers: {}, followerTotals: {}, discovery: [], posts: {}, demographics: [], outreachDaily: {}, outreachBatches: {} });
export const emptyClient = (people: Person[]): ClientLinkedin => ({ people, persons: {}, page: { daily: {}, posts: {} }, imports: [] });

export async function loadStore(): Promise<LinkedinStore> {
  try {
    return JSON.parse(await readFile(STORE_PATH, "utf-8")) as LinkedinStore;
  } catch {
    return {};
  }
}

export async function saveStore(s: LinkedinStore): Promise<void> {
  await mkdir(path.dirname(STORE_PATH), { recursive: true });
  await writeFile(STORE_PATH, JSON.stringify(s), "utf-8");
}

export function getClientData(store: LinkedinStore, clientId: string, clientName: string): ClientLinkedin {
  return (store[clientId] ??= emptyClient(seedPeople(clientName)));
}

type Counts = { added: number; updated: number; unchanged: number };

function put<T>(rec: Record<string, T>, key: string, value: T, c: Counts): void {
  if (!(key in rec)) c.added++;
  else if (JSON.stringify(rec[key]) !== JSON.stringify(value)) c.updated++;
  else {
    c.unchanged++;
    return;
  }
  rec[key] = value;
}

export function applyUpload(
  cd: ClientLinkedin,
  parsed: ParsedUpload,
  opts: { personId?: string; weekDates?: Record<string, string>; fileName: string; now?: Date },
): Counts {
  const c: Counts = { added: 0, updated: 0, unchanged: 0 };
  const needsPerson = parsed.kind !== "page";
  let pd: PersonData | undefined;
  if (needsPerson) {
    if (!opts.personId || !cd.people.some((p) => p.id === opts.personId)) throw new Error("Choose which person this file belongs to.");
    pd = cd.persons[opts.personId] ??= emptyPerson();
  }

  if (parsed.kind === "waalaxy") {
    for (const [d, v] of Object.entries(parsed.outreachDaily)) put(pd!.outreachDaily, d, v, c);
  } else if (parsed.kind === "profile") {
    for (const [d, v] of Object.entries(parsed.daily)) put(pd!.daily, d, v, c);
    for (const [d, v] of Object.entries(parsed.newFollowers)) put(pd!.newFollowers, d, v, c);
    if (parsed.followerTotal) put(pd!.followerTotals, parsed.followerTotal.date, parsed.followerTotal.total, c);
    if (parsed.discovery) put(Object.fromEntries(pd!.discovery.map((x) => [`${x.from}|${x.to}`, x])) as never, `${parsed.discovery.from}|${parsed.discovery.to}`, parsed.discovery, c);
    if (parsed.discovery) {
      const key = `${parsed.discovery.from}|${parsed.discovery.to}`;
      const i = pd!.discovery.findIndex((x) => `${x.from}|${x.to}` === key);
      if (i >= 0) pd!.discovery[i] = parsed.discovery;
      else pd!.discovery.push(parsed.discovery);
    }
    for (const p of parsed.posts) {
      const merged = { ...(pd!.posts[p.url] ?? {}), ...p };
      put(pd!.posts, p.url, merged, c);
    }
    if (parsed.demographics.length) {
      const last = pd!.demographics[pd!.demographics.length - 1];
      if (!last || JSON.stringify(last.rows) !== JSON.stringify(parsed.demographics)) {
        pd!.demographics.push({ asOf: parsed.to, from: parsed.from, to: parsed.to, rows: parsed.demographics });
        c.added++;
      } else c.unchanged++;
    }
  } else if (parsed.kind === "page") {
    for (const [d, v] of Object.entries(parsed.daily)) put(cd.page.daily, d, v, c);
    for (const p of parsed.posts) put(cd.page.posts, p.link, p, c);
  } else {
    for (const b of parsed.batches) {
      const weekStart = opts.weekDates?.[b.label] ?? b.weekStart;
      if (!weekStart) throw new Error(`Confirm a date for "${b.label}" before importing.`);
      put(pd!.outreachBatches, weekStart, { weekStart, sent: b.sent, accepted: b.accepted, accepters: b.accepters }, c);
    }
  }

  cd.imports.unshift({ id: randomUUID(), at: (opts.now ?? new Date()).toISOString(), fileName: opts.fileName, kind: parsed.kind, personId: opts.personId, ...c });
  cd.imports.length = Math.min(cd.imports.length, 200);
  return c;
}
```
Note: the discovery double-handling above is intentional simplification target — **remove** the first `put(Object.fromEntries…)` line and count discovery via the second block: replace both with
```ts
    if (parsed.discovery) {
      const key = `${parsed.discovery.from}|${parsed.discovery.to}`;
      const i = pd!.discovery.findIndex((x) => `${x.from}|${x.to}` === key);
      if (i < 0) { pd!.discovery.push(parsed.discovery); c.added++; }
      else if (JSON.stringify(pd!.discovery[i]) !== JSON.stringify(parsed.discovery)) { pd!.discovery[i] = parsed.discovery; c.updated++; }
      else c.unchanged++;
    }
```
(The implementer must use this single block; the earlier `put(Object.fromEntries…)` line is not to be written.)

- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Commit** "Add LinkedIn store and merge".

---

### Task 8: Summary builder

**Files:** Create `src/linkedin/summary.ts`; Test `test/linkedinSummary.test.ts`

**Interfaces (the UI contract — exact shapes):**
```ts
export type Range = "7d" | "28d" | "90d" | "all";
export type Kpi = { value: number | null; prior: number | null };
export type Series = Array<{ date: string; [k: string]: number | string | null }>;
export type PersonSummary = {
  id: string; name: string; hasData: boolean; from: string | null; to: string | null;
  kpis: { followers: Kpi; newFollowers: Kpi; impressions: Kpi; engagements: Kpi; membersReached: Kpi; sent: Kpi; accepted: Kpi; acceptanceRate: Kpi };
  followerSeries: Array<{ date: string; total: number | null; added: number }>;
  reachSeries: Array<{ date: string; impressions: number; engagements: number }>;
  outreach: { mode: "daily" | "weekly" | "none"; daily: Array<{ date: string; sent: number; accepted: number }>; batches: Array<{ weekStart: string; sent: number; accepted: number; rate: number | null; accepters: Accepter[] }>; topTitles: Array<{ title: string; count: number }> };
  topPosts: { byEngagements: PersonPost[]; byImpressions: PersonPost[] };
  demographics: { asOf: string; categories: Array<{ category: string; rows: Array<{ value: string; pct: number }> }> } | null;
};
export type PageSummary = { hasData: boolean; from: string | null; to: string | null; kpis: { impressions: Kpi; uniqueImpressions: Kpi; clicks: Kpi; reactions: Kpi; comments: Kpi; reposts: Kpi; engagementRate: Kpi }; series: Array<{ date: string; impressions: number; uniqueImpressions: number; clicks: number; reactions: number; comments: number; reposts: number }>; posts: PagePost[]; best: PagePost | null };
export type LinkedinSummary = { range: Range; people: Person[]; profile: Record<string, PersonSummary>; page: PageSummary; imports: ImportRecord[]; hasAnyData: boolean };
export function buildSummary(cd: ClientLinkedin, range: Range): LinkedinSummary
export function windowFor(dates: string[], range: Range): { from: string; to: string; priorFrom: string | null; priorTo: string | null } | null
export function reconstructFollowers(totals: Record<string, number>, added: Record<string, number>, from: string, to: string): Array<{ date: string; total: number | null }>
```
Rules: `to` = latest date with any data for that person (exports lag), `from = to - (days-1)`; prior = adjacent equal-length window (`null` for `all`); sums over daily records inside the window; `acceptanceRate = accepted/sent` (null when `sent === 0`); outreach `mode` = `"daily"` when Waalaxy days exist in the window, else `"weekly"` when batches exist (KPIs from batches whose weekStart is in the window), else `"none"`; followers KPI value = reconstructed total at `to`, prior = at `priorTo`; `reconstructFollowers`: for each date use `totals[date]` if present else derive from the **nearest** snapshot `s`: `total(s) − Σ added(d, s]` for `s > d`, `total(s) + Σ added(s, d]` for `s < d`, `null` when no snapshot exists; `membersReached` = the `discovery` snapshot with the latest `to` inside the window (prior null); `topTitles`: normalized (trimmed, lowercased first clause up to `|`, `,`, ` at `, ` - `) title keywords are too fuzzy — use the **first segment before `|`, `,`, ` at ` or ` - `**, trimmed, counted, top 10; `topPosts`: posts with a value, top 8 each; `demographics` = latest snapshot grouped by category preserving file order, rows sorted by pct desc, top 8 per category.

- [ ] **Step 1: Failing test** — `test/linkedinSummary.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSummary, reconstructFollowers, windowFor } from "../src/linkedin/summary.js";
import { emptyClient, emptyPerson } from "../src/linkedin/store.js";

test("windowFor: ends at the latest data date; prior is adjacent and equal length", () => {
  const w = windowFor(["2026-09-01", "2026-09-30"], "7d")!;
  assert.deepEqual([w.from, w.to, w.priorFrom, w.priorTo], ["2026-09-24", "2026-09-30", "2026-09-17", "2026-09-23"]);
  assert.equal(windowFor(["2026-09-01", "2026-09-30"], "all")!.priorFrom, null);
  assert.equal(windowFor([], "28d"), null);
});

test("reconstructFollowers: derives from the nearest snapshot, null outside coverage", () => {
  const r = reconstructFollowers({ "2026-09-05": 100 }, { "2026-09-04": 2, "2026-09-05": 3, "2026-09-06": 4 }, "2026-09-03", "2026-09-07");
  const t = Object.fromEntries(r.map((x) => [x.date, x.total]));
  assert.equal(t["2026-09-05"], 100);
  assert.equal(t["2026-09-04"], 97); // 100 - added(9/5)=3
  assert.equal(t["2026-09-06"], 104); // 100 + added(9/6)=4
  assert.equal(reconstructFollowers({}, { "2026-09-04": 2 }, "2026-09-03", "2026-09-04")[0].total, null);
});

test("buildSummary: KPIs, null rates for zero sends, weekly-mode fallback", () => {
  const cd = emptyClient([{ id: "john", name: "John", aliases: ["John"] }]);
  const pd = (cd.persons["john"] = emptyPerson());
  pd.daily = { "2026-09-29": { impressions: 10, engagements: 1 }, "2026-09-30": { impressions: 20, engagements: 2 }, "2026-09-25": { impressions: 5, engagements: 0 } };
  pd.outreachBatches = { "2026-09-28": { weekStart: "2026-09-28", sent: 200, accepted: 14, accepters: [{ name: "A", url: "", title: "Owner | Acme" }, { name: "B", url: "", title: "Owner, Foo" }] } };
  const s = buildSummary(cd, "7d").profile["john"];
  assert.equal(s.kpis.impressions.value, 35);
  assert.equal(s.kpis.impressions.prior, 0);
  assert.equal(s.outreach.mode, "weekly");
  assert.equal(s.kpis.sent.value, 200);
  assert.equal(s.kpis.acceptanceRate.value, 0.07);
  assert.deepEqual(s.outreach.topTitles, [{ title: "Owner", count: 2 }]);
  const empty = buildSummary(emptyClient([{ id: "x", name: "X", aliases: [] }]), "28d").profile["x"];
  assert.equal(empty.hasData, false);
  assert.equal(empty.kpis.acceptanceRate.value, null);
});

test("buildSummary: page KPIs and best post", () => {
  const cd = emptyClient([]);
  cd.page.daily = { "2026-09-01": { impressionsTotal: 10, impressionsOrganic: 10, uniqueImpressions: 5, clicks: 1, reactions: 0, comments: 0, reposts: 0, engagementRate: 0.1 } };
  cd.page.posts = { a: { link: "a", title: "A", type: "Organic", postedBy: "", createdAt: null, audience: "", impressions: 5, views: null, clicks: null, ctr: null, likes: null, comments: null, reposts: null, follows: null, engagementRate: null, contentType: "" }, b: { link: "b", title: "B", type: "Organic", postedBy: "", createdAt: null, audience: "", impressions: 50, views: null, clicks: null, ctr: null, likes: null, comments: null, reposts: null, follows: null, engagementRate: null, contentType: "" } };
  const p = buildSummary(cd, "all").page;
  assert.equal(p.kpis.impressions.value, 10);
  assert.equal(p.best?.link, "b");
  assert.equal(p.hasData, true);
});
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — `src/linkedin/summary.ts` following the interface block and rules above (sum helpers over date-keyed records inside `[from,to]`; `windowFor` uses `addDays`/`daysBetween`; all sorting/limits as stated; `reconstructFollowers` walks the date range once per date computing from the nearest snapshot). Export the types listed. `buildSummary` builds `profile[id]` for every person in `cd.people` (missing `cd.persons[id]` → `emptyPerson()`) and `page`. `hasAnyData` true if any person/page has data.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Commit** "Add LinkedIn summary builder".

---

### Task 9: API routes

**Files:** Create `src/routes/linkedin.ts`; Modify `src/server.ts`; Test `test/linkedinRoutes.test.ts` (pure helpers only)

**Interfaces:**
- Routes (all JSON; `clientId` query param — the UI passes the **active client's id** it already knows; the route falls back to `getActiveClient()` when absent):
  - `POST /api/linkedin/import/preview?fileName=…&clientId=…` body raw bytes (`express.raw`, 20 MB). Response `{ ok:true, previewId, kind, fileName, person: {id,name}|null, needsPerson: boolean, people: Person[], counts:{added,updated,unchanged}, batches?: WeekBatch[], warnings: string[] }` or `{ ok:false, error, expected: string[] }` (HTTP 400) for unrecognized/corrupt files.
  - `POST /api/linkedin/import/commit` body `{ previewId, personId?, weekDates? }` → `{ ok:true, counts, summary }`; unknown/expired `previewId` → 410; the commit uses the **clientId stored with the preview** (a preview can never commit to another client).
  - `GET /api/linkedin/summary?clientId=&range=` → `{ ok:true, ...LinkedinSummary }`.
  - `GET /api/linkedin/people?clientId=`, `POST /api/linkedin/people` body `{ clientId, name, aliases? }`, `DELETE /api/linkedin/people/:id?clientId=` (also drops that person's data after `confirm=1`).
- Pure helpers exported for tests: `createPreviewCache(ttlMs = 600_000)` → `{ put(entry): id; take(id): Entry | undefined; }` (expires entries, `take` does not remove until commit succeeds → provide `delete(id)`), and `defaultPerson(people, parsed, hint)`.
- The dry-run diff for `counts` is computed by `applyUpload` on a `structuredClone` of the client's data with placeholder week dates (`weekStart ?? suggested ?? "1970-01-01"`).

- [ ] **Step 1: Failing test** — `test/linkedinRoutes.test.ts`

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPreviewCache } from "../src/routes/linkedin.js";

test("preview cache: entries expire and are single-client", () => {
  let now = 1000;
  const cache = createPreviewCache(500, () => now);
  const id = cache.put({ clientId: "c1", value: 1 });
  assert.equal(cache.take(id)?.clientId, "c1");
  now += 501;
  assert.equal(cache.take(id), undefined);
  assert.equal(cache.take("nope"), undefined);
});
```
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `src/routes/linkedin.ts`:

```ts
import express, { Router } from "express";
import { randomUUID } from "node:crypto";
import { getActiveClient, getClient } from "../clients/clientStore.js";
import { EXPECTED_KINDS, parseUpload, UnrecognizedFileError } from "../linkedin/detect.js";
import { matchPerson } from "../linkedin/people.js";
import { applyUpload, getClientData, loadStore, saveStore } from "../linkedin/store.js";
import { buildSummary, type Range } from "../linkedin/summary.js";
import type { ParsedUpload } from "../linkedin/types.js";

export const linkedinRouter = Router();

export function createPreviewCache(ttlMs = 600_000, clock: () => number = Date.now) {
  const m = new Map<string, { at: number; clientId: string; [k: string]: unknown }>();
  return {
    put(entry: { clientId: string; [k: string]: unknown }): string {
      const id = randomUUID();
      m.set(id, { ...entry, at: clock() });
      return id;
    },
    take(id: string) {
      const e = m.get(id);
      if (!e) return undefined;
      if (clock() - e.at > ttlMs) {
        m.delete(id);
        return undefined;
      }
      return e;
    },
    delete(id: string) { m.delete(id); },
  };
}
const previews = createPreviewCache();

async function resolveClient(clientId: unknown) {
  const c = typeof clientId === "string" && clientId ? await getClient(clientId) : await getActiveClient();
  if (!c) throw new Error("Client not found");
  return c;
}
const asRange = (v: unknown): Range => (v === "7d" || v === "90d" || v === "all" ? v : "28d");
const fail = (res: express.Response, err: unknown, status = 500) =>
  res.status(status).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });

linkedinRouter.post("/api/linkedin/import/preview", express.raw({ type: "application/octet-stream", limit: "20mb" }), async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    const fileName = typeof req.query.fileName === "string" ? req.query.fileName : "upload";
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ ok: false, error: "The file was empty.", expected: EXPECTED_KINDS.map((k) => k.label) });
    let parsed: ParsedUpload;
    try {
      parsed = parseUpload(req.body, fileName);
    } catch (err) {
      if (err instanceof UnrecognizedFileError) return res.status(400).json({ ok: false, error: err.message, expected: EXPECTED_KINDS.map((k) => k.label) });
      throw err;
    }
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const hint = parsed.kind === "profile" ? parsed.nameHint : null;
    let person = parsed.kind === "profile" ? matchPerson(cd.people, hint) : null;
    if (!person && parsed.kind !== "page" && cd.people.length === 1) person = cd.people[0];
    const needsPerson = parsed.kind !== "page" && !person;
    const dry = structuredClone(cd);
    let counts = { added: 0, updated: 0, unchanged: 0 };
    if (!needsPerson) {
      const placeholder: Record<string, string> = {};
      if (parsed.kind === "weekly") parsed.batches.forEach((b) => (placeholder[b.label] = b.weekStart ?? b.suggested ?? "1970-01-01"));
      counts = applyUpload(dry, parsed, { personId: person?.id, weekDates: placeholder, fileName });
    }
    const previewId = previews.put({ clientId: client.id, parsed, fileName });
    res.json({
      ok: true, previewId, kind: parsed.kind, fileName, person: person ? { id: person.id, name: person.name } : null, needsPerson,
      people: cd.people, counts, batches: parsed.kind === "weekly" ? parsed.batches.map((b) => ({ ...b, accepters: undefined, acceptersCount: b.accepters.length })) : undefined,
      warnings: parsed.kind === "weekly" ? parsed.warnings : [],
    });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.post("/api/linkedin/import/commit", async (req, res) => {
  try {
    const { previewId, personId, weekDates } = req.body ?? {};
    const entry = typeof previewId === "string" ? previews.take(previewId) : undefined;
    if (!entry) return res.status(410).json({ ok: false, error: "This preview expired — drop the file again." });
    const client = await getClient(entry.clientId);
    if (!client) return fail(res, new Error("Client not found"), 404);
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const counts = applyUpload(cd, entry.parsed as ParsedUpload, { personId: typeof personId === "string" ? personId : undefined, weekDates: weekDates && typeof weekDates === "object" ? weekDates : undefined, fileName: String(entry.fileName) });
    await saveStore(store);
    previews.delete(previewId);
    res.json({ ok: true, counts, summary: buildSummary(cd, "28d") });
  } catch (err) {
    fail(res, err, 400);
  }
});

linkedinRouter.get("/api/linkedin/summary", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    const store = await loadStore();
    res.json({ ok: true, clientId: client.id, ...buildSummary(getClientData(store, client.id, client.name), asRange(req.query.range)) });
  } catch (err) {
    fail(res, err);
  }
});

linkedinRouter.get("/api/linkedin/people", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    res.json({ ok: true, people: getClientData(await loadStore(), client.id, client.name).people });
  } catch (err) { fail(res, err); }
});

linkedinRouter.post("/api/linkedin/people", async (req, res) => {
  try {
    const client = await resolveClient(req.body?.clientId);
    const name = String(req.body?.name ?? "").trim();
    if (!name) return fail(res, new Error("A name is required."), 400);
    const aliases = Array.isArray(req.body?.aliases) ? req.body.aliases.map(String).filter(Boolean) : [];
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (cd.people.some((p) => p.id === id)) return fail(res, new Error("Someone with that name already exists."), 409);
    cd.people.push({ id, name, aliases: [name, ...aliases] });
    await saveStore(store);
    res.json({ ok: true, people: cd.people });
  } catch (err) { fail(res, err); }
});

linkedinRouter.delete("/api/linkedin/people/:id", async (req, res) => {
  try {
    const client = await resolveClient(req.query.clientId);
    if (req.query.confirm !== "1") return fail(res, new Error("Pass confirm=1 to delete a person and all of their imported data."), 400);
    const store = await loadStore();
    const cd = getClientData(store, client.id, client.name);
    cd.people = cd.people.filter((p) => p.id !== req.params.id);
    delete cd.persons[req.params.id];
    await saveStore(store);
    res.json({ ok: true, people: cd.people });
  } catch (err) { fail(res, err); }
});
```
Register in `src/server.ts` **before** `app.use(express.json())`? No — `express.json()` ignores `application/octet-stream`, so ordering is fine: `import { linkedinRouter } from "./routes/linkedin.js"; app.use(linkedinRouter);` after the other routers.
- [ ] **Step 4: Run** `npm test && npm run typecheck` → PASS. **Step 5: Live API check** (dev server via `preview_start`): with the real Waalaxy CSV, `fetch("/api/linkedin/import/preview?fileName=invitations%20(2).csv", { method:"POST", headers:{"Content-Type":"application/octet-stream"}, body: <bytes> })` → `kind:"waalaxy"`, `needsPerson:true` for Thrive; then commit with `personId` and confirm `GET /api/linkedin/summary` shows the outreach. (Test data goes into the user's real store — use a scratch client or delete the imported person data afterwards via the people DELETE.) **Step 6: Commit** "Add LinkedIn import/summary/people routes".

---

### Task 10: Frontend shell, shared charts, Profile tab

**Files:** Create `public/linkedin.js`, `public/linkedin.css`; Modify `public/index.html` (sidebar item + `#view-linkedin` + stylesheet/script tags), `public/dashboard.js` (`switchView`).

**Interfaces:**
- Consumes: `GET /api/linkedin/summary`, `window.escapeHtml`-style helpers defined locally, active client via `GET /api/clients` (`isActive`).
- Produces: `window.initLinkedinPage()`; shared chart helpers on `window.lkCharts`: `line(el, { series:[{key,label,color,area?}], data:[{date,…}], height })` (hover guide + tooltip), `bars(el, { data, stacks:[{key,label,color}], line?:{key,label,color,format} })`, `hbars(el, rows:[{label,value,display}])`, `sparkline(values)` returning an SVG string; all take container width at render and re-render on resize.

**Design spec for this task (verified visually):**
1. **Shell:** sidebar button "LinkedIn" (in-app icon), view root `#linkedin-root` with header (client avatar + name, subtitle "LinkedIn tracker · imports & history"), range pills 7d/28d/90d/All (`dash-toggle-btn` scoped inside `#view-linkedin`; remember the earlier collision lesson — scope any selector that touches `.dash-toggle-btn`), **Import** button (opens the drawer from Task 12), last-import chip ("Last import: Sep 30 · 3 files" from `imports[0]`), and a two-tab bar **Profile | Page** (`aria-selected`, keyboard-arrow support).
2. **Stale guard:** `seq` counter; on each load capture `clientId` from `/api/clients` `isActive`; ignore responses when the seq or the active client changed; reload on view entry.
3. **Profile tab:** person chips (initials avatar + name, active chip highlighted; hidden when a client has one person but still shows the name); per-person layout:
   - KPI row (7 cards, `auto-fit minmax(190px,1fr)`): Followers (with sparkline of `followerSeries.total`), Impressions (sparkline), Members reached, Engagements, Invitations sent, Accepted, Acceptance rate; each shows value, a delta badge vs `prior` (▲/▼ %, points for rates; "—" when `prior` null or 0), and a tiny caption. Cards whose value is `null` show "—" and a caption "Import <file type> to fill this".
   - "Audience growth" card: `lkCharts.bars` of daily new followers + `line` of reconstructed total (only where non-null; gaps drawn as breaks).
   - "Reach & engagement" card: `lkCharts.line` impressions (area) + engagements.
   - "Outreach" card: `mode==="daily"` → stacked-ish bars sent vs accepted per day; `mode==="weekly"` → bars sent with accepted overlay and an acceptance-% line; below: **batch table** (sortable: week, sent, accepted, rate with inline bar; row expand → accepters list `name · title · profile link`), and **"Who accepts"** `hbars` of `topTitles`.
   - "Top posts" card: segmented toggle (Engagements | Impressions), ranked list with bar, publish date, link icon (opens `url` in a new tab with `rel="noopener"`).
   - "Audience" card: category tabs (Company, Location, Job title, …) → `hbars` of top rows with % labels; note "< 1% shown as 0.5%".
   - Empty states: whole-person empty state (illustration-free, big icon, "No data for Tony yet" + button "Import files") and per-card empty texts naming the needed file (e.g. Outreach: "Drop Tony's Waalaxy invitations CSV (Date, Accepted, Sent)").
4. All text from data goes through `esc()`; links validated to start with `http`.
5. Keyboard/a11y basics: tabs and chips are buttons, charts have `role="img"` + `aria-label`, focus rings visible.

- [ ] **Step 1:** Wire the view (sidebar button after Analytics; `#view-linkedin` container; `<link>`/`<script>` tags; `switchView` additions `viewLinkedin`, `initLinkedinPage`) exactly like the Analytics view was wired.
- [ ] **Step 2:** Implement `lkCharts` (line/bars/hbars/sparkline) in `public/linkedin.js` with hover tooltips, `width = el.clientWidth`, resize re-render (debounced).
- [ ] **Step 3:** Implement shell, data loading, Profile tab rendering and styles per the spec above.
- [ ] **Step 4: Verify with fixture data** — before the import drawer exists, seed a scratch client through the real API (Task 9 preview/commit with the user's real Waalaxy/profile/weekly files for whichever client is active, or synthetic files generated by a small script in the scratchpad). Check in the browser preview: every card renders, chart hover tooltips, batch table sorting + expand, top-posts toggle, demographics tabs, range pills change KPIs/deltas, empty states (fresh client), no console errors, mobile width stacks without horizontal overflow. Screenshot for the user.
- [ ] **Step 5: Commit** "Add LinkedIn view shell, chart helpers and Profile tab".

---

### Task 11: Page tab

**Files:** Modify `public/linkedin.js`, `public/linkedin.css`

**Design spec:**
- KPI row from `summary.page.kpis`: Impressions, Unique impressions, Clicks, Reactions, Comments, Reposts, Engagement rate (fraction → %, rate delta in points), with deltas and sparklines from `series`.
- Chart card: `lkCharts.line` with a **metric toggle** (Impressions | Unique | Clicks | Reactions | Comments | Reposts) — switching re-renders without refetching.
- "Best post" highlight card (from `page.best`): title excerpt, impressions, CTR, engagement rate, link.
- Posts table: columns Post (title excerpt + type chip + created date), Impressions, Views, Clicks, CTR, Likes, Comments, Reposts, Follows, Eng. rate; sortable on every numeric column, text filter (title), inline bar on impressions, row link opens the post; `null` → "—"; "Posted by" shown as a chip when more than one author appears.
- Empty state: "Drop the page's content export (.xls with Metrics + All posts sheets)".
- [ ] **Step 1:** Implement per the spec. **Step 2: Verify** in the browser with the real Thrive/Troncoso page exports imported (Task 9 API): KPIs match the file totals (sum of `Impressions (total)` etc.), toggle works, sorting/filter work, no console errors, screenshot. **Step 3: Commit** "Add LinkedIn Page tab".

---

### Task 12: Import drawer (drag & drop + "What this tool expects")

**Files:** Modify `public/linkedin.js`, `public/linkedin.css`

**Design spec:**
- **Drawer** slides in from the right (overlay, Esc closes, focus trap basics). Top: large drop zone (dashed, animates on drag-over, click opens a hidden `<input type="file" multiple accept=".csv,.xls,.xlsx">`). Accepts many files at once.
- For each dropped file: read `ArrayBuffer`, `POST /api/linkedin/import/preview?fileName=…&clientId=…` (`Content-Type: application/octet-stream`), render a **file card**: detected-type badge (Waalaxy / Profile analytics / Page export / Weekly tracker), file name, status (spinner → ready / error), person selector (`<select>` shown when `needsPerson`, pre-selected when matched, with a matched-by note), counts ("+27 new · 3 updated · 0 unchanged"), warnings, remove (✕). Errors show the server message plus the four accepted types.
- **Weekly tracker cards** additionally show a compact **week-review table**: only flagged weeks (or all, behind a "Show all weeks" toggle) with columns Label, Resolved date (editable `<input type="date">`, pre-filled with `weekStart`), Flags (chips: "unreadable", "out of order", "not a Sunday/Monday"), Sent, Accepted; a banner "N weeks need a date check". Import is disabled until every batch has a valid date.
- **Import all** button (disabled while any card is loading/invalid) commits sequentially with `POST /api/linkedin/import/commit {previewId, personId, weekDates}`; per-card success state with the final counts; then refresh the summary behind the drawer and show a toast; expired previews (410) show "Drop the file again".
- **"What this tool expects" panel** (always visible under the drop zone, collapsible cards): for each of the 4 file types — name, what it is, where it comes from (Waalaxy → statistics export of invitations; LinkedIn profile → analytics export; LinkedIn page → analytics content export; Google Sheet → File ▸ Download ▸ Microsoft Excel .xlsx so the week names survive), what it fills in the tool, and a mini example table of its columns (real headers). Tips box: upload as often as you like; overlapping ranges are fine; newer numbers replace older ones; LinkedIn data can lag ~2 days; Waalaxy files don't contain a name so you pick the person.
- **People manager** (small section in the drawer): list of people with alias chips, "Add person" (name + optional aliases), delete with confirm — uses the people endpoints; refreshes chips.
- **Import history:** last 20 imports (`imports`): file, type badge, person, time, +added/~updated counts.
- [ ] **Step 1:** Implement per the spec (file cards, dropzone, week-review, expected panel, people manager, history). **Step 2: Verify** with the user's real files in the browser preview: drop all 11 downloads at once → every file is detected correctly; the two Waalaxy CSVs ask for a person; the profile exports auto-match John/Tony/Mike; the weekly sheet shows the flagged weeks (Table1, April 26, July 8, …) with suggested dates; import all → summary fills; re-drop everything → all "unchanged"; drop a random PDF/xlsx → helpful error; check console; screenshots. **Step 3: Commit** "Add LinkedIn import drawer".

---

## Self-Review (against the spec)

- **Spec coverage:** four file types + detection (T2–T6), week-label resolution with review (T5, T12), history/merge/dedupe (T7), follower reconstruction and KPIs/prior periods (T8), API with two-step import and client-bound previews (T9), Profile tab (T10), Page tab (T11), import drawer + expected panel + people manager + history (T12), summary function reusable by the report generator (T8/T9). Out of scope items untouched.
- **Placeholders:** Tasks 8, 10–12 give exact contracts/behaviors rather than every line (summary math is fully specified by rules + tests; UI is design-specified and verified visually in the browser).
- **Type consistency:** `ParsedUpload`, `WeekBatch`, `PersonData`, `PageData`, `ClientLinkedin`, `LinkedinSummary` defined in T2/T8 and used unchanged in T6/T7/T9/T10–12; `applyUpload` signature (T7) matches the route (T9); `readTableDefs`/`parseWeeklyTables` (T5/T6) consistent.
- **Review Focus coverage:** idempotent re-upload (T7 test, T12 check); unrecognized files (T6 test, T12 check); person ambiguity (T6 people tests, T9 `needsPerson`); flagged weeks (T5 tests, T12 UI); zero-send null rates (T8 test); follower gaps (T8 test); client switch/stale (T9 previews bound to client, T10 seq guard); escaping/size (T9 20 MB cap, T10/T12 `esc()`).
