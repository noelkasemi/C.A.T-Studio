import * as cheerio from "cheerio";
import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";

export type BroadcastFieldValues = {
  date: string;
  headline: string;
  description: string;
  fillerTitles: [string, string, string];
  /** Only set when a filler card was pointed at a different article (via filler-selection). */
  fillerUrls?: [string | null, string | null, string | null];
  /** Only present for profiles whose filler cards have their own description text (currently just the old wireframe — the new one's cards are title-only). */
  fillerDescriptions?: [string, string, string];
  /** The featured article's own URL — written to the headline's href unconditionally when set. */
  headlineUrl?: string;
  /** The featured article's image src, also applied to its wrapping link's href. */
  imageUrl?: string;
};

/**
 * The two wireframes differ in how the filler-article section is built (see
 * CLAUDE.md): the new one uses 3 small side-by-side cards, each a plain
 * sibling <h3>+<a> pair; the old one uses 3 full-width stacked blocks (mixed
 * <h2>/<h3> headings) whose "Read More" is a button buried inside its own
 * <table>, not a plain sibling link. Everything else about the markup
 * (banner, featured headline/description) is identical between the two.
 */
export type TemplateProfile = {
  fillerTitleSelector: string;
  findReadMore: ($: CheerioAPI, heading: Cheerio<AnyNode>) => Cheerio<AnyNode>;
  /**
   * Locates the featured-article image and its wrapping link, given the
   * already-located headline element. The two wireframes structure this
   * completely differently (see CLAUDE.md) — old already has a wrapping <a
   * class="kit-image-link">, new has a bare <img> with no link at all, so
   * `linkEl` is created fresh (and returned) when the profile's DOM doesn't
   * already have one.
   */
  findFeaturedImage: ($: CheerioAPI, headlineEl: Cheerio<AnyNode>) => { imgEl: Cheerio<AnyNode>; linkEl: Cheerio<AnyNode> };
  /**
   * Locates the featured article's own "Read The Full Insight" button —
   * separate from headlineEl's own link — given the already-located headline
   * element. Distinct from findReadMore (which locates a filler card's
   * button) because the featured article's markup and its surrounding
   * ancestor scope differ from a filler card's. May match more than one
   * element (the old wireframe duplicates its button inside an MSO/Outlook
   * conditional comment with the same href) — callers should update href on
   * the whole selection, not just the first match.
   */
  findFeaturedReadMore: ($: CheerioAPI, headlineEl: Cheerio<AnyNode>) => Cheerio<AnyNode>;
  /**
   * Locates a filler card's own description paragraph, given its heading.
   * Undefined for a profile whose cards are title-only (the new wireframe) —
   * callers must treat that as "this profile has no such field" rather than
   * calling it unconditionally.
   */
  findFillerDescription?: ($: CheerioAPI, heading: Cheerio<AnyNode>) => Cheerio<AnyNode>;
};

export const NEW_TEMPLATE_PROFILE: TemplateProfile = {
  fillerTitleSelector: 'h3[style*="font-size:17px"]',
  findReadMore: (_$, heading) => heading.nextAll("a").first(),
  findFeaturedImage: ($, headlineEl) => {
    const table = headlineEl.closest("table.ck-layout-block");
    const imgEl = table.find("img").first();
    if (imgEl.length === 0) return { imgEl: $(), linkEl: $() };
    // No wrapping <a> exists in this wireframe today — wrap the <img> in one
    // so it becomes clickable, matching the old template's existing pattern.
    let linkEl = imgEl.parent("a");
    if (linkEl.length === 0) {
      imgEl.wrap('<a target="_blank" rel="noopener noreferrer"></a>');
      linkEl = imgEl.parent("a");
    }
    return { imgEl, linkEl };
  },
  // The CTA button always renders after the headline (and, if present, after
  // the image link) within the same card table — .last() finds it correctly
  // regardless of whether findFeaturedImage has already wrapped the image in
  // its own <a> by the time this runs.
  findFeaturedReadMore: ($, headlineEl) => headlineEl.closest("table.ck-layout-block").find("a").last(),
};

export const OLD_TEMPLATE_PROFILE: TemplateProfile = {
  fillerTitleSelector: 'h2[style*="font-size:25px"], h3[style*="font-size:25px"]',
  findReadMore: ($, heading) => {
    let sib = heading.next();
    // The bare `a` fallback exists for a card whose button genuinely lacks
    // `.email-button` (defensive — no such card is known to exist today).
    // It must only be used once every sibling has been exhausted with no
    // `.email-button` anywhere: a card whose description wraps its own text
    // in a plain `<a>` (same href as the title — e.g. the second filler
    // card) sits before its real button in sibling order, so matching bare
    // `a` eagerly on the first sibling grabs that description link instead
    // and never reaches the actual button below it.
    let fallback = $();
    while (sib.length > 0) {
      const tag = (sib.prop("tagName") as string | undefined)?.toLowerCase();
      if (tag === "h2" || tag === "h3") break; // ran into the next card without finding one
      const button = sib.find("a.email-button").first();
      if (button.length > 0) return button;
      if (fallback.length === 0) {
        const anyLink = sib.find("a").first();
        if (anyLink.length > 0) fallback = anyLink;
      }
      sib = sib.next();
    }
    return fallback;
  },
  findFeaturedImage: ($, headlineEl) => {
    const headlineTd = headlineEl.closest("td.ck-column-1");
    if (headlineTd.length === 0) return { imgEl: $(), linkEl: $() };
    // The image column isn't necessarily the immediate next <td> — a spacer
    // <td> sits between them in the real markup — so walk siblings until one
    // actually contains an <img>, rather than assuming adjacency.
    let sib = headlineTd.next("td");
    while (sib.length > 0) {
      const imgEl = sib.find("img").first();
      if (imgEl.length > 0) {
        const linkEl = imgEl.closest("a.kit-image-link, a");
        return { imgEl, linkEl: linkEl.length > 0 ? linkEl : $() };
      }
      sib = sib.next("td");
    }
    return { imgEl: $(), linkEl: $() };
  },
  // Matches both the real button and its MSO/Outlook-conditional duplicate
  // (same class, same intended href) so both stay in sync.
  findFeaturedReadMore: ($, headlineEl) => headlineEl.closest("td.ck-column-1").find("a.email-button"),
  // Each card's description <p> sometimes wraps its text in its own <a>
  // (same href as the title, e.g. the second filler card) and sometimes
  // doesn't (plain text, e.g. the first and third) — walk siblings looking
  // for the font-size:18px paragraph either way, same tolerant walk as
  // findReadMore above, rather than assuming a fixed position.
  findFillerDescription: ($, heading) => {
    let sib = heading.next();
    while (sib.length > 0) {
      const tag = (sib.prop("tagName") as string | undefined)?.toLowerCase();
      if (tag === "h2" || tag === "h3") break; // ran into the next card without finding one
      if (tag === "p") {
        const a = sib.find("a").first();
        if (a.length === 0) return sib;
        stripLinkUnderline(a);
        return a;
      }
      sib = sib.next();
    }
    return $();
  },
};

/**
 * Every title/headline/filler-card link in the source email inherits a
 * global `.ck-link { text-decoration: underline }` rule, which reads as a
 * stray underline under plain title text that happens to be a link — not
 * the intended "this is a clickable button" affordance the CTA buttons use.
 * Strips both the class and any inline text-decoration so titles render as
 * plain (unstyled-for-linkiness) text regardless of which template/element
 * they came from.
 */
function stripLinkUnderline(el: Cheerio<AnyNode>): void {
  el.removeClass("ck-link");
  const style = (el.attr("style") ?? "").replace(/text-decoration\s*:\s*[^;"]+;?/i, "");
  const separator = style && !style.trim().endsWith(";") ? ";" : "";
  el.attr("style", `${style}${separator}text-decoration:none`);
}

type Located = {
  $: CheerioAPI;
  dateEl: Cheerio<AnyNode>;
  headlineEl: Cheerio<AnyNode>;
  descriptionEl: Cheerio<AnyNode>;
  fillerEls: [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>];
  fillerReadMoreEls: [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>];
  /** Empty (length 0) cheerio selections for a profile with no filler descriptions, same convention as imageEl/imageLinkEl below. */
  fillerDescriptionEls: [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>];
  imageEl: Cheerio<AnyNode>;
  imageLinkEl: Cheerio<AnyNode>;
  /** May contain more than one element — see findFeaturedReadMore. */
  featuredReadMoreEl: Cheerio<AnyNode>;
};

/**
 * Both templates wrap the banner's title/date <p> tags in a chain of
 * single-child <div>s, but the old one has one more wrapper level than the
 * new one. Walk down through div wrappers until we hit the level that
 * actually has <p> children, rather than hardcoding a depth.
 */
function findDirectParagraphChildren($: CheerioAPI, container: Cheerio<AnyNode>): Cheerio<AnyNode> {
  let el = container;
  for (let i = 0; i < 5; i++) {
    const directP = el.children("p");
    if (directP.length > 0) return directP;
    const childDiv = el.children("div").first();
    if (childDiv.length === 0) return $();
    el = childDiv;
  }
  return $();
}

/**
 * The old template's headline/filler-title links set their own inline color
 * to near-white (e.g. #fafafa) and rely on an inner <span style="color:...">
 * to show the real, readable color on top of it. That's invisible the
 * moment anything (the editor, a picked suggestion) replaces the link's
 * text directly — the wrapping span disappears and the link's own
 * near-white color is all that's left. Flatten it once, up front: copy the
 * inner span's color onto the link itself and unwrap the span, so the link
 * is a single self-colored element exactly like the new template's already
 * are, and every later text write stays correctly colored.
 */
function flattenColorSpan($: CheerioAPI, linkEl: Cheerio<AnyNode>): void {
  const span = linkEl.find('span[style*="color"]').first();
  if (span.length === 0) return;

  const colorMatch = /color\s*:\s*([^;"]+)/i.exec(span.attr("style") ?? "");
  const text = span.text();
  linkEl.empty().text(text);

  if (colorMatch) {
    const existingStyle = (linkEl.attr("style") ?? "").replace(/color\s*:\s*[^;"]+;?/i, "");
    const separator = existingStyle && !existingStyle.trim().endsWith(";") ? ";" : "";
    linkEl.attr("style", `${existingStyle}${separator}color:${colorMatch[1].trim()}`);
  }
}

/**
 * Thrive's mailing address, as it must read in every newsletter footer. The two wireframe broadcasts in Kit (kit/templates.ts) still
 * carry the old one, and Kit's editor can't be used to change it from here, so it is swapped on the way through, in the preview and in
 * the draft that is sent to Kit alike. The footer line is "street · city, ST ZIP · USA".
 */
export const MAILING_ADDRESS = "220 S. Main St., Suite 321 · Royal Oak, MI 48067 · USA";
const FOOTER_ADDRESS = /[^<>·]+ · [^<>·]+, [A-Z]{2} \d{5} · USA/;
export const withMailingAddress = (html: string): string => html.replace(FOOTER_ADDRESS, MAILING_ADDRESS);

function locate(html: string, profile: TemplateProfile): Located {
  const $ = cheerio.load(withMailingAddress(html), { xmlMode: false });

  const bannerTd = $('td[style*="background-color:#00548b"]').first();
  if (bannerTd.length === 0) throw new Error("Could not locate blue banner section");
  const bannerParagraphs = findDirectParagraphChildren($, bannerTd);
  const dateP = bannerParagraphs.eq(1);
  if (dateP.length === 0) throw new Error("Could not locate banner date paragraph");
  const dateStrong = dateP.find("strong").first();
  const dateEl = dateStrong.length ? dateStrong : dateP;

  const headlineH3 = $('h3[style*="font-size:28px"]').first();
  if (headlineH3.length === 0) throw new Error("Could not locate featured headline");
  const headlineA = headlineH3.find("a").first();
  const headlineEl = headlineA.length ? headlineA : headlineH3;
  flattenColorSpan($, headlineEl);
  if (headlineA.length) stripLinkUnderline(headlineEl);

  const descriptionEl = $('p[style*="font-size:18px"][style*="color:#353535"]').first();
  if (descriptionEl.length === 0) throw new Error("Could not locate featured description");

  const fillerHeadings = $(profile.fillerTitleSelector);
  if (fillerHeadings.length !== 3) {
    throw new Error(`Expected 3 filler card titles, found ${fillerHeadings.length}`);
  }
  const fillerEls: Cheerio<AnyNode>[] = [];
  const fillerReadMoreEls: Cheerio<AnyNode>[] = [];
  const fillerDescriptionEls: Cheerio<AnyNode>[] = [];
  fillerHeadings.each((_, el) => {
    const heading = $(el);
    const a = heading.find("a").first();
    const fillerEl = a.length ? a : heading;
    flattenColorSpan($, fillerEl);
    if (a.length) stripLinkUnderline(fillerEl);
    fillerEls.push(fillerEl);
    fillerReadMoreEls.push(profile.findReadMore($, heading));
    const descEl = profile.findFillerDescription ? profile.findFillerDescription($, heading) : $();
    flattenColorSpan($, descEl);
    fillerDescriptionEls.push(descEl);
  });

  const { imgEl: imageEl, linkEl: imageLinkEl } = profile.findFeaturedImage($, headlineEl);
  const featuredReadMoreEl = profile.findFeaturedReadMore($, headlineEl);

  return {
    $,
    dateEl,
    headlineEl,
    descriptionEl,
    fillerEls: fillerEls as [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>],
    fillerReadMoreEls: fillerReadMoreEls as [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>],
    fillerDescriptionEls: fillerDescriptionEls as [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>],
    imageEl,
    imageLinkEl,
    featuredReadMoreEl,
  };
}

/**
 * Tries the given profile first, then the other one, so callers reading an
 * arbitrary past broadcast (which may have used either wireframe) don't need
 * to already know which one it was.
 */
function locateEither(html: string, preferred: TemplateProfile): Located {
  const other = preferred === NEW_TEMPLATE_PROFILE ? OLD_TEMPLATE_PROFILE : NEW_TEMPLATE_PROFILE;
  try {
    return locate(html, preferred);
  } catch {
    return locate(html, other);
  }
}

export function extractFieldValues(html: string, profile: TemplateProfile): BroadcastFieldValues {
  const { dateEl, headlineEl, descriptionEl, fillerEls, fillerDescriptionEls } = locate(html, profile);
  return {
    date: dateEl.text().trim(),
    headline: headlineEl.text().trim(),
    description: descriptionEl.text().trim(),
    fillerTitles: [fillerEls[0].text().trim(), fillerEls[1].text().trim(), fillerEls[2].text().trim()],
    fillerDescriptions: [fillerDescriptionEls[0].text().trim(), fillerDescriptionEls[1].text().trim(), fillerDescriptionEls[2].text().trim()],
  };
}

/** Same as extractFieldValues, but for reading a past broadcast that may have used either wireframe. */
export function extractFieldValuesAnyProfile(html: string, preferred: TemplateProfile): BroadcastFieldValues {
  const { dateEl, headlineEl, descriptionEl, fillerEls, fillerDescriptionEls } = locateEither(html, preferred);
  return {
    date: dateEl.text().trim(),
    headline: headlineEl.text().trim(),
    description: descriptionEl.text().trim(),
    fillerTitles: [fillerEls[0].text().trim(), fillerEls[1].text().trim(), fillerEls[2].text().trim()],
    fillerDescriptions: [fillerDescriptionEls[0].text().trim(), fillerDescriptionEls[1].text().trim(), fillerDescriptionEls[2].text().trim()],
  };
}

export function getFieldUrls(
  html: string,
  profile: TemplateProfile,
): { headlineUrl: string; fillerUrls: [string, string, string] } {
  const { headlineEl, fillerEls } = locate(html, profile);
  return {
    headlineUrl: headlineEl.attr("href") ?? "",
    fillerUrls: [fillerEls[0].attr("href") ?? "", fillerEls[1].attr("href") ?? "", fillerEls[2].attr("href") ?? ""],
  };
}

/**
 * Adds data-field markers to the exact DOM nodes the frontend should make
 * contenteditable. `dateOverride`, when given, replaces the pristine
 * template's own (often stale, last-saved) date text — used to default a
 * freshly loaded draft to today's date instead of whatever date the source
 * broadcast happened to carry. The field stays editable either way, since
 * the actual send date may differ from today.
 */
export function annotateTemplate(html: string, profile: TemplateProfile, dateOverride?: string): string {
  const {
    $,
    dateEl,
    headlineEl,
    descriptionEl,
    fillerEls,
    fillerReadMoreEls,
    fillerDescriptionEls,
    imageEl,
    imageLinkEl,
    featuredReadMoreEl,
  } = locate(html, profile);
  dateEl.attr("data-field", "date");
  if (dateOverride) dateEl.text(dateOverride);
  headlineEl.attr("data-field", "headline");
  descriptionEl.attr("data-field", "description");
  fillerEls.forEach((el, i) => el.attr("data-field", `filler-${i}`));
  fillerReadMoreEls.forEach((el, i) => el.attr("data-field", `filler-readmore-${i}`));
  fillerDescriptionEls.forEach((el, i) => {
    if (el.length > 0) el.attr("data-field", `filler-desc-${i}`);
  });
  if (imageEl.length > 0) imageEl.attr("data-field", "image");
  if (imageLinkEl.length > 0) imageLinkEl.attr("data-field", "image-link");
  if (featuredReadMoreEl.length > 0) featuredReadMoreEl.attr("data-field", "headline-readmore");
  return $.html();
}

/** Re-parses a fresh copy of the pristine HTML and substitutes text/href values in place. */
export function injectFieldValues(html: string, values: BroadcastFieldValues, profile: TemplateProfile): string {
  const {
    $,
    dateEl,
    headlineEl,
    descriptionEl,
    fillerEls,
    fillerReadMoreEls,
    fillerDescriptionEls,
    imageEl,
    imageLinkEl,
    featuredReadMoreEl,
  } = locate(html, profile);
  dateEl.text(values.date);
  headlineEl.text(values.headline);
  // Unconditional whenever a URL is provided — this is also the general fix
  // for the headline href never updating when only its text was swapped.
  // Also drives the featured article's own "Read The Full Insight" button,
  // which is a separate element from the headline link and was previously
  // left pointing at the old article when the headline was swapped.
  if (values.headlineUrl) {
    headlineEl.attr("href", values.headlineUrl);
    if (featuredReadMoreEl.length > 0) featuredReadMoreEl.attr("href", values.headlineUrl);
  }
  descriptionEl.text(values.description);
  fillerEls.forEach((el, i) => {
    el.text(values.fillerTitles[i]);
    const newUrl = values.fillerUrls?.[i];
    if (newUrl) {
      el.attr("href", newUrl);
      fillerReadMoreEls[i].attr("href", newUrl);
      // A card whose description is itself wrapped in a link (see
      // findFillerDescription) must be repointed too — otherwise clicking
      // the description still sends the reader to the article that was
      // just swapped out, even though the title and button both moved on.
      if (fillerDescriptionEls[i].length > 0 && fillerDescriptionEls[i].is("a")) {
        fillerDescriptionEls[i].attr("href", newUrl);
      }
    }
  });
  values.fillerDescriptions?.forEach((text, i) => {
    if (fillerDescriptionEls[i].length > 0) fillerDescriptionEls[i].text(text);
  });
  if (values.imageUrl) {
    if (imageEl.length > 0) imageEl.attr("src", values.imageUrl);
    if (imageLinkEl.length > 0) imageLinkEl.attr("href", values.headlineUrl ?? values.imageUrl);
  }
  return $.html();
}
