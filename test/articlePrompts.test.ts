import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fillTemplate } from "../src/prompts/loader.js";
import { competitorsBlock, internalLinksBlock, parseJudge } from "../src/article/articleAgent.js";

const P = (f: string) => readFile(path.join(import.meta.dirname, "..", "prompts", f), "utf8");
const SHARED = ["client_name", "client_domain", "today", "client_guidelines", "article_guidelines", "article_rules", "content_rules", "banned_language", "brief", "research_dossier", "internal_links", "competitor_articles", "primary_keyword", "extra_facts", "unsupported_claims", "previous_author_quotes"];
const fill = (extra: string[]) => Object.fromEntries([...SHARED, ...extra].map((k) => [k, `<<${k}>>`]));

test("write, revise and judge prompts fill with exactly the values the agent supplies", async () => {
  for (const [file, extra] of [["article-write.md", []], ["article-revise.md", ["gaps", "instruction", "article"]], ["article-judge.md", ["rule_summary", "schema_block", "article", "previous_gaps"]]] as const) {
    const out = fillTemplate(await P(file), fill([...extra]));
    assert.ok(!/\{\{\w+\}\}/.test(out), `${file} left a placeholder`);
  }
  assert.throws(() => fillTemplate("{{missing}}", {}), /Missing value/);
});

test("competitor article analysis prompt fills", async () => {
  const out = fillTemplate(await P("competitor-article-analysis.md"), { client_name: "C", keyword: "k", results: "r", bar: "b" });
  assert.ok(out.includes("Return only JSON"));
});

test("universal rules carry the mandatory output format", async () => {
  const rules = await P("_shared/article-writing-rules.md");
  for (const needle of ["title_tag:", "meta_description:", "slug:", "alt:", "INTERNAL LINK LIBRARY", "NEEDS DATA", "AUTHOR BLOCK"]) assert.ok(rules.includes(needle), needle);
});

test("internal link and competitor blocks", () => {
  assert.match(internalLinksBlock([]), /library is empty/);
  assert.match(internalLinksBlock([{ url: "https://s.com/a", title: "A", description: "d" }]), /A: https:\/\/s.com\/a/);
  assert.match(competitorsBlock([]), /No ranking articles/);
});

test("parseJudge keeps valid dimensions, clamps scores, tolerates junk", () => {
  assert.equal(parseJudge(null), null);
  assert.equal(parseJudge({ dimensions: [{ key: "nope", score: 5 }] }), null);
  const e = parseJudge({ dimensions: [{ key: "human_voice", score: 140, note: "n" }, { key: "trust", score: 60 }], strengths: ["s", 3 as any], gaps: [{ issue: "i", fix: "f" }, { issue: "", fix: "x" }], vs_competitors: ["v"] });
  assert.equal(e?.dimensions[0].score, 100);
  assert.equal(e?.score, 80);
  assert.equal(e?.gaps.length, 1);
  assert.deepEqual(e?.strengths, ["s"]);
});
