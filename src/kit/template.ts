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
};

export const NEW_TEMPLATE_PROFILE: TemplateProfile = {
  fillerTitleSelector: 'h3[style*="font-size:16px"]',
  findReadMore: (_$, heading) => heading.nextAll("a").first(),
};

export const OLD_TEMPLATE_PROFILE: TemplateProfile = {
  fillerTitleSelector: 'h2[style*="font-size:25px"], h3[style*="font-size:25px"]',
  findReadMore: ($, heading) => {
    let sib = heading.next();
    while (sib.length > 0) {
      const tag = (sib.prop("tagName") as string | undefined)?.toLowerCase();
      if (tag === "h2" || tag === "h3") break; // ran into the next card without finding one
      const button = sib.find("a.email-button, a").first();
      if (button.length > 0) return button;
      sib = sib.next();
    }
    return $();
  },
};

type Located = {
  $: CheerioAPI;
  dateEl: Cheerio<AnyNode>;
  headlineEl: Cheerio<AnyNode>;
  descriptionEl: Cheerio<AnyNode>;
  fillerEls: [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>];
  fillerReadMoreEls: [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>];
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

function locate(html: string, profile: TemplateProfile): Located {
  const $ = cheerio.load(html, { xmlMode: false });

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

  const descriptionEl = $('p[style*="font-size:18px"][style*="color:#353535"]').first();
  if (descriptionEl.length === 0) throw new Error("Could not locate featured description");

  const fillerHeadings = $(profile.fillerTitleSelector);
  if (fillerHeadings.length !== 3) {
    throw new Error(`Expected 3 filler card titles, found ${fillerHeadings.length}`);
  }
  const fillerEls: Cheerio<AnyNode>[] = [];
  const fillerReadMoreEls: Cheerio<AnyNode>[] = [];
  fillerHeadings.each((_, el) => {
    const heading = $(el);
    const a = heading.find("a").first();
    const fillerEl = a.length ? a : heading;
    flattenColorSpan($, fillerEl);
    fillerEls.push(fillerEl);
    fillerReadMoreEls.push(profile.findReadMore($, heading));
  });

  return {
    $,
    dateEl,
    headlineEl,
    descriptionEl,
    fillerEls: fillerEls as [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>],
    fillerReadMoreEls: fillerReadMoreEls as [Cheerio<AnyNode>, Cheerio<AnyNode>, Cheerio<AnyNode>],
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
  const { dateEl, headlineEl, descriptionEl, fillerEls } = locate(html, profile);
  return {
    date: dateEl.text().trim(),
    headline: headlineEl.text().trim(),
    description: descriptionEl.text().trim(),
    fillerTitles: [fillerEls[0].text().trim(), fillerEls[1].text().trim(), fillerEls[2].text().trim()],
  };
}

/** Same as extractFieldValues, but for reading a past broadcast that may have used either wireframe. */
export function extractFieldValuesAnyProfile(html: string, preferred: TemplateProfile): BroadcastFieldValues {
  const { dateEl, headlineEl, descriptionEl, fillerEls } = locateEither(html, preferred);
  return {
    date: dateEl.text().trim(),
    headline: headlineEl.text().trim(),
    description: descriptionEl.text().trim(),
    fillerTitles: [fillerEls[0].text().trim(), fillerEls[1].text().trim(), fillerEls[2].text().trim()],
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

/** Adds data-field markers to the exact DOM nodes the frontend should make contenteditable. */
export function annotateTemplate(html: string, profile: TemplateProfile): string {
  const { $, dateEl, headlineEl, descriptionEl, fillerEls, fillerReadMoreEls } = locate(html, profile);
  dateEl.attr("data-field", "date");
  headlineEl.attr("data-field", "headline");
  descriptionEl.attr("data-field", "description");
  fillerEls.forEach((el, i) => el.attr("data-field", `filler-${i}`));
  fillerReadMoreEls.forEach((el, i) => el.attr("data-field", `filler-readmore-${i}`));
  return $.html();
}

/** Re-parses a fresh copy of the pristine HTML and substitutes text/href values in place. */
export function injectFieldValues(html: string, values: BroadcastFieldValues, profile: TemplateProfile): string {
  const { $, dateEl, headlineEl, descriptionEl, fillerEls, fillerReadMoreEls } = locate(html, profile);
  dateEl.text(values.date);
  headlineEl.text(values.headline);
  descriptionEl.text(values.description);
  fillerEls.forEach((el, i) => {
    el.text(values.fillerTitles[i]);
    const newUrl = values.fillerUrls?.[i];
    if (newUrl) {
      el.attr("href", newUrl);
      fillerReadMoreEls[i].attr("href", newUrl);
    }
  });
  return $.html();
}
