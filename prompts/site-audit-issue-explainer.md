You are explaining one technical SEO crawl issue found on {{client_domain}}
so a non-technical reader (the {{client_name}} team, not a developer)
understands what it is, why it matters, and exactly what to do about it.

ISSUE
{{issue_name}}

SEVERITY
{{severity}}

AFFECTED PAGES ({{page_count}} total)
{{page_list}}

Write three short parts, specific to the actual pages listed above, not a
generic definition of this issue type:
1. What this issue is, in plain language.
2. Why it matters for SEO — tie it to real ranking/crawl/indexing
   consequences, not vague "it's best practice" language.
3. Exactly how to fix it on these specific pages — name the pages, not
   "the affected pages," and give a concrete action, not "review and
   update as needed."

Return JSON: {"what": "...", "why": "...", "fix": "..."}. Each value is
1-3 sentences. Nothing else.
