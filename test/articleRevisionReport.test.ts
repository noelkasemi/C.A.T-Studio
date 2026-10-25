import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, summarize } from "../src/article/revisionReport.js";
import { collectGaps, parseJudgeForTest } from "./helpers/score.js";
import type { ArticleScore } from "../src/article/scoring.js";

const mk = (over: Partial<ArticleScore> & { ruleVals?: Record<string, number>; editor?: Record<string, number> }): ArticleScore => {
  const rules = ["banned", "anchors", "vague", "markers"].map((key) => ({ key, label: key, weight: 5, value: over.ruleVals?.[key] ?? 1, detail: key + " detail", advice: "a", items: [] }));
  const dims = Object.entries(over.editor ?? { human_voice: 80 }).map(([key, score]) => ({ key, label: key, score, note: "" }));
  return {
    overall: over.overall ?? 80, band: "high", parts: { structure: 90, rules: 90, editorial: 80, ...(over.parts ?? {}) },
    structure: { components: [{ key: "author", label: "Author", weight: 9, value: 0.7, points: 6, detail: "d", advice: "a" }], strengths: [], gaps: over.structure?.gaps ?? [] },
    rules, editorial: over.editorial === undefined ? { dimensions: dims, strengths: [], gaps: [], vsCompetitors: [], score: 80 } : over.editorial,
    comparison: null, aiPhrases: [], needsInput: [], words: 1000, scoredAt: "",
  } as unknown as ArticleScore;
};

test("a fixed rule problem is reported as resolved and the score movement is explained", () => {
  const prev = mk({ overall: 80, ruleVals: { anchors: 0.2 } });
  const next = mk({ overall: 83, ruleVals: { anchors: 1 } });
  const r = buildReport(prev, next);
  assert.equal(r.problems.find((p) => p.issue === "anchors")?.status, "resolved");
  assert.ok(r.improved.some((m) => m.label === "anchors"));
  assert.match(r.summary, /rose 3 points/);
  assert.match(r.summary, /1 of 1 flagged problem was resolved/);
});

test("an unfixed problem and a regression are both reported, and a flat score says so", () => {
  const prev = mk({ overall: 85, ruleVals: { vague: 0.5, banned: 1 } });
  const next = mk({ overall: 85, ruleVals: { vague: 0.52, banned: 0.6 } });
  const r = buildReport(prev, next);
  assert.equal(r.problems.find((p) => p.issue === "vague")?.status, "unresolved");
  assert.ok(r.regressed.some((m) => m.label === "banned"));
  assert.match(r.summary, /did not change/);
  assert.match(r.summary, /still open/);
  assert.match(r.summary, /got worse \(banned\)/);
});

test("unfinished-fact markers are not counted as problems a revision can fix", () => {
  const r = buildReport(mk({ ruleVals: { markers: 0 } }), mk({ ruleVals: { markers: 0 } }));
  assert.equal(r.problems.length, 0);
});

test("editor fix_check verdicts flow into the report", () => {
  const next = mk({ editorial: { dimensions: [{ key: "human_voice", label: "Human voice", score: 82, note: "" }], strengths: [], gaps: [], vsCompetitors: [], score: 82, fixCheck: [{ issue: "intro too long", status: "resolved", note: "now 2 sentences" }, { issue: "closing flat", status: "unresolved", note: "same ending" }] } });
  const r = buildReport(mk({}), next);
  assert.deepEqual(r.problems.filter((p) => p.source === "Editor").map((p) => p.status), ["resolved", "unresolved"]);
  assert.equal(summarize({ ...r, overallAfter: r.overallBefore }).includes("1 of 2"), true);
});

test("only major editor gaps are in the fix list; minor ones are polish", () => {
  const s = mk({ editorial: { dimensions: [], strengths: [], vsCompetitors: [], score: 80, gaps: [{ issue: "big", where: "", fix: "f", severity: "major" }, { issue: "small", where: "", fix: "f", severity: "minor" }, { issue: "legacy", where: "", fix: "f" }] } });
  assert.deepEqual(collectGaps(s).map((g) => g.issue), ["big", "legacy"]);
});

test("the judge parser keeps severity and fix_check", () => {
  const e = parseJudgeForTest({ dimensions: [{ key: "trust", score: 70, note: "n" }], gaps: [{ issue: "i", fix: "f", severity: "minor" }, { issue: "j", fix: "g" }], fix_check: [{ issue: "x", status: "partial", note: "n" }, { issue: "y", status: "bogus" }] });
  assert.deepEqual(e?.gaps.map((g) => g.severity), ["minor", "major"]);
  assert.deepEqual(e?.fixCheck?.map((f) => f.status), ["partial"]);
});
