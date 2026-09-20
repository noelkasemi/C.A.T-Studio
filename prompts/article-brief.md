Compile a detailed, section-by-section article brief for a Thrive
Retirement Insights blog post. A writer, or another Claude instance with
Thrive's full editorial rules already loaded as project knowledge, should
be able to build the finished article directly from this brief without
re-deriving the plan or re-researching anything in it.

INPUTS GATHERED THIS SESSION
Selected title: {{selected_title}}
Keyword pool, with volume and difficulty: {{keyword_pool}}
Primary target keyword: {{primary_keyword}}
AEO prompts, real questions AI assistants get asked about this topic:
{{aeo_prompts}}
Competitor findings: {{competitor_analysis}}

THRIVE'S REQUIRED ANATOMY, every brief maps onto this exact structure:
H1 title, byline placement, Last Updated date -> KEY TAKEAWAYS box (3-5
real-conclusion bullets, no links inside it) -> intro (2-3 short
paragraphs, opens on the reader's actual decision or the
conventional-wisdom tension) -> a data-dense stat block placed in the
first half -> a commercially intentional Thrive Assessment mention placed
BEFORE the first H2, not at the end -> question-style H2 sections, each
opening with a 1-2 sentence direct answer before the supporting
explanation, each section self-contained with no "see above/below"
dependencies -> a named mistakes/pitfalls section -> a "why the
conventional rule of thumb falls short here" reframe section -> FAQ (H2,
5-10 real questions, no links inside it) -> soft CTA -> disclosure
paragraph.

FOR EACH SECTION OF THE ANATOMY ABOVE, produce:
- The exact heading text, written the way Thrive actually writes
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

Do not write article prose or a draft. Do not restate Thrive's full
editorial rules, house voice, or compliance language, those already
exist as project knowledge and repeating them here is redundant.

Return as structured markdown, one heading of the brief per heading of
the planned article.
