Compile a detailed, section-by-section article brief for a {{client_name}}
blog post. A writer, or another Claude instance with this client's full
editorial rules already loaded as project knowledge, should be able to
build the finished article directly from this brief without re-deriving
the plan or re-researching anything in it.

INPUTS GATHERED THIS SESSION
Selected title: {{selected_title}}
Keyword pool, with volume and difficulty: {{keyword_pool}}
Primary target keyword: {{primary_keyword}}
AEO prompts, real questions AI assistants get asked about this topic:
{{aeo_prompts}}
Competitor findings: {{competitor_analysis}}

THIS CLIENT'S REQUIRED ARTICLE ANATOMY (already supplied as this client's
editorial guidelines/project knowledge — follow that required structure
exactly; do not invent a generic structure if it isn't given to you).

FOR EACH SECTION OF THAT ANATOMY, produce:
- The exact heading text, written the way {{client_name}} actually writes
  headings, not a placeholder
- A methodology note specific to that section: what it must accomplish,
  what facts or figures it needs, whether it needs a worked example with
  named hypothetical retirees, whether a comparison table fits here, not
  a generic instruction repeated across sections
- The 1-3 keywords from the pool that belong specifically in this
  section, and why, search intent match, or it's the section carrying
  the primary target
- Which gathered AEO prompt this section should directly answer, if any,
  quoted so the connection is explicit
- Where a pull-quote or named-source citation would strengthen the
  section, flagged as a placeholder for the writer to fill or verify, per
  standard practice, never inventing an attribution

CLOSE WITH
- Competitive note: what the real competition looks like from the SERP
  data, and specifically where this article can win on intent match or
  specificity rather than authority
- Any keyword or AEO prompt gathered but not assigned to a section,
  flagged as unused rather than silently dropped

Do not write article prose or a draft. Do not restate this client's full
editorial rules, house voice, or compliance language, those already
exist as project knowledge and repeating them here is redundant.

Return as structured markdown, one heading of the brief per heading of
the planned article.
