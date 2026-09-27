import { Router } from "express";
import { fetchBroadcastForActiveClient, createDraftForActiveClient } from "../platform/platformData.js";
import { getActiveClient } from "../clients/clientStore.js";
import { getManifestForClient } from "../manifest/store.js";
import { injectManifestFieldValues, applyVariantToHtml } from "../manifest/render.js";
import type { ManifestFieldValues, ManifestFieldUrls } from "../manifest/render.js";
import type { TemplateManifest, Variant } from "../manifest/types.js";

export const publishRouter = Router();

function checkContentProblems(manifest: TemplateManifest, fieldValues: ManifestFieldValues, content: string): string[] {
  const problems: string[] = [];
  for (const block of manifest.blocks) {
    if (block.variantScoped) continue; // checked separately per variant's own wrapper values, not the shared draft values
    if (block.childRange) {
      const v = fieldValues[block.id];
      if (v && !content.includes(stripTags(v))) problems.push(block.label);
      continue;
    }
    if (!block.selector) continue;
    if (block.repeatable) {
      for (let i = 0; i < (block.count ?? 0); i++) {
        const v = fieldValues[`${block.id}::${i}`];
        if (v && !content.includes(v)) problems.push(`${block.label} #${i + 1}`);
      }
    } else {
      const v = fieldValues[block.id];
      if (v && !content.includes(v)) problems.push(block.label);
    }
  }
  return problems;
}

/** Rough plain-text check for an HTML-content block — comparing raw HTML would false-positive on trivial re-serialization differences (attribute order, self-closing tags). */
function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, "").trim().slice(0, 40);
}

function buildCampaignTitle(namePattern: string, date: Date): string {
  const label = `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
  return namePattern.replace("{date}", label);
}

async function buildSharedHtml(
  manifest: TemplateManifest,
  fieldValues: ManifestFieldValues,
  fieldUrls: ManifestFieldUrls,
): Promise<string> {
  // Re-fetch fresh pristine HTML rather than trusting the manifest's frozen
  // snapshot, so injection always starts from the real current template —
  // falls back to the stored snapshot if the source send is unreachable.
  let pristineHtml = manifest.pristineHtml;
  try {
    pristineHtml = (await fetchBroadcastForActiveClient(manifest.sourceSendId)).content;
  } catch {
    // Fall back to the manifest's own stored snapshot.
  }
  return injectManifestFieldValues(pristineHtml, manifest.blocks, fieldValues, fieldUrls);
}

async function publishSingle(
  manifest: TemplateManifest,
  subject: string,
  previewText: string,
  fieldValues: ManifestFieldValues,
  fieldUrls: ManifestFieldUrls,
  emailTemplateId: number | undefined,
) {
  const finalHtml = await buildSharedHtml(manifest, fieldValues, fieldUrls);
  const created = await createDraftForActiveClient({ subject, previewText, content: finalHtml, emailTemplateId });
  const problems = checkContentProblems(manifest, fieldValues, created.content);
  if (created.subject !== subject) problems.push("subject");
  return {
    confirmUrl: created.confirmUrl,
    broadcastId: created.id,
    warning: problems.length
      ? `These fields may not have saved exactly as edited — review before scheduling: ${problems.join(", ")}`
      : undefined,
  };
}

async function publishVariants(
  manifest: TemplateManifest,
  variants: Variant[],
  subject: string,
  previewText: string,
  fieldValues: ManifestFieldValues,
  fieldUrls: ManifestFieldUrls,
  emailTemplateId: number | undefined,
) {
  const sharedHtml = await buildSharedHtml(manifest, fieldValues, fieldUrls);
  const today = new Date();

  const results = await Promise.all(
    variants.map(async (variant) => {
      const html = applyVariantToHtml(sharedHtml, manifest.blocks, variant);
      const created = await createDraftForActiveClient({
        subject,
        previewText,
        content: html,
        emailTemplateId,
        audienceId: variant.audienceId,
        fromName: variant.fromName,
        fromEmail: variant.fromEmail,
        campaignTitle: buildCampaignTitle(variant.namePattern, today),
      });
      return { variantId: variant.id, variantLabel: variant.label, confirmUrl: created.confirmUrl, broadcastId: created.id };
    }),
  );

  return { drafts: results };
}

publishRouter.post("/api/publish", async (req, res) => {
  const { subject, previewText, values, urls, emailTemplateId } = req.body ?? {};

  if (typeof subject !== "string" || !subject || typeof values !== "object" || values === null) {
    res.status(400).json({ ok: false, error: "Missing or malformed required fields" });
    return;
  }

  const activeClient = await getActiveClient();
  const manifest = await getManifestForClient(activeClient.id);
  if (!manifest) {
    res.status(400).json({
      ok: false,
      error: `Publishing isn't available for ${activeClient.name} yet — analyze its template first.`,
    });
    return;
  }

  const fieldValues: ManifestFieldValues = values;
  const fieldUrls: ManifestFieldUrls = typeof urls === "object" && urls !== null ? urls : {};
  const previewTextStr = typeof previewText === "string" ? previewText : "";
  const emailTemplateIdNum = typeof emailTemplateId === "number" ? emailTemplateId : undefined;

  try {
    if (manifest.variants && manifest.variants.length > 0) {
      const result = await publishVariants(manifest, manifest.variants, subject, previewTextStr, fieldValues, fieldUrls, emailTemplateIdNum);
      res.json({ ok: true, ...result });
      return;
    }

    const result = await publishSingle(manifest, subject, previewTextStr, fieldValues, fieldUrls, emailTemplateIdNum);
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error("[publish]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
