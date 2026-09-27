import { Router } from "express";
import { fetchBroadcastCached } from "../platform/platformData.js";
import { getActiveClient } from "../clients/clientStore.js";
import { getManifestForClient } from "../manifest/store.js";
import { annotateManifestHtml, extractManifestFieldValues } from "../manifest/render.js";

export const broadcastTemplateRouter = Router();

broadcastTemplateRouter.get("/api/broadcast-template", async (_req, res) => {
  const activeClient = await getActiveClient();
  const manifest = await getManifestForClient(activeClient.id);

  // No manifest yet for this client — Compose has nothing to render itself
  // from until one is built. Prompt to run analysis instead of failing.
  if (!manifest) {
    res.json({ ok: true, needsAnalysis: true, clientName: activeClient.name });
    return;
  }

  try {
    const annotatedHtml = annotateManifestHtml(manifest.pristineHtml, manifest.blocks);
    const { fields, urls } = extractManifestFieldValues(manifest.pristineHtml, manifest.blocks);

    // Subject/preview text live outside the HTML entirely — default to the
    // source send's own current values, re-fetched fresh where possible so a
    // since-edited send doesn't leave Compose showing stale text; fall back
    // to whatever analysis captured if the source send is no longer reachable.
    let subject = manifest.blocks.find((b) => b.role === "subject")?.sampleText ?? "";
    let previewText = manifest.blocks.find((b) => b.role === "preview")?.sampleText ?? "";
    let emailTemplateId: number | undefined;
    try {
      const source = await fetchBroadcastCached(manifest.sourceSendId);
      subject = source.subject;
      previewText = source.previewText;
      emailTemplateId = source.emailTemplateId;
    } catch {
      // Fall back to the captured sample text above.
    }

    res.json({
      ok: true,
      needsAnalysis: false,
      platform: activeClient.platformConnection.platform,
      html: annotatedHtml,
      fields,
      urls,
      subject,
      previewText,
      emailTemplateId,
      blocks: manifest.blocks,
    });
  } catch (err) {
    console.error("[broadcast-template]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
