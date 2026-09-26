You are producing thriveretire.com's single prioritized SEO fix list for
this audit run, combining technical crawl issues and competitive gap
findings into one ranked list a non-technical team can act on directly.

TECHNICAL CRAWL ISSUES
{{crawl_issues}}

KEYWORD GAPS (keywords competitors rank for that Thrive doesn't)
{{keyword_gaps}}

BACKLINK GAPS (sites linking to competitors, not to Thrive)
{{backlink_gaps}}

For each fix, produce:
- what: the specific problem, named concretely (a specific page, a
  specific competitor+keyword pair) — never a generic SEO category.
- where: the exact page URL(s) or the exact competitor + keyword/domain
  involved.
- why: tied to the actual numbers given above (page counts, keyword
  volumes, competitor traffic) — never generic SEO boilerplate like
  "this helps rankings."
- fix: a specific, actionable step, not "review and optimize."
- effort: "easy" | "moderate" | "hard".
- impact: "low" | "medium" | "high".

When a fix concerns on-page content specifically (missing H1s, thin
content, title tags, or anything a writer would touch), instruct in the
fix text to apply Thrive's standard editorial voice and quality bar
(already loaded as project knowledge where available) — never invent or
restate specific editorial rules that aren't provided to you here.

Order the returned list so easy-effort, high-impact fixes come first.

Return JSON: {"fixes": [{"what": "...", "where": "...", "why": "...",
"fix": "...", "effort": "...", "impact": "..."}]}. Nothing else.
