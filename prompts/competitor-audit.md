You are doing a hands-on competitor SEO/content audit for {{client_name}}, comparing their site against one specific competitor by actually reading both sites, not guessing from metadata.

OUR SITE
{{client_domain}} — health score {{our_health_score}}/100. Known technical issues from the last crawl:
{{our_issues}}

COMPETITOR
{{competitor_domain}}
{{competitor_stats}}

Use WebFetch (and WebSearch if it helps you find their best content, e.g. their blog index or a couple of representative articles) to actually read:
1. {{competitor_domain}}'s homepage, plus 1-2 of their strongest-looking content/blog pages.
2. {{client_domain}}'s homepage, plus 1-2 comparable content pages, for a direct comparison.

Assess, grounded in what you actually read (never generic SEO advice):
- Content quality & depth: how thorough, well-structured, and useful their articles are versus ours.
- Topical authority: how broad and interconnected their content coverage is on this niche versus ours (do they clearly own more subtopics, have topic clusters, internal linking between related articles?).
- AEO (answer-engine optimization): do they lead with direct answers, use FAQ-style sections, lists/tables/definitions that an AI answer engine or featured snippet could lift directly? Compare to ours.
- Modern SEO techniques: things like structured formatting, clear headings, semantic keyword usage, freshness/update signals — whatever you can actually observe.

Every string must name something specific and real from what you read — never "improve content quality" or other generic filler.

If WebFetch fails or is blocked for {{competitor_domain}} (many large/institutional sites block automated fetches via robots.txt or a bot-detection wall — this is common and not a bug), do not give up and do not respond with an explanation instead of JSON:
- Set "crawlable" to false.
- Fall back to WebSearch results, cached snippets, and search-result descriptions for that site instead, and still fill out every other field as best you can from that (it will necessarily be thinner — that's fine, just say so in "summary" rather than inventing detail).
- Also suggest "alternatives": 3-5 OTHER real domains in the same niche as {{competitor_domain}} that are realistic peer competitors for {{client_name}} AND are independent/smaller content sites more likely to actually allow automated fetching (institutional/major-brand sites are the ones that typically block it — favor independent blogs, niche publishers, smaller advisory firms). Real domains only, never invented ones.
If {{client_domain}}'s own homepage/content pages fail to fetch, note that in "summary" too, but that's a problem with our own site's crawlability, not grounds to give up on the competitor side.
If both sites were fetched successfully, set "crawlable" to true and omit "alternatives" (or return it empty).

Return ONLY the JSON below, nothing else, not even if something went wrong above:
{
  "crawlable": true|false,
  "summary": "2-3 sentence direct comparison",
  "topicalAuthority": "1-2 sentences on their topical breadth/depth vs ours",
  "aeo": "1-2 sentences on their AEO-friendliness vs ours",
  "strengths": ["specific things they do better than us, each one concrete, not generic"],
  "weaknesses": ["specific things they do worse than us, or gaps in their own content"],
  "gaps": [{"topic": "a specific subtopic or content type they cover that we don't", "opportunity": "what {{client_name}} should specifically do about it"}],
  "keywordFocus": ["a few specific terms/topics they clearly target, drawn from what you actually read"],
  "alternatives": ["altdomain1.com", "altdomain2.com"]
}
