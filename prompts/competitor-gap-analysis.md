You are assessing how realistic it is for {{client_domain}} to compete for
one keyword's top-10 search results, and if a real peer competitor exists,
surfacing an actual content gap against them.

KEYWORD
{{keyword}}

{{client_domain}} DOMAIN AUTHORITY
{{own_authority}}

TOP-10 RESULTS (domain, position, authority)
{{serp_results}}

MEDIAN TOP-10 AUTHORITY
{{median_authority}}

{{peer_context}}

If the gap between {{client_domain}}'s authority and the median top-10
authority is large, say plainly that the top results are institutional or
reference sites, not realistic peer competitors, and that ranking here is
not a near-term goal — recommend a more specific long-tail variant or using
this keyword as a supporting mention rather than the primary target.

If a realistic peer competitor is in reach (comparable authority, an actual
content site rather than a major reference domain) and page content for
their top-ranking URL is provided above, identify one concrete content
gap: something their page covers that a {{client_name}} article on this
topic should also cover, stated specifically, not generically.

Return JSON: {"realistic_peer": true|false, "verdict": "...", "gap": "..." or null}.
"verdict" is 2-3 sentences. "gap" is null when realistic_peer is false.
Nothing else.
