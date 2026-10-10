// Deterministic checks of a draft against the SEO content rules and banned language. No model involved, so they are
// free, instant and repeatable. Each check returns a 0-1 value; scoring.ts weighs them. Pure functions.
import { countWords, extractHeadings, extractLinks, markdownToText, type ArticleMeta } from "./markdown.js";
import { ANCHOR_MAX_WORDS, ANCHOR_MIN_WORDS, SIGNPOST_RE } from "./anchorRules.js";

export type RuleCheck = {
  key: string;
  label: string;
  weight: number;
  /** 0-1 */
  value: number;
  /** What was measured, in plain words. */
  detail: string;
  /** What to do when it is weak. */
  advice: string;
  /** Concrete offenders (quoted phrases, headings, URLs) so the reviser and the reader can find them. */
  items: string[];
};

const BANNED_WORDS = [
  "delve", "tapestry", "realm", "multifaceted", "paramount", "myriad", "boast", "robust", "seamless", "vibrant", "landscape", "journey",
  "unlock", "unleash", "elevate", "foster", "leverage", "utilize", "facilitate", "comprehensive", "holistic", "dynamic", "cutting-edge",
  "game-changing", "testament", "underscore", "pivotal", "intricate", "nuanced", "bespoke", "empower", "transformative", "groundbreaking", "navigate",
];
const BANNED_PHRASES = [
  "it's worth noting", "it is worth noting", "in today's", "at the end of the day", "when it comes to", "picture this",
  "imagine a world where", "experts agree", "studies show", "many argue", "research suggests", "widely regarded as", "built different",
  "mission-critical", "battle-tested", "industry-leading", "purpose-built", "turn-key", "best-in-class", "future-proof", "results-driven",
  "next-generation", "end-to-end", "pull back the curtain", "hold space", "not just about", "it's not just", "it is not just",
];
const FORMAL_CONNECTIVES = ["moreover", "furthermore", "additionally", "nevertheless"];
const VAGUE_QUANTIFIERS = ["many", "a lot", "several", "significant", "significantly", "often", "numerous", "various", "a number of"];
const BANNED_ANCHORS = ["click here", "read more", "see this", "learn more", "read our article", "our article covers this", "this page", "here"];

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (w: string) => new RegExp(`(?<![\\w-])${escapeRe(w)}(?![\\w-])`, "gi");

/** Every banned word/phrase hit with a short excerpt, for scoring and for highlighting in the UI. */
export function findBannedLanguage(text: string): { phrase: string; excerpt: string }[] {
  const hits: { phrase: string; excerpt: string }[] = [];
  for (const term of [...BANNED_WORDS, ...BANNED_PHRASES]) {
    for (const m of text.matchAll(wordRe(term))) {
      const i = m.index ?? 0;
      hits.push({ phrase: m[0].toLowerCase(), excerpt: text.slice(Math.max(0, i - 40), i + term.length + 40).replace(/\s+/g, " ").trim() });
    }
  }
  // "not just X but Y" sentence shape
  for (const m of text.matchAll(/\bnot just\b[^.!?]{0,80}\bbut\b/gi)) hits.push({ phrase: "not just … but", excerpt: m[0].slice(0, 100) });
  return hits;
}

export type RuleInput = {
  body: string;
  meta: ArticleMeta;
  primaryKeyword: string;
  /** Lowercased, normalised URLs of the client's real blog pages (from the crawler). */
  knownInternalUrls: Set<string>;
  siteHost: string;
};

export const normalizeUrl = (href: string, siteHost: string): string => {
  try {
    const u = new URL(href, `https://${siteHost}`);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return href.toLowerCase();
  }
};

const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 3);

/** Sentences from running prose only: headings, table rows, the byline and rules are not sentences. */
export function proseSentences(markdown: string): string[] {
  const out: string[] = [];
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || line.startsWith("|") || /^---/.test(line) || /^(\*\*|_)?By\s.*(Last updated|\|)/i.test(line)) continue;
    const text = markdownToText(line.replace(/^\s*([-*]|\d+[.)])\s+/, ""));
    if (text) out.push(...sentences(text));
  }
  return out;
}

const KW_STOP = new Set(["for", "the", "a", "an", "of", "to", "in", "on", "and", "with", "your", "how", "what", "is", "are", "do", "does", "should", "you"]);
const stem = (w: string) => w.replace(/ies$/, "y").replace(/s$/, "");
const contentTokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !KW_STOP.has(w)).map(stem);

/** Does the text use the keyword? Exact phrase, or every content word of it (plurals folded), so natural headings count. */
export function mentionsKeyword(text: string, keyword: string): boolean {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return true;
  if (text.toLowerCase().includes(kw)) return true;
  const have = new Set(contentTokens(text));
  const want = contentTokens(kw);
  return want.length > 0 && want.every((w) => have.has(w));
}

export function runRuleChecks(input: RuleInput): RuleCheck[] {
  const { body, meta, primaryKeyword, knownInternalUrls, siteHost } = input;
  const text = markdownToText(body);
  const words = countWords(text);
  const per1k = (n: number) => (words ? (n / words) * 1000 : 0);
  const headings = extractHeadings(body);
  const kw = primaryKeyword.trim().toLowerCase();
  const checks: RuleCheck[] = [];
  const add = (c: Omit<RuleCheck, "items"> & { items?: string[] }) => checks.push({ items: [], ...c });

  // --- banned language ---
  const banned = findBannedLanguage(text);
  const connectiveHits = FORMAL_CONNECTIVES.flatMap((w) => [...text.matchAll(wordRe(w))].map((m) => m[0].toLowerCase()));
  const paragraphs = body.split(/\n\s*\n/);
  const connectivesOverLimit = paragraphs.filter((p) => FORMAL_CONNECTIVES.reduce((n, w) => n + [...p.matchAll(wordRe(w))].length, 0) > 1).length;
  const bannedCount = banned.length + connectivesOverLimit;
  add({
    key: "banned", label: "No AI-sounding language", weight: 16,
    value: clamp(1 - bannedCount / 4),
    detail: bannedCount ? `${bannedCount} banned word${bannedCount === 1 ? "" : "s"} or phrase${bannedCount === 1 ? "" : "s"} found` : "No banned words or phrases found",
    advice: "Rewrite each flagged phrase the way a person would say it. Plain verbs, no filler.",
    items: [...new Set(banned.map((b) => `"${b.phrase}" in: …${b.excerpt}…`)), ...(connectiveHits.length && connectivesOverLimit ? [`Stacked connectives (${[...new Set(connectiveHits)].join(", ")}): one per paragraph at most`] : [])].slice(0, 12),
  });

  // --- em dashes ---
  const dashes = (body.match(/—|–/g) ?? []).length;
  add({
    key: "dashes", label: "No em dashes", weight: 5,
    value: clamp(1 - dashes / 3),
    detail: dashes ? `${dashes} em or en dash${dashes === 1 ? "" : "es"}` : "No em dashes",
    advice: "Replace each dash with a period or a comma.",
  });

  // --- vague quantifiers ---
  const vague = VAGUE_QUANTIFIERS.flatMap((w) => [...text.matchAll(wordRe(w))].map((m) => m[0].toLowerCase()));
  add({
    key: "vague", label: "Exact numbers, not vague quantifiers", weight: 8,
    value: clamp(1 - per1k(vague.length) / 4),
    detail: vague.length ? `${vague.length} vague quantifier${vague.length === 1 ? "" : "s"} (${[...new Set(vague)].slice(0, 5).join(", ")})` : "No vague quantifiers",
    advice: 'Replace "many", "several", "often" with the exact figure and its source, or cut the claim.',
    items: [...new Set(vague)],
  });

  // --- headings: lengths ---
  const range = (level: number): [number, number] => (level === 1 ? [50, 60] : level === 2 ? [40, 65] : [30, 60]);
  const sized = headings.filter((h) => h.level <= 3);
  const badLen = sized.filter((h) => {
    const [lo, hi] = range(h.level);
    return h.text.length < lo || h.text.length > hi;
  });
  add({
    key: "heading_length", label: "Heading lengths", weight: 7,
    value: sized.length ? clamp(1 - badLen.length / sized.length) : 0,
    detail: sized.length ? `${sized.length - badLen.length} of ${sized.length} headings are inside the length targets (H1 50-60, H2 40-65, H3 30-60)` : "No headings found",
    advice: "Reword the flagged headings to the target length. Keep the keyword and the entity.",
    items: badLen.slice(0, 8).map((h) => `H${h.level} (${h.text.length} chars): ${h.text}`),
  });

  // --- headings: hierarchy ---
  const h1s = headings.filter((h) => h.level === 1).length;
  const skips = headings.some((h, i) => i > 0 && h.level - headings[i - 1].level > 1);
  add({
    key: "hierarchy", label: "Heading hierarchy", weight: 4,
    value: (h1s === 1 ? 0.6 : 0) + (skips ? 0 : 0.4),
    detail: `${h1s} H1${skips ? ", skips a heading level" : ", no skipped levels"}`,
    advice: "Exactly one H1, then H2, then H3, never skipping a level.",
  });

  // --- keyword placement ---
  const h1 = headings.find((h) => h.level === 1)?.text ?? "";
  const first100 = text.split(/\s+/).slice(0, 100).join(" ");
  const kwCount = kw ? [...text.toLowerCase().matchAll(new RegExp(escapeRe(kw), "g"))].length : 0;
  const perHundred = words ? (kwCount / words) * 100 : 0;
  const parts = [
    { ok: mentionsKeyword(h1, kw), label: "H1" },
    { ok: mentionsKeyword(meta.titleTag, kw), label: "title tag" },
    { ok: mentionsKeyword(meta.metaDescription, kw), label: "meta description" },
    { ok: mentionsKeyword(first100, kw), label: "first 100 words" },
    { ok: headings.some((h) => h.level === 2 && mentionsKeyword(h.text, kw)), label: "an H2" },
  ];
  const missing = parts.filter((p) => !p.ok).map((p) => p.label);
  const stuffed = perHundred > 1.6;
  add({
    key: "keyword", label: "Primary keyword placement", weight: 9,
    value: clamp(parts.filter((p) => p.ok).length / parts.length - (stuffed ? 0.3 : 0)),
    detail: `"${primaryKeyword}" used ${kwCount}x (${perHundred.toFixed(1)} per 100 words)${missing.length ? `; missing from ${missing.join(", ")}` : "; present in every key place"}${stuffed ? "; reads as stuffed" : ""}`,
    advice: "Put the primary keyword in the H1, title tag, meta description, the first 100 words and one H2. About once per 100-150 words elsewhere, with variations.",
  });

  // --- sentence length ---
  const sents = proseSentences(body);
  const lens = sents.map((s) => s.split(/\s+/).length);
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const long = sents.filter((s, i) => lens[i] > 30);
  add({
    key: "sentence_length", label: "Short, direct sentences", weight: 8,
    value: lens.length ? clamp(1 - Math.max(0, avg - 18) / 10 - long.length / (lens.length * 0.5)) : 0,
    detail: lens.length ? `Average ${avg.toFixed(1)} words per sentence (target 12-20); ${long.length} over 30 words` : "No sentences found",
    advice: "Split sentences over 30 words. One fact per sentence.",
    items: long.slice(0, 5).map((s) => s.slice(0, 140) + (s.length > 140 ? "…" : "")),
  });

  // --- bold used on whole sentences ---
  const bolds = [...body.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]);
  const longBold = bolds.filter((b) => b.split(/\s+/).length > 10);
  add({
    key: "bold", label: "Bold only the key answer", weight: 3,
    value: bolds.length ? clamp(1 - longBold.length / bolds.length) : 0.8,
    detail: bolds.length ? `${bolds.length} bold span${bolds.length === 1 ? "" : "s"}, ${longBold.length} longer than 10 words` : "No bold text (fine, but key figures can be bolded)",
    advice: "Bold only the key words or numbers inside a sentence, never whole sentences.",
    items: longBold.slice(0, 4),
  });

  // --- metadata ---
  const slugOk = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meta.slug) && meta.slug.length > 0 && meta.slug.length < 60 && (!kw || meta.slug.includes(kw.replace(/\s+/g, "-").split("-")[0]));
  const titleOk = meta.titleTag.length >= 50 && meta.titleTag.length <= 60;
  const descOk = meta.metaDescription.length >= 140 && meta.metaDescription.length <= 155;
  add({
    key: "metadata", label: "Title tag, meta description, slug", weight: 6,
    value: (titleOk ? 0.35 : meta.titleTag ? 0.15 : 0) + (descOk ? 0.4 : meta.metaDescription ? 0.15 : 0) + (slugOk ? 0.25 : 0),
    detail: `Title tag ${meta.titleTag.length} chars (target 50-60), meta description ${meta.metaDescription.length} chars (target 140-155), slug ${slugOk ? "ok" : "needs work"}`,
    advice: "Title tag 50-60 characters with the keyword first. Meta description 140-155 characters stating a concrete fact. Lowercase hyphenated slug under 60 characters.",
  });

  // --- internal links ---
  const links = extractLinks(body);
  const internal = links.filter((l) => /^\//.test(l.href) || normalizeUrl(l.href, siteHost).startsWith(siteHost.replace(/^www\./, "")));
  const unknown = internal.filter((l) => knownInternalUrls.size > 0 && !knownInternalUrls.has(normalizeUrl(l.href, siteHost)));
  const badAnchors = links.filter((l) => BANNED_ANCHORS.includes(l.text.trim().toLowerCase()));
  const countScore = knownInternalUrls.size === 0 ? 0.5 : internal.length >= 3 ? 1 : internal.length / 3;
  add({
    key: "links", label: "Internal links", weight: 9,
    value: clamp(countScore - unknown.length * 0.35 - badAnchors.length * 0.2),
    detail:
      knownInternalUrls.size === 0
        ? `${internal.length} internal link${internal.length === 1 ? "" : "s"}; the blog library is empty so links can't be verified`
        : `${internal.length} internal link${internal.length === 1 ? "" : "s"} (target 3-6)${unknown.length ? `, ${unknown.length} not found on the site` : ", all real"}${badAnchors.length ? `, ${badAnchors.length} weak anchor${badAnchors.length === 1 ? "" : "s"}` : ""}`,
    advice: "Link 3-6 real blog pages from the library with descriptive anchors that name what the page covers. Remove any link that isn't in the library.",
    items: [...unknown.map((l) => `Not in the blog library: ${l.href}`), ...badAnchors.map((l) => `Weak anchor "${l.text}" -> ${l.href}`)].slice(0, 8),
  });

  // --- anchor text: a short keyword phrase inside a sentence that stands on its own, never a whole clause or a signpost ---
  const longAnchors = links.filter((l) => l.text.trim().split(/\s+/).length > ANCHOR_MAX_WORDS || l.text.trim().length > 70);
  // A link introduced as something to read ("is available in our explainer on...") is signposting, even when the anchor itself is short.
  const signposted = links.filter((l) => !longAnchors.includes(l) && body.split(/\r?\n/).some((line) => line.includes(`[${l.text}](`) && SIGNPOST_RE.test(line)));
  const badLinks = [...longAnchors, ...signposted];
  add({
    key: "anchors", label: "Short, descriptive link anchors", weight: 6,
    value: links.length ? clamp(1 - (badLinks.length / links.length) * 1.5) : 1,
    detail: links.length
      ? `${links.length - badLinks.length} of ${links.length} links are a short keyword anchor in a self-standing sentence (${ANCHOR_MIN_WORDS}-${ANCHOR_MAX_WORDS} words)${longAnchors.length ? `; ${longAnchors.length} read as whole sentences` : ""}${signposted.length ? `; ${signposted.length} introduced as something to read` : ""}`
      : "No links to check",
    advice: `Link only ${ANCHOR_MIN_WORDS}-${ANCHOR_MAX_WORDS} words that name the target topic, never a whole sentence or clause. Write a sentence that makes its own point and let the anchor sit inside it. Never "available in our explainer", "see our guide" or "click here".`,
    items: [...longAnchors.map((l) => `"${l.text}"`), ...signposted.map((l) => `Signposted: "${l.text}"`)].slice(0, 6),
  });

  // --- unfinished markers ---
  const markers = [...new Map([...body.matchAll(/(NEEDS DATA|VERIFY)[^\n.|)]{0,100}/g)].map((m) => [m[0].trim().toLowerCase(), m[0].trim()])).values()];
  add({
    key: "markers", label: "No unfinished facts", weight: 8,
    value: markers.length ? clamp(1 - markers.length / 4) : 1,
    detail: markers.length ? `${markers.length} NEEDS DATA / VERIFY marker${markers.length === 1 ? "" : "s"} still in the text` : "No NEEDS DATA or VERIFY markers left",
    advice: "Supply the missing figure from a real source (or cut the claim) before publishing.",
    items: markers.slice(0, 10),
  });

  // --- competitor / placeholder leakage ---
  const placeholders = [...body.matchAll(/\[(?:TODO|INSERT|TBD|PLACEHOLDER)[^\]]*\]|lorem ipsum/gi)].map((m) => m[0]);
  add({
    key: "placeholders", label: "No placeholder text", weight: 4,
    value: placeholders.length ? 0 : 1,
    detail: placeholders.length ? `${placeholders.length} placeholder${placeholders.length === 1 ? "" : "s"} left in` : "No placeholder text",
    advice: "Fill in or remove every placeholder.",
    items: placeholders.slice(0, 5),
  });

  return checks;
}

/** Weighted 0-100 from a set of checks. */
export function rulesScore(checks: RuleCheck[]): number {
  const total = checks.reduce((s, c) => s + c.weight, 0);
  return Math.round((checks.reduce((s, c) => s + c.value * c.weight, 0) / (total || 1)) * 100);
}
