import { Router } from "express";
import { fetchBroadcastCached } from "../platform/platformData.js";
import { annotateTemplate, extractFieldValues, getFieldUrls } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES, type TemplateChoice } from "../kit/templates.js";
import { getActiveClient } from "../clients/clientStore.js";

export const legacyBroadcastTemplateRouter = Router();

legacyBroadcastTemplateRouter.get("/api/legacy/templates", (_req, res) => {
  res.json({
    ok: true,
    templates: (Object.keys(TEMPLATES) as TemplateChoice[]).map((id) => ({ id, label: TEMPLATES[id].label })),
    default: DEFAULT_TEMPLATE,
  });
});

legacyBroadcastTemplateRouter.get("/api/legacy/broadcast-template", async (req, res) => {
  const templateParam = req.query.template;
  const template: TemplateChoice = isTemplateChoice(templateParam) ? templateParam : DEFAULT_TEMPLATE;
  const { broadcastId, profile } = TEMPLATES[template];

  // These wireframe templates are fixed Kit broadcast ids (see
  // kit/templates.ts) — Compose's template system hasn't been generalized
  // to other platforms yet, so it only works for a Kit-connected client.
  const activeClient = await getActiveClient();
  if (activeClient.platformConnection.platform !== "Kit") {
    res.status(400).json({
      ok: false,
      error: `Compose isn't available for ${activeClient.name} yet — its wireframe templates only exist in Kit. Switch the active client to a Kit-connected one, or use Kit's own editor for now.`,
    });
    return;
  }

  try {
    const broadcast = await fetchBroadcastCached(String(broadcastId));
    const fields = extractFieldValues(broadcast.content, profile);
    const urls = getFieldUrls(broadcast.content, profile);
    // The pristine broadcast's date text is whatever was last saved into it —
    // often stale by the time a new draft is composed. Default the editable
    // date field to today so the user only has to touch it when the actual
    // scheduled send date differs, rather than always having to notice and
    // fix a leftover date from the last edit.
    const todayLabel = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    fields.date = todayLabel;
    const annotatedHtml = annotateTemplate(broadcast.content, profile, todayLabel);

    res.json({
      ok: true,
      template,
      broadcastId: broadcast.id,
      subject: broadcast.subject,
      previewText: broadcast.previewText,
      html: annotatedHtml,
      fields,
      urls,
      emailTemplateId: broadcast.emailTemplateId ?? 4773726,
    });
  } catch (err) {
    console.error("[broadcast-template]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
