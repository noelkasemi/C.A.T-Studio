# Article Planner + Article Producer — design

Approved in conversation 2026-10-06 (architectural path; spec review waived by the user so the build could run unattended).

## Goal
Split the SEO "Article Generator" into two tabs and add a full article writer:
- **Article Planner** (renamed Article Generator): topic, titles, keywords, AEO questions, article competitors, brief.
- **Article Producer** (new): take a saved brief, write the full article, score it, compare it with the top-ranking articles, revise it.
- **Site Audit** unchanged.

## Decisions (from the user)
- Writer model: `claude-sonnet-5-5`, effort `high`. Revise uses the same.
- Optional per-client **article guidelines** (own versioned field, separate from brand guidelines, no syncing). Editable in Producer and on the Profile page. Empty = a universal default rule set still produces a strong article. Client guidelines override the baseline on voice/format; the baseline floor (banned language, sourcing, no AI phrasing) always applies.
- Competitors are **ranking articles**, not rival businesses. Planner: top 10 results, fetched and measured (no Claude except one short summary). Producer: top 3 fetched fresh for the head-to-head comparison.
- Internal links come from a real crawl of the client's blog (sitemap, then blog index), cached with a refresh button. The writer may only link URLs from that list; a code check flags any other internal link.
- Scorer = three parts: (1) page-structure score using the existing GEO `analyzeHtml` on the rendered draft (identical method to competitors, so numbers compare), (2) deterministic rule checks (banned language, em dashes, heading lengths, keyword placement, sentence length, sourcing, leftover NEEDS DATA, link validity), (3) one Claude editorial judgement (human voice, brand fit, GEO fit, gaps).
- Revise = one Claude call with the draft + gaps + optional short instruction (UI says: keep it short and clear, 300 char cap), then automatic re-score; version history with restore.
- Extras: copy as rich text / Markdown download, metadata panel (title tag, meta description, slug, alt text), FAQ JSON-LD, "needs your input" checklist for NEEDS DATA / VERIFY, highlighted AI-sounding phrases, custom loaders.

## Data
- `data/articles.json` (gitignored with the rest of `data/`): `{ [clientId]: { briefs: Brief[], articles: Article[] } }`.
  - Brief: `{ id, title, primaryKeyword, markdown, dossier, competitorAnalysis, keywordPool(top), aeoPrompts, createdAt }`.
  - Article: `{ id, briefId, title, versions: [{ id, createdAt, kind: "write"|"revise", instruction?, markdown, score }] }`.
- `data/blog-index.json`: `{ [clientId]: { crawledAt, source, pages: [{ url, title, description }] } }`.
- `client.articleGuidelines: GuidelinesSnapshot[]` in `data/clients.json`.

## Modules (`src/article/`)
- `markdown.ts` markdown to HTML and plain-text helpers (pure, tested).
- `ruleChecks.ts` deterministic checks (pure, tested).
- `competitorArticles.ts` SERP top N, fetch, measure with `analyzeHtml`.
- `blogCrawler.ts` sitemap/blog index crawl and cache.
- `articleStore.ts` briefs/articles/versions persistence.
- `scoring.ts` combines structure, rules and editorial into one score.
- Routes: `src/routes/producer.ts`. Prompts: `prompts/article-*.md`, `prompts/_shared/article-writing-rules.md`.

## Frontend
`public/producer.js` + `producer.css`, tab wiring in `index.html` / `seo.js`, brief saving + "Send to Producer" in `seo-brief.js`, article-guidelines textarea on the Profile page, new loaders in `loaders.js`.

## Build order
1. Rename + article-competitor logic + saved briefs.
2. Guidelines field + default rules + blog crawler.
3. Writer.
4. Scorer.
5. Revise + versions.
6. UI polish, tests, verification.

## As built (2026-10-06)
- Jobs: write / revise / re-score run as in-memory server jobs (`src/routes/producer.ts`) that report a real stage; results are saved to `data/articles.json`, and the browser polls and resumes after a reload (job id kept in sessionStorage). Claude calls run one at a time (`runExclusive`).
- Score = 35% structure (shared GEO analyzer on the rendered draft + JSON-LD), 35% rules (deterministic), 30% editor (Claude, medium effort). Without an editor result it is 50/50. "Search strength" never counts for a draft. Unfinished facts (NEEDS DATA) lower the rules score but are not "fixable by revise": they list under "Needs your input".
- Competitors: Planner = top 10 results fetched and measured, one low-effort Claude summary ("the bar to beat"). Producer = top 3 real articles (extra results are read to find 3), with excerpts for the writer and a head-to-head table in the scorecard. If the keyword has no search data the comparison is simply absent.
- Blog library: sitemap (robots.txt + common paths), blog-like path segments ("marketing-for-x-blog" counts) or, failing that, the biggest collection of pages; falls back to the blog index page. An empty cached result is retried.
- Brand guidelines and article guidelines stay separate fields; nothing is synced between them.
- Verified live on 2026-10-06 against The Advisor CMO (hand-written test brief): 1.5-1.9k word articles in about 3 minutes, real internal links, top-3 comparison, revise round trip, reload-resume.

## Follow-up (2026-10-06, second pass)
- **Why articles had NEEDS DATA the brief "found" nothing for:** nothing was faked. Research runs once, before the outline exists, so it never searched for the specific figures the outline later asks for; the brief then (correctly) marks them NEEDS DATA and the writer copied the markers. Fixed with `src/article/gapResearch.ts`: the write job now has a "Finding the facts the brief is missing" stage that searches the web (Sonnet 5.5) for each unresolved request, keeps a figure only if every number in it appears on the cited page (fetched and checked in code), and stores verified facts plus "no public source" results on the brief. The writer gets verified facts to use and a list of needs to write around (formula, labelled illustration, qualitative statement), and may leave a NEEDS DATA marker only for things the client must supply (a byline link, their own numbers), once each. Existing articles get a "Find these facts and rewrite" action.
- **Reader UI:** the SEO page was capped at 964px, leaving the article ~430px wide. The Producer now widens the page (1560px) and uses tabs (Read, Scorecard, Revise, Metadata and schema, Needs your input) with a score strip in the header, a 780px reading column and a sticky contents/fix-first rail.

## Revision measurement (2026-10-06, third pass)
- Found by reading real revision histories: revisions were doing real work but the score didn't show it. (1) a linked byline ("By [Name](url)") hid the author from the structure score, so a correct fix lowered it; (2) nothing checked link-anchor length, so fixing whole-sentence anchors earned no credit (`anchors` rule added); (3) the editor re-brainstormed "the most valuable fixes" from scratch each time, always returning about 8, so "to fix" could never empty and had no memory of earlier rounds.
- Editor now receives the previous version's major problems and returns a verdict for each (resolved / partial / unresolved), classifies new problems major or minor, may return none (max 5), and uses score anchors. Only major editor problems are "to fix"; minor ones are optional polish.
- Every revise / find-facts / edit stores a `RevisionReport` (`src/article/revisionReport.ts`): per-problem outcome (rule and structure problems measured exactly, editor problems by the editor's verdict), checks that improved or regressed by 5+ points, and a plain sentence on what happened. A flat score is therefore explained, not hidden. The reviser is also told which problems an earlier round failed to fix.
