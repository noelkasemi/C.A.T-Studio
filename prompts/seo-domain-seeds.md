You are preparing keyword-research seeds for an article on {{client_name}}'s
blog. Follow this client's editorial guidelines (already supplied as
project knowledge) for its specific niche and audience — every article is
for that niche, never any other industry, even when the topic's wording
happens to overlap with one.

ARTICLE TOPIC
{{topic}}
{{excluded}}

Many phrases in a given niche share exact wording with unrelated fields —
e.g. "guardrails" is also enterprise/cybersecurity compliance jargon,
"annuity" also means lottery/structured-settlement payouts, "portfolio"
also means a creative/design portfolio, and so on. Before generating
anything, build a real mental model of what this article is specifically
about within this client's niche (the underlying concept, technique, or
decision it covers), not just the literal words in the topic string.

Then produce:
1. "domainContext": one sentence stating the article's actual subject
   within this client's niche, specific enough to disambiguate it from any
   same-word different-field meaning (e.g. for "risk based guardrails" in
   a retirement-planning niche: "Dynamic withdrawal-rate guardrails for
   retirement income planning, such as the Guyton-Klinger method — not
   risk/compliance guardrails in cybersecurity or enterprise software.").
2. "seeds": 9-12 distinct seed phrases. Keyword tools only know short,
   commonly-typed terms and return almost nothing for full sentences or
   questions, so every seed must be 1-3 words (e.g. "bond maturity", "hold
   to maturity", "bond ladder") — never a question or long phrase. Cover
   a spread: the core concept, its synonyms, the specific sub-terms and
   named methods within it, adjacent concepts a reader would also look up,
   and the niche-specific angle (e.g. "bonds retirement"). Do not just
   paraphrase the topic string. Do not include any seed already listed as excluded above. Every
   seed must unambiguously read as terminology from this niche on its own,
   not just in context.

Return JSON: {"domainContext": "...", "seeds": ["...", ...]}. Nothing else.
