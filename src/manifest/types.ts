/**
 * A template manifest is the platform-and-client-agnostic description of
 * "what fields this client's newsletter template has and how to find them,"
 * built once per client by analyzing their own real sends (see analyze.ts)
 * and confirmed by a human. Compose renders itself purely from a client's
 * stored manifest — it never assumes any particular wireframe shape exists.
 */

/**
 * The fixed role vocabulary Compose knows how to render/suggest for. A block
 * that doesn't fit any of these is "custom" until a human labels it.
 * header-logo/footer-logo/group-photo/signature-block/disclosure/signoff are
 * the "wrapper" roles a variant (see Variant below) supplies its own value
 * for — every other role's value is shared across every variant of a draft.
 */
export type KnownRole =
  | "subject"
  | "preview"
  | "headline"
  | "body"
  | "cta"
  | "filler-collection"
  | "article-insight"
  | "header-logo"
  | "footer-logo"
  | "group-photo"
  | "signature-block"
  | "disclosure"
  | "signoff";
export type BlockRole = KnownRole | "custom";

export type ContentSource =
  /** Copy in this block can be freely AI-drafted/suggested. */
  | "ai-suggestable"
  /** Copy must come from a fixed, verified source (a real approved list, real article data, etc.) — never invented. */
  | "fixed-verified";

/**
 * A block whose value spans a contiguous run of a container's own children
 * (e.g. every paragraph between a greeting and a sign-off) rather than one
 * single element matched by `selector` — this is how a body-of-text
 * template's single "body" region is represented, instead of one block per
 * paragraph/sentence.
 */
export type ChildRange = {
  /** Selector for the shared parent whose children are being sliced. */
  containerSelector: string;
  /**
   * Index (0-based, among the container's direct children) where this range
   * starts. A negative value counts back from the container's current child
   * count instead (same convention as Array.slice) — use this for a range
   * that always runs to the container's end, so it keeps landing on the
   * right children even after an earlier sibling range (e.g. a body block)
   * is replaced with a different number of children than it started with.
   * A positive/forward index is only stable when nothing earlier in the
   * same container can change its own child count.
   */
  startIndex: number;
  /** Index where this range ends, exclusive — absent means "through the container's last child." */
  endIndexExclusive?: number;
};

export type ManifestBlock = {
  /** Stable id, used as this block's data-field value and as the key for submitted values. */
  id: string;
  role: BlockRole;
  /** Human label, e.g. "Featured headline" or (for a custom block) whatever the confirming user typed. */
  label: string;
  source: ContentSource;
  /**
   * CSS selector locating this block inside the manifest's pristineHtml.
   * Absent for "subject"/"preview" (come from the send's own
   * subject/previewText, never HTML) and for a childRange block (located by
   * slicing a container's children instead).
   */
  selector?: string;
  /** Set instead of `selector` for a block spanning a run of a shared container's children (see ChildRange) — a contiguous body-of-text region, for example. */
  childRange?: ChildRange;
  /** Whether this selector is expected to match one element (false/absent) or a repeating group (true) — set for filler-collection blocks. */
  repeatable?: boolean;
  /** Number of repeats found during analysis, when repeatable. */
  count?: number;
  /** "html" preserves inline formatting (bold, links, emoji) on get/set — used for body-of-text and other rich-copy blocks. Plain text ("text", the default) is used for everything else. */
  contentType?: "text" | "html";
  /** Set when this block's value is an element attribute (e.g. an <img>'s src) rather than its text/html content. */
  attrName?: string;
  /**
   * True when this block's value comes from the active variant rather than
   * being shared across every variant of a draft (see Variant) — a logo,
   * signature block, or disclosure paragraph, for example. Meaningless for a
   * client with no variants.
   */
  variantScoped?: boolean;
  /** Real sample text captured during analysis, kept for reference/debugging — never shown to end users as content. */
  sampleText?: string;
  /**
   * True for a block that's absent by default and only appears when a human
   * explicitly invokes it (e.g. pasting an article URL) — Compose starts
   * this block empty/removed rather than showing whatever real content
   * analysis happened to capture it with.
   */
  defaultEmpty?: boolean;
  /**
   * The real markup this block was captured with, kept so it can be
   * regenerated later (with new real content substituted in) instead of
   * inventing a shape from scratch — used by defaultEmpty blocks like
   * article-insight.
   */
  template?: string;
};

/**
 * One branded version of a shared newsletter draft — same subject/preview/
 * body/cta content, different wrapper: logos, an optional group photo,
 * in-body signature block, footer, and disclosure/legal text. A client with
 * no variants publishes a single draft the ordinary way; a client with
 * variants (see TemplateManifest.variants) publishes one draft per variant
 * from the same shared content, per Compose's Simple-mode Publish.
 */
export type Variant = {
  id: string;
  /** Display name, e.g. "Troncoso", "Trent", "Shindelman". */
  label: string;
  /** The platform's own audience/list id every variant's draft is sent to. */
  audienceId: string;
  audienceName: string;
  fromName: string;
  fromEmail: string;
  /** Campaign/broadcast name template — `{date}` is substituted with the draft's creation date as M/D/YYYY. e.g. "{date} Troncoso" or "Shindelman {date}" (order varies per client/variant). */
  namePattern: string;
  /**
   * This variant's own value for each variant-scoped block, keyed by block
   * id. A value of `null` means the block is entirely absent for this
   * variant (e.g. no group photo) rather than merely empty.
   */
  blocks: Record<string, { html?: string; text?: string; src?: string; href?: string; width?: string } | null>;
};

export type TemplateManifest = {
  clientId: string;
  createdAt: string;
  updatedAt: string;
  /** The real send this manifest's selectors/pristine HTML were captured from — used as the cloning base for every new draft. */
  sourceSendId: string;
  pristineHtml: string;
  blocks: ManifestBlock[];
  /** Present only for a client whose newsletter type has multiple branded variants (see Variant) — absent means Compose publishes a single ordinary draft. */
  variants?: Variant[];
};

/** A block proposed by analysis, awaiting human confirmation — same shape as a ManifestBlock but not yet saved. */
export type ProposedBlock = ManifestBlock & {
  /** True when analysis matched this block against the known role vocabulary; false means a human must classify it (see the two-question flow). */
  matched: boolean;
};

export type AnalysisResult = {
  sourceSendId: string;
  pristineHtml: string;
  sendsAnalyzed: number;
  proposedBlocks: ProposedBlock[];
};
