const statusEl = document.getElementById("status");
const editorEl = document.getElementById("editor");
const fullLoaderEl = document.getElementById("full-loader");
const fullLoaderMessageEl = document.getElementById("full-loader-message");
const subjectInput = document.getElementById("subject-input");
const previewInput = document.getElementById("preview-input");
const frame = document.getElementById("broadcast-frame");
const publishBtn = document.getElementById("publish-btn");
const fillerSelectionBtn = document.getElementById("filler-selection-btn");

const articleInsightRowEl = document.getElementById("article-insight-row");
const articleInsightUrlInput = document.getElementById("article-insight-url-input");
const articleInsightAddBtn = document.getElementById("article-insight-add-btn");
const bodyRewriteBtn = document.getElementById("body-rewrite-btn");

const manifestNeededEl = document.getElementById("manifest-needed");
const analyzeTemplateBtn = document.getElementById("analyze-template-btn");
const manifestReviewEl = document.getElementById("manifest-review");
const manifestReviewListEl = document.getElementById("manifest-review-list");
const manifestReviewSaveBtn = document.getElementById("manifest-review-save-btn");
const manifestReviewCancelBtn = document.getElementById("manifest-review-cancel-btn");

const modeToggleBtn = document.getElementById("mode-toggle-btn");
const variantEditorEl = document.getElementById("variant-editor");
const variantSelectEl = document.getElementById("variant-select");
const variantFieldsEl = document.getElementById("variant-fields");
const variantSaveBtn = document.getElementById("variant-save-btn");

const suggestPanelEl = document.getElementById("suggest-panel");
const suggestPanelTitleEl = document.getElementById("suggest-panel-title");
const suggestPanelLoadingEl = document.getElementById("suggest-panel-loading");
const suggestPanelListEl = document.getElementById("suggest-panel-list");
const suggestPanelFooterSlotEl = document.getElementById("suggest-panel-footer-slot");
const suggestPanelCloseBtn = document.getElementById("suggest-panel-close");

const publishModalEl = document.getElementById("publish-modal");
const publishModalTitleEl = document.getElementById("publish-modal-title");
const publishModalMessageEl = document.getElementById("publish-modal-message");
const publishModalLinkEl = document.getElementById("publish-modal-link");
const publishModalWarningEl = document.getElementById("publish-modal-warning");
const publishModalCloseBtn = document.getElementById("publish-modal-close");

const toastEl = document.getElementById("toast");
const previewScaleWrapEl = document.getElementById("preview-scale-wrap");
const previewFrameWrapEl = document.querySelector(".preview-frame-wrap");

// The iframe always renders the email at its natural width (see
// #broadcast-frame's CSS width); this scales the whole rendered result up
// for display so it reads as the dominant thing on the page instead of
// shrinking the frame itself down to fit inside a narrower box.
const PREVIEW_SCALE = 1.35;

// Compose knows nothing about any particular client's template shape — it
// only knows this fixed role vocabulary and, for the roles a Suggest button
// makes sense for, which backend /api/suggest field to call. Everything
// about *which* blocks exist, in what order, and how many repeats a
// filler-collection has comes from the active client's own stored manifest
// (see /api/template-manifest and src/manifest/*).
const ROLE_TO_SUGGEST_FIELD = {
  headline: "featured-headline",
  body: "body-optimize",
  "filler-collection": "filler-title",
};

let templateMeta = null; // { emailTemplateId, urls: { [blockKey]: href } }
let currentBlocks = []; // ManifestBlock[] for the active client's confirmed manifest
let currentVariants = []; // Variant[] — present only for a client whose newsletter type has branded variants
let advancedMode = false;
let audiencesCache = null;

function setStatus(kind, message) {
  if (!message) {
    statusEl.hidden = true;
    return;
  }
  statusEl.hidden = false;
  statusEl.className = `status ${kind}`;
  statusEl.textContent = message;
}

// Whole-page loading state (initial load) — the loading-cat replaces plain "Loading…" text everywhere.
function showFullLoader(message) {
  statusEl.hidden = true;
  fullLoaderMessageEl.textContent = message || "";
  fullLoaderEl.hidden = false;
}

function hideFullLoader() {
  fullLoaderEl.hidden = true;
}

// Grays out a single field (input, contenteditable span, or a whole container) while its Suggest/Publish call is in flight.
function setElementLoading(el, isLoading) {
  if (!el) return;
  if (isLoading) {
    if (el.tagName === "INPUT") el.disabled = true;
    if (el.isContentEditable) el.contentEditable = "false";
    el.style.opacity = "0.35";
    el.style.filter = "grayscale(70%)";
    el.style.pointerEvents = "none";
  } else {
    if (el.tagName === "INPUT") el.disabled = false;
    if (el.hasAttribute && el.hasAttribute("data-field")) el.contentEditable = "true";
    el.style.opacity = "";
    el.style.filter = "";
    el.style.pointerEvents = "";
  }
}

// Empties the button's own label and shows a small spinner ring in its place
// — never an image, so a button living inside the newsletter iframe can't
// end up rendering app chrome as if it were part of the email design.
function setButtonLoading(btn, isLoading) {
  if (isLoading) {
    btn.dataset.originalLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "";
    btn.classList.add("is-loading");
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.originalLabel || "Suggest";
    delete btn.dataset.originalLabel;
    btn.classList.remove("is-loading");
  }
}

function buildSuggestButton(role, blockId, index) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "suggest-btn";
  btn.contentEditable = "false";
  btn.textContent = "Suggest";
  btn.dataset.role = role;
  btn.dataset.blockId = blockId;
  if (index !== undefined) btn.dataset.index = String(index);
  // Mirrors the .suggest-btn rule in styles.css: the iframe document is a
  // separate srcdoc document and never loads the app's own stylesheet.
  btn.style.cssText =
    "font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,sans-serif;font-size:12px;font-weight:700;" +
    "color:#4FA3E3;background:transparent;border:1px solid #3A4250;border-radius:8px;" +
    "padding:9px 16px;cursor:pointer;white-space:nowrap;letter-spacing:0.02em;";
  btn.addEventListener("click", onSuggestClick);
  return btn;
}

// A block's located element may itself be an <a> nested inside its own
// heading — inserting right after it can still land inside that heading's
// line box, so the button can run into the field's own wrapped text. Walk up
// past any wrapping <a> to the real block container before inserting after it.
function blockAncestorOrSelf(el) {
  let cur = el;
  while (cur && cur.tagName === "A" && cur.parentElement) {
    cur = cur.parentElement;
  }
  return cur;
}

// Inserts a Suggest button on its own row directly below the field's block
// container, never as an inline sibling of its text, so it can never run
// into the field's wrapped text regardless of how long that text is.
function insertSuggestButtonBelow(fieldEl, btn) {
  const blockEl = blockAncestorOrSelf(fieldEl);
  const row = document.createElement("div");
  row.style.cssText = "display:block;margin-top:6px;clear:both;";
  row.appendChild(btn);
  blockEl.after(row);
}

function preventMultilineEdit(el) {
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
}

// --- Rich-text editing for html body fields ---
// Pasted Google Doc / Word content arrives with inline colors, fonts and
// font-weight spans that override the template's own styling. Everything
// pasted (or run through "Clean formatting") is reduced to the house markup:
// <p> paragraphs with <p><br></p> spacers, <strong>, <em>, <a href>, <br>.
const formatToolbarEl = document.getElementById("format-toolbar");
let activeHtmlField = null; // the html field last focused in the preview iframe

const CLEAN_BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "UL", "OL", "TR", "TABLE", "BLOCKQUOTE"]);
const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function cleanHtml(html) {
  const root = new DOMParser().parseFromString(html, "text/html").body;
  const paras = [];
  let cur = "";
  const flush = () => {
    if (cur.replace(/<[^>]*>|&nbsp;|\s/g, "")) paras.push(cur.trim());
    cur = "";
  };
  const walk = (n) => {
    if (n.nodeType === 3) {
      cur += escHtml(n.nodeValue.replace(/[\r\n ]+/g, " "));
      return;
    }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === "BR") { cur += "<br>"; return; }
    if (tag === "STYLE" || tag === "SCRIPT") return;
    const st = n.style || {};
    const weight = st.fontWeight;
    const bold = /^H[1-6]$/.test(tag) || (tag === "B" ? !/^(normal|[1-5]00)$/.test(weight || "") : tag === "STRONG" || weight === "bold" || parseInt(weight, 10) >= 600);
    const italic = tag === "I" || tag === "EM" || st.fontStyle === "italic";
    const href = tag === "A" ? n.getAttribute("href") : "";
    const isBlock = CLEAN_BLOCK_TAGS.has(tag);
    if (isBlock) flush();
    if (href && /^(https?:|mailto:)/i.test(href)) cur += `<a href="${escHtml(href).replace(/"/g, "&quot;")}">`;
    if (bold) cur += "<strong>";
    if (italic) cur += "<em>";
    n.childNodes.forEach(walk);
    if (italic) cur += "</em>";
    if (bold) cur += "</strong>";
    if (href && /^(https?:|mailto:)/i.test(href)) cur += "</a>";
    if (isBlock) flush();
  };
  root.childNodes.forEach(walk);
  flush();
  const merge = (s) => s.replace(/<\/strong><strong>/g, "").replace(/<\/em><em>/g, "");
  return { paras: paras.map(merge), inline: paras.length === 1 };
}

// Inserts cleaned HTML at the selection: a single paragraph goes in inline
// (so a mid-sentence paste doesn't split the paragraph), several become
// house-style paragraphs separated by <p><br></p> spacers.
function insertCleaned(doc, html) {
  const { paras, inline } = cleanHtml(html);
  if (!paras.length) return;
  doc.execCommand("insertHTML", false, inline ? paras[0] : paras.map((p) => `<p>${p}</p>`).join("<p><br></p>"));
}

function enableRichEdit(el) {
  const doc = el.ownerDocument;
  el.addEventListener("focus", () => (activeHtmlField = el));
  el.addEventListener("paste", (e) => {
    const html = e.clipboardData && e.clipboardData.getData("text/html");
    if (!html) return; // plain text: default paste is already clean
    e.preventDefault();
    insertCleaned(doc, html);
  });
  el.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      applyFormat("link");
    }
  });
}

function applyFormat(cmd) {
  const el = activeHtmlField;
  if (!el) return;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  el.focus();
  doc.execCommand("styleWithCSS", false, false);
  if (cmd === "bold" || cmd === "italic" || cmd === "unlink") return void doc.execCommand(cmd);
  const sel = win.getSelection();
  if (cmd === "link") {
    if (sel.isCollapsed) return alert("Select the text you want to link first.");
    const range = sel.getRangeAt(0).cloneRange();
    let url = prompt("Link URL (https://…)");
    if (!url) return;
    if (!/^(https?:|mailto:)/i.test(url)) url = "https://" + url;
    sel.removeAllRanges();
    sel.addRange(range);
    doc.execCommand("createLink", false, url);
  } else if (cmd === "clean") {
    if (sel.isCollapsed || !el.contains(sel.anchorNode)) sel.selectAllChildren(el);
    const box = doc.createElement("div");
    box.appendChild(sel.getRangeAt(0).cloneContents());
    insertCleaned(doc, box.innerHTML);
  }
}

formatToolbarEl.addEventListener("mousedown", (e) => e.preventDefault()); // keep the iframe's selection
formatToolbarEl.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-cmd]");
  if (btn) applyFormat(btn.dataset.cmd);
});

function resizeFrame() {
  const doc = frame.contentDocument;
  if (!doc) return;
  const naturalHeight = doc.documentElement.scrollHeight + 20;
  frame.style.height = `${naturalHeight}px`;
  // transform:scale doesn't reserve layout space for the scaled-up result,
  // so the wrap (and the scale wrapper itself) need to be sized to the
  // *scaled* dimensions or the frame border/next content would clip/overlap it.
  previewScaleWrapEl.style.transform = `scale(${PREVIEW_SCALE})`;
  previewScaleWrapEl.style.width = `${frame.offsetWidth}px`;
  previewScaleWrapEl.style.height = `${naturalHeight}px`;
  previewFrameWrapEl.style.height = `${naturalHeight * PREVIEW_SCALE}px`;
}

function dataFieldKey(blockId, index) {
  return index === undefined || index === null ? blockId : `${blockId}::${index}`;
}

function blockEl(blockId, index) {
  const doc = frame.contentDocument;
  return doc ? doc.querySelector(`[data-field="${dataFieldKey(blockId, index)}"]`) : null;
}

function blockValue(blockId, index, asHtml) {
  const el = blockEl(blockId, index);
  if (!el) return "";
  return asHtml ? el.innerHTML : el.textContent.trim();
}

function blockUrl(blockId, index) {
  const el = blockEl(blockId, index);
  return el ? el.getAttribute("href") : "";
}

function headlineUrl() {
  const headline = currentBlocks.find((b) => b.role === "headline");
  return headline ? blockUrl(headline.id) || (templateMeta.urls[headline.id] ?? "") : "";
}

// --- Analyze / confirm-manifest flow ---
// Compose renders itself purely from a client's stored manifest. When one
// doesn't exist yet, this prompts to build one from the client's own recent
// real sends instead of refusing to run.

let proposedAnalysis = null; // { sourceSendId, pristineHtml, proposedBlocks }
const ROLE_OPTIONS = ["subject", "preview", "headline", "body", "cta", "filler-collection", "custom"];

function showManifestNeeded(clientName) {
  hideFullLoader();
  editorEl.hidden = true;
  manifestReviewEl.hidden = true;
  document.getElementById("manifest-needed-message").textContent =
    `${clientName || "This client"} doesn't have a confirmed template manifest yet — analyze its recent sends to build one.`;
  manifestNeededEl.hidden = false;
}

function buildManifestReviewItem(block) {
  const item = document.createElement("div");
  item.className = "manifest-review-item";
  item.dataset.blockId = block.id;

  const sample = document.createElement("p");
  sample.className = "manifest-review-item-sample";
  sample.textContent = block.sampleText
    ? `Found: "${block.sampleText.slice(0, 140)}${block.sampleText.length > 140 ? "…" : ""}"`
    : "(no sample text captured)";
  item.appendChild(sample);

  if (!block.matched) {
    const question = document.createElement("p");
    question.className = "manifest-review-item-sample";
    question.textContent = "Unmatched block — what does this represent, and is it AI-suggestable or must it come from a fixed, verified source?";
    item.appendChild(question);
  }

  const roleRow = document.createElement("div");
  roleRow.className = "manifest-review-item-row";
  const roleLabel = document.createElement("label");
  roleLabel.textContent = "Role";
  const roleSelect = document.createElement("select");
  roleSelect.className = "manifest-role-select";
  ROLE_OPTIONS.forEach((r) => {
    const opt = document.createElement("option");
    opt.value = r;
    opt.textContent = r;
    if (r === block.role) opt.selected = true;
    roleSelect.appendChild(opt);
  });
  roleRow.append(roleLabel, roleSelect);
  item.appendChild(roleRow);

  const labelRow = document.createElement("div");
  labelRow.className = "manifest-review-item-row";
  const labelLabel = document.createElement("label");
  labelLabel.textContent = "Label";
  const labelInput = document.createElement("input");
  labelInput.type = "text";
  labelInput.className = "manifest-label-input";
  labelInput.value = block.label || "";
  labelRow.append(labelLabel, labelInput);
  item.appendChild(labelRow);

  const sourceRow = document.createElement("div");
  sourceRow.className = "manifest-review-item-row";
  const sourceLabel = document.createElement("label");
  sourceLabel.textContent = "Source";
  const sourceSelect = document.createElement("select");
  sourceSelect.className = "manifest-source-select";
  [
    ["ai-suggestable", "AI-suggestable"],
    ["fixed-verified", "Fixed, verified source only"],
  ].forEach(([value, label]) => {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    if (value === block.source) opt.selected = true;
    sourceSelect.appendChild(opt);
  });
  sourceRow.append(sourceLabel, sourceSelect);
  item.appendChild(sourceRow);

  const includeRow = document.createElement("div");
  includeRow.className = "manifest-review-item-row";
  const includeLabel = document.createElement("label");
  includeLabel.textContent = "Include";
  const includeCheckbox = document.createElement("input");
  includeCheckbox.type = "checkbox";
  includeCheckbox.className = "manifest-include-checkbox";
  includeCheckbox.checked = true;
  includeRow.append(includeLabel, includeCheckbox);
  item.appendChild(includeRow);

  return item;
}

function showManifestReview(analysis) {
  hideFullLoader();
  manifestNeededEl.hidden = true;
  editorEl.hidden = true;
  manifestReviewListEl.innerHTML = "";
  analysis.proposedBlocks.forEach((block) => {
    manifestReviewListEl.appendChild(buildManifestReviewItem(block));
  });
  manifestReviewEl.hidden = false;
}

analyzeTemplateBtn.addEventListener("click", async () => {
  setButtonLoading(analyzeTemplateBtn, true);
  try {
    const res = await fetch("/api/template-manifest/analyze", { method: "POST" });
    const payload = await res.json();
    if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
    proposedAnalysis = payload;
    showManifestReview(payload);
  } catch (err) {
    showToast(err.message || "Analysis failed");
  } finally {
    setButtonLoading(analyzeTemplateBtn, false);
  }
});

manifestReviewCancelBtn.addEventListener("click", () => {
  proposedAnalysis = null;
  showManifestNeeded();
});

manifestReviewSaveBtn.addEventListener("click", async () => {
  if (!proposedAnalysis) return;
  const items = [...manifestReviewListEl.querySelectorAll(".manifest-review-item")];
  const byId = new Map(proposedAnalysis.proposedBlocks.map((b) => [b.id, b]));

  const blocks = items
    .filter((item) => item.querySelector(".manifest-include-checkbox").checked)
    .map((item) => {
      const original = byId.get(item.dataset.blockId);
      return {
        ...original,
        role: item.querySelector(".manifest-role-select").value,
        label: item.querySelector(".manifest-label-input").value.trim() || original.label,
        source: item.querySelector(".manifest-source-select").value,
      };
    });

  if (blocks.length === 0) {
    showToast("Keep at least one field to build a template from.");
    return;
  }

  setButtonLoading(manifestReviewSaveBtn, true);
  try {
    const res = await fetch("/api/template-manifest/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceSendId: proposedAnalysis.sourceSendId,
        pristineHtml: proposedAnalysis.pristineHtml,
        blocks,
      }),
    });
    const payload = await res.json();
    if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
    proposedAnalysis = null;
    manifestReviewEl.hidden = true;
    loadCompose().catch((err) => {
      hideFullLoader();
      setStatus("error", err.message || "Failed to load broadcast");
    });
  } catch (err) {
    showToast(err.message || "Saving the template failed");
  } finally {
    setButtonLoading(manifestReviewSaveBtn, false);
  }
});

// --- Compose editor, rendered purely from the active client's manifest ---

// Bumped on every call so a slower, superseded load can tell it's stale and
// bail instead of clobbering a newer one's DOM state.
let loadRequestId = 0;

async function loadCompose() {
  const requestId = ++loadRequestId;

  showFullLoader("Loading broadcast…");
  editorEl.hidden = true;
  manifestNeededEl.hidden = true;
  manifestReviewEl.hidden = true;
  closeSuggestPanel();
  closeFieldPopover();

  const res = await fetch("/api/broadcast-template");
  const payload = await res.json();
  if (requestId !== loadRequestId) return;

  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }

  if (payload.needsAnalysis) {
    showManifestNeeded(payload.clientName);
    return;
  }

  currentBlocks = payload.blocks;
  subjectInput.value = payload.subject;
  previewInput.value = payload.previewText;
  templateMeta = { emailTemplateId: payload.emailTemplateId, urls: payload.urls || {}, platform: payload.platform };

  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
  });
  frame.srcdoc = payload.html;
  await loaded;
  if (requestId !== loadRequestId) return;

  const doc = frame.contentDocument;
  let hasHtmlField = false;
  activeHtmlField = null;

  for (const block of currentBlocks) {
    if (!block.selector && !block.childRange) continue; // subject/preview live outside the iframe entirely
    if (block.variantScoped) continue; // wrapper content — read-only in the shared preview, applied per-variant at publish time

    const suggestField = ROLE_TO_SUGGEST_FIELD[block.role];
    const indices = block.repeatable ? Array.from({ length: block.count || 0 }, (_, i) => i) : [undefined];

    for (const index of indices) {
      const el = doc.querySelector(`[data-field="${dataFieldKey(block.id, index)}"]`);
      if (!el) continue;

      if (block.source === "ai-suggestable") {
        if (block.contentType !== "html") preventMultilineEdit(el);
        else {
          enableRichEdit(el);
          hasHtmlField = true;
        }
        el.contentEditable = "true";
      }
      // "body" is a whole-document rewrite action, not a per-element inline
      // edit like a headline or filler title — it gets one standalone button
      // in the page chrome (bodyRewriteBtn below) instead of one inserted
      // into the live preview next to the text it's rewriting.
      if (block.source === "ai-suggestable" && suggestField && block.role !== "body") {
        insertSuggestButtonBelow(el, buildSuggestButton(block.role, block.id, index));
      }
    }
  }

  formatToolbarEl.hidden = !hasHtmlField;

  const fillerBlock = currentBlocks.find((b) => b.role === "filler-collection");
  fillerSelectionBtn.hidden = !fillerBlock;

  const bodyBlockForRewrite = currentBlocks.find((b) => b.role === "body" && b.source === "ai-suggestable");
  bodyRewriteBtn.hidden = !bodyBlockForRewrite;
  bodyRewriteBtn.dataset.blockId = bodyBlockForRewrite ? bodyBlockForRewrite.id : "";

  articleInsightRowEl.hidden = !currentBlocks.some((b) => b.role === "article-insight");
  articleInsightUrlInput.value = "";

  const resizeObserver = new ResizeObserver(() => resizeFrame());
  resizeObserver.observe(doc.documentElement);

  resizeFrame();
  hideFullLoader();
  editorEl.hidden = false;

  await loadVariants();
}

// --- Simple/Advanced mode + variants ---
// A newsletter type can have multiple branded variants (see
// src/manifest/types.ts Variant) sharing the same subject/preview/body
// content but differing in wrapper blocks (logos, group photo, signature,
// disclosure). Simple mode (the default) hides all of that — one shared
// draft, one Publish button, which fans out into one draft per variant
// server-side. Advanced mode exposes full manual override per variant.

async function loadVariants() {
  const res = await fetch("/api/template-manifest");
  const payload = await res.json();
  currentVariants = (payload.ok && payload.manifest && payload.manifest.variants) || [];
  modeToggleBtn.hidden = currentVariants.length === 0;
  if (currentVariants.length === 0) {
    advancedMode = false;
    variantEditorEl.hidden = true;
  }
}

modeToggleBtn.addEventListener("click", () => {
  advancedMode = !advancedMode;
  modeToggleBtn.textContent = advancedMode ? "Simple mode" : "Advanced mode";
  variantEditorEl.hidden = !advancedMode;
  if (advancedMode) renderVariantEditor();
});

function variantScopedBlocks() {
  return currentBlocks.filter((b) => b.variantScoped);
}

async function getAudiences() {
  if (audiencesCache) return audiencesCache;
  try {
    const res = await fetch("/api/template-manifest/audiences");
    const payload = await res.json();
    audiencesCache = res.ok && payload.ok ? payload.audiences : [];
  } catch {
    audiencesCache = [];
  }
  return audiencesCache;
}

// Plain-English explanation for each variant field, shown as a native
// title-attribute tooltip on hover — no tooltip library needed for this.
const VARIANT_FIELD_HELP = {
  label: "Internal name for this variant, shown in the variant switcher above. Not seen by subscribers.",
  audience: "The Mailchimp audience this variant's draft is sent to when you publish.",
  fromName: "The sender name recipients see in their inbox for this variant.",
  fromEmail: "The sender email address recipients see. Usually the same across every variant.",
  namePattern:
    "How this variant's draft is named inside Mailchimp (not the subject line). {date} is replaced with today's date when you publish, not the scheduled send date.",
  "header-logo": "The logo shown at the top of this variant's email.",
  "footer-logo": "The logo shown at the bottom of this variant's email.",
  "group-photo": "An optional team photo. Turn off to omit it entirely for this variant.",
  "signature-block": "The name/title/contact block shown inside this variant's email body.",
  disclosure: "This variant's legal/compliance footer text.",
  signoff: "The closing line (e.g. \"Warmly, [Name]\") at the end of the shared body, specific to this variant.",
};

function variantFieldRow(labelText, helpKey, value, onChange, multiline) {
  const row = document.createElement("div");
  row.className = "variant-field-row";
  const label = document.createElement("label");
  label.textContent = labelText;
  if (VARIANT_FIELD_HELP[helpKey]) label.title = VARIANT_FIELD_HELP[helpKey];
  const input = document.createElement(multiline ? "textarea" : "input");
  if (!multiline) input.type = "text";
  else input.rows = 3;
  input.className = "variant-field-input";
  input.value = value || "";
  input.addEventListener("input", () => onChange(input.value));
  row.append(label, input);
  return row;
}

function variantSectionTitle(text) {
  const h = document.createElement("h3");
  h.className = "variant-section-title";
  h.textContent = text;
  return h;
}

async function renderVariantEditor() {
  if (variantSelectEl.dataset.populated !== "true" || variantSelectEl.childElementCount !== currentVariants.length) {
    variantSelectEl.innerHTML = "";
    currentVariants.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      variantSelectEl.appendChild(opt);
    });
    variantSelectEl.dataset.populated = "true";
  }

  const selectedId = variantSelectEl.value || currentVariants[0]?.id;
  variantSelectEl.value = selectedId;
  const variant = currentVariants.find((v) => v.id === selectedId);
  if (!variant) return;

  const audiences = await getAudiences();
  variantFieldsEl.innerHTML = "";

  const detailsSection = document.createElement("div");
  detailsSection.className = "variant-section";
  detailsSection.appendChild(variantSectionTitle("Details"));
  detailsSection.appendChild(variantFieldRow("Label", "label", variant.label, (v) => (variant.label = v)));
  variantFieldsEl.appendChild(detailsSection);

  const sendingSection = document.createElement("div");
  sendingSection.className = "variant-section";
  sendingSection.appendChild(variantSectionTitle("Sending"));

  const audienceRow = document.createElement("div");
  audienceRow.className = "variant-field-row";
  const audienceLabel = document.createElement("label");
  audienceLabel.textContent = "Audience";
  audienceLabel.title = VARIANT_FIELD_HELP.audience;
  const audienceSelect = document.createElement("select");
  audienceSelect.className = "variant-field-input";
  audiences.forEach((a) => {
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.name;
    if (a.id === variant.audienceId) opt.selected = true;
    audienceSelect.appendChild(opt);
  });
  audienceSelect.addEventListener("change", () => {
    variant.audienceId = audienceSelect.value;
    variant.audienceName = audienceSelect.selectedOptions[0]?.textContent || variant.audienceName;
  });
  audienceRow.append(audienceLabel, audienceSelect);
  sendingSection.appendChild(audienceRow);

  sendingSection.appendChild(variantFieldRow("From name", "fromName", variant.fromName, (v) => (variant.fromName = v)));
  sendingSection.appendChild(variantFieldRow("From email", "fromEmail", variant.fromEmail, (v) => (variant.fromEmail = v)));
  sendingSection.appendChild(
    variantFieldRow("Campaign name pattern", "namePattern", variant.namePattern, (v) => (variant.namePattern = v)),
  );
  variantFieldsEl.appendChild(sendingSection);

  const assetsSection = document.createElement("div");
  assetsSection.className = "variant-section";
  assetsSection.appendChild(variantSectionTitle("Wrapper assets"));

  for (const block of variantScopedBlocks()) {
    const stored = variant.blocks[block.id];
    const isAbsent = stored === null || stored === undefined;

    const card = document.createElement("div");
    card.className = "variant-asset-card";

    const toggleRow = document.createElement("div");
    toggleRow.className = "variant-asset-toggle-row";
    const toggleLabel = document.createElement("label");
    toggleLabel.className = "variant-asset-toggle-label";
    toggleLabel.textContent = block.label;
    if (VARIANT_FIELD_HELP[block.id]) toggleLabel.title = VARIANT_FIELD_HELP[block.id];
    const presentCheckbox = document.createElement("input");
    presentCheckbox.type = "checkbox";
    presentCheckbox.className = "variant-asset-toggle";
    presentCheckbox.checked = !isAbsent;
    presentCheckbox.addEventListener("change", () => {
      if (presentCheckbox.checked) {
        variant.blocks[block.id] = variant.blocks[block.id] || (block.attrName ? { src: "" } : { html: "" });
      } else {
        variant.blocks[block.id] = null;
      }
      renderVariantEditor();
    });
    toggleRow.append(toggleLabel, presentCheckbox);
    card.appendChild(toggleRow);

    if (!isAbsent) {
      const valueKey = block.attrName ? "src" : block.contentType === "html" ? "html" : "text";
      const fieldRow = variantFieldRow(
        block.attrName ? "URL" : "Content",
        null,
        stored[valueKey],
        (v) => (variant.blocks[block.id][valueKey] = v),
        !block.attrName,
      );
      fieldRow.classList.add("variant-asset-field-row");
      card.appendChild(fieldRow);
    }

    assetsSection.appendChild(card);
  }
  variantFieldsEl.appendChild(assetsSection);
}

variantSelectEl.addEventListener("change", renderVariantEditor);

variantSaveBtn.addEventListener("click", async () => {
  setButtonLoading(variantSaveBtn, true);
  try {
    const res = await fetch("/api/template-manifest/variants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variants: currentVariants }),
    });
    const payload = await res.json();
    if (!res.ok || !payload.ok) throw new Error(payload.error || "Saving variants failed");
    showToast("Variants saved.");
  } catch (err) {
    showToast(err.message || "Saving variants failed");
  } finally {
    setButtonLoading(variantSaveBtn, false);
  }
});

// --- suggestion side panel (beside the newsletter preview, never inside it) ---

const FIELD_LABELS = {
  subject: "subject lines",
  preview: "preview text",
  "featured-headline": "headlines",
  "filler-title": "titles",
  description: "descriptions",
  "filler-selection": "filler articles",
};

// The panel is a normal flex sibling of the live preview now (see
// .live-preview-row / .suggest-panel in styles.css) — no manual positioning
// needed, it just occupies the space it's given right next to the preview.
function openSuggestPanelLoading(field) {
  suggestPanelTitleEl.textContent = `Suggesting ${FIELD_LABELS[field] || "options"}…`;
  suggestPanelListEl.innerHTML = "";
  suggestPanelFooterSlotEl.innerHTML = "";
  suggestPanelLoadingEl.hidden = false;
  suggestPanelEl.hidden = false;
}

// filler-selection returns one pick per repeat in the client's
// filler-collection block, rather than independent alternatives for a
// single field, so it gets its own panel render: each pick is its own
// checkbox row, applied for only whichever stay checked.
function showSuggestPanelFillerPicks(picks, onApply) {
  suggestPanelTitleEl.textContent = "Suggested filler articles";
  suggestPanelLoadingEl.hidden = true;
  suggestPanelListEl.innerHTML = "";
  suggestPanelFooterSlotEl.innerHTML = "";

  const checkboxes = picks.map((pick, i) => {
    const item = document.createElement("label");
    item.className = "suggest-panel-pick";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "suggest-panel-pick-checkbox";
    checkbox.checked = true;

    const body = document.createElement("div");
    body.className = "suggest-panel-pick-body";
    const title = document.createElement("div");
    title.className = "suggest-panel-pick-title";
    title.textContent = `${i + 1}. ${pick.title}`;
    const reason = document.createElement("div");
    reason.className = "suggest-panel-pick-reason";
    reason.textContent = pick.reason;
    body.append(title, reason);

    item.append(checkbox, body);
    suggestPanelListEl.appendChild(item);
    return checkbox;
  });

  const footer = document.createElement("div");
  footer.className = "suggest-panel-footer";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "action-btn secondary";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", closeSuggestPanel);

  const applyBtn = document.createElement("button");
  applyBtn.type = "button";
  applyBtn.className = "action-btn";
  applyBtn.textContent = "Apply selected";
  applyBtn.addEventListener("click", () => {
    const selectedIndices = checkboxes.reduce((acc, cb, i) => {
      if (cb.checked) acc.push(i);
      return acc;
    }, []);
    onApply(selectedIndices);
    closeSuggestPanel();
  });

  footer.append(cancelBtn, applyBtn);
  suggestPanelFooterSlotEl.appendChild(footer);

  suggestPanelEl.hidden = false;
}

function closeSuggestPanel() {
  suggestPanelEl.hidden = true;
  suggestPanelListEl.innerHTML = "";
  suggestPanelFooterSlotEl.innerHTML = "";
}

suggestPanelCloseBtn.addEventListener("click", closeSuggestPanel);

// --- per-field suggestion popovers (subject/preview/headline/filler-collection
// items — every Suggest field whose endpoint returns an ARRAY of candidates).
// Anchored directly below the field itself, small, one open at a time,
// closes on any outside click without applying anything. ---

let currentPopoverEl = null;
let currentPopoverOutsideHandler = null;

function closeFieldPopover() {
  if (currentPopoverOutsideHandler) {
    document.removeEventListener("mousedown", currentPopoverOutsideHandler, true);
    currentPopoverOutsideHandler = null;
  }
  if (currentPopoverEl) {
    currentPopoverEl.remove();
    currentPopoverEl = null;
  }
}

// Fields living in the main document (subject/preview inputs) can be
// positioned straight from their own getBoundingClientRect(). Fields living
// inside the iframe's separate document need the iframe's own bounding
// rect added on top, since the iframe element's rect and the target
// element's rect are each measured relative to their own viewport.
function getFixedAnchorRect(role, blockId, index) {
  if (role === "subject") return subjectInput.getBoundingClientRect();
  if (role === "preview") return previewInput.getBoundingClientRect();

  const innerEl = blockEl(blockId, index);
  // frameRect already reflects the outer transform:scale (getBoundingClientRect
  // reports post-transform screen coordinates for the iframe element itself),
  // but `r`, read from *inside* the iframe's own document, is in the iframe's
  // natural (unscaled) coordinate space — the transform on an ancestor
  // outside the iframe doesn't affect the iframe's own internal layout. Scale
  // it before combining the two so the popover lands under the real on-screen
  // position of the field, not its unscaled one.
  const frameRect = frame.getBoundingClientRect();
  const r = innerEl.getBoundingClientRect();
  return {
    left: frameRect.left + r.left * PREVIEW_SCALE,
    right: frameRect.left + r.right * PREVIEW_SCALE,
    top: frameRect.top + r.top * PREVIEW_SCALE,
    bottom: frameRect.top + r.bottom * PREVIEW_SCALE,
  };
}

function positionFieldPopover(pop, anchorRect) {
  const width = pop.offsetWidth || 280;
  let left = anchorRect.left;
  if (left + width + 8 > window.innerWidth) left = Math.max(8, window.innerWidth - width - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${anchorRect.bottom + 6}px`;
}

function openFieldPopoverLoading(anchorRect) {
  closeFieldPopover();
  const pop = document.createElement("div");
  pop.className = "suggest-popover";
  const loading = document.createElement("div");
  loading.className = "suggest-popover-loading";
  loading.innerHTML = '<img src="/loading-cat.gif" class="loader-gif loader-gif-medium" alt="Loading" />';
  pop.appendChild(loading);
  document.body.appendChild(pop);
  positionFieldPopover(pop, anchorRect);
  currentPopoverEl = pop;
  return pop;
}

// Renders the returned candidates as individually clickable rows. Picking a
// row applies it via onPick and closes the popover; clicking anywhere
// outside closes it without changing the field.
function showFieldPopoverList(pop, anchorRect, candidates, onPick) {
  pop.innerHTML = "";
  if (!candidates || candidates.length === 0) {
    const empty = document.createElement("div");
    empty.className = "suggest-popover-empty";
    empty.textContent = "No suggestions returned.";
    pop.appendChild(empty);
  } else {
    candidates.forEach((candidate) => {
      const item = document.createElement("div");
      item.className = "suggest-popover-item";
      item.textContent = candidate;
      item.addEventListener("click", () => {
        onPick(candidate);
        closeFieldPopover();
      });
      pop.appendChild(item);
    });
  }
  positionFieldPopover(pop, anchorRect);

  // Deferred so the click that opened/triggered this render isn't itself
  // seen as an "outside" click closing the popover immediately.
  setTimeout(() => {
    const handler = (e) => {
      if (pop.contains(e.target)) return;
      closeFieldPopover();
    };
    document.addEventListener("mousedown", handler, true);
    currentPopoverOutsideHandler = handler;
  }, 0);
}

async function callSuggest(field, input) {
  const res = await fetch("/api/suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ field, ...input }),
  });
  const payload = await res.json();
  if (!res.ok || !payload.ok) throw new Error(payload.error || "Suggest failed");
  return payload.value;
}

// "body"-role fields return a single string applied directly, no picker —
// unlike subject/preview/headline/filler-collection items, which return an
// array of candidates shown in a popover.
function isDirectApplyRole(role) {
  return role === "body";
}

async function onSuggestClick(e) {
  const btn = e.currentTarget;
  const role = btn.dataset.role;
  const blockId = btn.dataset.blockId;
  const index = btn.dataset.index !== undefined ? Number(btn.dataset.index) : undefined;
  const targetEl = role === "subject" ? subjectInput : role === "preview" ? previewInput : blockEl(blockId, index);

  setButtonLoading(btn, true);
  setElementLoading(targetEl, true);

  const suggestField = ROLE_TO_SUGGEST_FIELD[role] || role;
  let anchorRect = null;
  let pop = null;
  if (!isDirectApplyRole(role)) {
    anchorRect = getFixedAnchorRect(role, blockId, index);
    pop = openFieldPopoverLoading(anchorRect);
  }

  try {
    const headlineBlock = currentBlocks.find((b) => b.role === "headline");
    const bodyBlock = currentBlocks.find((b) => b.role === "body");
    // A body-of-text client (no featured-article headline) has no article
    // URL to fetch context from — fall back to the shared body's own
    // current text instead of calling out with an empty URL.
    const bodyText = bodyBlock ? blockValue(bodyBlock.id) : "";

    let input = {};
    if (role === "subject") {
      input = { articleUrl: headlineUrl(), articleTitle: headlineBlock ? blockValue(headlineBlock.id) : "", bodyText };
    } else if (role === "preview") {
      input = { chosenSubject: subjectInput.value, articleUrl: headlineUrl(), bodyText };
    } else if (role === "headline") {
      input = { articleUrl: blockUrl(blockId), articleTitle: blockValue(blockId) };
    } else if (role === "body") {
      const el = blockEl(blockId, index);
      input = { currentBodyHtml: el ? el.innerHTML : "" };
    } else if (role === "filler-collection") {
      input = { articleUrl: blockUrl(blockId, index), articleTitle: blockValue(blockId, index) };
    }

    const value = await callSuggest(suggestField, input);

    if (isDirectApplyRole(role)) {
      const el = blockEl(blockId, index);
      if (role === "body") el.innerHTML = value;
      else el.textContent = value;
      resizeFrame();
    } else {
      showFieldPopoverList(pop, anchorRect, value, (picked) => {
        if (role === "subject") {
          subjectInput.value = picked;
        } else if (role === "preview") {
          previewInput.value = picked;
        } else {
          blockEl(blockId, index).textContent = picked;
        }
        resizeFrame();
      });
    }
  } catch (err) {
    closeFieldPopover();
    showToast(err.message || "Suggest failed");
  } finally {
    setButtonLoading(btn, false);
    setElementLoading(targetEl, false);
  }
}

// Exposed so the Analyze page can read the current unsent Compose state
// without duplicating the iframe field-reading logic.
window.getComposeDraftState = function () {
  if (!frame.contentDocument) return null;
  const headline = currentBlocks.find((b) => b.role === "headline");
  return {
    subject: subjectInput.value,
    preview: previewInput.value,
    headline: headline ? blockValue(headline.id) : "",
  };
};

document.getElementById("subject-suggest-btn").addEventListener("click", onSuggestClick);
document.getElementById("preview-suggest-btn").addEventListener("click", onSuggestClick);
document.getElementById("subject-suggest-btn").dataset.role = "subject";
document.getElementById("preview-suggest-btn").dataset.role = "preview";

fillerSelectionBtn.addEventListener("click", async () => {
  const fillerBlock = currentBlocks.find((b) => b.role === "filler-collection");
  if (!fillerBlock) return;

  setButtonLoading(fillerSelectionBtn, true);

  const count = fillerBlock.count || 0;
  const cardEls = Array.from({ length: count }, (_, i) => blockEl(fillerBlock.id, i));
  cardEls.forEach((el) => setElementLoading(el, true));
  openSuggestPanelLoading("filler-selection");

  try {
    const picks = await callSuggest("filler-selection", { featuredArticleUrl: headlineUrl() });
    if (!Array.isArray(picks) || picks.length !== count) throw new Error(`Expected ${count} picks back`);

    showSuggestPanelFillerPicks(picks, (selectedIndices) => {
      // Only whichever picks are still checked get applied — the other
      // cards are left exactly as they were.
      selectedIndices.forEach((i) => {
        const pick = picks[i];
        const el = blockEl(fillerBlock.id, i);
        if (!el) return;
        el.textContent = pick.title;
        el.setAttribute("href", pick.url);
      });
      resizeFrame();
    });
  } catch (err) {
    closeSuggestPanel();
    showToast(err.message || "Filler selection failed");
  } finally {
    cardEls.forEach((el) => setElementLoading(el, false));
    setButtonLoading(fillerSelectionBtn, false);
  }
});

articleInsightAddBtn.addEventListener("click", async () => {
  const url = articleInsightUrlInput.value.trim();
  if (!url) return;

  setButtonLoading(articleInsightAddBtn, true);
  try {
    const res = await fetch("/api/template-manifest/article-insight", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const payload = await res.json();
    if (!res.ok || !payload.ok) throw new Error(payload.error || "Could not build the article insight block");
    const el = blockEl("article-insight");
    if (el) el.innerHTML = payload.html;
    resizeFrame();
  } catch (err) {
    showToast(err.message || "Could not add that article");
  } finally {
    setButtonLoading(articleInsightAddBtn, false);
  }
});

bodyRewriteBtn.dataset.role = "body";
bodyRewriteBtn.addEventListener("click", onSuggestClick);

// --- toast (errors) + publish modal (success) — no native alert()/confirm() ---

let toastTimer = null;

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.hidden = false;
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 6000);
}

function clearMultiDraftList() {
  const stray = publishModalMessageEl.nextElementSibling;
  if (stray && stray.tagName === "UL") stray.remove();
}

function openPublishModal(confirmUrl, warning) {
  clearMultiDraftList();
  publishModalTitleEl.textContent = `Published to ${templateMeta.platform || "your platform"}`;
  publishModalMessageEl.textContent = "Your draft has been saved.";
  publishModalLinkEl.hidden = false;
  publishModalLinkEl.href = confirmUrl;
  publishModalLinkEl.textContent = confirmUrl;
  if (warning) {
    publishModalWarningEl.hidden = false;
    publishModalWarningEl.textContent = warning;
  } else {
    publishModalWarningEl.hidden = true;
  }
  publishModalEl.hidden = false;
}

/** One draft per variant was created — list every link instead of the single-link message. */
function openPublishModalMulti(drafts) {
  clearMultiDraftList();
  publishModalTitleEl.textContent = `Published to ${templateMeta.platform || "your platform"}`;
  publishModalMessageEl.textContent = `${drafts.length} drafts have been saved, one per variant:`;
  publishModalLinkEl.hidden = true;
  const list = document.createElement("ul");
  list.style.cssText = "text-align:left;margin:12px 0 0;padding-left:18px;";
  drafts.forEach((d) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.className = "modal-link";
    a.style.cssText = "display:inline;word-break:normal;margin:0;";
    a.href = d.confirmUrl;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = d.variantLabel;
    li.appendChild(a);
    list.appendChild(li);
  });
  publishModalMessageEl.after(list);
  publishModalWarningEl.hidden = true;
  publishModalEl.hidden = false;
}

function closePublishModal() {
  publishModalEl.hidden = true;
}

publishModalCloseBtn.addEventListener("click", closePublishModal);
publishModalEl.addEventListener("click", (e) => {
  if (e.target === publishModalEl) closePublishModal();
});

publishBtn.addEventListener("click", async () => {
  setButtonLoading(publishBtn, true);
  setElementLoading(editorEl, true);

  try {
    const values = {};
    const urls = {};
    for (const block of currentBlocks) {
      if (block.variantScoped) continue; // supplied per-variant server-side, not part of the shared draft
      if (!block.selector && !block.childRange) continue;
      const indices = block.repeatable ? Array.from({ length: block.count || 0 }, (_, i) => i) : [undefined];
      for (const index of indices) {
        const key = dataFieldKey(block.id, index);
        values[key] = blockValue(block.id, index, block.contentType === "html");
        const url = blockUrl(block.id, index);
        if (url) urls[key] = url;
      }
    }

    const body = {
      subject: subjectInput.value,
      previewText: previewInput.value,
      values,
      urls,
      emailTemplateId: templateMeta.emailTemplateId,
    };

    const res = await fetch("/api/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok || !result.ok) throw new Error(result.error || "Publish failed");

    if (Array.isArray(result.drafts)) {
      openPublishModalMulti(result.drafts);
    } else {
      openPublishModal(result.confirmUrl, result.warning);
    }
  } catch (err) {
    setStatus("error", err.message || "Publish failed");
  } finally {
    setButtonLoading(publishBtn, false);
    setElementLoading(editorEl, false);
  }
});

loadCompose().catch((err) => {
  hideFullLoader();
  setStatus("error", err.message || "Failed to load broadcast");
});

// --- Claude Code usage widget ---
const USAGE_CRITICAL_THRESHOLD = 90;

const usageWidgetEl = document.getElementById("usage-widget");
const usageRefreshBtn = document.getElementById("usage-refresh-btn");
const usageUpdatedAtEl = document.getElementById("usage-updated-at");
const usageBlockedBannerEl = document.getElementById("usage-blocked-banner");
const usageBlockedCountdownEl = document.getElementById("usage-blocked-countdown");
const gatedSuggestButtons = () =>
  [
    document.getElementById("subject-suggest-btn"),
    document.getElementById("preview-suggest-btn"),
    document.getElementById("filler-selection-btn"),
  ].filter(Boolean);
const usageMeters = {
  "5h": {
    fill: document.getElementById("usage-5h-fill"),
    pct: document.getElementById("usage-5h-pct"),
    reset: document.getElementById("usage-5h-reset"),
  },
  weekly: {
    fill: document.getElementById("usage-weekly-fill"),
    pct: document.getElementById("usage-weekly-pct"),
    reset: document.getElementById("usage-weekly-reset"),
  },
};

function formatResetCountdown(resetsAt) {
  const ms = new Date(resetsAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "resets soon";
  const totalMinutes = Math.round(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `resets in ${days}d ${hours}h`;
  if (hours > 0) return `resets in ${hours}h ${minutes}m`;
  return `resets in ${minutes}m`;
}

function renderUsageMeter(meter, window) {
  const pct = Math.max(0, Math.min(100, window.percentUsed));
  meter.fill.style.width = `${pct}%`;
  meter.fill.classList.toggle("level-warn", pct >= 70 && pct < 90);
  meter.fill.classList.toggle("level-high", pct >= 90);
  meter.pct.textContent = `${pct}%`;
  meter.reset.textContent = formatResetCountdown(window.resetsAt);
}

function formatUpdatedAgo(updatedAt) {
  const ms = Date.now() - new Date(updatedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "updated just now";
  if (minutes < 60) return `updated ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  return `updated ${Math.floor(hours / 24)}d ago`;
}

let lastKnownUpdatedAt = null;
let usageBlockedResumeAt = null;

function formatResumeCountdown(resumeAt) {
  const ms = new Date(resumeAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "a few minutes";
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function applyUsageBlockState(windows) {
  const critical = (windows || []).filter((w) => w.percentUsed >= USAGE_CRITICAL_THRESHOLD);
  if (critical.length === 0) {
    usageBlockedResumeAt = null;
    usageBlockedBannerEl.hidden = true;
    gatedSuggestButtons().forEach((btn) => (btn.disabled = false));
    return;
  }

  usageBlockedResumeAt = new Date(Math.max(...critical.map((w) => new Date(w.resetsAt).getTime()))).toISOString();
  usageBlockedCountdownEl.textContent = formatResumeCountdown(usageBlockedResumeAt);
  usageBlockedBannerEl.hidden = false;
  gatedSuggestButtons().forEach((btn) => (btn.disabled = true));
}

async function refreshUsageWidget() {
  try {
    const res = await fetch("/api/claude-usage", { cache: "no-store" });
    if (!res.ok) {
      usageWidgetEl.hidden = true;
      return null;
    }
    const data = await res.json();
    const fiveHour = data.windows.find((w) => w.label.toLowerCase().includes("5-hour"));
    const weekly = data.windows.find((w) => w.label.toLowerCase().includes("weekly"));
    if (fiveHour) renderUsageMeter(usageMeters["5h"], fiveHour);
    if (weekly) renderUsageMeter(usageMeters.weekly, weekly);
    usageUpdatedAtEl.textContent = formatUpdatedAgo(data.updatedAt);
    lastKnownUpdatedAt = data.updatedAt;
    usageWidgetEl.hidden = false;
    applyUsageBlockState(data.windows);
    return data;
  } catch {
    usageWidgetEl.hidden = true;
    return null;
  }
}

usageRefreshBtn.addEventListener("click", async () => {
  usageRefreshBtn.disabled = true;
  usageRefreshBtn.classList.add("spinning");
  const previousUpdatedAt = lastKnownUpdatedAt;
  const data = await refreshUsageWidget();
  usageRefreshBtn.classList.remove("spinning");
  usageRefreshBtn.disabled = false;
  if (data && data.updatedAt === previousUpdatedAt) {
    showToast("Still the last snapshot Claude saved — ask Claude to refresh usage for newer numbers.");
  }
});

refreshUsageWidget();
setInterval(refreshUsageWidget, 15000);
setInterval(() => {
  if (lastKnownUpdatedAt) usageUpdatedAtEl.textContent = formatUpdatedAgo(lastKnownUpdatedAt);
  if (usageBlockedResumeAt) usageBlockedCountdownEl.textContent = formatResumeCountdown(usageBlockedResumeAt);
}, 30000);
