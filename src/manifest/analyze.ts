import * as cheerio from "cheerio";
import type { CheerioAPI, Cheerio } from "cheerio";
import type { AnyNode } from "domhandler";
import type { PlatformAdapter } from "../platform/adapter.js";
import type { AnalysisResult, ProposedBlock } from "./types.js";

/** How many of a client's most recent real sends to analyze — enough to tell recurring template structure apart from one-off content, per client. */
const SENDS_TO_ANALYZE = 5;

type Segment = { tag: string; nth: number };
type Leaf = { el: Cheerio<AnyNode>; text: string; href?: string; segments: Segment[] };

const CTA_WORDS = /schedule|book a call|read more|read the full|learn more|get started|sign up|register|click here|shop now|buy now|download|subscribe|see more|view more/i;
const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6"];

// Deep enough to reach the document root for virtually any real HTML email —
// real-world templates measured well past 40 levels of nested tables (a
// signature block 75 levels deep from <body> was observed directly), and
// capping this too low left two DIFFERENT elements sharing an identical
// tag:nth-of-type chain for every level actually captured, so their
// "unique" selectors collided and one silently overwrote the other's block.
function segmentsFor($: CheerioAPI, el: Cheerio<AnyNode>, maxDepth = 150): Segment[] {
  const segments: Segment[] = [];
  let cur = el;
  for (let i = 0; i < maxDepth; i++) {
    const tag = (cur.prop("tagName") as string | undefined)?.toLowerCase();
    if (!tag || tag === "body" || tag === "html") break;
    const parent = cur.parent();
    if (parent.length === 0) break;
    const siblingsOfTag = parent.children(tag);
    const nth = siblingsOfTag.toArray().indexOf(cur.get(0) as any) + 1;
    segments.push({ tag, nth: nth > 0 ? nth : 1 });
    cur = parent;
  }
  return segments; // innermost first
}

/**
 * Child combinators (">") throughout, not descendant ("space"), so the
 * selector pins down one exact structural position rather than matching
 * any DOM path that merely contains this tag/nth sequence somewhere —
 * descendant combinators let unrelated elements elsewhere in a table-heavy
 * email collide with the same abstract tag:nth-of-type chain and get
 * matched instead of the real intended element.
 */
function selectorString(segments: Segment[]): string {
  return [...segments]
    .reverse()
    .map((s) => `${s.tag}:nth-of-type(${s.nth})`)
    .join(" > ");
}

/**
 * Selector for a repeating cluster: identical inner structure required (nth
 * kept, child-combinator-joined at every inner level), wildcarded only at
 * the outermost captured ancestor — the "which card" level expected to vary
 * between repeats — joined to the rest with a descendant combinator so it
 * matches under any instance of that ancestor, not just one specific one.
 */
function clusterSelectorString(segments: Segment[]): string {
  const ordered = [...segments].reverse();
  return ordered
    .map((s, i) => `${s.tag}${i === 0 ? "" : `:nth-of-type(${s.nth})`}`)
    .join(" > ")
    .replace(" > ", " "); // only the outermost join is a descendant combinator
}

/**
 * Groups leaves by full inner structure (nth kept at every level except the
 * outermost captured ancestor) so only genuinely repeating siblings — same
 * shape, different "which card" — cluster together. Grouping on tag names
 * alone was too coarse for real table-heavy email markup: unrelated
 * paragraphs sharing a generic `table>tbody>tr>td>p` chain kept getting
 * merged into a false "repeating collection" that didn't exist.
 */
function shapeKey(segments: Segment[]): string {
  return segments.map((s, i) => (i === segments.length - 1 ? s.tag : `${s.tag}:${s.nth}`)).join(">");
}

/** Leaf text-bearing elements worth treating as candidate content blocks — headings (using their inner link when one wraps the text, so we don't double-count heading+link as two leaves), standalone links, and plain paragraphs. */
function collectLeaves($: CheerioAPI): Leaf[] {
  const leaves: Leaf[] = [];
  const seen = new Set<AnyNode>();

  $(HEADING_TAGS.join(",")).each((_, node) => {
    const heading = $(node);
    const anchor = heading.find("a").first();
    const el = anchor.length ? anchor : heading;
    const text = el.text().trim();
    if (text.length < 2) return;
    seen.add(node);
    leaves.push({ el, text, href: anchor.length ? anchor.attr("href") : undefined, segments: segmentsFor($, el) });
  });

  $("a").each((_, node) => {
    if (seen.has(node)) return;
    if ($(node).closest(HEADING_TAGS.join(",")).length > 0) return; // already captured via its heading
    const el = $(node);
    const text = el.text().trim();
    if (text.length < 2) return;
    leaves.push({ el, text, href: el.attr("href"), segments: segmentsFor($, el) });
  });

  $("p").each((_, node) => {
    const el = $(node);
    if (el.find("h1,h2,h3,h4,h5,h6").length > 0) return; // not a leaf, contains a heading
    const text = el.text().trim();
    if (text.length < 2) return;
    leaves.push({ el, text, segments: segmentsFor($, el) });
  });

  return leaves;
}

function guessRole(leaf: Leaf, isFirstHeadingLike: boolean): { role: ProposedBlock["role"]; matched: boolean; label: string } {
  const tag = leaf.segments[0]?.tag ?? "";
  const isHeadingTag = HEADING_TAGS.includes(tag);
  const wordCount = leaf.text.split(/\s+/).filter(Boolean).length;

  if (tag === "a" && wordCount <= 6 && CTA_WORDS.test(leaf.text)) {
    return { role: "cta", matched: true, label: "Call to action" };
  }
  if ((isHeadingTag || tag === "a") && isFirstHeadingLike) {
    return { role: "headline", matched: true, label: "Featured headline" };
  }
  if (tag === "p" && leaf.text.length > 60) {
    return { role: "body", matched: true, label: "Body copy" };
  }
  return { role: "custom", matched: false, label: leaf.text.slice(0, 40) };
}

let blockCounter = 0;
function nextBlockId(): string {
  blockCounter += 1;
  return `block-${Date.now().toString(36)}-${blockCounter}`;
}

const MERGE_TAG_OR_GREETING = /\*\|\s*FNAME\s*\|\*|^\s*(hi|hello|dear)\b/i;
const SIGNOFF_WORDS = /^\s*(warmly|best|regards|sincerely|thanks|thank you|cheers)\s*,?\s*$/i;
const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/;
const PHONE_PATTERN = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;

/**
 * Finds a body-of-text region: a container whose direct children include a
 * greeting-like paragraph (a name merge tag, or "Hi"/"Hello"/"Dear") followed
 * later by a sign-off-like one ("Warmly,", "Best,", etc). Everything between
 * them is one contiguous `body` block instead of one block per paragraph —
 * this is the general shape a plain-text newsletter (no card/article layout)
 * actually has, as opposed to Thrive's featured-article/filler-card shape.
 * Returns the container selector plus the child index ranges for the
 * greeting, body, and sign-off (sign-off runs through the container's end).
 */
function detectBodyRegion(
  $: CheerioAPI,
): { containerSelector: string; bodyStart: number; bodyEnd: number; signoffStart: number } | null {
  let best: { container: Cheerio<AnyNode>; segments: Segment[]; bodyStart: number; bodyEnd: number; signoffStart: number } | null = null;

  $("div, td").each((_, node) => {
    const container = $(node);
    const children = container.children();
    if (children.length < 4) return;

    let greetingIndex = -1;
    let signoffIndex = -1;
    children.each((i, child) => {
      const text = $(child).text().trim();
      if (greetingIndex === -1 && MERGE_TAG_OR_GREETING.test(text) && text.length < 60) {
        greetingIndex = i;
        return;
      }
      if (greetingIndex !== -1 && signoffIndex === -1 && SIGNOFF_WORDS.test(text)) {
        signoffIndex = i;
      }
    });

    if (greetingIndex === -1 || signoffIndex === -1 || signoffIndex <= greetingIndex + 1) return;
    // Prefer the most specific (deepest/narrowest) matching container.
    if (best && children.length >= best.container.children().length) return;

    best = {
      container,
      segments: segmentsFor($, container),
      bodyStart: greetingIndex + 1,
      bodyEnd: signoffIndex,
      signoffStart: signoffIndex,
    };
  });

  if (!best) return null;
  const b = best as { container: Cheerio<AnyNode>; segments: Segment[]; bodyStart: number; bodyEnd: number; signoffStart: number };
  return { containerSelector: selectorString(b.segments), bodyStart: b.bodyStart, bodyEnd: b.bodyEnd, signoffStart: b.signoffStart };
}

/** Header/footer logos: images whose class or alt names them as a logo — the first such image in document order is the header logo, the last (if different) is the footer logo. */
function detectLogos($: CheerioAPI): { header?: Cheerio<AnyNode>; footer?: Cheerio<AnyNode> } {
  const logos = $("img").filter((_, el) => {
    const cls = ($(el).attr("class") ?? "").toLowerCase();
    const alt = ($(el).attr("alt") ?? "").toLowerCase();
    return cls.includes("logo") || alt.includes("logo");
  });
  if (logos.length === 0) return {};
  const first = logos.first();
  const last = logos.last();
  return { header: first, footer: last.get(0) !== first.get(0) ? last : undefined };
}

/** A real photo embedded in the body — any non-logo, non-icon-sized image. Social-follow icons are small (<=40px) and excluded. */
function detectGroupPhoto($: CheerioAPI): Cheerio<AnyNode> | null {
  const candidates = $("img").filter((_, el) => {
    const node = $(el);
    const cls = (node.attr("class") ?? "").toLowerCase();
    const alt = (node.attr("alt") ?? "").toLowerCase();
    if (cls.includes("logo") || alt.includes("logo") || alt.includes("icon")) return false;
    const width = parseInt(node.attr("width") ?? "0", 10);
    return !Number.isFinite(width) || width === 0 || width > 60;
  });
  return candidates.length > 0 ? candidates.first() : null;
}

/** The most specific element whose own text names both an email address and a phone number — a signature block. */
function detectSignatureBlock($: CheerioAPI): Cheerio<AnyNode> | null {
  let best: Cheerio<AnyNode> | null = null;
  let bestLength = Infinity;
  $("div, p, td").each((_, el) => {
    const node = $(el);
    const text = node.text();
    if (EMAIL_PATTERN.test(text) && PHONE_PATTERN.test(text) && text.length <= bestLength) {
      best = node;
      bestLength = text.length;
    }
  });
  return best;
}

/** The most specific element whose own text reads as legal/unsubscribe boilerplate. */
function detectDisclosure($: CheerioAPI): Cheerio<AnyNode> | null {
  let best: Cheerio<AnyNode> | null = null;
  let bestLength = Infinity;
  $("div, p, td").each((_, el) => {
    const node = $(el);
    const text = node.text();
    if (/unsubscribe/i.test(text) && /copyright|rights reserved/i.test(text) && text.length <= bestLength) {
      best = node;
      bestLength = text.length;
    }
  });
  return best;
}

/** A divider/horizontal-rule row — matched generically by class name, the common marker across ESP editors (Mailchimp, Kit, etc). */
function isDividerRow($: CheerioAPI, tr: Cheerio<AnyNode>): boolean {
  return tr.find('[class*="divider" i]').length > 0;
}

/** A short, bold row — a plausible section header sitting above a divider-flanked block. */
function isHeaderRow($: CheerioAPI, tr: Cheerio<AnyNode>): boolean {
  const text = tr.text().trim();
  return text.length > 0 && text.length < 80 && tr.find("strong,b").length > 0;
}

/**
 * An optional "insight" section: a standalone link with substantial text (an
 * article title) immediately followed by a plain description paragraph —
 * same shape as Thrive's featured-article link, generalized — widened to
 * include its enclosing row's divider siblings (and an optional header row
 * above them), since that whole flanked unit is what a human means by "this
 * block" when the rows are rendered as one visual section. Not the featured
 * headline/CTA already identified elsewhere.
 */
function detectArticleSection(
  $: CheerioAPI,
  excluding: Set<AnyNode>,
): { containerSelector: string; start: number; end: number } | null {
  let found: { tbody: Cheerio<AnyNode>; segments: Segment[]; start: number; end: number } | null = null;

  $("a").each((_, node) => {
    if (found || excluding.has(node)) return;
    const anchor = $(node);
    const text = anchor.text().trim();
    if (text.length < 20 || text.length > 160) return;
    if (CTA_WORDS.test(text)) return;

    const anchorBlock = anchor.closest("p, div");
    if (anchorBlock.length === 0) return;
    const innerContainer = anchorBlock.parent();
    const innerChildren = innerContainer.children();
    const innerIdx = innerChildren.toArray().indexOf(anchorBlock.get(0) as any);
    if (innerIdx === -1 || innerIdx + 1 >= innerChildren.length) return;
    const next = innerChildren.eq(innerIdx + 1);
    if (next.find("a").length > 0 || next.find(HEADING_TAGS.join(",")).length > 0) return; // must be a plain description, not another link/heading
    const descText = next.text().trim();
    if (descText.length < 20) return;

    // Mailchimp (and most ESP editors) wrap every single "block" in its own
    // one-row mini table, so the nearest ancestor <tr> is almost never the
    // real row whose siblings are the divider/header rows — walk up through
    // ancestor <tr>s until one actually has sibling rows to look at.
    let contentTr: Cheerio<AnyNode> | null = null;
    let trs: Cheerio<AnyNode> | null = null;
    const ancestorTrs = innerContainer.parents("tr");
    for (let i = 0; i < ancestorTrs.length; i++) {
      const tr = ancestorTrs.eq(i);
      const siblings = tr.parent().children();
      if (siblings.length > 1) {
        contentTr = tr;
        trs = siblings;
        break;
      }
    }
    if (!contentTr || !trs) return;
    const contentIdx = trs.toArray().indexOf(contentTr.get(0) as any);
    if (contentIdx === -1) return;

    let start = contentIdx;
    const end = contentIdx + 1;
    if (start > 0 && isDividerRow($, trs.eq(start - 1))) {
      start -= 1;
      if (start > 0 && isHeaderRow($, trs.eq(start - 1))) start -= 1;
    }
    // A divider immediately after the content is left alone rather than
    // absorbed into the block: it's the fixed separator before whatever
    // comes next (a signature banner, a footer), not something this
    // optional section brought with it — removing the section by default
    // should still leave that permanent rule in place.

    const tbody = contentTr.parent();
    found = { tbody, segments: segmentsFor($, tbody), start, end };
  });

  if (!found) return null;
  const f = found as { tbody: Cheerio<AnyNode>; segments: Segment[]; start: number; end: number };
  return { containerSelector: selectorString(f.segments), start: f.start, end: f.end };
}

/**
 * Analyzes a client's most recent real sends and proposes a manifest: which
 * recurring structural positions look like the known role vocabulary
 * (subject/preview/headline/body/cta/repeatable filler-collection), and
 * which don't (surfaced with their real content for a human to classify).
 * Nothing here is assumed correct — every proposal is meant for a one-click
 * confirm, and unmatched blocks get the real text + two plain questions.
 */
export async function analyzeClientTemplate(
  adapter: PlatformAdapter,
  opts: { pinnedSendId?: string } = {},
): Promise<AnalysisResult> {
  const sends = await adapter.getRecentSends({ perPage: SENDS_TO_ANALYZE });
  const completed = sends.filter((s) => s.status === "completed" || s.status === "sent" || !s.status);
  let chosen = (completed.length > 0 ? completed : sends).slice(0, SENDS_TO_ANALYZE);
  if (chosen.length === 0) {
    throw new Error("This client has no sends yet to analyze — send at least one newsletter first.");
  }

  // A client whose newsletter type has multiple variants (see Variant) can
  // pin analysis to one specific real send as the structural basis — e.g.
  // the one variant known to have every optional block (a group photo, an
  // article-insight section) present — instead of always taking whichever
  // send happens to be most recent.
  if (opts.pinnedSendId) {
    chosen = [
      ...chosen.filter((s) => s.id === opts.pinnedSendId),
      ...chosen.filter((s) => s.id !== opts.pinnedSendId),
    ];
    if (chosen[0]?.id !== opts.pinnedSendId) chosen.unshift({ id: opts.pinnedSendId, subject: "", sendAt: null, status: "" });
  }

  const contents = await Promise.all(chosen.map((s) => adapter.getSendContent(s.id)));
  const [primary, ...rest] = contents;
  const $primary = cheerio.load(primary.content, { xmlMode: false });
  const otherDocs = rest.map((c) => cheerio.load(c.content, { xmlMode: false }));

  let leaves = collectLeaves($primary);
  blockCounter = 0;
  const proposedBlocks: ProposedBlock[] = [
    {
      id: "subject",
      role: "subject",
      label: "Subject line",
      source: "ai-suggestable",
      matched: true,
      sampleText: primary.subject,
    },
    {
      id: "preview",
      role: "preview",
      label: "Preview text",
      source: "ai-suggestable",
      matched: true,
      sampleText: primary.previewText,
    },
  ];

  const claimedNodes = new Set<AnyNode>();
  function claim(el: Cheerio<AnyNode>) {
    el.each((_, node) => {
      claimedNodes.add(node);
    });
    el.find("*").each((_, node) => {
      claimedNodes.add(node);
    });
  }
  function isClaimed(leaf: Leaf): boolean {
    return claimedNodes.has(leaf.el.get(0) as AnyNode) || leaf.el.parents().toArray().some((p) => claimedNodes.has(p));
  }

  // A body-of-text template (a plain newsletter with no card/article layout)
  // gets ONE body block for the whole region between its greeting and
  // sign-off, plus a variant-scoped sign-off block — not one block per
  // paragraph/sentence, which is over-granular and unsuggestable as a whole.
  const bodyRegion = detectBodyRegion($primary);
  if (bodyRegion) {
    const container = $primary(bodyRegion.containerSelector).first();
    if (container.length > 0) {
      claim(container.children().slice(bodyRegion.bodyStart, bodyRegion.bodyEnd));
      claim(container.children().slice(bodyRegion.signoffStart));
      proposedBlocks.push({
        id: "body",
        role: "body",
        label: "Body copy",
        source: "ai-suggestable",
        matched: true,
        contentType: "html",
        childRange: { containerSelector: bodyRegion.containerSelector, startIndex: bodyRegion.bodyStart, endIndexExclusive: bodyRegion.bodyEnd },
        sampleText: container.children().slice(bodyRegion.bodyStart, bodyRegion.bodyEnd).text().trim().slice(0, 300),
      });
      proposedBlocks.push({
        id: "signoff",
        role: "signoff",
        label: "Sign-off",
        source: "fixed-verified",
        matched: true,
        variantScoped: true,
        contentType: "html",
        // Negative: "the last N children," not "starting at absolute index
        // signoffStart." The body block right before this one can be
        // replaced with a different number of paragraphs than it started
        // with (an AI rewrite rarely keeps the exact same paragraph count) —
        // a fixed forward index would then land on the wrong children (or
        // none), leaving the real sign-off untouched while a second one gets
        // inserted elsewhere, which is exactly how a duplicated "Warmly,"
        // showed up. Counting from the end is immune to that shift.
        childRange: { containerSelector: bodyRegion.containerSelector, startIndex: -(container.children().length - bodyRegion.signoffStart) },
        sampleText: container.children().slice(bodyRegion.signoffStart).text().trim(),
      });
    }
  }

  // Header/footer logos and an optional group photo — variant-scoped wrapper
  // assets, pulled from this send's own real images rather than invented.
  const logos = detectLogos($primary);
  if (logos.header) {
    claim(logos.header);
    proposedBlocks.push({
      id: "header-logo",
      role: "header-logo",
      label: "Header logo",
      source: "fixed-verified",
      matched: true,
      variantScoped: true,
      selector: selectorString(segmentsFor($primary, logos.header)),
      attrName: "src",
      sampleText: logos.header.attr("src"),
    });
  }
  if (logos.footer) {
    claim(logos.footer);
    proposedBlocks.push({
      id: "footer-logo",
      role: "footer-logo",
      label: "Footer logo",
      source: "fixed-verified",
      matched: true,
      variantScoped: true,
      selector: selectorString(segmentsFor($primary, logos.footer)),
      attrName: "src",
      sampleText: logos.footer.attr("src"),
    });
  }

  const groupPhoto = detectGroupPhoto($primary);
  if (groupPhoto) {
    claim(groupPhoto);
    proposedBlocks.push({
      id: "group-photo",
      role: "group-photo",
      label: "Group photo",
      source: "fixed-verified",
      matched: true,
      variantScoped: true,
      selector: selectorString(segmentsFor($primary, groupPhoto)),
      attrName: "src",
      sampleText: groupPhoto.attr("src"),
    });
  }

  const signatureBlock = detectSignatureBlock($primary);
  if (signatureBlock) {
    claim(signatureBlock);
    proposedBlocks.push({
      id: "signature-block",
      role: "signature-block",
      label: "Signature block",
      source: "fixed-verified",
      matched: true,
      variantScoped: true,
      contentType: "html",
      selector: selectorString(segmentsFor($primary, signatureBlock)),
      sampleText: signatureBlock.text().trim(),
    });
  }

  const disclosure = detectDisclosure($primary);
  if (disclosure) {
    claim(disclosure);
    proposedBlocks.push({
      id: "disclosure",
      role: "disclosure",
      label: "Disclosure",
      source: "fixed-verified",
      matched: true,
      variantScoped: true,
      contentType: "html",
      selector: selectorString(segmentsFor($primary, disclosure)),
      sampleText: disclosure.text().trim(),
    });
  }

  const articleSection = detectArticleSection($primary, claimedNodes);
  if (articleSection) {
    const container = $primary(articleSection.containerSelector).first();
    if (container.length > 0) {
      const range = container.children().slice(articleSection.start, articleSection.end);
      claim(range);
      proposedBlocks.push({
        id: "article-insight",
        role: "article-insight",
        label: "Article insight (optional)",
        source: "fixed-verified",
        matched: true,
        contentType: "html",
        defaultEmpty: true,
        childRange: { containerSelector: articleSection.containerSelector, startIndex: articleSection.start, endIndexExclusive: articleSection.end },
        template: range
          .toArray()
          .map((el) => $primary.html(el))
          .join(""),
        sampleText: range.text().trim().slice(0, 200),
      });
    }
  }

  leaves = leaves.filter((l) => !isClaimed(l));

  // Cluster leaves whose structural "shape" (tag chain, ignoring position)
  // repeats several times with differing text — a repeating filler/card
  // collection — before looking at anything singular, so a repeated card's
  // title isn't also proposed as a one-off custom block.
  const byShape = new Map<string, Leaf[]>();
  for (const leaf of leaves) {
    const key = shapeKey(leaf.segments);
    if (!byShape.has(key)) byShape.set(key, []);
    byShape.get(key)!.push(leaf);
  }

  const consumed = new Set<Leaf>();
  let foundHeadline = false;

  for (const [key, group] of byShape) {
    if (group.length < 2 || group.length > 8) continue;
    const distinctTexts = new Set(group.map((l) => l.text));
    if (distinctTexts.size < 2) continue; // identical repeats aren't real content (e.g. repeated "Read More" buttons)
    const avgLen = group.reduce((sum, l) => sum + l.text.length, 0) / group.length;
    if (avgLen < 3 || avgLen > 200) continue;

    group.forEach((l) => consumed.add(l));
    proposedBlocks.push({
      id: nextBlockId(),
      role: "filler-collection",
      label: "Repeating filler articles",
      source: "ai-suggestable",
      matched: true,
      selector: clusterSelectorString(group[0].segments),
      repeatable: true,
      count: group.length,
      sampleText: group[0].text,
    });
  }

  for (const leaf of leaves) {
    if (consumed.has(leaf)) continue;
    const selector = selectorString(leaf.segments);

    // Only propose a field for a structural position that recurs, with
    // changing content, across every analyzed send — a one-off position that
    // only exists in this single send isn't part of the template.
    const textsAcrossSends: string[] = [leaf.text];
    let stableAcrossAll = true;
    for (const $other of otherDocs) {
      const match = $other(selector).first();
      if (match.length === 0) {
        stableAcrossAll = false;
        break;
      }
      textsAcrossSends.push(match.text().trim());
    }
    if (!stableAcrossAll) continue;
    const distinct = new Set(textsAcrossSends);
    if (distinct.size < 2) continue; // identical every time — static chrome (footer, disclaimer, branding), not editable copy

    const isFirstHeadingLike = !foundHeadline && HEADING_TAGS.includes(leaf.segments[0]?.tag ?? "");
    const guess = guessRole(leaf, isFirstHeadingLike);
    if (guess.role === "headline") foundHeadline = true;

    proposedBlocks.push({
      id: nextBlockId(),
      role: guess.role,
      label: guess.label,
      source: guess.role === "cta" ? "fixed-verified" : "ai-suggestable",
      matched: guess.matched,
      selector,
      sampleText: leaf.text,
    });
  }

  return {
    sourceSendId: chosen[0].id,
    pristineHtml: primary.content,
    sendsAnalyzed: chosen.length,
    proposedBlocks,
  };
}
