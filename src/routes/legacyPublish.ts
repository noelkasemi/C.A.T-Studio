import { Router } from "express";
import { fetchBroadcastForActiveClient, createDraftForActiveClient } from "../platform/platformData.js";
import { injectFieldValues, type BroadcastFieldValues } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES, type TemplateChoice } from "../kit/templates.js";
import { logWireframeSend } from "../kit/wireframeLog.js";
import { getActiveClient } from "../clients/clientStore.js";

export const legacyPublishRouter = Router();

legacyPublishRouter.post("/api/legacy/publish", async (req, res) => {
  const {
    subject,
    previewText,
    date,
    headline,
    description,
    fillerTitles,
    fillerUrls,
    emailTemplateId,
    template,
    headlineUrl,
    imageUrl,
    fillerDescriptions,
  } = req.body ?? {};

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

  // Same Kit-only limitation as broadcast-template.ts — these wireframes are
  // fixed Kit broadcast ids, not yet generalized to other platforms.
  const activeClient = await getActiveClient();
  if (activeClient.platformConnection.platform !== "Kit") {
    res.status(400).json({
      ok: false,
      error: `Publishing from Compose isn't available for ${activeClient.name} yet — its wireframe templates only exist in Kit.`,
    });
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
    headlineUrl: typeof headlineUrl === "string" && headlineUrl ? headlineUrl : undefined,
    imageUrl: typeof imageUrl === "string" && imageUrl ? imageUrl : undefined,
    // Only the old wireframe's cards have their own description text — the
    // new one's are title-only, so this is legitimately absent there.
    fillerDescriptions:
      Array.isArray(fillerDescriptions) && fillerDescriptions.length === 3
        ? [fillerDescriptions[0], fillerDescriptions[1], fillerDescriptions[2]]
        : undefined,
  };

  try {
    // Re-fetch fresh pristine HTML rather than trusting any client-cached copy,
    // so injection always starts from the real current template.
    const pristine = await fetchBroadcastForActiveClient(String(broadcastId));
    const finalHtml = injectFieldValues(pristine.content, values, profile);

    const created = await createDraftForActiveClient({
      subject,
      previewText: typeof previewText === "string" ? previewText : "",
      content: finalHtml,
      emailTemplateId: typeof emailTemplateId === "number" ? emailTemplateId : pristine.emailTemplateId ?? 4773726,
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
    if (values.headlineUrl && !created.content.includes(values.headlineUrl)) problems.push("headline-url");
    if (values.imageUrl && !created.content.includes(values.imageUrl)) problems.push("image-url");
    values.fillerDescriptions?.forEach((t, i) => {
      if (t && !created.content.includes(t)) problems.push(`filler-desc-${i}`);
    });

    // Wireframe A/B tracking is a Kit/Compose-template-specific concept
    // (see TEMPLATES in kit/templates.ts) that doesn't apply to a Mailchimp
    // campaign id, which isn't numeric — skip logging rather than record a
    // meaningless NaN id.
    const numericId = Number(created.id);
    if (Number.isFinite(numericId)) {
      await logWireframeSend(numericId, templateChoice).catch((err) => {
        console.error("[publish] failed to log wireframe version", err);
      });
    }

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
