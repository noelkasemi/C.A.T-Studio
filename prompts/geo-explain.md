An AI assistant (Claude, using live web search) was asked the prompt below.
These are the pages it cited or surfaced. Explain, from the pages themselves,
why each one earned its place. Use WebFetch to read every page listed under
PAGES TO READ before judging it. Judge only what you actually read; never
guess, and never claim a page lacks something you did not check.

PROMPT THE ASSISTANT WAS ASKED
{{prompt}}

PAGES TO READ (fetch each one; pages marked CLIENT'S OWN belong to the client)
{{pages}}

THE CLIENT (the citations above were chosen with no knowledge of them)
{{client_name}} ({{client_domain}})
{{client_guidelines}}
Result for the client's site: {{own_status}}

For each page, identify the concrete traits that make it easy for an AI to
cite: a direct answer in the first sentence under a heading that matches the
question, exact figures with a named source, tables or step lists, clear
definitions, named entities, recency (date shown), authority (government,
regulator, university, established brand, named credentialed author), tight
focus on one question, and anything else you actually saw. Name only what is
really on the page.

Then compare:
- If a CLIENT'S OWN page is listed, you have read it. Say what it already does
  well, and what the winning pages do that it does not, using specifics from
  both pages. Never say the client has no page on this topic when an own page
  is listed above.
- If no own page is listed, say what a new page from the client would need.

Write the recommendations in plain, specific terms (what to add, restructure,
or rewrite, and where on the page), not generic SEO advice. Respect the
client's compliance and voice rules from its guidelines.

Return JSON only:
{
  "summary": "2-3 sentences: what the winning pages have in common",
  "sources": [{"url": "...", "traits": ["short trait", "..."], "note": "one sentence on why this page earned its place (for the client's own page: what it does well and its biggest gap)"}],
  "gaps": ["specific, actionable change, ordered by impact", "..."]
}
Traits are 2-4 words each, max 5 per page. If a page could not be fetched, give it
no traits and say so in its note.
