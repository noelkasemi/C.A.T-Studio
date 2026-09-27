import { Router } from "express";
import * as cheerio from "cheerio";
import { getActiveClient } from "../clients/clientStore.js";
import { getAdapterForActiveClient } from "../platform/resolveAdapter.js";
import { analyzeClientTemplate } from "../manifest/analyze.js";
import { getManifestForClient, saveManifestForClient } from "../manifest/store.js";
import { fetchArticleMeta } from "../content/blogFeed.js";
import type { ManifestBlock, ProposedBlock, Variant } from "../manifest/types.js";

export const templateManifestRouter = Router();

templateManifestRouter.get("/api/template-manifest", async (_req, res) => {
  const activeClient = await getActiveClient();
  const manifest = await getManifestForClient(activeClient.id);
  res.json({ ok: true, manifest });
});

/** The active client's own audiences/lists — for the Advanced-mode variant editor's "which audience does this variant send to" picker. */
templateManifestRouter.get("/api/template-manifest/audiences", async (_req, res) => {
  try {
    const adapter = await getAdapterForActiveClient();
    const audiences = await adapter.listAudiences();
    res.json({ ok: true, audiences });
  } catch (err) {
    console.error("[template-manifest/audiences]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

templateManifestRouter.post("/api/template-manifest/analyze", async (req, res) => {
  try {
    const adapter = await getAdapterForActiveClient();
    const pinnedSendId = typeof req.body?.pinnedSendId === "string" ? req.body.pinnedSendId : undefined;
    const result = await analyzeClientTemplate(adapter, { pinnedSendId });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error("[template-manifest/analyze]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

function isValidBlock(b: any): b is ManifestBlock {
  return (
    b &&
    typeof b.id === "string" &&
    typeof b.role === "string" &&
    typeof b.label === "string" &&
    (b.source === "ai-suggestable" || b.source === "fixed-verified") &&
    (b.selector === undefined || typeof b.selector === "string")
  );
}

templateManifestRouter.post("/api/template-manifest/confirm", async (req, res) => {
  const { sourceSendId, pristineHtml, blocks } = req.body ?? {};

  if (typeof sourceSendId !== "string" || typeof pristineHtml !== "string" || !Array.isArray(blocks)) {
    res.status(400).json({ ok: false, error: "Missing or malformed manifest fields" });
    return;
  }
  const cleanBlocks = (blocks as ProposedBlock[]).filter(isValidBlock).map(({ matched: _matched, ...b }: any) => b as ManifestBlock);
  if (cleanBlocks.length === 0) {
    res.status(400).json({ ok: false, error: "No confirmed blocks to save" });
    return;
  }

  const activeClient = await getActiveClient();
  const existing = await getManifestForClient(activeClient.id);
  const now = new Date().toISOString();

  const manifest = await saveManifestForClient({
    clientId: activeClient.id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    sourceSendId,
    pristineHtml,
    blocks: cleanBlocks,
    // Re-analyzing/re-confirming a template shouldn't silently drop
    // previously-saved variants (see the /variants endpoint below).
    variants: existing?.variants,
  });

  res.json({ ok: true, manifest });
});

function isValidVariant(v: any): v is Variant {
  return (
    v &&
    typeof v.id === "string" &&
    typeof v.label === "string" &&
    typeof v.audienceId === "string" &&
    typeof v.audienceName === "string" &&
    typeof v.fromName === "string" &&
    typeof v.fromEmail === "string" &&
    typeof v.namePattern === "string" &&
    v.blocks &&
    typeof v.blocks === "object"
  );
}

/** Saves (or replaces) the active client's full set of variants — see src/manifest/types.ts Variant. A client with no stored manifest yet has nothing to attach variants to. */
templateManifestRouter.post("/api/template-manifest/variants", async (req, res) => {
  const { variants } = req.body ?? {};
  if (!Array.isArray(variants) || !variants.every(isValidVariant)) {
    res.status(400).json({ ok: false, error: "Missing or malformed variants" });
    return;
  }

  const activeClient = await getActiveClient();
  const manifest = await getManifestForClient(activeClient.id);
  if (!manifest) {
    res.status(400).json({ ok: false, error: `${activeClient.name} has no template manifest yet — analyze its template first.` });
    return;
  }

  manifest.variants = variants;
  manifest.updatedAt = new Date().toISOString();
  await saveManifestForClient(manifest);

  res.json({ ok: true, manifest });
});

/**
 * Builds the article-insight block's real markup for a pasted article URL —
 * absent by default (see ManifestBlock.defaultEmpty); invoking this is the
 * only way it appears in a draft. Fills the block's own captured template
 * (its real title-link and description paragraph) with this article's real
 * title/url/meta-description rather than inventing a shape.
 */
templateManifestRouter.post("/api/template-manifest/article-insight", async (req, res) => {
  const { url } = req.body ?? {};
  if (typeof url !== "string" || !url || !url.startsWith("http")) {
    res.status(400).json({ ok: false, error: "A valid article URL is required" });
    return;
  }

  const activeClient = await getActiveClient();
  const manifest = await getManifestForClient(activeClient.id);
  const block = manifest?.blocks.find((b) => b.id === "article-insight");
  if (!manifest || !block?.template) {
    res.status(400).json({ ok: false, error: "This client's template has no article-insight section on file." });
    return;
  }

  try {
    const article = await fetchArticleMeta(url);
    // block.template is a bare run of <tr>s. Loading that directly triggers
    // HTML5's "foster parenting" reconstruction — a <tr> with no <table>
    // ancestor gets wrapped in a synthesized <table><tbody> at essentially
    // the wrong nesting depth, corrupting the structure. Giving it a real
    // <table><tbody> wrapper up front keeps the rows exactly as captured.
    const $ = cheerio.load(`<table><tbody>${block.template}</tbody></table>`, { xmlMode: false });

    // The real title/description text is wrapped in nested <span
    // style="font-size:...">/<span style="font-family:..."> formatting —
    // setting .text() directly on the <a>/<p> replaces those children with
    // a single plain text node, silently discarding the font-size/family
    // styling that made the text render at its real design size.
    const setTextPreservingFormat = (el: any, text: string) => {
      let target = el;
      while (target.children().length === 1 && target.children().first().is("span, strong, em, b, i")) {
        target = target.children().first();
      }
      target.text(text);
    };

    setTextPreservingFormat($("a").first().attr("href", article.url), article.title);
    setTextPreservingFormat($("p").last(), article.description);
    res.json({ ok: true, html: $("tbody").first().html() });
  } catch (err) {
    console.error("[template-manifest/article-insight]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
