/** Extracts a JSON value from an agent's final text, tolerating fences and surrounding prose. */
export function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();

  // Fast path: the whole response is JSON, optionally wrapped in a fence.
  const wholeFence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  const candidates = [wholeFence ? wholeFence[1] : trimmed];

  // The model sometimes adds explanatory prose around the JSON despite
  // "Nothing else" (seen on the harder judgment prompts, e.g.
  // filler-selection.md) — pull a fenced block from anywhere in the text.
  const anyFence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (anyFence) candidates.push(anyFence[1]);

  // Or a bare top-level array/object embedded in prose, no fence at all.
  const bareArray = trimmed.match(/\[[\s\S]*\]/);
  if (bareArray) candidates.push(bareArray[0]);
  const bareObject = trimmed.match(/\{[\s\S]*\}/);
  if (bareObject) candidates.push(bareObject[0]);

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }

  // Some prompts (e.g. description.md) ask for "a single string" and the
  // model reasonably returns plain text rather than a JSON string literal.
  return trimmed;
}
