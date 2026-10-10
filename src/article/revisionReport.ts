// An honest before/after for a revision. A revision isn't "better" just because it is newer: this says which flagged problems
// were really fixed, which checks moved up or down, and what is still open, so a flat score explains itself.
import type { ArticleScore } from "./scoring.js";

export type CheckMove = { source: "Rules" | "Structure" | "Editor"; label: string; before: number; after: number };
export type ProblemStatus = "resolved" | "partial" | "unresolved";
export type ProblemOutcome = { source: "Rules" | "Structure" | "Editor"; issue: string; status: ProblemStatus; note: string };

export type RevisionReport = {
  overallBefore: number;
  overallAfter: number;
  parts: { structure: [number, number]; rules: [number, number]; editorial: [number | null, number | null]; schema?: [number, number] };
  /** Checks that rose or fell by 5 points or more (0-100). */
  improved: CheckMove[];
  regressed: CheckMove[];
  /** Each problem flagged on the previous version and whether this version fixed it. */
  problems: ProblemOutcome[];
  /** One honest sentence on what happened. */
  summary: string;
};

const MOVE = 5;
const pct = (v: number) => Math.round(v * 100);

function moves(prev: ArticleScore, next: ArticleScore): CheckMove[] {
  const out: CheckMove[] = [];
  for (const r of next.rules) {
    const p = prev.rules.find((x) => x.key === r.key);
    if (p) out.push({ source: "Rules", label: r.label, before: pct(p.value), after: pct(r.value) });
  }
  for (const c of next.structure.components) {
    if (c.key === "search") continue;
    const p = prev.structure.components.find((x) => x.key === c.key);
    if (p) out.push({ source: "Structure", label: c.label, before: pct(p.value), after: pct(c.value) });
  }
  for (const d of next.editorial?.dimensions ?? []) {
    const p = prev.editorial?.dimensions.find((x) => x.key === d.key);
    if (p) out.push({ source: "Editor", label: d.label, before: p.score, after: d.score });
  }
  return out;
}

/** What happened to each problem the previous version was flagged for. Rule and structure problems are measured exactly; editor problems are the editor's own verdict. */
function problemOutcomes(prev: ArticleScore, next: ArticleScore): ProblemOutcome[] {
  const out: ProblemOutcome[] = [];
  for (const p of prev.rules) {
    if (p.value >= 0.8 || p.key === "markers") continue;
    const n = next.rules.find((x) => x.key === p.key);
    if (!n) continue;
    const status: ProblemStatus = n.value >= 0.8 ? "resolved" : n.value >= p.value + 0.1 ? "partial" : "unresolved";
    out.push({ source: "Rules", issue: p.label, status, note: `${pct(p.value)} to ${pct(n.value)}. ${n.value < 0.8 ? n.detail : ""}`.trim() });
  }
  for (const p of prev.structure.gaps) {
    if (p.key === "search") continue;
    const n = next.structure.components.find((x) => x.key === p.key);
    if (!n) continue;
    const status: ProblemStatus = n.value >= 0.5 ? "resolved" : n.value >= p.value + 0.1 ? "partial" : "unresolved";
    out.push({ source: "Structure", issue: p.label, status, note: `${pct(p.value)} to ${pct(n.value)}. ${n.value < 0.5 ? n.detail : ""}`.trim() });
  }
  for (const f of next.editorial?.fixCheck ?? []) out.push({ source: "Editor", issue: f.issue, status: f.status, note: f.note });
  return out;
}

export function summarize(r: Pick<RevisionReport, "overallBefore" | "overallAfter" | "improved" | "regressed" | "problems">): string {
  const delta = r.overallAfter - r.overallBefore;
  const resolved = r.problems.filter((p) => p.status === "resolved").length;
  const open = r.problems.filter((p) => p.status !== "resolved").length;
  const head = delta > 0 ? `The score rose ${delta} point${delta === 1 ? "" : "s"}.` : delta < 0 ? `The score fell ${-delta} point${delta === -1 ? "" : "s"}.` : "The score did not change.";
  const fixed = r.problems.length ? ` ${resolved} of ${r.problems.length} flagged problem${r.problems.length === 1 ? " was" : "s were"} resolved${open ? `, ${open} ${open === 1 ? "is" : "are"} still open` : ""}.` : "";
  const worse = r.regressed.length ? ` ${r.regressed.length} check${r.regressed.length === 1 ? "" : "s"} got worse (${r.regressed.slice(0, 3).map((m) => m.label).join(", ")}).` : "";
  const better = r.improved.length ? ` ${r.improved.length} improved.` : "";
  return `${head}${fixed}${better}${worse}`;
}

export function buildReport(prev: ArticleScore, next: ArticleScore): RevisionReport {
  const all = moves(prev, next);
  const improved = all.filter((m) => m.after - m.before >= MOVE).sort((a, b) => b.after - b.before - (a.after - a.before));
  const regressed = all.filter((m) => m.before - m.after >= MOVE).sort((a, b) => b.before - b.after - (a.before - a.after));
  const problems = problemOutcomes(prev, next);
  const base = {
    overallBefore: prev.overall,
    overallAfter: next.overall,
    parts: {
      structure: [prev.parts.structure, next.parts.structure] as [number, number],
      rules: [prev.parts.rules, next.parts.rules] as [number, number],
      editorial: [prev.parts.editorial, next.parts.editorial] as [number | null, number | null],
      ...(prev.parts.schema != null && next.parts.schema != null ? { schema: [prev.parts.schema, next.parts.schema] as [number, number] } : {}),
    },
    improved,
    regressed,
    problems,
  };
  return { ...base, summary: summarize(base) };
}
