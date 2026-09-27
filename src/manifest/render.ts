import * as cheerio from "cheerio";
import type { ManifestBlock, Variant } from "./types.js";

/** Keyed by block id for a singular block, or `${blockId}::${index}` for a repeatable one. */
export type ManifestFieldValues = Record<string, string>;
export type ManifestFieldUrls = Record<string, string>;

function repeatKey(blockId: string, index: number): string {
  return `${blockId}::${index}`;
}

/** Reads a block's own value out of its located element(s), respecting contentType/attrName. */
function readValue(node: any, block: ManifestBlock): string {
  if (block.attrName) return node.attr(block.attrName) ?? "";
  if (block.contentType === "html") return node.html() ?? "";
  return node.text().trim();
}

/**
 * Parses an HTML string that's meant to be inserted as sibling(s) of a given
 * tag, respecting that tag's required parent context. Cheerio (like a real
 * browser) applies HTML5 "foster parenting" to a `<tr>` parsed with no
 * `<table>` ancestor — it silently reconstructs the tree at the wrong
 * nesting depth instead of keeping the row(s) as given, corrupting whatever
 * padding/wrapper wrapped them. That never shows up in Compose's own
 * preview (the browser sets it via a real `<tbody>` element's innerHTML,
 * which has proper context already) — only once the same string gets
 * re-parsed here, server-side, while building the final draft to publish.
 * Returns real parsed nodes (not a string) so the caller can insert them
 * directly without a second, equally context-free re-parse.
 */
function parseFragmentNodes(html: string, contextTag: string): any[] {
  if (contextTag === "tr") {
    const $$ = cheerio.load(`<table><tbody>${html}</tbody></table>`, { xmlMode: false });
    return $$("tbody").first().children().toArray();
  }
  const $$ = cheerio.load(html, { xmlMode: false });
  return $$("body").first().children().toArray();
}

function writeValue(node: any, block: ManifestBlock, value: string): void {
  if (block.attrName) {
    node.attr(block.attrName, value);
  } else if (block.contentType === "html") {
    node.html(value);
  } else {
    node.text(value);
  }
}

/**
 * Adds data-field markers to every block's located element(s), so the
 * frontend can make them contenteditable purely by reading the manifest —
 * no knowledge of what shape this client's template actually has. A
 * childRange block's whole run of children is wrapped in one plain <div
 * data-field="…">, so the frontend can treat it exactly like any other
 * single-element block (one contentEditable region, one innerHTML get/set)
 * rather than needing special per-paragraph handling for a body-of-text
 * region.
 */
export function annotateManifestHtml(html: string, blocks: ManifestBlock[]): string {
  const $ = cheerio.load(html, { xmlMode: false });
  for (const block of blocks) {
    if (block.childRange) {
      const container = $(block.childRange.containerSelector).first();
      if (container.length === 0) continue;
      const children = container.children();
      const end = block.childRange.endIndexExclusive ?? children.length;
      const slice = children.slice(block.childRange.startIndex, end);
      if (slice.length === 0) continue;
      // A <div> can't legally contain <tr> elements — browsers foster-parent
      // or drop them on parse, corrupting the block instead of just marking
      // it. A run of table rows gets wrapped in a <tbody> instead, which
      // stays valid inside its enclosing <table> and still accepts
      // innerHTML writes normally (a plain <div> is fine for anything else).
      const wrapperTag = (slice.first().prop("tagName") as string | undefined)?.toLowerCase() === "tr" ? "tbody" : "div";
      slice.wrapAll(`<${wrapperTag} data-field="${block.id}"></${wrapperTag}>`);
      // Absent by default — analysis captured this range's real content just
      // as a template to regenerate from (see block.template), not as
      // something every new draft should start out showing.
      if (block.defaultEmpty) slice.parent().empty().attr("data-field", block.id);
      continue;
    }
    if (!block.selector) continue; // subject/preview live outside the HTML content
    const matches = $(block.selector);
    if (block.repeatable) {
      matches.each((i, el) => {
        $(el).attr("data-field", repeatKey(block.id, i));
      });
    } else {
      matches.first().attr("data-field", block.id);
    }
  }
  return $.html();
}

/** Reads the current value(s) of every block out of the given HTML (the pristine template, or a previously-annotated copy). */
export function extractManifestFieldValues(
  html: string,
  blocks: ManifestBlock[],
): { fields: ManifestFieldValues; urls: ManifestFieldUrls } {
  const $ = cheerio.load(html, { xmlMode: false });
  const fields: ManifestFieldValues = {};
  const urls: ManifestFieldUrls = {};

  for (const block of blocks) {
    if (block.childRange) {
      if (block.defaultEmpty) {
        fields[block.id] = "";
        continue;
      }
      const container = $(block.childRange.containerSelector).first();
      if (container.length === 0) continue;
      const children = container.children();
      const end = block.childRange.endIndexExclusive ?? children.length;
      fields[block.id] = children
        .slice(block.childRange.startIndex, end)
        .toArray()
        .map((el) => $.html(el))
        .join("");
      continue;
    }
    if (!block.selector) continue;
    const matches = $(block.selector);
    if (block.repeatable) {
      matches.each((i, el) => {
        const node = $(el);
        fields[repeatKey(block.id, i)] = readValue(node, block);
        const href = node.attr("href");
        if (href) urls[repeatKey(block.id, i)] = href;
      });
    } else {
      const node = matches.first();
      if (node.length === 0) continue;
      fields[block.id] = readValue(node, block);
      const href = node.attr("href");
      if (href) urls[block.id] = href;
    }
  }
  return { fields, urls };
}

/** Re-parses a fresh copy of the pristine HTML and writes new value(s) in place, keyed the same way extractManifestFieldValues reads them. */
export function injectManifestFieldValues(
  html: string,
  blocks: ManifestBlock[],
  values: ManifestFieldValues,
  urls: ManifestFieldUrls,
): string {
  const $ = cheerio.load(html, { xmlMode: false });

  for (const block of blocks) {
    if (block.childRange) {
      if (values[block.id] === undefined) continue;
      const container = $(block.childRange.containerSelector).first();
      if (container.length === 0) continue;
      const children = container.children();
      const end = block.childRange.endIndexExclusive ?? children.length;
      const slice = children.slice(block.childRange.startIndex, end);
      // Replace the whole run with the new HTML, inserted right before the
      // first element of the old run (so ordering among untouched siblings
      // is preserved), then drop the old elements.
      if (slice.length > 0) {
        const contextTag = (slice.first().prop("tagName") as string | undefined)?.toLowerCase() ?? "div";
        slice.first().before(parseFragmentNodes(values[block.id], contextTag));
        slice.remove();
      } else {
        const containerTag = (container.prop("tagName") as string | undefined)?.toLowerCase() ?? "";
        container.append(parseFragmentNodes(values[block.id], containerTag === "tbody" || containerTag === "table" ? "tr" : "div"));
      }
      continue;
    }
    if (!block.selector) continue;
    const matches = $(block.selector);
    if (block.repeatable) {
      matches.each((i, el) => {
        const key = repeatKey(block.id, i);
        const node = $(el);
        if (values[key] !== undefined) writeValue(node, block, values[key]);
        if (urls[key]) node.attr("href", urls[key]);
      });
    } else {
      const node = matches.first();
      if (node.length === 0) continue;
      if (values[block.id] !== undefined) writeValue(node, block, values[block.id]);
      if (urls[block.id]) node.attr("href", urls[block.id]);
    }
  }
  return $.html();
}

/**
 * Applies one variant's wrapper values (logos, group photo, signature,
 * disclosure, sign-off) onto a fresh copy of the pristine HTML, for every
 * block flagged variantScoped. A variant's stored value of `null` for a
 * block removes that block's element entirely (e.g. no group photo for this
 * variant) instead of leaving it with stale content.
 */
export function applyVariantToHtml(html: string, blocks: ManifestBlock[], variant: Variant): string {
  const $ = cheerio.load(html, { xmlMode: false });

  for (const block of blocks) {
    if (!block.variantScoped) continue;
    const variantValue = variant.blocks[block.id];

    if (block.childRange) {
      const container = $(block.childRange.containerSelector).first();
      if (container.length === 0) continue;
      const children = container.children();
      const end = block.childRange.endIndexExclusive ?? children.length;
      const slice = children.slice(block.childRange.startIndex, end);
      if (variantValue === null || variantValue === undefined) {
        slice.remove();
      } else {
        const fillHtml = variantValue.html ?? variantValue.text ?? "";
        if (slice.length > 0) {
          const contextTag = (slice.first().prop("tagName") as string | undefined)?.toLowerCase() ?? "div";
          slice.first().before(parseFragmentNodes(fillHtml, contextTag));
          slice.remove();
        } else {
          const containerTag = (container.prop("tagName") as string | undefined)?.toLowerCase() ?? "";
          container.append(parseFragmentNodes(fillHtml, containerTag === "tbody" || containerTag === "table" ? "tr" : "div"));
        }
      }
      continue;
    }

    if (!block.selector) continue;
    let matches = block.repeatable ? $(block.selector) : $(block.selector).first();
    if (matches.length === 0) continue;

    // A logo/photo is routinely duplicated in real HTML-email markup — an
    // MSO/non-MSO conditional pair, the same pattern Kit's own template
    // duplicates its CTA button with (see kit/template.ts findFeaturedReadMore)
    // — so the structural selector alone only ever finds one copy. Catch the
    // other(s) by matching on the block's own originally-captured attribute
    // value too, so a swap or removal keeps every copy in sync.
    if (block.attrName && block.sampleText) {
      matches = matches.add($(`[${block.attrName}="${block.sampleText}"]`));
    }

    if (variantValue === null || variantValue === undefined) {
      matches.remove();
      continue;
    }
    if (block.attrName) {
      matches.attr(block.attrName, variantValue.src ?? variantValue.text ?? "");
      // An image's width (attribute and any inline max-width/width in px)
      // is baked into the pristine template for whichever variant's send it
      // was captured from — swapping only the src left every other
      // variant's logo squeezed to that variant's original width instead of
      // its own real size.
      if (variantValue.width) {
        matches.attr("width", variantValue.width);
        matches.each((_, el) => {
          const style = $(el).attr("style");
          if (style) $(el).attr("style", style.replace(/(max-width|width):[\d.]+px/g, `$1:${variantValue.width}px`));
        });
      }
    } else if (block.contentType === "html") {
      matches.html(variantValue.html ?? variantValue.text ?? "");
    } else {
      matches.text(variantValue.text ?? "");
    }
    if (variantValue.href) matches.attr("href", variantValue.href);
  }

  return $.html();
}
