import { Router } from "express";
import { fetchBroadcastExact, createDraftBroadcastExact } from "../kit/kitCli.js";
import { injectFieldValues, type BroadcastFieldValues } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES, type TemplateChoice } from "../kit/templates.js";
import { logWireframeSend } from "../kit/wireframeLog.js";

export const publishRouter = Router();

publishRouter.post("/api/publish", async (req, res) => {
  const { subject, previewText, date, headline, description, fillerTitles, fillerUrls, emailTemplateId, template } =
    req.body ?? {};

  if (
    typeof subject !== "string" ||
    !subject ||
    typeof headline !== "string" ||
    !headline ||
    typeof description !== "string" ||
    !description ||
    !Array.isArray(fillerTitles) ||
    fillerTitles.length !== 3
  ) {
    res.status(400).json({ ok: false, error: "Missing or malformed required fields" });
    return;
  }

  const templateChoice: TemplateChoice = isTemplateChoice(template) ? template : DEFAULT_TEMPLATE;
  const { broadcastId, profile } = TEMPLATES[templateChoice];

  const values: BroadcastFieldValues = {
    date: typeof date === "string" ? date : "",
    headline,
    description,
    fillerTitles: [fillerTitles[0], fillerTitles[1], fillerTitles[2]],
    fillerUrls: Array.isArray(fillerUrls) && fillerUrls.length === 3 ? [fillerUrls[0], fillerUrls[1], fillerUrls[2]] : undefined,
  };

  try {
    // Re-fetch fresh pristine HTML rather than trusting any client-cached copy,
    // so injection always starts from the real current template in Kit.
    const pristine = await fetchBroadcastExact(broadcastId);
    const finalHtml = injectFieldValues(pristine.content, values, profile);

    const created = await createDraftBroadcastExact({
      subject,
      previewText: typeof previewText === "string" ? previewText : "",
      content: finalHtml,
      emailTemplateId: typeof emailTemplateId === "number" ? emailTemplateId : pristine.email_template?.id ?? 4773726,
    });

    const problems: string[] = [];
    if (values.date && !created.content.includes(values.date)) problems.push("date");
    if (!created.content.includes(values.headline)) problems.push("headline");
    if (!created.content.includes(values.description)) problems.push("description");
    values.fillerTitles.forEach((t, i) => {
      if (!created.content.includes(t)) problems.push(`filler-${i}`);
      const url = values.fillerUrls?.[i];
      if (url && !created.content.includes(url)) problems.push(`filler-${i}-url`);
    });
    if (created.subject !== subject) problems.push("subject");

    await logWireframeSend(created.id, templateChoice).catch((err) => {
      console.error("[publish] failed to log wireframe version", err);
    });

    res.json({
      ok: true,
      confirmUrl: created.confirmUrl,
      broadcastId: created.id,
      warning: problems.length
        ? `These fields may not have saved exactly as edited — review in Kit before scheduling: ${problems.join(", ")}`
        : undefined,
    });
  } catch (err) {
    console.error("[publish]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
