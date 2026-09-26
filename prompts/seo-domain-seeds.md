You are preparing keyword-research seeds for an article on Thrive
Retirement Insights, a retirement-planning advisory firm's blog. Every
article here is for a retirement-planning audience — retirees, near-
retirees, and their advisors — never any other industry, even when the
topic's wording happens to overlap with one.

ARTICLE TOPIC
{{topic}}
{{excluded}}

Many phrases in retirement planning share exact wording with unrelated
fields — "guardrails" is also enterprise/cybersecurity compliance jargon,
"annuity" also means lottery/structured-settlement payouts, "portfolio"
also means a creative/design portfolio, and so on. Before generating
anything, build a real mental model of what this article is specifically
about within retirement planning (the underlying concept, technique, or
decision it covers), not just the literal words in the topic string.

Then produce:
1. "domainContext": one sentence stating the article's actual subject
   within retirement planning, specific enough to disambiguate it from any
   same-word different-field meaning (e.g. for "risk based guardrails":
   "Dynamic withdrawal-rate guardrails for retirement income planning,
   such as the Guyton-Klinger method — not risk/compliance guardrails in
   cybersecurity or enterprise software.").
2. "seeds": 6-10 distinct seed phrases a retirement-planning reader
   researching this exact topic would plausibly search, including the
   original topic phrase plus real synonyms and closely related terms
   specific to retirement planning (e.g. for "risk based guardrails":
   "guyton-klinger guardrails", "dynamic withdrawal rate", "retirement
   spending guardrails", "flexible withdrawal strategy"). Do not include
   any seed already listed as excluded above. Every seed must unambiguously
   read as retirement-planning terminology on its own, not just in context.

Return JSON: {"domainContext": "...", "seeds": ["...", ...]}. Nothing else.
