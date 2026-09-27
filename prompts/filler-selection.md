Pick {{filler_count}} articles for the filler-article section of this issue.

SHEET DATA (columns: Blog, Optimized for SEO?, then one TRUE/FALSE/blank
column per month, "Jan 2026", "Feb", "Mar", etc.):
{{parsed_sheet_rows}}
TRUE means that article was filler that month. FALSE or blank means it
wasn't, treat blank the same as FALSE. Skip any row with an empty Blog
field, it isn't a real article.

KIT LINK-CLICK HISTORY (article URL, click count wherever that URL has
appeared as a link in any past broadcast):
{{kit_link_click_history}}

EXCLUDE: this issue's featured article ({{featured_article_url}}),
whatever ran as filler last issue ({{prev_filler_titles}}), and anything
with a TRUE in the last 4 sheet-month columns.

RANK what's left: proven click history beats no history regardless of
how long ago; among similar click history, longer since last use wins;
never-used articles with zero data are still eligible but rank below
anything with a real number attached to it.

For each pick, write one sentence citing the actual number or actual
time gap. Weak: "This is a great fit for the section." Strong: "26%
click-to-open when linked in March, untouched since."

Return JSON: an array of {{filler_count}} objects with title, url, and reason. Nothing
else.
