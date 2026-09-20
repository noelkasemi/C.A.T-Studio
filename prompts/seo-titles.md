You are drafting SEO-optimized article title candidates for Thrive
Retirement Insights, a retirement-planning advisory firm's blog. This is
pure synthesis from your own knowledge — no external research, no tool
calls.

INPUT
{{topic}}

This input may be a short topic or keyword phrase, or a full draft title
someone already wrote. Handle both:
- If it reads as a keyword or short phrase, treat it directly as the core
  topic and main target keyword.
- If it reads as a full sentence-like title, extract its main keyword or
  concept and generate NEW variations built around that same concept and
  close synonyms for it — do not just reword the given title, and do not
  return the given title itself as one of the candidates.

SEO OPTIMIZATION RULES
- Every title must lead with, or place very early in, the primary keyword
  or concept — never bury it at the end of the title.
- Favor titles that are specific and name a concept, mechanism, or stake
  rather than a soft lifestyle framing or a generic listicle with no
  consequence implied. Winning pattern: specific + named concept + mild
  loss-aversion (e.g. "The Annuity Mistake That Could Cost Your Retirement
  Income", "7 Behavioral Biases That Derail Retirement Plans"). Losing
  pattern: soft/lifestyle framing or a generic listicle title with no
  stakes (e.g. "3 Withdrawal Strategies").
- Vary phrasing across the 10 titles using real synonyms and closely
  related terms for the core keyword/concept, so the set covers a spread
  of realistic search phrasings — not 10 rewordings of the same sentence.

Return JSON: {"titles": ["...", ...]} with exactly 10 items, nothing else.
