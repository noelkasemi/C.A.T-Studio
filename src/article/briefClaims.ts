// The writer has no web access, so a brief that cites a figure the research dossier doesn't hold sets it up to fail: it either
// invents a source or leaves a weak one in. This finds those claims so they can be searched and verified (or written around).

const YEAR = /^(19|20)\d{2}$/;

/** Figure-like numbers in a line: percentages, money, decimals and anything 3+ digits, minus bare years. Commas are stripped. */
export function figureTokens(text: string): string[] {
  return (text.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? [])
    .map((t) => t.replace(/[$,%]/g, "").replace(/\.$/, ""))
    .filter((t) => (t.includes(".") || t.length >= 3 || /%|percent/i.test(text)) && !YEAR.test(t) && t.length > 0 && Number(t) > 0 && t.length >= 2);
}

const norm = (s: string) => s.replace(/,/g, "");

/** Brief claims (Sources table rows and "Must include" lines) whose figures are not in the evidence text. Returns researchable need strings. */
export function findUnsupportedClaims(briefMarkdown: string, evidence: string): string[] {
  const hay = norm(evidence);
  const out = new Map<string, string>();
  let inSources = false;
  for (const raw of briefMarkdown.split("\n")) {
    const line = raw.trim();
    if (/^##\s/.test(line)) inSources = /^##\s+sources to cite/i.test(line);
    let claim = "";
    if (inSources && line.startsWith("|") && !/^\|[\s:|-]+\|$/.test(line)) {
      const cells = line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (/^exact figure$/i.test(cells[0] ?? "")) continue;
      claim = [cells[0], cells[1]].filter(Boolean).join(" from ");
    } else {
      const m = line.match(/^-\s*\*\*Must include:\*\*\s*(.*)$/i);
      if (m) claim = m[1];
    }
    if (!claim || /NEEDS DATA|VERIFY/i.test(claim)) continue;
    const tokens = figureTokens(claim);
    if (!tokens.length || tokens.every((t) => hay.includes(t))) continue;
    const need = claim.replace(/\s+/g, " ").replace(/["“”]/g, "").slice(0, 200).trim();
    if (need.length >= 12) out.set(need.toLowerCase(), need);
  }
  return [...out.values()].slice(0, 8);
}

/** The block the writer and reviser receive. */
export function unsupportedBlock(claims: string[]): string {
  return claims.length ? claims.map((c) => `- ${c}`).join("\n") : "None. Every figure in the brief is in the research.";
}
