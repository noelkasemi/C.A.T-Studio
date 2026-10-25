import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createArticleStore } from "../src/article/articleStore.js";

test("store: editing a brief keeps the original once, and revert restores it", async () => {
  const store = createArticleStore(path.join(await mkdtemp(path.join(os.tmpdir(), "brief-")), "articles.json"));
  const brief = await store.saveBrief("c1", { title: "T", primaryKeyword: "k", markdown: "# Original", dossier: {}, competitorVerdict: "", keywordPool: [], aeoPrompts: [] });
  await store.updateBriefText("c1", brief.id, { markdown: "# Edit 1" });
  const second = await store.updateBriefText("c1", brief.id, { markdown: "# Edit 2" });
  assert.equal(second?.markdown, "# Edit 2");
  assert.equal(second?.originalMarkdown, "# Original");
  assert.ok(second?.editedAt);
  const reverted = await store.updateBriefText("c1", brief.id, { revert: true });
  assert.equal(reverted?.markdown, "# Original");
  assert.equal(reverted?.originalMarkdown, undefined);
  assert.equal((await store.getBrief("c1", brief.id))?.markdown, "# Original");
  assert.equal(await store.updateBriefText("c1", "missing", { markdown: "x" }), undefined);
});
