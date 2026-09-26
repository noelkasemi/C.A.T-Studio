import { Router } from "express";
import { fetchLatestBlogPost, fetchArticleMeta, normalizeUrl, type FeaturedArticle } from "../content/blogFeed.js";
import { fetchLinkClickHistory } from "../platform/platformData.js";

export const featuredArticleRouter = Router();

async function usedBeforeCheck(url: string): Promise<boolean> {
  const history = await fetchLinkClickHistory();
  const target = normalizeUrl(url);
  for (const historyUrl of history.keys()) {
    if (normalizeUrl(historyUrl) === target) return true;
  }
  return false;
}

function respondWithArticle(res: any, article: FeaturedArticle, usedBefore: boolean) {
  res.json({ ok: true, ...article, usedBefore });
}

featuredArticleRouter.get("/api/featured-article", async (_req, res) => {
  try {
    const article = await fetchLatestBlogPost();
    const usedBefore = await usedBeforeCheck(article.url);
    respondWithArticle(res, article, usedBefore);
  } catch (err) {
    console.error("[featured-article]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});

featuredArticleRouter.post("/api/featured-article/lookup", async (req, res) => {
  const { url } = req.body ?? {};
  if (typeof url !== "string" || !url || !url.startsWith("http")) {
    res.status(400).json({ ok: false, error: "A valid article URL is required" });
    return;
  }

  try {
    const article = await fetchArticleMeta(url);
    const usedBefore = await usedBeforeCheck(article.url);
    respondWithArticle(res, article, usedBefore);
  } catch (err) {
    console.error("[featured-article/lookup]", err);
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Unknown error" });
  }
});
