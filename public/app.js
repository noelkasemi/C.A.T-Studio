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
const suggestPanelCloseBtn = document.getElementById("suggest-panel-close");

const publishModalEl = document.getElementById("publish-modal");
const publishModalMessageEl = document.getElementById("publish-modal-message");
const publishModalLinkEl = document.getElementById("publish-modal-link");
const publishModalWarningEl = document.getElementById("publish-modal-warning");
const publishModalCloseBtn = document.getElementById("publish-modal-close");

const toastEl = document.getElementById("toast");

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
    "font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:12px;font-weight:700;" +
    "color:#ffffff;background:#00548b;border:1px solid #00548b;border-radius:4px;" +
    "padding:8px 14px;margin-left:8px;cursor:pointer;vertical-align:middle;white-space:nowrap;letter-spacing:0.02em;";
  btn.addEventListener("click", onSuggestClick);
  return btn;
}

function preventMultilineEdit(el) {
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
}

function resizeFrame() {
  const doc = frame.contentDocument;
  if (!doc) return;
  frame.style.height = `${doc.documentElement.scrollHeight + 20}px`;
}

function fieldValue(name, index) {
  const doc = frame.contentDocument;
  const key = name === "fillerTitle" ? `filler-${index}` : name;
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
  const res = await fetch("/api/templates");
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

  const url = templateChoice ? `/api/broadcast-template?template=${encodeURIComponent(templateChoice)}` : "/api/broadcast-template";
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
  headlineEl.after(buildSuggestButton("featured-headline"));

  const descriptionEl = doc.querySelector('[data-field="description"]');
  descriptionEl.contentEditable = "true";
  preventMultilineEdit(descriptionEl);
  descriptionEl.after(buildSuggestButton("description"));

  for (let i = 0; i < 3; i++) {
    const el = doc.querySelector(`[data-field="filler-${i}"]`);
    el.contentEditable = "true";
    preventMultilineEdit(el);
    el.after(buildSuggestButton("filler-title", { index: String(i) }));
  }

  const resizeObserver = new ResizeObserver(() => resizeFrame());
  resizeObserver.observe(doc.documentElement);

  resizeFrame();
  hideFullLoader();
  editorEl.hidden = false;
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

// The panel is position:fixed and never takes layout space from the iframe
// (that's what was squashing the newsletter down to its mobile breakpoint).
// Position it against the frame's current bounding box every time it opens.
function positionSuggestPanel() {
  const frameRect = frame.getBoundingClientRect();
  const navEl = document.querySelector(".site-header");
  const navBottom = navEl ? navEl.getBoundingClientRect().bottom : 0;
  const panelWidth = suggestPanelEl.offsetWidth || 300;

  const top = Math.max(navBottom + 16, Math.min(frameRect.top, window.innerHeight - 120));
  let left = frameRect.right + 20;
  if (left + panelWidth + 16 > window.innerWidth) {
    left = Math.max(16, window.innerWidth - panelWidth - 16);
  }

  suggestPanelEl.style.top = `${top}px`;
  suggestPanelEl.style.left = `${left}px`;
}

function openSuggestPanelLoading(field) {
  suggestPanelTitleEl.textContent = `Suggesting ${FIELD_LABELS[field] || "options"}…`;
  suggestPanelListEl.innerHTML = "";
  suggestPanelLoadingEl.hidden = false;
  suggestPanelEl.hidden = false;
  positionSuggestPanel();
}

function showSuggestPanelList(field, candidates, renderLabel, onPick) {
  suggestPanelTitleEl.textContent = `Pick a ${field === "filler-title" ? "title" : field === "featured-headline" ? "headline" : field}`;
  suggestPanelLoadingEl.hidden = true;
  suggestPanelListEl.innerHTML = "";

  candidates.forEach((c) => {
    const item = document.createElement("div");
    item.className = "suggest-panel-item";
    item.textContent = renderLabel(c);
    item.addEventListener("click", () => {
      onPick(c);
      closeSuggestPanel();
    });
    suggestPanelListEl.appendChild(item);
  });

  suggestPanelEl.hidden = false;
  positionSuggestPanel();
}

// filler-selection returns a fixed set of 3 picks (one per card, chosen
// together) rather than independent alternatives for a single field, so it
// gets its own panel render: all 3 shown for review with title + why it was
// picked, applied as a set (or discarded via Cancel/the panel's close ×).
function showSuggestPanelFillerPicks(picks, onApply) {
  suggestPanelTitleEl.textContent = "Suggested filler articles";
  suggestPanelLoadingEl.hidden = true;
  suggestPanelListEl.innerHTML = "";

  picks.forEach((pick, i) => {
    const item = document.createElement("div");
    item.className = "suggest-panel-pick";
    const title = document.createElement("div");
    title.className = "suggest-panel-pick-title";
    title.textContent = `${i + 1}. ${pick.title}`;
    const reason = document.createElement("div");
    reason.className = "suggest-panel-pick-reason";
    reason.textContent = pick.reason;
    item.append(title, reason);
    suggestPanelListEl.appendChild(item);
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
  applyBtn.textContent = "Apply to newsletter";
  applyBtn.addEventListener("click", () => {
    onApply(picks);
    closeSuggestPanel();
  });

  footer.append(cancelBtn, applyBtn);
  suggestPanelListEl.appendChild(footer);

  suggestPanelEl.hidden = false;
  positionSuggestPanel();
}

function closeSuggestPanel() {
  suggestPanelEl.hidden = true;
  suggestPanelListEl.innerHTML = "";
}

suggestPanelCloseBtn.addEventListener("click", closeSuggestPanel);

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

function targetElForField(field, index) {
  if (field === "subject") return subjectInput;
  if (field === "preview") return previewInput;
  if (field === "featured-headline") return frame.contentDocument.querySelector('[data-field="headline"]');
  if (field === "description") return frame.contentDocument.querySelector('[data-field="description"]');
  if (field === "filler-title") return frame.contentDocument.querySelector(`[data-field="filler-${index}"]`);
  return null;
}

async function onSuggestClick(e) {
  const btn = e.currentTarget;
  const field = btn.dataset.field;
  const index = btn.dataset.index;
  const targetEl = targetElForField(field, index);

  setButtonLoading(btn, true);
  setElementLoading(targetEl, true);
  openSuggestPanelLoading(field);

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
    }

    const value = await callSuggest(field, input);

    if (field === "description") {
      // Single string — apply directly, no picker needed.
      frame.contentDocument.querySelector('[data-field="description"]').textContent = value;
      resizeFrame();
      closeSuggestPanel();
    } else {
      // Array of string candidates — let the user pick from the side panel.
      showSuggestPanelList(field, value, (c) => c, (picked) => {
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
    closeSuggestPanel();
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

    showSuggestPanelFillerPicks(picks, (applied) => {
      applied.forEach((pick, i) => {
        const titleEl = doc.querySelector(`[data-field="filler-${i}"]`);
        const readMoreEl = doc.querySelector(`[data-field="filler-readmore-${i}"]`);
        titleEl.textContent = pick.title;
        titleEl.setAttribute("href", pick.url);
        if (readMoreEl) readMoreEl.setAttribute("href", pick.url);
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
      emailTemplateId: templateMeta.emailTemplateId,
      template: templateMeta.template,
    };

    const res = await fetch("/api/publish", {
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
