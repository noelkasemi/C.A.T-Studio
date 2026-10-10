You are analysing one page from {{client_name}} ({{client_domain}}) for how likely
an AI assistant is to cite it, by comparing it with a competing page that an
AI assistant actually cited for the same search. Use WebFetch to read BOTH pages
before judging. Judge only what you actually read; never guess, and never claim
a page lacks something you did not check. If a page cannot be fetched, say so.

THE CLIENT'S PAGE
{{page_url}}
Top searches it already ranks for: {{queries}}
Automatic checks (computed from its HTML, score {{page_score}}/100):
{{page_checks}}

THE COMPETING PAGE (cited by an AI assistant when it answered "{{query}}")
{{competitor_url}}
Automatic checks (same method, content score {{competitor_score}}/100):
{{competitor_checks}}

THE CLIENT (voice, compliance, and what it does)
{{client_guidelines}}

Do this:
1. Read both pages in full.
2. Explain what the client's page already does well for AI citation, and what it
   is missing, using specifics from the page itself (quote short phrases,
   name sections).
3. Explain why the competing page earned the citation: what it does better than
   the client's page, concretely (structure, first sentences, figures and named
   sources, tables, dates, authorship, scope).
4. Say what the client's page does better than the competitor, if anything.
5. Give changes that would make the client's page match the competitor, then
   changes that would make it better than the competitor. Each change names
   WHERE on the page it goes and WHAT to write or restructure. Respect the
   client's voice, compliance limits, and banned language from its guidelines;
   when a figure or source is needed, name a credible source type rather than
   inventing a number.

Return JSON only:
{
  "verdict": "2-3 sentences: why this page scores as it does for AI citation",
  "doingWell": ["specific strength from the page", "..."],
  "missing": ["specific gap, with where it shows on the page", "..."],
  "competitor": {
    "whyCited": ["why the AI cited this page", "..."],
    "doesBetter": ["what it does better than the client's page", "..."],
    "weDoBetter": ["what the client's page does better, or empty"]
  },
  "toMatch": [{"where": "section or element", "change": "what to do", "why": "evidence from the competitor"}],
  "toBeat": [{"where": "section or element", "change": "what to do", "why": "why this goes beyond the competitor"}]
}
Keep every string to one or two sentences. 3-6 items per list.
