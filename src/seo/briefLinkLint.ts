import { ANCHOR_MAX_WORDS, ANCHOR_MIN_WORDS, SIGNPOST_RE, anchorProblem } from "../article/anchorRules.js";

export type BriefLinkIssue = { heading: string; anchor: string | null; problem: string };

/** The anchor the brief names, in any of the quote styles a model uses (straight, curly, or a stray closing quote that opens it). */
function anchorOf(line: string): string | null {
  const m = line.match(/Anchor:\s*["“”']([^"“”'|→]+?)["“”']/i);
  return m ? m[1].trim() : null;
}

/**
 * Checks every "Internal link" line of a generated brief against the anchor rules (3-7 word keyword phrase, no generic anchor, no
 * signposting like "available in our explainer"). The prompts ask for this already; this is the safety net for when the model
 * still slips, so a bad anchor is flagged before it reaches the article writer.
 */
export function lintBriefLinks(markdown: string): BriefLinkIssue[] {
  const issues: BriefLinkIssue[] = [];
  let heading = "Outline";
  for (const line of markdown.split(/\r?\n/)) {
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      heading = h[1].replace(/\*+/g, "").trim();
      continue;
    }
    const m = line.match(/\*\*Internal link:?\*\*:?\s*(.*)$/i);
    if (!m) continue;
    const body = m[1].trim();
    if (/^none\b/i.test(body)) continue;

    const anchor = anchorOf(body);
    if (!anchor) {
      issues.push({ heading, anchor: null, problem: "no anchor given" });
    } else {
      const p = anchorProblem(anchor);
      if (p === "too long") issues.push({ heading, anchor, problem: `${anchor.split(/\s+/).length} words (use ${ANCHOR_MIN_WORDS}-${ANCHOR_MAX_WORDS})` });
      else if (p === "too short") issues.push({ heading, anchor, problem: `only ${anchor.split(/\s+/).length} word${anchor.split(/\s+/).length === 1 ? "" : "s"} (use ${ANCHOR_MIN_WORDS}-${ANCHOR_MAX_WORDS})` });
      else if (p) issues.push({ heading, anchor, problem: "generic anchor" });
    }
    const sign = body.match(SIGNPOST_RE);
    if (sign) issues.push({ heading, anchor, problem: `signposting ("${sign[0]}")` });
  }
  return issues;
}

/** A visible note for the top of the brief, or "" when every link follows the rules. */
export function briefLinkWarning(markdown: string): string {
  const issues = lintBriefLinks(markdown);
  if (issues.length === 0) return "";
  const lines = issues.map((i) => `- ${i.heading}: ${i.anchor ? `"${i.anchor}" ` : ""}${i.problem}`).join("\n");
  return (
    `**Link check:** ${issues.length} internal link problem${issues.length === 1 ? "" : "s"} in this brief. ` +
    `Anchors must be 3-7 word keyword phrases inside a sentence that makes its own point, never "click here" or "our explainer" style signposting. ` +
    `Rewrite these before writing the article:\n${lines}\n\n`
  );
}

const HEADING_RANGE: Record<string, [number, number]> = { H1: [50, 60], H2: [40, 65], H3: [30, 60] };

/**
 * The outline gives every heading as "### H2 | text | character count", and the model's count is often wrong. This measures the real
 * text. The H1 must sit inside its 50-60 range; H2 and H3 only warrant a note when they break the hard 25-70 limit.
 */
export function briefHeadingLengthWarning(markdown: string): string {
  const bad: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(/^###\s+(H[123])\s*\|\s*(.+?)\s*\|\s*\d+\s*$/);
    if (!m) continue;
    const [level, text] = [m[1], m[2].replace(/\*+/g, "").trim()];
    const [min, max] = HEADING_RANGE[level];
    const n = text.length;
    const outside = level === "H1" ? n < min || n > max : n < 25 || n > 70;
    if (outside) bad.push(`- ${level} "${text}" is ${n} characters (target ${min}-${max})`);
  }
  return bad.length ? `**Heading length check:** ${bad.length} heading${bad.length === 1 ? "" : "s"} outside the length targets. Adjust ${bad.length === 1 ? "it" : "them"} before writing the article:\n${bad.join("\n")}\n\n` : "";
}
