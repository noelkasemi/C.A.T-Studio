Ubersuggest's real search-data API is unavailable right now (daily quota
exhausted), so you are standing in for it: producing your own qualitative
estimate of keyword search volume and difficulty from reasoning alone, not
real data. Be clear with yourself that these are estimates, not facts.

ARTICLE TOPIC
{{topic}}

DOMAIN CONTEXT (this article's actual subject — a same-word phrase from
an unrelated field, e.g. "guardrails" as cybersecurity/compliance jargon,
is never relevant here regardless of how it reads on its own)
{{domainContext}}

{{keywords_instruction}}

For each keyword, reason about:
- Volume: how broad vs. specific the phrase is, and how common that
  search pattern generally is (a bare category term like "annuities"
  searches far more than a long specific phrase like "immediate annuity
  surrender charge calculator").
- Difficulty: how commercial vs. purely informational the intent is, and
  how competitive this general topic area tends to be (regulated and high-value niches
  are generally competitive; a very specific long-tail phrase is
  usually easier than a short head term even within a competitive niche).

Assign each keyword exactly one volume tier and one difficulty tier from
these five-tier scales, nothing in between:
Volume: "Very High" | "High" | "Moderate" | "Low" | "Very Low"
Difficulty: "Very Easy" | "Easy" | "Moderate" | "Hard" | "Very Hard"

Also name the single strongest one as "primaryCandidate": the keyword
that most directly and concisely represents this article's core topic.

Return JSON: {"primaryCandidate": "...", "keywords": [{"keyword": "...", "volumeTier": "...", "difficultyTier": "..."}, ...]}.
Nothing else.
