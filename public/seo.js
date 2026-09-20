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
  if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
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

let seoInitialized = false;

window.initSeoPage = function () {
  if (seoInitialized) return;
  seoInitialized = true;
};
