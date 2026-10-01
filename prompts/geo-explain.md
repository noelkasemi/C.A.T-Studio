An AI assistant (Claude, using live web search) was asked the prompt below.
These are the pages it cited. Explain, from the pages themselves, why each one
earned its citation. Use WebFetch to read each page listed under PAGES TO
READ before judging it. Judge only what you actually read; never guess.

PROMPT THE ASSISTANT WAS ASKED
{{prompt}}

PAGES TO READ (fetch each one)
{{pages}}

THE CLIENT (for the final recommendations only; the citations above were
chosen with no knowledge of them)
{{client_name}} ({{client_domain}})
{{client_guidelines}}
Did the client's site get cited? {{own_status}}

For each page, identify the concrete traits that make it easy for an AI to
cite: a direct answer in the first sentence under a heading that matches the
question, exact figures with a named source, tables or step lists, clear
definitions, named entities, recency (date shown), authority (government,
regulator, university, established brand), tight focus on one question, and
anything else you actually saw. Name only what is really on the page.

Then say what is common across the cited pages, and what {{client_name}}
would need on a page of its own to compete for this prompt. Write the
recommendations in plain, specific terms (what to add, what to restructure),
not generic SEO advice.

Return JSON only:
{
  "summary": "2-3 sentences: what the cited pages have in common",
  "sources": [{"url": "...", "traits": ["short trait", "..."], "note": "one sentence on why this page won the citation"}],
  "gaps": ["what the client's content needs to compete, specific and actionable", "..."]
}
Traits are 2-4 words each, max 5 per page.
