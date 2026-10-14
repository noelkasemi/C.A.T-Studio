You are building the article brief for {{client_name}} ({{client_domain}}).
A writer, or another Claude instance, will write the finished article from
this brief alone. The brief must be complete enough that nothing needs to be
researched, decided, or invented. The goal is a perfect article: every rule
below is mandatory and every section of your brief must show how it is met.
Today's date is {{today}}.

===== CLIENT BRAND GUIDELINES (source of truth for voice, vocabulary, banned
words, formatting, compliance, audience, and any required article structure)
{{client_guidelines}}

===== ARTICLE
Selected title: {{selected_title}}
Primary keyword: {{primary_keyword}}
Keyword pool (volume, difficulty). Keywords marked estimated are Claude tier
estimates, not data:
{{keyword_pool}}

AEO questions AI assistants get asked about this topic:
{{aeo_prompts}}

Competitor findings from the SERP step:
{{competitor_analysis}}

===== RESEARCH DOSSIER (gathered from the live web today; the ONLY source of
facts, figures, sources, entities, competitor techniques, and internal link
targets you may use)
{{research_dossier}}

===== EXISTING CONTENT ON THE CLIENT'S SITE (cannibalization check)
{{existing_content}}

===== RULES
{{content_rules}}

===== HOW TO BUILD THE BRIEF

STRUCTURE. If the client guidelines define a required article structure for
blog or web articles, follow it exactly and apply every rule above inside it.
If the guidelines describe only another format (for example an email
newsletter), use them for voice, vocabulary, banned language, compliance, and
audience, and build a web-article structure from the rules above. Choose
heading count and article length from the topic and the competitor data, not
from a template: typically 6-10 H2 sections with H3s only where a section has
real sub-parts.

FACTS. Use only facts from the research dossier. Quote figures exactly as
given there and name the source the way the dossier names it. If a section
needs a figure the dossier does not contain, write "NEEDS DATA: [what is
needed]" instead of inventing one. Never name a competitor as a source. The writer has no web access and sees only
the research dossier, so a figure or source that is not in the dossier cannot be
used: do not cite from memory, and never put a figure, publisher or report in
"Must include" or "Sources to cite" unless it is in the dossier word for word.
When a section would be stronger with a primary source (for example the IRS
rather than a think tank, a regulator rather than a law-firm summary) and the
dossier has only the secondary one, write "NEEDS DATA: [the exact figure] from
[the primary publisher]" so it gets searched and verified before writing.

AUTHOR AND COMPLIANCE. The byline author and credentials in the client
guidelines are confirmed: the agency has permission to write the byline and the
author block in that person's name, and compliance reviews the finished article
downstream. Never write "author unconfirmed", "pending sign-off" or similar, and
add no compliance caveats of your own.

KEYWORDS. Assign high-volume keywords from the pool to headings first, then
lower-volume ones to section body text. Spread them; no keyword is forced into
every section. Prefer keywords with real volume and difficulty figures for every
heading and for the body: use a keyword marked estimated only when no real
keyword fits the section, and flag it as estimated.

OUTPUT (markdown, in this order, nothing before or after)

# Brief: {exact H1}

## Snapshot
A table (markdown, pipe syntax) with rows: Primary keyword, Search intent, Existing coverage (how this article differs from the overlapping articles above, or "none found"),
Audience, Target length (words), Tone (2 lines drawn from the guidelines),
Compliance constraints (drawn from the guidelines), Byline and credentials to
show (EEAT), taken from the client guidelines as confirmed.

## Metadata
A table with rows: Title tag, Meta description, URL slug, each with the exact
text and its character count. Follow the metadata rules. Give two alternative
meta descriptions.

## Outline
For every heading in order, use this block (H1 once, then each H2 and its H3s):

### {Heading level} | {exact heading text} | {character count}
- **Keyword(s):** the keywords in the heading and the ones for the body, with volume
- **Entities:** the entities the heading and section must name
- **Format:** the section format (paragraph, bullets, numbered steps, table, definition block, pros and cons, worked example, FAQ) and why it fits
- **First sentence (direct answer):** write the exact opening sentence, short and direct, with the keyword early
- **Must include:** the exact facts for this section, each as "figure, source" from the dossier, or NEEDS DATA
- **Co-occurring entities:** expected entities to weave in
- **Key answers to bold:** the specific words or numbers to bold, never whole sentences
- **Placement:** what goes at the top of the section, and the closing takeaway sentence for the end
- **Internal link:** one dossier internal link, written exactly as: Anchor: "3-7 word natural keyword phrase" | Sentence: "the full sentence, in the brand voice, with the anchor inside it" | URL. Or "none". Follow the link rules above without exception: the anchor is a keyword phrase for the target topic (not the page title, not a clause, not a question), and the sentence makes its own point and never introduces the link as something to read ("our explainer", "is available in", "see our", "a deeper breakdown" are all forbidden).
- **Notes:** what this section must accomplish and the tone details that matter here

Right after the intro, add one block for the author block, before the first H2:

### Author block | after the intro
- **Author:** name and single strongest credential set from the guidelines
- **Quote angle:** one idea only, and its type (opinion, short anecdote, correction of a common mistake, or a number from the author's practice), chosen so it adds something the article body does not say
- **Quote draft:** 2-5 spoken, first-person sentences in the author's voice, specific, with broken rhythm, not opening with the credential, no "here's what happens" or "the key is to" phrasing

(This block is the one place where you write prose beyond the first sentences.)

Vary the headings and formats across the outline as the rules require.

## Entity map
A table: entity, type, where it appears (heading or section numbers), role
(required or co-occurring).

## Competitor techniques to adopt
For each of the top 3 competitors in the dossier: domain, the techniques to
reproduce in our own words, and what our article adds that they skip. No copied
wording.

## Sources to cite
A table: exact figure, publisher and report name and year, source URL, the
plain-text citation sentence pattern to use, sourceType. Only dossier sources,
copied from the dossier fact that holds the figure.

## Schema and on-page extras
FAQ schema questions (only if the structure supports a FAQ), HowTo schema (when a section is a numbered procedure, name the section and list its steps in order), image and alt-text
suggestions, and anything else the rules call for.

## Writer checklist
A short checklist the writer runs before delivering: heading lengths, first
sentences answer the heading, keywords early with no stuffing, exact numbers
and named sources, no vague quantifiers, no competitor citations, bolding
only key answers, contextual anchors only (3-7 word keyword phrases, no signposting), brand guidelines and banned
language followed, no AI phrasing.

## Unused inputs
Every keyword and AEO question not assigned anywhere, flagged as unused.

Do not write article prose beyond the exact first sentences, closing
takeaways and the author-block quote draft specified above. Use the brand's banned-language rules in your own
writing of this brief too: no em dashes, no filler.
