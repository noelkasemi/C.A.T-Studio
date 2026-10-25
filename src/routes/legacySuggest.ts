import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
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
} from "../platform/platformData.js";
import { extractFieldValuesAnyProfile } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES } from "../kit/templates.js";
import { getUsageGateStatus } from "../kit/usageGate.js";
import { parseJsonLoose } from "../agent/parseJsonLoose.js";

export const legacySuggestRouter = Router();

/** Thrive's original hand-tuned prompts (prompts/legacy) win over the generalized per-client ones; other fields fall back to the shared prompt. */
async function loadLegacyPrompt(field: SuggestField): Promise<string> {
  try {
    return await readFile(path.join(process.cwd(), "prompts", "legacy", `${field}.md`), "utf8");
  } catch {
    return loadPromptTemplate(field);
  }
}

const NO_TOOLS = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "WebSearch", "Task"];

async function gatherContext(field: SuggestField, input: any): Promise<Record<string, string>> {
  switch (field) {
    case "subject": {
      const { articleUrl, articleTitle } = input;
      const [subscriberCount, articleContent, recent8] = await Promise.all([
        fetchSubscriberCount(),
        fetchArticleContent(articleUrl, "full"),
        fetchRecent8SubjectsWithRates(),
      ]);
      return {
        subscriber_count: String(subscriberCount),
        article_title: articleTitle ?? "",
        article_full_text_or_summary: articleContent,
        recent_8_subjects_with_rates: recent8,
      };
    }

    case "preview": {
      const { chosenSubject, articleUrl } = input;
      const articleContent = await fetchArticleContent(articleUrl, "full");
      return { chosen_subject: chosenSubject ?? "", article_full_text_or_summary: articleContent };
    }

    case "featured-headline": {
      const { articleUrl, articleTitle } = input;
      const articleContent = await fetchArticleContent(articleUrl, "full");
      return { article_title: articleTitle ?? "", article_full_text_or_summary: articleContent };
    }

    case "filler-title": {
      const { articleUrl, articleTitle } = input;
      const summary = await fetchArticleContent(articleUrl, "summary");
      return { article_title: articleTitle ?? "", article_summary: summary };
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

    case "filler-selection": {
      const { featuredArticleUrl, template } = input;
      const templateChoice = isTemplateChoice(template) ? template : DEFAULT_TEMPLATE;
      const [sheetRows, linkHistory, lastIssueId] = await Promise.all([
        fetchParsedSheetRows(),
        fetchLinkClickHistory(),
        fetchLastIssueId(),
      ]);

      let prevFillerTitles = "(no previous issue found)";
      if (lastIssueId) {
        try {
          const lastIssue = await fetchBroadcastCached(lastIssueId);
          // A past issue may have used either wireframe regardless of which
          // one is selected for the draft being written now — try the
          // currently-selected profile first, then fall back to the other.
          const fields = extractFieldValuesAnyProfile(lastIssue.content, TEMPLATES[templateChoice].profile);
          prevFillerTitles = fields.fillerTitles.join(", ");
        } catch {
          prevFillerTitles = "(unknown — previous issue used a different template)";
        }
      }

      return {
        parsed_sheet_rows: formatSheetRows(sheetRows),
        kit_link_click_history: formatLinkClickHistory(linkHistory),
        featured_article_url: featuredArticleUrl ?? "",
        prev_filler_titles: prevFillerTitles,
      };
    }
    default:
      throw new Error(`The classic Compose has no "${field}" suggestion.`);
  }
}

legacySuggestRouter.post("/api/legacy/suggest", async (req, res) => {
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
      loadLegacyPrompt(field),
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
    res.json({ ok: true, value });
  } catch (err) {
    console.error("[suggest]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
