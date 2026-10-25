// One definition of what a good internal-link anchor is, shared by the brief check (src/seo/briefLinkLint.ts) and the article scorer
// (src/article/ruleChecks.ts) so the two can't drift apart.

/** Anchors are 3 to 7 words: a natural keyword phrase that names the target topic. */
export const ANCHOR_MIN_WORDS = 3;
export const ANCHOR_MAX_WORDS = 7;

export const GENERIC_ANCHORS = ["click here", "read more", "see this", "learn more", "read our article", "our article covers this", "this page", "here"];

/**
 * Signposting: introducing a link as something to go and read ("is available in our explainer on...", "see our guide",
 * "click here"). The link should be an ordinary word group inside a sentence that makes its own point.
 */
export const SIGNPOST_RE =
  /\b(click here|read more|learn more|find out more|for more information|see (?:our|more|here)|view our|check out(?: our)?|read our|(?:in|on|from) our (?:explainer|article|guide|post|blog post|breakdown|resource)|our (?:explainer|article|guide|blog post) (?:on|about|covers|explains)|(?:is|are) available (?:in|on|at)|available in our|a deeper (?:breakdown|dive|look)|for a deeper)\b/i;

export const wordCount = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);

export type AnchorProblem = "too short" | "too long" | "generic anchor";

/** What is wrong with one anchor's text on its own, or null when it's fine. */
export function anchorProblem(anchor: string): AnchorProblem | null {
  const text = anchor.trim().toLowerCase().replace(/[.,;:!?]+$/, "");
  if (GENERIC_ANCHORS.includes(text)) return "generic anchor";
  const n = wordCount(anchor);
  if (n < ANCHOR_MIN_WORDS) return "too short";
  if (n > ANCHOR_MAX_WORDS) return "too long";
  return null;
}
