document.body.classList.add("legacy-compose");
document.getElementById("publish-btn").textContent = "Publish to Kit as draft";
document.querySelectorAll(".legacy-only").forEach((el) => (el.hidden = false));
document.getElementById("filler-selection-btn").hidden = false;
const statusEl = document.getElementById("status");
const editorEl = document.getElementById("editor");
const fullLoaderEl = document.getElementById("full-loader");
const fullLoaderMessageEl = document.getElementById("full-loader-message");
const subjectInput = document.getElementById("subject-input");
const previewInput = document.getElementById("preview-input");
const frame = document.getElementById("broadcast-frame");
const publishBtn = document.getElementById("publish-btn");
const fillerSelectionBtn = document.getElementById("filler-selection-btn");
const templateSelectEl = document.getElementById("template-select");

const suggestPanelEl = document.getElementById("suggest-panel");
const suggestPanelTitleEl = document.getElementById("suggest-panel-title");
const suggestPanelLoadingEl = document.getElementById("suggest-panel-loading");
const suggestPanelListEl = document.getElementById("suggest-panel-list");
const suggestPanelFooterSlotEl = document.getElementById("suggest-panel-footer-slot");
const suggestPanelCloseBtn = document.getElementById("suggest-panel-close");

const publishModalEl = document.getElementById("publish-modal");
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

let templateMeta = null; // { template, emailTemplateId, urls: { headlineUrl, fillerUrls } }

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

function buildSuggestButton(field, extra) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "suggest-btn";
  btn.contentEditable = "false";
  btn.textContent = "Suggest";
  btn.dataset.field = field;
  if (extra) {
    for (const [k, v] of Object.entries(extra)) btn.dataset[k] = v;
  }
  // Mirrors the .suggest-btn rule in styles.css: the iframe document is a
  // separate srcdoc document and never loads the app's own stylesheet.
  btn.style.cssText =
    "font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,sans-serif;font-size:12px;font-weight:700;" +
    "color:#4FA3E3;background:transparent;border:1px solid #3A4250;border-radius:8px;" +
    "padding:9px 16px;cursor:pointer;white-space:nowrap;letter-spacing:0.02em;";
  btn.addEventListener("click", onSuggestClick);
  return btn;
}

// The headline/filler-title data-field elements are the <a> link itself,
// nested inside its own <h3>/<h2> heading (see src/kit/template.ts's
// locate()) — inserting right after the <a> still lands inside that
// heading's line box, so the button can still run into the heading's own
// wrapped text. Walk up past any wrapping <a> to the real block container
// (the heading/paragraph) before inserting after it.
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

function fieldValue(name, index) {
  const doc = frame.contentDocument;
  const key = name === "fillerTitle" ? `filler-${index}` : name === "fillerDescription" ? `filler-desc-${index}` : name;
  const el = doc.querySelector(`[data-field="${key}"]`);
  return el ? el.textContent.trim() : "";
}

function fillerUrl(index) {
  const doc = frame.contentDocument;
  const el = doc.querySelector(`[data-field="filler-${index}"]`);
  return el ? el.getAttribute("href") : "";
}

async function populateTemplateSelect(selected) {
  if (templateSelectEl.dataset.populated) {
    templateSelectEl.value = selected;
    return;
  }
  const res = await fetch("/api/legacy/templates");
  const payload = await res.json();
  if (!res.ok || !payload.ok) return; // non-fatal — the switcher just won't have options yet
  templateSelectEl.innerHTML = "";
  payload.templates.forEach((t) => {
    const option = document.createElement("option");
    option.value = t.id;
    option.textContent = t.label;
    templateSelectEl.appendChild(option);
  });
  templateSelectEl.value = selected;
  templateSelectEl.dataset.populated = "true";
}

// Bumped on every call so a slower, superseded load (e.g. the user flips the
// template dropdown again before the first request lands) can tell it's
// stale and bail instead of clobbering the newer one's DOM state — that
// clobbering is what showed up as "an error" when switching templates
// back and forth: a later load could apply a resize/query against an
// iframe document that a stale, still-in-flight load then replaced under it.
let loadTemplateRequestId = 0;

async function loadTemplate(templateChoice) {
  const requestId = ++loadTemplateRequestId;

  showFullLoader("Loading broadcast from Kit…");
  editorEl.hidden = true;
  closeSuggestPanel();
  closeFieldPopover();

  const url = templateChoice ? `/api/legacy/broadcast-template?template=${encodeURIComponent(templateChoice)}` : "/api/legacy/broadcast-template";
  const res = await fetch(url);
  const payload = await res.json();
  if (requestId !== loadTemplateRequestId) return; // a newer load has since started

  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }

  await populateTemplateSelect(payload.template);
  if (requestId !== loadTemplateRequestId) return;

  subjectInput.value = payload.subject;
  previewInput.value = payload.previewText;

  templateMeta = {
    template: payload.template,
    emailTemplateId: payload.emailTemplateId,
    urls: payload.urls,
  };

  const loaded = new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
  });
  frame.srcdoc = payload.html;
  await loaded;
  if (requestId !== loadTemplateRequestId) return;

  const doc = frame.contentDocument;

  const dateEl = doc.querySelector('[data-field="date"]');
  dateEl.contentEditable = "true";
  preventMultilineEdit(dateEl);

  const headlineEl = doc.querySelector('[data-field="headline"]');
  headlineEl.contentEditable = "true";
  preventMultilineEdit(headlineEl);
  insertSuggestButtonBelow(headlineEl, buildSuggestButton("featured-headline"));

  const descriptionEl = doc.querySelector('[data-field="description"]');
  descriptionEl.contentEditable = "true";
  preventMultilineEdit(descriptionEl);
  insertSuggestButtonBelow(descriptionEl, buildSuggestButton("description"));

  for (let i = 0; i < 3; i++) {
    const el = doc.querySelector(`[data-field="filler-${i}"]`);
    el.contentEditable = "true";
    preventMultilineEdit(el);
    insertSuggestButtonBelow(el, buildSuggestButton("filler-title", { index: String(i) }));

    // Only the old wireframe's cards have their own description paragraph —
    // the new one's are title-only, so this element legitimately won't
    // exist there and the card gets no description Suggest button.
    const descEl = doc.querySelector(`[data-field="filler-desc-${i}"]`);
    if (descEl) {
      descEl.contentEditable = "true";
      preventMultilineEdit(descEl);
      insertSuggestButtonBelow(descEl, buildSuggestButton("filler-description", { index: String(i) }));
    }
  }

  const resizeObserver = new ResizeObserver(() => resizeFrame());
  resizeObserver.observe(doc.documentElement);

  resizeFrame();
  hideFullLoader();
  editorEl.hidden = false;

  loadFeaturedArticleDefault(doc).catch((err) => {
    console.warn("Featured article auto-fetch failed, leaving pristine template content in place:", err);
    showToast("Could not fetch latest blog post — showing the template's default article instead.");
  });
}

// --- featured article (dynamic blog fetch) ---

function applyFeaturedArticle(doc, article) {
  const headlineEl = doc.querySelector('[data-field="headline"]');
  headlineEl.textContent = article.title;
  headlineEl.setAttribute("href", article.url);

  const descriptionEl = doc.querySelector('[data-field="description"]');
  descriptionEl.textContent = article.description;

  // Not every post is guaranteed an og:image — skip gracefully rather than
  // writing an empty/broken src into the preview.
  if (article.image) {
    const imgEl = doc.querySelector('[data-field="image"]');
    const linkEl = doc.querySelector('[data-field="image-link"]');
    if (imgEl) imgEl.src = article.image;
    if (linkEl) linkEl.href = article.url;
  }

  templateMeta.urls.headlineUrl = article.url;
  templateMeta.urls.imageUrl = article.image;

  updateFeaturedArticleBadge(article);
  resizeFrame();
}

function updateFeaturedArticleBadge(article) {
  if (!featuredArticleBadgeEl) return;
  featuredArticleBadgeEl.textContent = article.usedBefore ? "Previously used in a broadcast" : "New post";
  featuredArticleBadgeEl.className = `featured-article-badge ${article.usedBefore ? "used" : "new"}`;
  if (featuredArticleOverrideInput) featuredArticleOverrideInput.value = "";
}

async function loadFeaturedArticleDefault(doc) {
  const res = await fetch("/api/featured-article");
  const payload = await res.json();
  if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  applyFeaturedArticle(doc, payload);
}

const featuredArticleBadgeEl = document.getElementById("featured-article-badge");
const featuredArticleOverrideInput = document.getElementById("featured-article-override-input");
const featuredArticleOverrideBtn = document.getElementById("featured-article-override-btn");

if (featuredArticleOverrideBtn) {
  featuredArticleOverrideBtn.addEventListener("click", async () => {
    const url = featuredArticleOverrideInput.value.trim();
    if (!url) return;

    setButtonLoading(featuredArticleOverrideBtn, true);
    try {
      const res = await fetch("/api/featured-article/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
      applyFeaturedArticle(frame.contentDocument, payload);
    } catch (err) {
      showToast(err.message || "Could not fetch that article");
    } finally {
      setButtonLoading(featuredArticleOverrideBtn, false);
    }
  });
}

// --- manual filler article add (paste a URL straight into a card, no AI suggestion round trip) ---

const fillerManualUrlInput = document.getElementById("filler-manual-url-input");
const fillerManualSlotSelect = document.getElementById("filler-manual-slot-select");
const fillerManualAddBtn = document.getElementById("filler-manual-add-btn");

if (fillerManualAddBtn) {
  fillerManualAddBtn.addEventListener("click", async () => {
    const url = fillerManualUrlInput.value.trim();
    if (!url) return;

    setButtonLoading(fillerManualAddBtn, true);
    try {
      const res = await fetch("/api/featured-article/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const article = await res.json();
      if (!res.ok || !article.ok) throw new Error(article.error || `Request failed (${res.status})`);

      const i = fillerManualSlotSelect.value;
      const doc = frame.contentDocument;
      const titleEl = doc.querySelector(`[data-field="filler-${i}"]`);
      const readMoreEl = doc.querySelector(`[data-field="filler-readmore-${i}"]`);
      const descEl = doc.querySelector(`[data-field="filler-desc-${i}"]`);
      titleEl.textContent = article.title;
      titleEl.setAttribute("href", article.url);
      if (readMoreEl) readMoreEl.setAttribute("href", article.url);
      if (descEl) descEl.textContent = article.description;
      resizeFrame();

      fillerManualUrlInput.value = "";
    } catch (err) {
      showToast(err.message || "Could not fetch that article");
    } finally {
      setButtonLoading(fillerManualAddBtn, false);
    }
  });
}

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

// filler-selection returns a fixed set of 3 picks (one per card) rather than
// independent alternatives for a single field, so it gets its own panel
// render: each pick is its own checkbox row (a real pass over the 3 might
// only want 1 or 2 of them), applied for only whichever stay checked, or
// discarded entirely via Cancel/the panel's close ×.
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

// --- per-field suggestion popovers (subject/preview/featured-headline/
// filler-title — every Suggest field whose endpoint returns an ARRAY of
// candidates). Anchored directly below the field itself, small, one open
// at a time, closes on any outside click without applying anything. ---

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
function getFixedAnchorRect(field, index) {
  if (field === "subject") return subjectInput.getBoundingClientRect();
  if (field === "preview") return previewInput.getBoundingClientRect();

  const innerEl =
    field === "featured-headline"
      ? frame.contentDocument.querySelector('[data-field="headline"]')
      : frame.contentDocument.querySelector(`[data-field="filler-${index}"]`);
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
// outside closes it without changing the field. `index` is captured in this
// closure alone, so each of the 3 filler-title buttons' popovers stays
// fully independent of the other two.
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
  const res = await fetch("/api/legacy/suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ field, ...input }),
  });
  const payload = await res.json();
  if (!res.ok || !payload.ok) throw new Error(payload.error || "Suggest failed");
  return payload.value;
}

function targetElForField(field, index) {
  if (field === "subject") return subjectInput;
  if (field === "preview") return previewInput;
  if (field === "featured-headline") return frame.contentDocument.querySelector('[data-field="headline"]');
  if (field === "description") return frame.contentDocument.querySelector('[data-field="description"]');
  if (field === "filler-title") return frame.contentDocument.querySelector(`[data-field="filler-${index}"]`);
  if (field === "filler-description") return frame.contentDocument.querySelector(`[data-field="filler-desc-${index}"]`);
  return null;
}

// Both of this app's "description"-shaped fields (the featured article's and
// each filler card's) return a single string applied directly, no picker —
// unlike subject/preview/featured-headline/filler-title, which return an
// array of candidates shown in a popover.
function isDirectApplyField(field) {
  return field === "description" || field === "filler-description";
}

async function onSuggestClick(e) {
  const btn = e.currentTarget;
  const field = btn.dataset.field;
  const index = btn.dataset.index;
  const targetEl = targetElForField(field, index);

  setButtonLoading(btn, true);
  setElementLoading(targetEl, true);

  // Only the popover-based fields need an anchor rect — computing it
  // unconditionally used to crash for "description" (no featured-headline/
  // filler-N case matched, so it fell through to querying a nonexistent
  // "filler-undefined" element and threw on the null .getBoundingClientRect()
  // call, which — thrown before the try block — left the button stuck in its
  // loading state forever with no visible error).
  let anchorRect = null;
  let pop = null;
  if (!isDirectApplyField(field)) {
    anchorRect = getFixedAnchorRect(field, index);
    pop = openFieldPopoverLoading(anchorRect);
  }

  try {
    let input = {};
    if (field === "subject") {
      input = { articleUrl: templateMeta.urls.headlineUrl, articleTitle: fieldValue("headline") };
    } else if (field === "preview") {
      input = { chosenSubject: subjectInput.value, articleUrl: templateMeta.urls.headlineUrl };
    } else if (field === "featured-headline") {
      input = { articleUrl: templateMeta.urls.headlineUrl, articleTitle: fieldValue("headline") };
    } else if (field === "description") {
      input = { chosenHeadline: fieldValue("headline"), articleUrl: templateMeta.urls.headlineUrl };
    } else if (field === "filler-title") {
      input = { articleUrl: fillerUrl(index), articleTitle: fieldValue("fillerTitle", index) };
    } else if (field === "filler-description") {
      input = { articleUrl: fillerUrl(index), articleTitle: fieldValue("fillerTitle", index) };
    }

    const value = await callSuggest(field, input);

    if (isDirectApplyField(field)) {
      // Single string — apply directly, no picker. Re-clicking Suggest just
      // calls the endpoint again and replaces the value, so a bad result can
      // be regenerated with another click.
      const key = field === "description" ? "description" : `filler-desc-${index}`;
      frame.contentDocument.querySelector(`[data-field="${key}"]`).textContent = value;
      resizeFrame();
    } else {
      // Array of string candidates — small popover anchored below the
      // field, listing each as its own clickable row. `index` is captured
      // in this call's own closure, so each filler card's popover only
      // ever touches its own field.
      showFieldPopoverList(pop, anchorRect, value, (picked) => {
        if (field === "subject") {
          subjectInput.value = picked;
        } else if (field === "preview") {
          previewInput.value = picked;
        } else if (field === "featured-headline") {
          frame.contentDocument.querySelector('[data-field="headline"]').textContent = picked;
        } else if (field === "filler-title") {
          frame.contentDocument.querySelector(`[data-field="filler-${index}"]`).textContent = picked;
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
  return {
    subject: subjectInput.value,
    preview: previewInput.value,
    headline: fieldValue("headline"),
  };
};

document.getElementById("subject-suggest-btn").addEventListener("click", onSuggestClick);
document.getElementById("preview-suggest-btn").addEventListener("click", onSuggestClick);

templateSelectEl.addEventListener("change", () => {
  const choice = templateSelectEl.value;
  loadTemplate(choice).catch((err) => {
    hideFullLoader();
    setStatus("error", err.message || "Failed to load broadcast");
  });
});

fillerSelectionBtn.addEventListener("click", async () => {
  setButtonLoading(fillerSelectionBtn, true);

  const doc = frame.contentDocument;
  const cardEls = [0, 1, 2].map((i) => doc.querySelector(`[data-field="filler-${i}"]`));
  cardEls.forEach((el) => setElementLoading(el, true));
  openSuggestPanelLoading("filler-selection");

  try {
    const picks = await callSuggest("filler-selection", {
      featuredArticleUrl: templateMeta.urls.headlineUrl,
      template: templateMeta.template,
    });
    if (!Array.isArray(picks) || picks.length !== 3) throw new Error("Expected 3 picks back");

    showSuggestPanelFillerPicks(picks, (selectedIndices) => {
      // Only whichever picks are still checked get applied — the other
      // cards are left exactly as they were, so a partial pass (1 of 3, 2 of
      // 3) is a normal outcome, not all-or-nothing.
      selectedIndices.forEach((i) => {
        const pick = picks[i];
        const titleEl = doc.querySelector(`[data-field="filler-${i}"]`);
        const readMoreEl = doc.querySelector(`[data-field="filler-readmore-${i}"]`);
        const descEl = doc.querySelector(`[data-field="filler-desc-${i}"]`);
        titleEl.textContent = pick.title;
        titleEl.setAttribute("href", pick.url);
        if (readMoreEl) readMoreEl.setAttribute("href", pick.url);
        // Pulled straight from the new article's own meta description
        // (see /api/suggest's filler-selection enrichment) — no separate
        // "Suggest" click needed just to match the article actually picked.
        if (descEl && pick.description) descEl.textContent = pick.description;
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

function openPublishModal(confirmUrl, warning) {
  publishModalMessageEl.textContent = "Your draft has been saved in Kit.";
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
    const body = {
      subject: subjectInput.value,
      previewText: previewInput.value,
      date: fieldValue("date"),
      headline: fieldValue("headline"),
      description: fieldValue("description"),
      fillerTitles: [fieldValue("fillerTitle", 0), fieldValue("fillerTitle", 1), fieldValue("fillerTitle", 2)],
      fillerUrls: [fillerUrl(0), fillerUrl(1), fillerUrl(2)],
      // Empty strings for the new wireframe (no such fields there) — publish.ts
      // only applies these when the profile actually has description elements.
      fillerDescriptions: [
        fieldValue("fillerDescription", 0),
        fieldValue("fillerDescription", 1),
        fieldValue("fillerDescription", 2),
      ],
      emailTemplateId: templateMeta.emailTemplateId,
      template: templateMeta.template,
      headlineUrl: fieldValue("headline")
        ? frame.contentDocument.querySelector('[data-field="headline"]').getAttribute("href")
        : templateMeta.urls.headlineUrl,
      imageUrl: templateMeta.urls.imageUrl,
    };

    const res = await fetch("/api/legacy/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    if (!res.ok || !result.ok) throw new Error(result.error || "Publish failed");

    openPublishModal(result.confirmUrl, result.warning);
  } catch (err) {
    setStatus("error", err.message || "Publish failed");
  } finally {
    setButtonLoading(publishBtn, false);
    setElementLoading(editorEl, false);
  }
});

loadTemplate(undefined).catch((err) => {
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
