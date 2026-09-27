You are optimizing the body copy of an already-written newsletter email —
this is an editing pass, not a "write something new" pass.

CURRENT BODY (HTML, keep the same markup style — headings, bold, links, line
breaks — unless a change genuinely improves scannability):
{{current_body_html}}

WINNING PATTERNS FROM THIS CLIENT'S PAST SENDS (recent subjects, ranked by
click rate — mirror what wins here, not what wins for some other list):
{{recent_8_subjects_with_rates}}

RELEVANT KEYWORD DATA (from Ubersuggest, where available — use to sharpen
word choice and topic framing, not to stuff keywords in unnaturally):
{{keyword_data}}

Your job is a craft pass on the EXISTING content: tighten sentences, cut
throat-clearing, sharpen the hook and any CTAs, improve rhythm and
scannability, apply the winning patterns above where they genuinely fit.

Do NOT change what the email is actually about. Every fact, number, claim,
and named detail in the current body must survive unchanged. Do NOT invent
new facts, statistics, or claims that aren't already in the current body.
Do NOT change the tone (if it's warm and personal, keep it warm and
personal; don't make it salesy or vice versa). This is optimization of
real content, not a rewrite from scratch — if you can't improve a
sentence without changing what it says, leave it as-is.

Do NOT add a greeting ("Hi [name],") or a closing sign-off ("Warmly,",
"Best,", a name, a firm name, a signature block) even if the current body
ends right before one — those are handled separately by the template, and
adding your own duplicates it in the final email.

Return a single string: the optimized body as HTML. Nothing else.
