// --- SEO page: Article Generator tab ---
const seoEls = {
  topicInput: document.getElementById("seo-topic-input"),
  suggestTitlesBtn: document.getElementById("seo-suggest-titles-btn"),
  skipBtn: document.getElementById("seo-skip-to-research-btn"),

  titlesCard: document.getElementById("seo-titles-card"),
  titlesLoading: document.getElementById("seo-titles-loading"),
  titlesList: document.getElementById("seo-titles-list"),
  titlesMoreBtn: document.getElementById("seo-titles-more-btn"),

  keywordsCard: document.getElementById("seo-keywords-card"),
  keywordsLoading: document.getElementById("seo-keywords-loading"),
  primaryKeyword: document.getElementById("seo-primary-keyword"),
  keywordsQuotaBanner: document.getElementById("seo-keywords-quota-banner"),
  keywordsBody: document.getElementById("seo-keywords-body"),
  kwRows: document.getElementById("seo-kw-rows"),
  keywordCount: document.getElementById("seo-keyword-count"),
  keywordsMoreBtn: document.getElementById("seo-keywords-more-btn"),

  aeoCard: document.getElementById("seo-aeo-card"),
  aeoLoading: document.getElementById("seo-aeo-loading"),
  aeoList: document.getElementById("seo-aeo-list"),
  aeoMoreBtn: document.getElementById("seo-aeo-more-btn"),

  competitorsCard: document.getElementById("seo-competitors-card"),
  competitorsLoading: document.getElementById("seo-competitors-loading"),
  competitorsBody: document.getElementById("seo-competitors-body"),

  briefBtn: document.getElementById("seo-brief-btn"),
  briefCard: document.getElementById("seo-brief-card"),
};

const SEO_TITLES_DEFAULT_SHOW = 6;
const SEO_KEYWORDS_DEFAULT_SHOW = 5;
const SEO_AEO_DEFAULT_SHOW = 6;

let seoState = {
  topic: "",
  titles: [],
  titlesExpanded: false,
  selectedTitle: null,
  primaryKeyword: null,
  keywordPool: [],
  keywordFallbackActive: false,
  keywordsExpanded: false,
  sort: { field: "volume", dir: "desc" },
  aeoPrompts: [],
  aeoExpanded: false,
  aeoLoadedForTopic: null,
  aeoDegraded: false,
  competitors: null,
  briefConfirmPending: false,
};

const VOLUME_TIER_RANK = { "Very High": 0, High: 1, Moderate: 2, Low: 3, "Very Low": 4 };
const DIFFICULTY_TIER_RANK = { "Very Easy": 0, Easy: 1, Moderate: 2, Hard: 3, "Very Hard": 4 };

const SEO_FALLBACK_BANNER_TEXT =
  "Ubersuggest's daily quota is exhausted, showing Claude's own qualitative estimates instead of verified search data. " +
  "Useful for comparing relevance during testing, not real search metrics. Resets tomorrow, or once quota is available again.";

async function seoFetchJson(url, options) {
  const res = await fetch(url, options);
  const rawText = await res.text();
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    const snippet = rawText.trim().slice(0, 200);
    throw new Error(`Server returned a non-JSON response (HTTP ${res.status})${snippet ? `: ${snippet}` : " (empty body)"}`);
  }
  if (!res.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  return payload;
}

function seoEscapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// --- Section 1/2: topic + title suggestions ---

async function seoSuggestTitles() {
  const topic = seoEls.topicInput.value.trim();
  if (!topic) return;
  seoState.topic = topic;

  seoEls.titlesCard.hidden = false;
  seoEls.titlesLoading.hidden = false;
  seoEls.titlesList.innerHTML = "";
  seoEls.titlesMoreBtn.hidden = true;
  seoEls.suggestTitlesBtn.disabled = true;

  try {
    const payload = await seoFetchJson("/api/seo/titles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic }),
    });
    seoState.titles = payload.titles || [];
    seoState.titlesExpanded = false;
    renderSeoTitles();
  } catch (err) {
    seoEls.titlesList.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.titlesLoading.hidden = true;
    seoEls.suggestTitlesBtn.disabled = false;
  }
}

function renderSeoTitles() {
  if (seoState.titles.length === 0) {
    // Title generation is pure Claude synthesis now, so this should be
    // rare — but surface it explicitly rather than leaving a silent blank
    // card if it ever happens (e.g. a malformed model response).
    seoEls.titlesList.innerHTML = `<p class="seo-empty-text">Couldn't generate titles for this topic. Try rephrasing it,
      or use "skip straight to research with your own title" above.</p>`;
    seoEls.titlesMoreBtn.hidden = true;
    return;
  }

  const shown = seoState.titlesExpanded ? seoState.titles : seoState.titles.slice(0, SEO_TITLES_DEFAULT_SHOW);
  seoEls.titlesList.innerHTML = shown
    .map((t) => {
      const selected = t === seoState.selectedTitle;
      return `<button type="button" class="seo-title-row${selected ? " is-selected" : ""}" data-title="${seoEscapeHtml(t)}">
        <span>${seoEscapeHtml(t)}</span>
        ${selected ? '<span class="seo-title-selected-pill">Selected</span>' : ""}
      </button>`;
    })
    .join("");

  seoEls.titlesList.querySelectorAll(".seo-title-row").forEach((btn) => {
    btn.addEventListener("click", () => selectSeoTitle(btn.dataset.title));
  });

  const remaining = seoState.titles.length - SEO_TITLES_DEFAULT_SHOW;
  if (!seoState.titlesExpanded && remaining > 0) {
    seoEls.titlesMoreBtn.hidden = false;
    seoEls.titlesMoreBtn.textContent = `+${remaining} more`;
  } else {
    seoEls.titlesMoreBtn.hidden = true;
  }
}

seoEls.titlesMoreBtn.addEventListener("click", () => {
  seoState.titlesExpanded = true;
  renderSeoTitles();
});

async function selectSeoTitle(title) {
  seoState.selectedTitle = title;
  renderSeoTitles();

  seoEls.keywordsCard.hidden = false;
  seoEls.aeoCard.hidden = false;
  // Run sequentially, not in parallel — concurrent headless CLI calls
  // against the same authenticated session have been unreliable.
  await loadSeoKeywords();
  await loadSeoAeoPrompts();
}

seoEls.suggestTitlesBtn.addEventListener("click", seoSuggestTitles);
seoEls.topicInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") seoSuggestTitles();
});

seoEls.skipBtn.addEventListener("click", () => {
  const topic = seoEls.topicInput.value.trim();
  if (!topic) {
    seoEls.topicInput.focus();
    return;
  }
  seoState.topic = topic;
  selectSeoTitle(topic);
});

// --- Section 3: keyword research ---

async function loadSeoKeywords() {
  seoEls.keywordsLoading.hidden = false;
  seoEls.keywordsBody.hidden = true;
  seoEls.primaryKeyword.hidden = true;
  seoEls.keywordsQuotaBanner.hidden = true;

  try {
    // Ubersuggest discovers real candidates, Claude filters for relevance,
    // Ubersuggest verifies volume/difficulty in parallel batches. If the
    // daily quota is exhausted (at discovery, mid-verification, or because
    // an earlier request already tripped it this session), the backend
    // falls back to Claude's own qualitative tier estimates instead of an
    // empty result — every such entry comes back flagged isFallback: true.
    const payload = await seoFetchJson("/api/seo/keywords", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: seoState.topic }),
    });
    seoState.primaryKeyword = payload.primary;
    seoState.keywordPool = payload.pool || [];
    seoState.keywordFallbackActive = Boolean(payload.fallbackActive);
    seoState.keywordsExpanded = false;

    seoEls.keywordsQuotaBanner.hidden = !seoState.keywordFallbackActive;
    if (seoState.keywordFallbackActive) {
      seoEls.keywordsQuotaBanner.textContent = SEO_FALLBACK_BANNER_TEXT;
    }

    renderSeoKeywords();

    if (seoState.primaryKeyword) {
      seoEls.competitorsCard.hidden = false;
      // Awaited — concurrent headless CLI calls against the same
      // authenticated session have been unreliable, so every SEO section
      // loads strictly one after another.
      await loadSeoCompetitors(seoState.primaryKeyword.keyword);
    }
    seoEls.briefBtn.hidden = false;
  } catch (err) {
    seoEls.keywordsBody.hidden = false;
    seoEls.kwRows.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.keywordsLoading.hidden = true;
  }
}

function formatDifficulty(difficulty) {
  // Difficulty can legitimately still be null even for a real, verified,
  // non-zero-volume keyword — Ubersuggest just hasn't scored some newer
  // or rarer terms yet (seo_difficulty is null while search_volume is
  // populated). That's a real "not yet scored" state, not a fetch failure.
  return difficulty == null ? "—" : difficulty;
}

function formatKeywordVolume(k) {
  return k.isFallback ? `Est. ${k.volumeTier}` : k.volume.toLocaleString();
}

function formatKeywordDifficulty(k) {
  return k.isFallback ? `Est. ${k.difficultyTier}` : formatDifficulty(k.difficulty);
}

// Real and fallback entries aren't on a comparable numeric scale (a raw
// volume number vs. a five-tier estimate), so a mixed pool sorts each
// group internally by the chosen field and always shows real (verified)
// entries before fallback (estimated) ones, rather than interleaving them
// in a way that implies a false apples-to-apples comparison.
function sortedKeywordPool() {
  const { field, dir } = seoState.sort;
  const real = seoState.keywordPool.filter((k) => !k.isFallback);
  const fallback = seoState.keywordPool.filter((k) => k.isFallback);

  const sortedReal = [...real].sort((a, b) => {
    if (field === "volume") {
      const diff = a.volume - b.volume;
      return dir === "asc" ? diff : -diff;
    }
    if (a.difficulty == null && b.difficulty == null) return 0;
    if (a.difficulty == null) return 1;
    if (b.difficulty == null) return -1;
    const diff = a.difficulty - b.difficulty;
    return dir === "asc" ? diff : -diff;
  });

  const sortedFallback = [...fallback].sort((a, b) => {
    const rankMap = field === "volume" ? VOLUME_TIER_RANK : DIFFICULTY_TIER_RANK;
    const diff = rankMap[a[field === "volume" ? "volumeTier" : "difficultyTier"]] - rankMap[b[field === "volume" ? "volumeTier" : "difficultyTier"]];
    // Rank 0 = best (Very High volume / Very Easy difficulty) — "asc" for
    // difficulty means easiest-first, matching the real-data sort's intent.
    return field === "volume" ? (dir === "asc" ? -diff : diff) : dir === "asc" ? diff : -diff;
  });

  return [...sortedReal, ...sortedFallback];
}

function renderSeoKeywords() {
  if (seoState.primaryKeyword) {
    const p = seoState.primaryKeyword;
    seoEls.primaryKeyword.hidden = false;
    seoEls.primaryKeyword.classList.toggle("is-fallback", Boolean(p.isFallback));
    seoEls.primaryKeyword.innerHTML = `
      <div class="seo-primary-keyword-text">
        <span class="seo-primary-pill">${p.isFallback ? "Primary target (estimated)" : "Primary target"}</span>
        <span>${seoEscapeHtml(p.keyword)}</span>
      </div>
      <div class="seo-primary-keyword-stats">
        <span>${formatKeywordVolume(p)} vol</span>
        <span>${formatKeywordDifficulty(p)} diff</span>
      </div>`;
  } else {
    seoEls.primaryKeyword.hidden = true;
  }

  seoEls.keywordsBody.hidden = false;
  const sorted = sortedKeywordPool();
  const shown = seoState.keywordsExpanded ? sorted : sorted.slice(0, SEO_KEYWORDS_DEFAULT_SHOW);

  seoEls.kwRows.innerHTML = shown
    .map(
      (k) => `<div class="dash-table-row seo-kw-table-row${k.isFallback ? " is-fallback" : ""}">
        <div class="dash-table-subject">${seoEscapeHtml(k.keyword)}</div>
        <span class="dash-table-num">${formatKeywordVolume(k)}</span>
        <span class="dash-table-num">${formatKeywordDifficulty(k)}</span>
      </div>`,
    )
    .join("");

  seoEls.keywordCount.textContent = `${sorted.length} keyword${sorted.length === 1 ? "" : "s"}`;

  const remaining = sorted.length - SEO_KEYWORDS_DEFAULT_SHOW;
  if (!seoState.keywordsExpanded && remaining > 0) {
    seoEls.keywordsMoreBtn.hidden = false;
    seoEls.keywordsMoreBtn.textContent = `Show all ${sorted.length}`;
  } else {
    seoEls.keywordsMoreBtn.hidden = true;
  }

  document.querySelectorAll(".seo-sort-btn").forEach((btn) => {
    const field = btn.dataset.sort;
    const isActive = field === seoState.sort.field;
    btn.classList.toggle("is-active", isActive);
    const arrow = btn.querySelector(".seo-sort-arrow");
    arrow.textContent = isActive ? (seoState.sort.dir === "asc" ? "↑" : "↓") : "↕";
  });
}

seoEls.keywordsMoreBtn.addEventListener("click", () => {
  seoState.keywordsExpanded = true;
  renderSeoKeywords();
});

document.querySelectorAll(".seo-sort-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const field = btn.dataset.sort;
    if (seoState.sort.field === field) {
      seoState.sort.dir = seoState.sort.dir === "asc" ? "desc" : "asc";
    } else {
      seoState.sort = { field, dir: "desc" };
    }
    renderSeoKeywords();
  });
});

// --- Section 4: AEO prompts ---

async function loadSeoAeoPrompts() {
  if (seoState.aeoLoadedForTopic === seoState.topic) {
    renderSeoAeoPrompts();
    return;
  }

  seoEls.aeoLoading.hidden = false;
  seoEls.aeoList.innerHTML = "";
  seoEls.aeoMoreBtn.hidden = true;

  try {
    const payload = await seoFetchJson("/api/seo/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic: seoState.topic }),
    });
    seoState.aeoPrompts = payload.prompts || [];
    seoState.aeoDegraded = Boolean(payload.degraded);
    seoState.aeoLoadedForTopic = seoState.topic;
    seoState.aeoExpanded = false;
    renderSeoAeoPrompts();
  } catch (err) {
    seoEls.aeoList.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.aeoLoading.hidden = true;
  }
}

function renderSeoAeoPrompts() {
  if (seoState.aeoDegraded) {
    seoEls.aeoList.innerHTML = `<p class="seo-empty-text">Ubersuggest's daily quota is exhausted, so AEO prompts couldn't be
      pulled this session. Resets tomorrow, or once quota is available again.</p>`;
    seoEls.aeoMoreBtn.hidden = true;
    return;
  }

  const shown = seoState.aeoExpanded ? seoState.aeoPrompts : seoState.aeoPrompts.slice(0, SEO_AEO_DEFAULT_SHOW);
  seoEls.aeoList.innerHTML = shown
    .map(
      (p) => `<div class="seo-aeo-row">
        <span>${seoEscapeHtml(p.prompt)}</span>
        ${p.brandMention ? '<span class="dash-badge dash-badge-accent">Brand mention</span>' : ""}
      </div>`,
    )
    .join("");

  const remaining = seoState.aeoPrompts.length - SEO_AEO_DEFAULT_SHOW;
  if (!seoState.aeoExpanded && remaining > 0) {
    seoEls.aeoMoreBtn.hidden = false;
    seoEls.aeoMoreBtn.textContent = `+${remaining} more`;
  } else {
    seoEls.aeoMoreBtn.hidden = true;
  }
}

seoEls.aeoMoreBtn.addEventListener("click", () => {
  seoState.aeoExpanded = true;
  renderSeoAeoPrompts();
});

// --- Section 5: competitor snapshot ---

async function loadSeoCompetitors(keyword) {
  seoEls.competitorsLoading.hidden = false;
  seoEls.competitorsBody.hidden = true;

  try {
    const payload = await seoFetchJson("/api/seo/competitors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword }),
    });
    seoState.competitors = payload;
    renderSeoCompetitors();
  } catch (err) {
    seoEls.competitorsBody.hidden = false;
    seoEls.competitorsBody.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.competitorsLoading.hidden = true;
  }
}

function renderSeoCompetitors() {
  const data = seoState.competitors;
  if (!data) return;
  seoEls.competitorsBody.hidden = false;

  const realisticPeer = data.analysis && data.analysis.realistic_peer;
  let topBlock = "";
  if (!realisticPeer) {
    topBlock = `<div class="seo-warning-box">
      <div class="seo-warning-title">No realistic peer competitor in the top 10</div>
      <div class="seo-warning-body">${seoEscapeHtml((data.analysis && data.analysis.verdict) || "")}</div>
    </div>`;
  } else {
    topBlock = `<div class="seo-gap-box">
      <div class="seo-gap-title">Content gap vs. ${seoEscapeHtml((data.peer && data.peer.domain) || "top competitor")}</div>
      <div>${seoEscapeHtml((data.analysis && data.analysis.gap) || (data.analysis && data.analysis.verdict) || "")}</div>
    </div>`;
  }

  const tableRows = (data.top10 || [])
    .map(
      (r) => `<div class="dash-table-row seo-competitor-table-row">
        <div class="dash-table-subject">${seoEscapeHtml(r.domain || "")}</div>
        <span class="dash-table-num">${r.position ?? "—"}</span>
        <span class="dash-table-num">${r.authority ?? "—"}</span>
      </div>`,
    )
    .join("");

  seoEls.competitorsBody.innerHTML = `${topBlock}
    <div class="dash-table">
      <div class="dash-table-head seo-competitor-table-row">
        <span>Domain</span><span>Pos</span><span>Authority</span>
      </div>
      ${tableRows}
    </div>`;
}

// --- Section 6: article brief (pure synthesis) ---

function seoUsesFallbackData() {
  return (
    Boolean(seoState.primaryKeyword && seoState.primaryKeyword.isFallback) ||
    seoState.keywordPool.some((k) => k.isFallback) ||
    seoState.aeoDegraded
  );
}

function onCreateSeoBriefClick() {
  if (!seoState.selectedTitle && !seoState.topic) return;
  if (seoUsesFallbackData() && !seoState.briefConfirmPending) {
    renderBriefFallbackConfirm();
    return;
  }
  seoState.briefConfirmPending = false;
  runCreateSeoBrief(seoUsesFallbackData());
}

function renderBriefFallbackConfirm() {
  seoState.briefConfirmPending = true;
  seoEls.briefCard.hidden = false;
  seoEls.briefCard.innerHTML = `
    <div class="seo-brief-confirm">
      <p class="seo-brief-confirm-text">This brief will use Claude's estimated keyword data, not verified numbers, since
        Ubersuggest's quota was exhausted during this session. Continue anyway?</p>
      <div class="seo-brief-confirm-actions">
        <button type="button" class="seo-brief-confirm-cancel" id="seo-brief-confirm-cancel">Cancel</button>
        <button type="button" class="seo-brief-confirm-continue" id="seo-brief-confirm-continue">Continue anyway</button>
      </div>
    </div>`;
  document.getElementById("seo-brief-confirm-cancel").addEventListener("click", () => {
    seoState.briefConfirmPending = false;
    seoEls.briefCard.hidden = true;
    seoEls.briefCard.innerHTML = "";
  });
  document.getElementById("seo-brief-confirm-continue").addEventListener("click", () => {
    seoState.briefConfirmPending = false;
    runCreateSeoBrief(true);
  });
}

async function runCreateSeoBrief(usedFallbackData) {
  seoEls.briefBtn.disabled = true;
  seoEls.briefBtn.textContent = "Compiling brief…";
  seoEls.briefCard.hidden = true;
  seoEls.briefCard.innerHTML = "";

  try {
    const payload = await seoFetchJson("/api/seo/brief", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: seoState.selectedTitle || seoState.topic,
        primaryKeyword: seoState.primaryKeyword,
        keywordPool: seoState.keywordPool,
        aeoPrompts: seoState.aeoPrompts.map((p) => p.prompt),
        competitorAnalysis:
          seoState.competitors && seoState.competitors.analysis ? seoState.competitors.analysis.verdict || "" : "",
        usedFallbackData,
      }),
    });
    renderSeoBrief(payload.brief);
  } catch (err) {
    seoEls.briefCard.hidden = false;
    seoEls.briefCard.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.briefBtn.disabled = false;
    seoEls.briefBtn.textContent = "Create Article Brief";
  }
}

// Minimal markdown renderer for the brief — headings, bullet lists, bold,
// and paragraphs are all this structured-markdown output actually uses.
function seoMarkdownToHtml(markdown) {
  const lines = (markdown || "").split("\n");
  let html = "";
  let listOpen = false;

  const closeList = () => {
    if (listOpen) {
      html += "</ul>";
      listOpen = false;
    }
  };

  const inline = (text) => seoEscapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      closeList();
      const level = Math.min(headingMatch[1].length + 2, 6); // ## -> h4, ### -> h5, keeps h1/h2/h3 for page chrome
      html += `<h${level}>${inline(headingMatch[2])}</h${level}>`;
      continue;
    }
    const listMatch = line.match(/^[-*]\s+(.*)$/);
    if (listMatch) {
      if (!listOpen) {
        html += "<ul>";
        listOpen = true;
      }
      html += `<li>${inline(listMatch[1])}</li>`;
      continue;
    }
    closeList();
    html += `<p>${inline(line)}</p>`;
  }
  closeList();
  return html;
}

function renderSeoBrief(brief) {
  if (!brief) return;
  seoEls.briefCard.hidden = false;
  seoEls.briefCard.innerHTML = `
    <h2 class="dash-card-title">Article brief — ${seoEscapeHtml(seoState.selectedTitle || seoState.topic)}</h2>
    <div class="seo-brief-body">${seoMarkdownToHtml(brief)}</div>`;
}

seoEls.briefBtn.addEventListener("click", onCreateSeoBriefClick);

// --- Sub-tab switcher: Article Generator vs Site Audit, mirrors app.js's
// hidden-attribute view switching (see sidebarItems in dashboard.js). ---
document.querySelectorAll(".seo-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".seo-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
    document.getElementById("seo-tab-generator").hidden = btn.dataset.seoTab !== "generator";
    document.getElementById("seo-tab-audit").hidden = btn.dataset.seoTab !== "audit";
  });
});

let seoInitialized = false;

window.initSeoPage = function () {
  if (seoInitialized) return;
  seoInitialized = true;
};

// --- Site Audit tab ---
const auditEls = {
  runBtn: document.getElementById("seo-audit-run-btn"),
  lastRun: document.getElementById("seo-audit-last-run"),
  statusLine: document.getElementById("seo-audit-status-line"),
  progress: document.getElementById("seo-audit-progress"),
  progressFill: document.getElementById("seo-audit-progress-fill"),
  progressCount: document.getElementById("seo-audit-progress-count"),
  progressElapsed: document.getElementById("seo-audit-progress-elapsed"),

  overview: document.getElementById("seo-audit-overview"),
  kpiHealth: document.getElementById("seo-audit-kpi-health"),
  healthFace: document.getElementById("seo-audit-health-face"),
  healthStatusLabel: document.getElementById("seo-audit-health-status-label"),
  kpiTraffic: document.getElementById("seo-audit-kpi-traffic"),
  kpiErrors: document.getElementById("seo-audit-kpi-errors"),
  kpiWarnings: document.getElementById("seo-audit-kpi-warnings"),
  indexedValue: document.getElementById("seo-audit-kpi-indexed-value"),
  indexedNote: document.getElementById("seo-audit-kpi-indexed-note"),

  indexCoverageCard: document.getElementById("seo-audit-index-coverage-card"),
  indexCoverage: document.getElementById("seo-audit-index-coverage-body"),

  technicalCard: document.getElementById("seo-audit-technical-card"),
  issueFilterBtns: document.querySelectorAll("[data-issue-filter]"),
  issuesList: document.getElementById("seo-audit-issues-list"),
  issuesEmpty: document.getElementById("seo-audit-issues-empty"),

  pagespeedCard: document.getElementById("seo-audit-pagespeed-card"),
  pagespeedRow: document.getElementById("seo-audit-pagespeed-row"),
  vitalsCard: document.getElementById("seo-audit-vitals-card"),
  vitalsRow: document.getElementById("seo-audit-vitals-row"),
  vitalsToggleBtns: document.querySelectorAll("[data-vitals-view]"),
  labVitalsBody: document.getElementById("seo-audit-lab-vitals-body"),
  fieldVitalsBody: document.getElementById("seo-audit-field-vitals-body"),

  searchPerf: document.getElementById("seo-audit-search-perf-card"),
  rangeToggleBtns: document.querySelectorAll("[data-range]"),
  topQueriesBody: document.getElementById("seo-audit-top-queries-body"),
  strikingDistanceBody: document.getElementById("seo-audit-striking-distance-body"),

  competitiveCard: document.getElementById("seo-audit-competitive-card"),
  competitorsBody: document.getElementById("seo-audit-competitors-body"),
  addCompetitorInput: document.getElementById("seo-audit-add-competitor-input"),
  addCompetitorBtn: document.getElementById("seo-audit-add-competitor-btn"),

  gapCard: document.getElementById("seo-audit-gap-card"),
  gapBody: document.getElementById("seo-audit-gap-body"),

  fixListCard: document.getElementById("seo-audit-fix-list-card"),
  fixListBody: document.getElementById("seo-audit-fix-list-body"),
};

// Google's official CWV thresholds: good <= first number, poor > second number, otherwise
// "needs improvement". Speed Index isn't a CWV metric but ships with the same tool, judged
// by Lighthouse's own scoring bands.
const METRIC_THRESHOLDS = {
  lcp: { good: 2.5, poor: 4, unit: "s", label: "Largest Contentful Paint (LCP)", tip: "Time until the largest visible element (usually a hero image or heading) finishes rendering. Fix: compress/lazy-load large images, use a CDN, cut render-blocking CSS/JS." },
  cls: { good: 0.1, poor: 0.25, unit: "", label: "Cumulative Layout Shift (CLS)", tip: "How much visible content jumps around while the page loads. Fix: set explicit width/height on images and embeds, avoid inserting content above existing content, preload fonts." },
  inp: { good: 200, poor: 500, unit: "ms", label: "Interaction to Next Paint (INP)", tip: "How long the page takes to visually respond after a click, tap, or keypress. Fix: break up long JavaScript tasks, defer non-critical scripts, reduce main-thread work." },
  speedIndex: { good: 3.4, poor: 5.8, unit: "s", label: "Speed Index", tip: "How quickly the page's content is visually painted on screen. Fix: minify/compress assets, eliminate render-blocking resources, reduce server response time." },
};

function metricBand(key, value) {
  const t = METRIC_THRESHOLDS[key];
  if (value == null || !t) return null;
  if (value <= t.good) return "good";
  if (value > t.poor) return "poor";
  return "moderate";
}

function healthScoreBand(score) {
  if (score >= 90) return "good";
  if (score >= 70) return "moderate";
  return "poor";
}

// Health score ring: a progress circle colored by band, replacing the old
// face-emoji-style SVG (no emoji or face glyphs, per design system rules).
function healthRingSvg(score) {
  const band = healthScoreBand(score);
  const color = band === "good" ? "var(--dash-good)" : band === "moderate" ? "var(--dash-positive)" : "var(--dash-negative)";
  const label = band === "good" ? "Excellent" : band === "moderate" ? "Good" : "Needs work";
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  return {
    label,
    svg: `<svg viewBox="0 0 64 64" width="64" height="64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="var(--dash-card-border)" stroke-width="5"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 32 32)"/></svg>`,
  };
}

let auditState = {
  issues: [],
  issueSort: { field: "pageCount", dir: "desc" },
  issueExplanations: {}, // keyed by issue name — lazy-loaded, cached so re-collapsing/re-expanding never re-calls
  expandedIssues: new Set(),
  competitors: [], // auto-detected + manually added, combined
  gapResults: {}, // keyed by competitor domain — holds the Claude competitor-audit result
};

function seoAuditFormatTimestamp(iso) {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

// --- crawl progress UI: a real progress bar (crawl_count/crawl_max_pages,
// when the tool has them yet) plus an elapsed-time clock, instead of a bare
// "checking…" text line. ---

let auditProgressTimer = null;
let auditProgressStartedAt = null;

function seoAuditFormatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function seoAuditShowProgress() {
  auditEls.statusLine.hidden = true;
  auditEls.progress.hidden = false;
  auditProgressStartedAt = Date.now();
  auditEls.progressElapsed.textContent = "0:00";
  clearInterval(auditProgressTimer);
  auditProgressTimer = setInterval(() => {
    auditEls.progressElapsed.textContent = seoAuditFormatElapsed(Date.now() - auditProgressStartedAt);
  }, 1000);
}

function seoAuditHideProgress() {
  auditEls.progress.hidden = true;
  clearInterval(auditProgressTimer);
  auditProgressTimer = null;
}

// crawl_count/crawl_max_pages aren't populated on the very first response
// (the crawl hasn't visited a page yet) — an indeterminate sliding bar reads
// as "working" for that gap instead of sitting at a stalled 0%.
function seoAuditUpdateProgressBar(crawlCount, crawlMaxPages) {
  if (typeof crawlCount === "number" && typeof crawlMaxPages === "number" && crawlMaxPages > 0) {
    const pct = Math.min(100, Math.round((crawlCount / crawlMaxPages) * 100));
    auditEls.progressFill.style.width = `${pct}%`;
    auditEls.progressFill.style.marginLeft = "0";
    auditEls.progressFill.classList.remove("is-indeterminate");
    auditEls.progressCount.textContent = `${crawlCount} / ${crawlMaxPages} pages crawled`;
  } else {
    auditEls.progressFill.classList.add("is-indeterminate");
    auditEls.progressCount.textContent = "Starting crawl…";
  }
}

function seoAuditShowStatusMessage(text) {
  seoAuditHideProgress();
  auditEls.statusLine.hidden = false;
  auditEls.statusLine.textContent = text;
}

async function seoAuditRunClick() {
  auditEls.runBtn.disabled = true;
  auditEls.runBtn.textContent = "Starting…";
  seoAuditShowProgress();
  seoAuditUpdateProgressBar(null, null);
  fetch("/api/seo/gsc/index-coverage/refresh", { method: "POST" }).catch(() => {}); // fire-and-forget

  try {
    const start = await seoFetchJson("/api/seo/site-audit", { method: "POST" });
    if (start.quotaExhausted) {
      seoAuditShowStatusMessage("Ubersuggest's daily quota is exhausted, so a new crawl can't be started right now. Resets tomorrow.");
      return;
    }
    if (start.done) {
      seoAuditHideProgress();
      seoAuditRenderResults(start);
    } else {
      seoAuditUpdateProgressBar(start.crawlCount, start.crawlMaxPages);
      await seoAuditPollStatus();
    }
  } catch (err) {
    seoAuditShowStatusMessage(err.message);
  } finally {
    auditEls.runBtn.disabled = false;
    auditEls.runBtn.textContent = "Run Site Audit";
  }
}

// The audited domain is fixed (thriveretire.com), so there's no id to carry
// between calls — every poll just re-checks the one crawl already in flight.
// Real full-site crawls (up to 150 pages) can genuinely run several minutes,
// so this gives it a generous ~12 minutes rather than declaring failure
// after what was previously a much-too-short ~3.3 minute window — and even
// past that, nothing is lost: clicking "Run Site Audit" again just resumes
// checking the same still-running crawl (site_audit doesn't start a second
// one on top of it), never restarting it from zero.
async function seoAuditPollStatus() {
  const POLL_INTERVAL_MS = 8000;
  const MAX_POLLS = 90; // ~12 minutes
  for (let i = 0; i < MAX_POLLS; i++) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const payload = await seoFetchJson("/api/seo/site-audit/status");
    if (payload.quotaExhausted) {
      seoAuditShowStatusMessage("Ubersuggest's daily quota is exhausted, so the crawl couldn't finish. Resets tomorrow.");
      return;
    }
    if (payload.done) {
      seoAuditHideProgress();
      seoAuditRenderResults(payload);
      return;
    }
    seoAuditUpdateProgressBar(payload.crawlCount, payload.crawlMaxPages);
  }
  seoAuditShowStatusMessage(
    "This crawl is still running on Ubersuggest's side and hasn't finished in the usual window. Nothing is lost — click Run Site Audit again anytime to resume checking its progress.",
  );
}

function seoAuditRenderResults(payload) {
  auditEls.statusLine.hidden = true;
  auditEls.lastRun.textContent = `Last run: ${seoAuditFormatTimestamp(payload.lastRunAt)}`;

  auditEls.overview.hidden = false;
  if (payload.healthScore != null) {
    const score = Math.round(payload.healthScore);
    auditEls.kpiHealth.textContent = `${score}/100`;
    const ring = healthRingSvg(score);
    auditEls.healthFace.innerHTML = ring.svg;
    auditEls.healthFace.hidden = false;
    auditEls.healthStatusLabel.textContent = ring.label;
  } else {
    auditEls.kpiHealth.textContent = "—";
    auditEls.healthFace.hidden = true;
    auditEls.healthStatusLabel.textContent = "";
  }
  auditEls.kpiTraffic.textContent = payload.trafficValue != null ? `$${Number(payload.trafficValue).toLocaleString()}` : "—";
  auditEls.kpiErrors.textContent = payload.errors ?? "—";
  auditEls.kpiErrors.style.color = payload.errors > 0 ? "var(--dash-negative)" : "";
  auditEls.kpiWarnings.textContent = payload.warnings ?? "—";

  auditState.issues = payload.issues || [];
  auditState.healthScore = payload.healthScore ?? null;
  auditState.issueExplanations = {};
  auditState.expandedIssues = new Set();
  auditState.gapResults = {};
  auditEls.technicalCard.hidden = false;
  renderSeoAuditIssues();

  auditEls.pagespeedCard.hidden = false;
  auditEls.vitalsCard.hidden = false;
  loadSeoAuditVitals();

  loadSeoAuditIndexCoverage();

  auditEls.searchPerf.hidden = false;
  loadSeoAuditSearchPerformance(searchPerfRange);

  auditEls.indexCoverageCard.hidden = false;

  auditEls.competitiveCard.hidden = false;
  loadSeoAuditCompetitors().then(() => {
    auditEls.fixListCard.hidden = false;
    loadSeoAuditFixList();
  });
}

// --- GSC index coverage: KPI card + full section, sharing one fetch/poll loop ---

function donutSvg(indexed, total) {
  const pct = total > 0 ? indexed / total : 0;
  const r = 42, circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - pct);
  return `<svg viewBox="0 0 100 100" width="100" height="100"><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--dash-card-border)" stroke-width="10"/><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--dash-accent)" stroke-width="10" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 50 50)"/></svg>`;
}

function renderIndexCoverageSection(payload) {
  const el = auditEls.indexCoverage;
  if (!payload.ok) {
    el.innerHTML = `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see index coverage." : "Not available yet."}</p>`;
    return;
  }
  const progressLine = payload.runState.running
    ? `<p class="seo-audit-progress-note">Inspecting… ${payload.runState.checked}/${payload.runState.total} checked</p>`
    : payload.runState.throttled
      ? `<p class="seo-audit-progress-note is-paused">Paused — Google's inspection limit reached, ${payload.runState.checked}/${payload.runState.total} checked, resumes after quota resets</p>`
      : "";
  // Uninspected pages (no cache entry yet) are neither indexed nor excluded —
  // when there are some and nothing is currently running/throttled, say so
  // rather than implying indexed+excluded is the whole picture.
  const uninspectedNote =
    payload.uninspected > 0 && !payload.runState.running && !payload.runState.throttled
      ? `<p class="seo-audit-empty-note">${payload.uninspected} page${payload.uninspected === 1 ? "" : "s"} not yet checked</p>`
      : "";
  el.innerHTML = `
    <div class="seo-index-donut">${donutSvg(payload.indexed, payload.total)}<div><strong>${payload.indexed}</strong> Indexed <strong>${payload.excluded}</strong> Excluded</div></div>
    ${progressLine}
    ${uninspectedNote}
    <div class="seo-index-reasons">
      ${payload.exclusionReasons.map((r) => `<div class="seo-audit-vitals-row"><span>${seoEscapeHtml(r.reason)}</span><span>${r.count} page${r.count === 1 ? "" : "s"}</span></div>`).join("")}
    </div>`;
}

let auditIndexCoveragePolling = false;

async function loadSeoAuditIndexCoverage() {
  let payload;
  try {
    payload = await seoFetchJson("/api/seo/gsc/index-coverage");
  } catch (err) {
    auditEls.indexedValue.textContent = "—";
    auditEls.indexedNote.textContent = "Couldn't load — try again";
    auditEls.indexCoverage.innerHTML = `<p class="seo-audit-empty-note">Couldn't load index coverage — try again.</p>`;
    return null;
  }
  if (!payload.ok) {
    auditEls.indexedValue.textContent = "—";
    auditEls.indexedNote.textContent = payload.reason === "not_connected" ? "Connect Search Console to see this" : "Not available";
    renderIndexCoverageSection(payload);
    return payload;
  }
  auditEls.indexedValue.textContent = `${payload.indexed} / ${payload.total}`;
  if (payload.runState.running) {
    auditEls.indexedNote.textContent = `Inspecting… ${payload.runState.checked}/${payload.runState.total} checked`;
  } else if (payload.runState.throttled) {
    auditEls.indexedNote.textContent = `Paused — Google's inspection limit reached, ${payload.runState.checked}/${payload.runState.total} checked, resumes after quota resets`;
  } else if (payload.uninspected > 0) {
    auditEls.indexedNote.textContent = `${payload.excluded} excluded, ${payload.uninspected} not yet checked`;
  } else {
    auditEls.indexedNote.textContent = `${payload.excluded} excluded by Google — see below`;
  }
  renderIndexCoverageSection(payload);

  // Poll while Google's still inspecting pages, guarded so a re-render (e.g. tab
  // switch) never stacks a second concurrent polling loop. Drives both the KPI
  // card and the full Index Coverage section off the same fetch/poll cycle.
  if (payload.runState.running && !auditIndexCoveragePolling) {
    auditIndexCoveragePolling = true;
    setTimeout(() => {
      auditIndexCoveragePolling = false;
      loadSeoAuditIndexCoverage();
    }, 8000);
  }
  return payload;
}

auditEls.runBtn.addEventListener("click", seoAuditRunClick);

// --- Crawl issues: sortable, expandable rows with lazy AI explanations ---

function sortedAuditIssues() {
  const { field, dir } = auditState.issueSort;
  const severityRank = { error: 0, warning: 1 };
  const filtered = auditState.issues.filter(
    (i) => auditIssueFilter === "all" || (auditIssueFilter === "errors" && i.severity === "error") || (auditIssueFilter === "warnings" && i.severity === "warning"),
  );
  return [...filtered].sort((a, b) => {
    let diff;
    if (field === "pageCount") diff = a.pageCount - b.pageCount;
    else diff = (severityRank[a.severity] ?? 2) - (severityRank[b.severity] ?? 2);
    return dir === "asc" ? diff : -diff;
  });
}

let auditIssueFilter = "all";
function seoAuditApplyIssueFilter(filter) {
  auditIssueFilter = filter;
  auditEls.issueFilterBtns.forEach((btn) => btn.classList.toggle("is-active", btn.dataset.issueFilter === filter));
  renderSeoAuditIssues();
}

auditEls.issueFilterBtns.forEach((btn) => {
  btn.addEventListener("click", () => seoAuditApplyIssueFilter(btn.dataset.issueFilter));
});

function seoAuditEffortForIssue(issue) {
  // The real API does return a per-issue difficulty ("easy"/"moderate"/"hard") —
  // page-count was only ever a stand-in for when that wasn't being read correctly.
  if (issue.effort) return issue.effort;
  if (issue.pageCount <= 2) return "easy";
  if (issue.pageCount <= 10) return "moderate";
  return "hard";
}

function renderSeoAuditIssues() {
  const sorted = sortedAuditIssues();
  auditEls.issuesEmpty.hidden = sorted.length > 0;
  auditEls.issuesList.innerHTML = sorted
    .map((issue, i) => {
      const isExpanded = auditState.expandedIssues.has(issue.id);
      const explanation = auditState.issueExplanations[issue.id];
      return `<div class="seo-audit-issue-row severity-${issue.severity}${isExpanded ? " is-expanded" : ""}" data-issue-index="${i}">
        <button type="button" class="seo-audit-issue-summary">
          <span class="seo-audit-issue-chevron">›</span>
          <span class="seo-audit-issue-name">${seoEscapeHtml(issue.issue)}</span>
          <span class="seo-audit-issue-count">${issue.pageCount} page${issue.pageCount === 1 ? "" : "s"}</span>
          <span class="seo-audit-severity-tag severity-${issue.severity}">${seoEscapeHtml(issue.severity)}</span>
          <span class="seo-audit-effort-tag">${seoAuditEffortForIssue(issue)}</span>
        </button>
        <div class="seo-audit-issue-detail" ${isExpanded ? "" : "hidden"}>
          ${
            explanation
              ? `<p><strong>What:</strong> ${seoEscapeHtml(explanation.what)}</p>
                 <p><strong>Why it matters:</strong> ${seoEscapeHtml(explanation.why)}</p>
                 <p><strong>Fix:</strong> ${seoEscapeHtml(explanation.fix)}</p>`
              : `<p class="seo-empty-text">Loading explanation…</p>`
          }
        </div>
      </div>`;
    })
    .join("");

  auditEls.issuesList.querySelectorAll(".seo-audit-issue-row").forEach((row) => {
    const idx = Number(row.dataset.issueIndex);
    const issue = sorted[idx];
    row.querySelector(".seo-audit-issue-summary").addEventListener("click", () => toggleSeoAuditIssue(issue));
  });
}

async function toggleSeoAuditIssue(issue) {
  if (auditState.expandedIssues.has(issue.id)) {
    auditState.expandedIssues.delete(issue.id);
    renderSeoAuditIssues();
    return;
  }
  auditState.expandedIssues.add(issue.id);
  renderSeoAuditIssues();

  if (auditState.issueExplanations[issue.id]) return; // already cached client-side, no re-call

  try {
    // Pages aren't in the summary payload at all (the real API only returns
    // them via a per-issue drill-down) — the server fetches them itself from
    // issue.id, so the client just identifies which issue it wants explained.
    const payload = await seoFetchJson("/api/seo/site-audit/issue-explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issueId: issue.id, issue: issue.issue, severity: issue.severity }),
    });
    auditState.issueExplanations[issue.id] = payload.explanation;
    renderSeoAuditIssues();
  } catch (err) {
    auditState.issueExplanations[issue.id] = { what: "", why: "", fix: `Couldn't load explanation: ${err.message}` };
    renderSeoAuditIssues();
  }
}

document.querySelectorAll("[data-audit-sort]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const field = btn.dataset.auditSort;
    if (auditState.issueSort.field === field) {
      auditState.issueSort.dir = auditState.issueSort.dir === "asc" ? "desc" : "asc";
    } else {
      auditState.issueSort = { field, dir: "desc" };
    }
    document.querySelectorAll("[data-audit-sort]").forEach((b) => {
      const isActive = b.dataset.auditSort === auditState.issueSort.field;
      b.classList.toggle("is-active", isActive);
      b.querySelector(".seo-sort-arrow").textContent = isActive ? (auditState.issueSort.dir === "asc" ? "↑" : "↓") : "↕";
    });
    renderSeoAuditIssues();
  });
});

// --- Page Speed + Core Web Vitals ---

function metricCellHtml(key, value) {
  const t = METRIC_THRESHOLDS[key];
  const band = metricBand(key, value);
  const bandClass = band ? ` is-${band}` : "";
  return `<div class="seo-audit-vital-cell${bandClass}" title="${seoEscapeHtml(t.tip)}">
    <div class="seo-audit-vital-label">${seoEscapeHtml(t.label)}</div>
    <div class="seo-audit-vital-value">${value != null ? `${value}${t.unit}` : "—"}</div>
    ${band ? `<div class="seo-audit-vital-band">${band === "good" ? "Good" : band === "moderate" ? "Needs improvement" : "Poor"}</div>` : ""}
  </div>`;
}

function pagespeedDeviceCard(label, metrics) {
  if (!metrics) return `<div class="seo-audit-pagespeed-cell"><div class="seo-audit-vital-label">${label}</div><div class="seo-audit-vital-value">—</div></div>`;
  const band = metricBand("speedIndex", metrics.speedIndex);
  return `<div class="seo-audit-pagespeed-cell${band ? ` is-${band}` : ""}">
    <div class="seo-audit-vital-label">${label}</div>
    <div class="seo-audit-vital-value">${metrics.speedIndex != null ? `${metrics.speedIndex}s` : "—"}</div>
    <div class="seo-audit-pagespeed-caption">Speed Index${band ? ` · ${band === "good" ? "Good" : band === "moderate" ? "Needs improvement" : "Poor"}` : ""}</div>
  </div>`;
}

async function loadSeoAuditVitals() {
  auditEls.pagespeedRow.innerHTML = `<p class="seo-empty-text">Loading page speed…</p>`;
  auditEls.vitalsRow.innerHTML = `<p class="seo-empty-text">Loading Core Web Vitals…</p>`;
  try {
    const payload = await seoFetchJson("/api/seo/site-audit/pagespeed");
    if (payload.degraded || !payload.devices) {
      const msg = `<p class="seo-empty-text">Ubersuggest's daily quota is exhausted, so this couldn't be pulled this run.</p>`;
      auditEls.pagespeedRow.innerHTML = msg;
      auditEls.vitalsRow.innerHTML = msg;
      return;
    }
    const { desktop, mobile } = payload.devices;

    auditEls.pagespeedRow.innerHTML = pagespeedDeviceCard("Desktop", desktop) + pagespeedDeviceCard("Mobile", mobile);

    auditEls.vitalsRow.innerHTML = ["Desktop", "Mobile"]
      .map((label) => {
        const m = label === "Desktop" ? desktop : mobile;
        return `<div class="seo-audit-vitals-group">
          <div class="seo-audit-vitals-group-title">${label}</div>
          <div class="seo-audit-vitals-cells">
            ${metricCellHtml("lcp", m?.lcp)}
            ${metricCellHtml("cls", m?.cls)}
            ${metricCellHtml("inp", null)}
          </div>
        </div>`;
      })
      .join("");
  } catch (err) {
    const msg = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
    auditEls.pagespeedRow.innerHTML = msg;
    auditEls.vitalsRow.innerHTML = msg;
  }
}

// --- Site Speed Field/Lab toggle: Lab = existing PageSpeed grid, Field = GSC CrUX data ---

// Note: uses "field-" prefixed classes, not the existing .seo-audit-vitals-row
// (that one's a 2-col grid for the Lab cells — a flex row here would collide with it).
function stackedBarRow(label, buckets) {
  if (!buckets) return `<div class="seo-audit-field-vitals-row"><span class="seo-audit-vitals-label">${label}</span><span class="seo-audit-vitals-value">Not enough data yet</span></div>`;
  const total = buckets.good + buckets.needsImprovement + buckets.poor || 1;
  const pct = (n) => `${((n / total) * 100).toFixed(0)}%`;
  return `
    <div class="seo-audit-field-vitals-row">
      <span class="seo-audit-vitals-label">${label}</span>
      <div class="seo-cwv-bar">
        <div class="seo-cwv-bar-seg is-good" style="width:${pct(buckets.good)}"></div>
        <div class="seo-cwv-bar-seg is-moderate" style="width:${pct(buckets.needsImprovement)}"></div>
        <div class="seo-cwv-bar-seg is-poor" style="width:${pct(buckets.poor)}"></div>
      </div>
      <span class="seo-audit-vitals-value">${pct(buckets.good)} good</span>
    </div>`;
}

let auditFieldVitalsLoaded = false;

async function loadSeoAuditFieldVitals() {
  const container = auditEls.fieldVitalsBody;
  let payload;
  try {
    payload = await seoFetchJson("/api/seo/gsc/vitals-field");
  } catch (err) {
    container.innerHTML = `<p class="seo-audit-empty-note">Couldn't load field vitals — try again.</p>`;
    return;
  }
  if (!payload.ok || !payload.data) {
    container.innerHTML = `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see real-user data here." : "No Chrome-user data available yet for this site — this is common for smaller sites without enough traffic history."}</p>`;
    return;
  }
  container.innerHTML = `
    <h4>Desktop</h4>
    ${stackedBarRow("LCP", payload.data.desktop?.lcp)}
    ${stackedBarRow("CLS", payload.data.desktop?.cls)}
    ${stackedBarRow("INP", payload.data.desktop?.inp)}
    <h4>Mobile</h4>
    ${stackedBarRow("LCP", payload.data.mobile?.lcp)}
    ${stackedBarRow("CLS", payload.data.mobile?.cls)}
    ${stackedBarRow("INP", payload.data.mobile?.inp)}`;
}

auditEls.vitalsToggleBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.vitalsView;
    auditEls.vitalsToggleBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
    auditEls.labVitalsBody.hidden = view !== "lab";
    auditEls.vitalsCard.hidden = view !== "lab";
    auditEls.fieldVitalsBody.hidden = view !== "field";
    if (view === "field" && !auditFieldVitalsLoaded) {
      auditFieldVitalsLoaded = true;
      loadSeoAuditFieldVitals();
    }
  });
});

// --- Search Performance (GSC Search Analytics) ---

function deltaLabel(value, invert = false, suffix = "") {
  if (value === null || value === undefined) return `<span class="is-neutral">—</span>`;
  const good = invert ? value < 0 : value > 0;
  const sign = value > 0 ? "+" : "";
  return `<span class="${good ? "is-good" : value === 0 ? "is-neutral" : "is-poor"}">${sign}${value.toFixed(1)}${suffix}</span>`;
}

function trendPolyline(points, key, width, height) {
  if (points.length === 0) return "";
  const max = Math.max(...points.map((p) => p[key]), 1);
  const step = width / Math.max(points.length - 1, 1);
  return points.map((p, i) => `${(i * step).toFixed(1)},${(height - (p[key] / max) * height).toFixed(1)}`).join(" ");
}

let lastSearchPerfQueries = [];
let searchPerfRange = "28d";

async function loadSeoAuditSearchPerformance(range) {
  searchPerfRange = range;
  // Not using seoFetchJson here: it throws whenever payload.ok is false, but
  // this endpoint's {ok:false, reason:"not_connected"} is a normal HTTP 200
  // response we need to render as an empty state, not an error.
  const res = await fetch(`/api/seo/gsc/search-performance?range=${range}`);
  const payload = await res.json();
  const el = auditEls.searchPerf;
  el.querySelector(".seo-audit-empty-note")?.remove();
  if (!payload.ok) {
    el.insertAdjacentHTML("beforeend", `<p class="seo-audit-empty-note">${payload.reason === "not_connected" ? "Connect Search Console to see real search performance here." : "Search performance data isn't available yet."}</p>`);
    return null;
  }
  el.querySelector('[data-field="clicks"]').textContent = payload.totals.clicks.toLocaleString();
  el.querySelector('[data-field="clicks-delta"]').innerHTML = deltaLabel(payload.deltas.clicks);
  el.querySelector('[data-field="impressions"]').textContent = payload.totals.impressions.toLocaleString();
  el.querySelector('[data-field="impressions-delta"]').innerHTML = deltaLabel(payload.deltas.impressions);
  el.querySelector('[data-field="ctr"]').textContent = payload.totals.ctr === null ? "—" : `${(payload.totals.ctr * 100).toFixed(1)}%`;
  // deltas.ctr is a raw fraction (e.g. 0.012 for +1.2pp) — multiply by 100
  // before formatting, else .toFixed(1) rounds every real change to "0.0".
  el.querySelector('[data-field="ctr-delta"]').innerHTML = deltaLabel(payload.deltas.ctr === null ? null : payload.deltas.ctr * 100, false, "pp");
  el.querySelector('[data-field="position"]').textContent = payload.totals.position === null ? "—" : payload.totals.position.toFixed(1);
  // Avg Position: a NEGATIVE delta means position improved (moved toward #1)
  // — invert=true is what makes deltaLabel render that as good/green.
  el.querySelector('[data-field="position-delta"]').innerHTML = deltaLabel(payload.deltas.position, true);

  const width = 700, height = 160;
  el.querySelector(".seo-perf-chart-impr").setAttribute("points", trendPolyline(payload.trend, "impressions", width, height));
  el.querySelector(".seo-perf-chart-clicks").setAttribute("points", trendPolyline(payload.trend, "clicks", width, height));

  lastSearchPerfQueries = payload.queries;
  renderSeoAuditTopQueries(payload.queries);
  renderSeoAuditStrikingDistance(payload.queries);
  return payload;
}

let queriesSortField = "clicks";
function renderSeoAuditTopQueries(queries) {
  const sorted = [...queries].sort((a, b) => (queriesSortField === "position" ? a.position - b.position : b[queriesSortField] - a[queriesSortField]));
  auditEls.topQueriesBody.innerHTML = sorted
    .slice(0, 50)
    .map((q) => `<tr><td>${seoEscapeHtml(q.query)}</td><td class="dash-table-num">${q.clicks}</td><td class="dash-table-num">${q.impressions.toLocaleString()}</td><td class="dash-table-num">${(q.ctr * 100).toFixed(1)}%</td><td class="dash-table-num">${q.position.toFixed(1)}</td></tr>`)
    .join("");
}

function renderSeoAuditStrikingDistance(queryRows) {
  // Position/CTR band filtering happens server-side (getStrikingDistance in
  // gscSiteAudit.ts, already built); this render-only view re-derives the
  // same position-band display purely for the Search Performance section's
  // own list (top 10 by impressions in the 4-20 band) — the richer
  // matchedGap-linked version renders in the Fix List section (a later
  // task), which calls the fix-list endpoint that already has that data.
  const striking = queryRows.filter((q) => q.position >= 4 && q.position <= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 10);
  auditEls.strikingDistanceBody.innerHTML = striking
    .map((q) => `<div class="seo-striking-row"><strong>${seoEscapeHtml(q.query)}</strong><span>pos ${q.position.toFixed(1)}</span><span>${q.impressions.toLocaleString()} impr.</span><span>${(q.ctr * 100).toFixed(1)}% CTR</span></div>`)
    .join("");
}

auditEls.rangeToggleBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    auditEls.rangeToggleBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
    loadSeoAuditSearchPerformance(btn.dataset.range);
  });
});

document.querySelectorAll(".seo-perf-sortable").forEach((th) => {
  th.addEventListener("click", () => {
    queriesSortField = th.dataset.sortField;
    document.querySelectorAll(".seo-perf-sortable").forEach((h) => h.classList.toggle("is-active", h === th));
    renderSeoAuditTopQueries(lastSearchPerfQueries);
  });
});

// --- Competitive standing ---

function daBar(da) {
  return `<div class="seo-da-bar"><div class="seo-da-bar-fill" style="width:${Math.min(100, da)}%"></div></div>`;
}

const SEO_CHECK_ICON = `<svg class="seo-gap-icon is-check" viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SEO_X_ICON = `<svg class="seo-gap-icon is-x" viewBox="0 0 16 16" width="14" height="14"><path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

function seoAuditGroupLabel(group) {
  return { partner: "Partner (not a competitor)", realistic: "Realistic peers", reference: "Reference sites (not realistic near-term targets)", unverified: "Manually added", other: "Other" }[group] || group;
}

function seoAuditCompetitorRow(c) {
  const badge =
    c.group === "partner"
      ? '<span class="dash-badge dash-badge-partner">Partner, not competitor</span>'
      : "";
  const clickable = c.group !== "partner";
  return `<div class="dash-table-row seo-audit-competitor-row${c.isFallback ? " is-fallback" : ""}${clickable ? " is-clickable" : ""}" ${clickable ? `data-domain="${seoEscapeHtml(c.domain)}"` : ""}>
    <div class="dash-table-subject">${seoEscapeHtml(c.domain)} ${badge}
      ${c.isFallback ? `<span class="seo-audit-fallback-label">${seoEscapeHtml(c.fallbackNote || "Claude's own research, not verified Ubersuggest data")}</span>` : ""}
      ${clickable ? '<span class="seo-audit-analyze-hint">Click to run competitor audit →</span>' : ""}
    </div>
    <span class="dash-table-num">${c.domainAuthority ?? "—"}${c.domainAuthority != null ? daBar(c.domainAuthority) : ""}</span>
    <span class="dash-table-num">${c.organicTraffic != null ? c.organicTraffic.toLocaleString() : "—"}</span>
    <span class="dash-table-num">${c.commonKeywords ?? "—"}</span>
    <span class="dash-table-num">${c.gapKeywords ?? "—"}</span>
  </div>`;
}

function renderSeoAuditCompetitors() {
  const groups = { partner: [], realistic: [], reference: [], unverified: [], other: [] };
  auditState.competitors.forEach((c) => groups[c.group]?.push(c));

  const order = ["partner", "realistic", "reference", "unverified", "other"];
  const head = `<div class="dash-table-head seo-audit-competitor-row"><span>Domain</span><span>DA</span><span>Traffic</span><span>Common kw</span><span>Gap kw</span></div>`;

  auditEls.competitorsBody.innerHTML = order
    .filter((g) => groups[g].length > 0)
    .map(
      (g) => `<div class="seo-audit-competitor-group">
        <div class="seo-audit-competitor-group-title">${seoAuditGroupLabel(g)}</div>
        <div class="dash-table">${head}${groups[g].map(seoAuditCompetitorRow).join("")}</div>
      </div>`,
    )
    .join("");

  auditEls.competitorsBody.querySelectorAll(".seo-audit-competitor-row[data-domain]").forEach((row) => {
    const domain = row.dataset.domain;
    const stats = auditState.competitors.find((c) => c.domain === domain) || null;
    row.addEventListener("click", () => loadSeoAuditGapAnalysis(domain, stats));
  });
}

async function loadSeoAuditCompetitors() {
  auditEls.competitorsBody.innerHTML = `<p class="seo-empty-text">Loading competitors…</p>`;
  try {
    const payload = await seoFetchJson("/api/seo/site-audit/competitors");
    if (payload.degraded) {
      auditEls.competitorsBody.innerHTML = `<p class="seo-empty-text">Ubersuggest's daily quota is exhausted, so competitors
        couldn't be auto-detected this run.</p>`;
      return;
    }
    auditState.competitors = payload.competitors;
    renderSeoAuditCompetitors();
    auditEls.gapCard.hidden = false;
    renderSeoAuditGaps();
  } catch (err) {
    auditEls.competitorsBody.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  }
}

/** Shared by the manual "Add a competitor" input and the crawlability warning's suggested alternatives. */
async function addAndAnalyzeCompetitor(domain) {
  const payload = await seoFetchJson("/api/seo/site-audit/competitors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain }),
  });
  auditState.competitors = auditState.competitors.filter((c) => c.domain !== payload.competitor.domain);
  auditState.competitors.push(payload.competitor);
  renderSeoAuditCompetitors();
  if (!payload.competitor.isFallback) await loadSeoAuditGapAnalysis(payload.competitor.domain, payload.competitor);
}

auditEls.addCompetitorBtn.addEventListener("click", async () => {
  const domain = auditEls.addCompetitorInput.value.trim();
  if (!domain) return;
  auditEls.addCompetitorBtn.disabled = true;
  auditEls.addCompetitorBtn.textContent = "Adding…";
  try {
    await addAndAnalyzeCompetitor(domain);
    auditEls.addCompetitorInput.value = "";
  } catch (err) {
    auditEls.competitorsBody.insertAdjacentHTML("beforeend", `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`);
  } finally {
    auditEls.addCompetitorBtn.disabled = false;
    auditEls.addCompetitorBtn.textContent = "Add a competitor";
  }
});

// --- Competitor audit: Claude reads both sites and compares them directly ---

function seoAuditGapList(label, items, icon) {
  if (!items || items.length === 0) return `<div class="seo-audit-gap-list"><div class="seo-audit-gap-list-title">${label}</div><p class="seo-empty-text">None found.</p></div>`;
  return `<div class="seo-audit-gap-list">
    <div class="seo-audit-gap-list-title">${label}</div>
    <ul class="seo-audit-gap-ul">${items.map((s) => `<li>${icon ? `<span class="seo-gap-icon-wrap">${icon}</span>` : ""}${seoEscapeHtml(s)}</li>`).join("")}</ul>
  </div>`;
}

function renderSeoAuditGaps() {
  const domains = Object.keys(auditState.gapResults);
  if (domains.length === 0) {
    auditEls.gapBody.innerHTML = `<p class="seo-empty-text">No competitor audits run yet — click a competitor above to analyze them.</p>`;
    return;
  }
  auditEls.gapBody.innerHTML = domains
    .map((domain) => {
      const data = auditState.gapResults[domain];
      if (data.loading) {
        return `<div class="seo-audit-gap-competitor-block">
          <div class="seo-audit-gap-competitor-title">${seoEscapeHtml(domain)}</div>
          <p class="seo-empty-text">Claude is crawling and comparing both sites — this can take a minute or two…</p>
        </div>`;
      }
      if (data.error) {
        return `<div class="seo-audit-gap-competitor-block">
          <div class="seo-audit-gap-competitor-title">${seoEscapeHtml(domain)}</div>
          <p class="seo-error-text">${seoEscapeHtml(data.error)}</p>
        </div>`;
      }
      const a = data.analysis;
      const blockedWarning =
        a.crawlable === false
          ? `<div class="seo-audit-crawl-warning">
              <p><strong>${seoEscapeHtml(domain)} appears to block AI/automated crawling</strong> — this analysis is based on search snippets only, not a direct read of their pages, so treat it as thinner than usual.</p>
              ${
                a.alternatives && a.alternatives.length > 0
                  ? `<p class="seo-audit-crawl-warning-label">Realistic peers more likely to allow crawling:</p>
                     <div class="seo-audit-crawl-alternatives">
                       ${a.alternatives.map((alt) => `<button type="button" class="seo-link-btn seo-audit-alt-btn" data-alt-domain="${seoEscapeHtml(alt)}">${seoEscapeHtml(alt)} →</button>`).join("")}
                     </div>`
                  : ""
              }
            </div>`
          : "";
      return `<div class="seo-audit-gap-competitor-block">
        <div class="seo-audit-gap-competitor-title">${seoEscapeHtml(domain)}</div>
        ${blockedWarning}
        ${a.summary ? `<p class="seo-audit-gap-summary">${seoEscapeHtml(a.summary)}</p>` : ""}
        <div class="seo-audit-gap-columns">
          ${seoAuditGapList("Their strengths", a.strengths, SEO_CHECK_ICON)}
          ${seoAuditGapList("Their weaknesses", a.weaknesses, SEO_X_ICON)}
        </div>
        <div class="seo-audit-gap-columns">
          <div class="seo-audit-gap-list">
            <div class="seo-audit-gap-list-title">Topical authority</div>
            <p class="seo-audit-gap-note">${seoEscapeHtml(a.topicalAuthority || "—")}</p>
          </div>
          <div class="seo-audit-gap-list">
            <div class="seo-audit-gap-list-title">AEO (answer-engine optimization)</div>
            <p class="seo-audit-gap-note">${seoEscapeHtml(a.aeo || "—")}</p>
          </div>
        </div>
        <div class="seo-audit-gap-list">
          <div class="seo-audit-gap-list-title">Content gaps &amp; opportunities for us</div>
          ${
            a.gaps && a.gaps.length > 0
              ? `<ul class="seo-audit-gap-ul">${a.gaps.map((g) => `<li><strong>${seoEscapeHtml(g.topic)}</strong> — ${seoEscapeHtml(g.opportunity)}</li>`).join("")}</ul>`
              : '<p class="seo-empty-text">None found.</p>'
          }
        </div>
        ${a.keywordFocus && a.keywordFocus.length > 0 ? `<div class="seo-audit-gap-tags">${a.keywordFocus.map((k) => `<span class="dash-badge seo-audit-effort-tag">${seoEscapeHtml(k)}</span>`).join("")}</div>` : ""}
      </div>`;
    })
    .join("");

  auditEls.gapBody.querySelectorAll(".seo-audit-alt-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const domain = btn.dataset.altDomain;
      btn.disabled = true;
      btn.textContent = `Adding ${domain}…`;
      try {
        await addAndAnalyzeCompetitor(domain);
      } catch (err) {
        window.alert(err.message || "Could not add competitor");
        btn.disabled = false;
        btn.textContent = `${domain} →`;
      }
    });
  });
}

async function loadSeoAuditGapAnalysis(domain, competitorStats) {
  if (auditState.gapResults[domain] && !auditState.gapResults[domain].loading) return; // cached, don't re-call
  auditState.gapResults[domain] = { loading: true };
  renderSeoAuditGaps();
  try {
    const payload = await seoFetchJson("/api/seo/site-audit/competitor-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        domain,
        competitorStats: competitorStats
          ? { domainAuthority: competitorStats.domainAuthority, organicTraffic: competitorStats.organicTraffic, commonKeywords: competitorStats.commonKeywords }
          : null,
        ourHealthScore: auditState.healthScore,
        ourIssues: auditState.issues,
      }),
    });
    auditState.gapResults[domain] = { loading: false, analysis: payload.analysis };
  } catch (err) {
    auditState.gapResults[domain] = { loading: false, error: err.message };
  }
  renderSeoAuditGaps();
  loadSeoAuditFixList();
}

// --- Fix List: ranked, actionable items combining crawl issues, striking-distance
// queries, and competitor content gaps (server-side); rank must be re-numbered
// client-side because the backend concatenates two independently-ranked lists. ---

async function loadSeoAuditFixList() {
  const gapKeywords = Object.values(auditState.gapResults)
    .filter((g) => !g.loading && !g.error && g.analysis)
    .flatMap((g) => g.analysis.gaps ?? [])
    .map((g) => g.topic ?? g);
  let payload;
  try {
    payload = await seoFetchJson(`/api/seo/gsc/fix-list?contentGaps=${encodeURIComponent(gapKeywords.join("|||"))}`);
  } catch (err) {
    auditEls.fixListBody.innerHTML = `<p class="seo-audit-empty-note">Couldn't load the fix list — try again.</p>`;
    return;
  }
  if (!payload.ok) {
    auditEls.fixListBody.innerHTML = `<p class="seo-audit-empty-note">Fix list needs Search Console connected to compute.</p>`;
    return;
  }
  // IMPORTANT: the backend concatenates two independently-ranked lists, so
  // rank is duplicated across the boundary — re-number sequentially before
  // rendering so the displayed list never shows two "#1" rows.
  const renumbered = payload.fixList.map((row, i) => ({ ...row, rank: i + 1 }));
  auditEls.fixListBody.innerHTML = renumbered
    .map(
      (r) => `<div class="seo-fix-row">
        <span class="seo-fix-rank">${r.rank}</span>
        <div class="seo-fix-body">
          <strong>${seoEscapeHtml(r.title)}</strong>
          <div class="seo-fix-tags">${r.sourceTags.map((t) => `<span class="dash-badge dash-badge-accent">${seoEscapeHtml(t)}</span>`).join("")}</div>
          <p>${seoEscapeHtml(r.reason)}</p>
        </div>
        <div class="seo-fix-labels"><span>${seoEscapeHtml(r.impact)} impact</span><span>${seoEscapeHtml(r.effort)} effort</span></div>
      </div>`,
    )
    .join("");
}
