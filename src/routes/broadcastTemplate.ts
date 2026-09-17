import { Router } from "express";
import { fetchBroadcastCached } from "../kit/kitData.js";
import { annotateTemplate, extractFieldValues, getFieldUrls } from "../kit/template.js";
import { DEFAULT_TEMPLATE, isTemplateChoice, TEMPLATES, type TemplateChoice } from "../kit/templates.js";

export const broadcastTemplateRouter = Router();

broadcastTemplateRouter.get("/api/templates", (_req, res) => {
  res.json({
    ok: true,
    templates: (Object.keys(TEMPLATES) as TemplateChoice[]).map((id) => ({ id, label: TEMPLATES[id].label })),
    default: DEFAULT_TEMPLATE,
  });
});

broadcastTemplateRouter.get("/api/broadcast-template", async (req, res) => {
  const templateParam = req.query.template;
  const template: TemplateChoice = isTemplateChoice(templateParam) ? templateParam : DEFAULT_TEMPLATE;
  const { broadcastId, profile } = TEMPLATES[template];

  try {
    const broadcast = await fetchBroadcastCached(broadcastId);
    const fields = extractFieldValues(broadcast.content, profile);
    const urls = getFieldUrls(broadcast.content, profile);
    const annotatedHtml = annotateTemplate(broadcast.content, profile);

    res.json({
      ok: true,
      template,
      broadcastId: broadcast.id,
      subject: broadcast.subject,
      previewText: broadcast.preview_text,
      html: annotatedHtml,
      fields,
      urls,
      emailTemplateId: broadcast.email_template?.id ?? 4773726,
    });
  } catch (err) {
    console.error("[broadcast-template]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
