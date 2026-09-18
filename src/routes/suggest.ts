import { Router } from "express";
import { runAgentCli } from "../agent/runAgentCli.js";
import { isSuggestField, loadPromptTemplate, loadBannedLanguage, fillTemplate, type SuggestField } from "../prompts/loader.js";
import { fetchArticleContent } from "../content/articleFetch.js";
import { fetchParsedSheetRows, formatSheetRows } from "../content/sheet.js";
import {
  fetchSubscriberCount,
  fetchRecent8SubjectsWithRates,
  fetchLinkClickHistory,
  formatLinkClickHistory,
  fetchLastIssueId,
  fetchBroadcastCached,
} from "../kit/kitData.js";
import { extractFieldValuesAnyProfile } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES } from "../kit/templates.js";
import { getUsageGateStatus } from "../kit/usageGate.js";

export const suggestRouter = Router();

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
  }
}

function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();

  // Fast path: the whole response is JSON, optionally wrapped in a fence.
  const wholeFence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  const candidates = [wholeFence ? wholeFence[1] : trimmed];

  // The model sometimes adds explanatory prose around the JSON despite
  // "Nothing else" (seen on the harder judgment prompts, e.g.
  // filler-selection.md) — pull a fenced block from anywhere in the text.
  const anyFence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (anyFence) candidates.push(anyFence[1]);

  // Or a bare top-level array/object embedded in prose, no fence at all.
  const bareArray = trimmed.match(/\[[\s\S]*\]/);
  if (bareArray) candidates.push(bareArray[0]);
  const bareObject = trimmed.match(/\{[\s\S]*\}/);
  if (bareObject) candidates.push(bareObject[0]);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }

  // Some prompts (e.g. description.md) ask for "a single string" and the
  // model reasonably returns plain text rather than a JSON string literal.
  return trimmed;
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
      model: "claude-opus-5",
      disallowedTools: NO_TOOLS,
      timeoutMs: 90_000,
    });

    const value = parseJsonLoose(result.resultText);
    res.json({ ok: true, value });
  } catch (err) {
    console.error("[suggest]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
