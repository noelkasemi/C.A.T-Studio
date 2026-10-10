import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { extractNeeds, extraFactsBlock, figureAppearsOnPage, mergeUnavailable } from "../src/article/gapResearch.js";
import { createArticleStore } from "../src/article/articleStore.js";

test("extractNeeds finds distinct requests, trims commentary, splits client-supplied ones", () => {
  const text = [
    'NEEDS DATA: a financial-advisor-specific average CAC figure" if the writer is tempted to add one, none exists',
    "NEEDS DATA: channel-specific CAC or CPL benchmark for financial advisor marketing",
    "NEEDS DATA: channel-specific CAC or CPL benchmark for financial advisor marketing",
    "NEEDS DATA: Simona's CFP LinkedIn profile URL for the byline and bio link",
    "NEEDS DATA and left out of the final draft, not filled in.",
    "NEEDS DATA: a financial-advisor LTV:CAC benchmark. More text follows here.",
  ].join("\n");
  const { researchable, clientSupplied } = extractNeeds(text);
  assert.deepEqual(researchable, ["a financial-advisor-specific average CAC figure", "channel-specific CAC or CPL benchmark for financial advisor marketing", "a financial-advisor LTV:CAC benchmark"]);
  assert.equal(clientSupplied.length, 1);
  assert.match(clientSupplied[0], /LinkedIn/);
});

test("figureAppearsOnPage needs every number on the page (commas ignored)", () => {
  const page = "Our survey found the average cost to acquire a client was $3,350 in 2025, up 12.5% on the year.";
  assert.equal(figureAppearsOnPage("$3,350", page), true);
  assert.equal(figureAppearsOnPage("12.5%", page), true);
  assert.equal(figureAppearsOnPage("$4,100", page), false);
  assert.equal(figureAppearsOnPage("about $3,350 or 14%", page), false, "one wrong number fails it");
  assert.equal(figureAppearsOnPage("a lot", page), false, "no numbers, nothing to confirm");
});

test("extraFactsBlock separates verified facts from needs to write around", () => {
  assert.match(extraFactsBlock([], []), /^None/);
  const out = extraFactsBlock(
    [{ need: "avg CAC", figure: "$3,350", scope: "all-industry", quote: "q", url: "https://x.com/a", publisher: "X", source: "Report", year: "2025" }],
    [{ need: "referral share benchmark", reason: "none" }],
  );
  assert.match(out, /VERIFIED EXTRA FACTS/);
  assert.match(out, /\$3,350 \(scope: all-industry\)/);
  assert.match(out, /NOT AVAILABLE/);
  assert.match(out, /do NOT write a NEEDS DATA marker/i);
});

test("mergeUnavailable folds sub-points of one request into a single entry", () => {
  const out = mergeUnavailable([
    { need: "channel CAC benchmark", reason: "Kitces figures conflict." },
    { need: "channel CAC benchmark | Cost per lead", reason: "Only vendors publish it." },
    { need: "channel CAC benchmark | Cost per lead", reason: "Only vendors publish it." },
    { need: "LTV:CAC ratio", reason: "None published." },
  ]);
  assert.deepEqual(out.map((u) => u.need), ["channel CAC benchmark", "LTV:CAC ratio"]);
  assert.match(out[0].reason, /conflict.*vendors/);
  assert.equal(out[0].reason.split("vendors").length, 2, "the repeated reason isn't duplicated");
});

test("store: gap facts merge, and a need that is later found leaves the unavailable list", async () => {
  const store = createArticleStore(path.join(await mkdtemp(path.join(os.tmpdir(), "gap-")), "a.json"));
  const brief = await store.saveBrief("c", { title: "T", primaryKeyword: "k", markdown: "m", dossier: null, competitorVerdict: "", keywordPool: [], aeoPrompts: [] });
  const fact = (need: string) => ({ need, figure: "1", scope: "other" as const, quote: "", url: "https://x.com", publisher: "", source: "", year: "" });
  await store.addBriefGaps("c", brief.id, { facts: [fact("a")], unavailable: [{ need: "b", reason: "r" }, { need: "c", reason: "r" }] });
  const after = await store.addBriefGaps("c", brief.id, { facts: [fact("b")], unavailable: [{ need: "c", reason: "again" }] });
  assert.deepEqual(after?.gapFacts?.map((f) => f.need).sort(), ["a", "b"]);
  assert.deepEqual(after?.unavailable?.map((u) => u.need), ["c"]);
  assert.equal(await store.addBriefGaps("c", "missing", { facts: [], unavailable: [] }), undefined);
});
