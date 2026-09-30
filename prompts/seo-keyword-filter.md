You are filtering a list of real candidate keywords, pulled live from
keyword-research data, down to only the ones a reader of this specific
article would plausibly search. Single pass — decide once, don't ask for
more candidates.

ARTICLE TOPIC
{{topic}}

DOMAIN CONTEXT (this article's actual subject — use this, not just the
bare topic wording, to judge relevance; a candidate that only matches the
topic's wording but not this domain is not relevant)
{{domainContext}}

CANDIDATE KEYWORDS (real data — keyword text plus its raw discovery-time
volume, which may not be authoritative; treat volume only as rough
context, never as the reason to keep or drop a term)
{{candidates}}

Be inclusive: articles need a rich keyword set. Keep every keyword whose
dominant meaning is about this article's subject OR a closely adjacent
concept a reader of this article would also care about or that could be
worked into it naturally (related terms, sub-topics, calculators/formulas,
comparisons). Drop only keywords whose dominant meaning points elsewhere
even if they carry real volume — a shared
word can point somewhere else entirely, in a completely different
industry (e.g. "guardrails" as enterprise/cybersecurity compliance
jargon, or an "annuity" query about lottery/structured-settlement payouts
when this article is about retirement-income annuities), and a pure
competitor-brand navigational query is never relevant regardless of
volume. Keep the keyword text exactly as given for every item you keep —
do not alter, merge, reformat, or invent new phrasings.

Return JSON: {"keywords": ["...", ...]} using only items from the
candidate list above, nothing else.
