import { Router } from "express";
import { runAgentCli } from "../agent/runAgentCli.js";
import { isSuggestField, loadPromptTemplate, loadBannedLanguage, fillTemplate, type SuggestField } from "../prompts/loader.js";
import { fetchArticleContent } from "../content/articleFetch.js";
import { fetchArticleMeta } from "../content/blogFeed.js";
import { fetchParsedSheetRows, formatSheetRows } from "../content/sheet.js";
import {
  fetchSubscriberCount,
  fetchRecent8SubjectsWithRates,
  fetchLinkClickHistory,
  formatLinkClickHistory,
  fetchLastIssueId,
  fetchBroadcastCached,
  fetchWinnersAndLosers,
} from "../platform/platformData.js";
import { getActiveClient } from "../clients/clientStore.js";
import { getManifestForClient } from "../manifest/store.js";
import { extractManifestFieldValues } from "../manifest/render.js";
import { getUsageGateStatus } from "../kit/usageGate.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";
import * as cheerio from "cheerio";

const SIGNOFF_WORD = /^\s*(warmly|best|regards|sincerely|thanks|thank you|cheers)\s*,?\s*$/i;

/**
 * A prompt instruction alone doesn't reliably stop a model from adding its
 * own closing line — this strips any trailing paragraph(s) that read as a
 * greeting/sign-off/name, so an AI-optimized body can never end up
 * duplicating the separate sign-off block a template already adds.
 */
function stripTrailingSignoff(html: string): string {
  const $ = cheerio.load(`<div id="root">${html}</div>`, { xmlMode: false });
  const root = $("#root");

  // A trailing sign-off is the word alone ("Warmly,"), optionally followed
  // by one short unpunctuated line (a name) — never more than that, so a
  // body that legitimately ends mid-thought on a similar-looking word isn't
  // silently eaten past this shape.
  const last = root.children().last();
  if (last.length === 0) return html;

  if (SIGNOFF_WORD.test(last.text())) {
    last.remove();
  } else {
    const children = root.children();
    const secondLast = children.eq(children.length - 2);
    const nameLike = last.text().trim();
    if (secondLast.length > 0 && SIGNOFF_WORD.test(secondLast.text()) && nameLike.length > 0 && nameLike.length < 60 && !/[.!?]$/.test(nameLike)) {
      last.remove();
      secondLast.remove();
    }
  }
  return root.html() ?? html;
}

export const suggestRouter = Router();

const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

async function gatherContext(field: SuggestField, input: any): Promise<Record<string, string>> {
  switch (field) {
    case "subject": {
      const { articleUrl, articleTitle, bodyText } = input;
      // A body-of-text client (no featured-article headline) has no article
      // URL to fetch — the shared body's own current text is the only real
      // content to base a subject line on.
      const [subscriberCount, articleContent, recent8, winnersLosers, activeClient] = await Promise.all([
        fetchSubscriberCount(),
        articleUrl ? fetchArticleContent(articleUrl, "full") : Promise.resolve(bodyText ?? ""),
        fetchRecent8SubjectsWithRates(),
        fetchWinnersAndLosers(),
        getActiveClient(),
      ]);
      return {
        client_name: activeClient.name,
        subscriber_count: String(subscriberCount),
        article_title: articleTitle ?? "",
        article_full_text_or_summary: articleContent,
        recent_8_subjects_with_rates: recent8,
        winning_examples: winnersLosers.winners,
        losing_examples: winnersLosers.losers,
      };
    }

    case "preview": {
      const { chosenSubject, articleUrl, bodyText } = input;
      const articleContent = articleUrl ? await fetchArticleContent(articleUrl, "full") : bodyText ?? "";
      return { chosen_subject: chosenSubject ?? "", article_full_text_or_summary: articleContent };
    }

    case "featured-headline": {
      const { articleUrl, articleTitle } = input;
      const articleContent = await fetchArticleContent(articleUrl, "full");
      return { article_title: articleTitle ?? "", article_full_text_or_summary: articleContent };
    }

    case "filler-title": {
      const { articleUrl, articleTitle } = input;
      const [summary, activeClient] = await Promise.all([fetchArticleContent(articleUrl, "summary"), getActiveClient()]);
      return { article_title: articleTitle ?? "", article_summary: summary, client_name: activeClient.name };
    }

    case "filler-description": {
      const { articleUrl, articleTitle } = input;
      const summary = await fetchArticleContent(articleUrl, "summary");
      return { article_title: articleTitle ?? "", article_summary: summary };
    }

    case "description": {
      const { chosenHeadline, articleUrl } = input;
      const articleContent = await fetchArticleContent(articleUrl, "full");
      return { chosen_headline: chosenHeadline ?? "", article_full_text_or_summary: articleContent };
    }

    case "body-optimize": {
      const { currentBodyHtml } = input;
      const recent8 = await fetchRecent8SubjectsWithRates();
      return {
        current_body_html: currentBodyHtml ?? "",
        recent_8_subjects_with_rates: recent8,
        // No Ubersuggest keyword lookup is wired in yet for an arbitrary
        // body-of-text client — this is a known gap, left explicit rather
        // than silently dropping the placeholder.
        keyword_data: "(no keyword data available for this draft yet)",
      };
    }

    case "filler-selection": {
      const { featuredArticleUrl } = input;
      const [sheetRows, linkHistory, lastIssueId, activeClient] = await Promise.all([
        fetchParsedSheetRows(),
        fetchLinkClickHistory(),
        fetchLastIssueId(),
        getActiveClient(),
      ]);

      const manifest = await getManifestForClient(activeClient.id);
      const fillerBlock = manifest?.blocks.find((b) => b.role === "filler-collection");
      const fillerCount = fillerBlock?.count ?? 3;

      let prevFillerTitles = "(no previous issue found)";
      if (lastIssueId && fillerBlock) {
        try {
          const lastIssue = await fetchBroadcastCached(lastIssueId);
          const { fields } = extractManifestFieldValues(lastIssue.content, [fillerBlock]);
          const titles = Object.keys(fields)
            .filter((k) => k.startsWith(`${fillerBlock.id}::`))
            .map((k) => fields[k]);
          if (titles.length) prevFillerTitles = titles.join(", ");
        } catch {
          prevFillerTitles = "(unknown — could not read previous issue)";
        }
      }

      return {
        parsed_sheet_rows: formatSheetRows(sheetRows),
        kit_link_click_history: formatLinkClickHistory(linkHistory),
        featured_article_url: featuredArticleUrl ?? "",
        prev_filler_titles: prevFillerTitles,
        filler_count: String(fillerCount),
      };
    }
  }
}

suggestRouter.post("/api/suggest", async (req, res) => {
  const { field, ...input } = req.body ?? {};

  if (!isSuggestField(field)) {
    res.status(400).json({ ok: false, error: `Unknown field: ${field}` });
    return;
  }

  const gate = await getUsageGateStatus();
  if (gate.blocked) {
    res.status(503).json({ ok: false, error: gate.reason, resumeAt: gate.resumeAt });
    return;
  }

  try {
    const [template, banned, context] = await Promise.all([
      loadPromptTemplate(field),
      loadBannedLanguage(),
      gatherContext(field, input),
    ]);

    const filled = `${fillTemplate(template, context)}\n\n${banned}`;

    const result = await runAgentCli(filled, {
      model: "claude-sonnet-5",
      effort: "low",
      disallowedTools: NO_TOOLS,
      timeoutMs: 90_000,
    });

    const value = parseJsonLoose(result.resultText);
    // Picking a filler article should populate its description from the
    // article's own real meta description immediately, not require a
    // separate "Suggest" click on the description field — that click is
    // still there for an AI-rewritten version, but the raw one is free and
    // already correct for the newly chosen article.
    if (field === "filler-selection" && Array.isArray(value)) {
      await Promise.all(
        value.map(async (pick: any) => {
          if (!pick?.url) return;
          try {
            pick.description = (await fetchArticleMeta(pick.url)).description;
          } catch {
            // Leave description unset — the per-card Suggest button still works as a fallback.
          }
        }),
      );
    }
    const finalValue = field === "body-optimize" && typeof value === "string" ? stripTrailingSignoff(value) : value;
    res.json({ ok: true, value: finalValue });
  } catch (err) {
    console.error("[suggest]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
