// --- SEO page: Article Planner tab (topic, keywords, AEO, ranking articles, brief). The Article Producer tab lives in producer.js. ---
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

// Generic "show first N, click for more" toggle for every other list on this
// page — titles/keywords/AEO above have their own bespoke version (a
// dedicated HTML button element per list); this one keeps state in a plain
// object keyed by list name instead, so a new truncated list doesn't need
// its own button markup added to index.html.
const seoMoreState = {};
function seoTruncated(items, key, limit) {
  const expanded = seoMoreState[key];
  const shown = expanded ? items : items.slice(0, limit);
  const remaining = items.length - limit;
  const moreBtnHtml =
    !expanded && remaining > 0
      ? `<button type="button" class="seo-link-btn seo-show-more-btn" data-more-key="${key}">+${remaining} more</button>`
      : "";
  return { shown, moreBtnHtml };
}
/** Call once after setting a container's innerHTML that may contain a seoTruncated() button — wires it to expand and re-render. */
function seoWireMoreButtons(container, rerender) {
  container.querySelectorAll("[data-more-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      seoMoreState[btn.dataset.moreKey] = true;
      rerender();
    });
  });
}

// Generic (!) info tooltip, same .dash-info-btn / .dash-tooltip pattern
// already used on the Profile/Dashboard/Clients pages — this page didn't
// have it wired up yet.
const SEO_TOOLTIP_COPY = {
  "titles": "Suggested titles are grounded in real top-performing content for this exact topic, not generated from thin air — pick one to carry through keyword research, AEO, and the brief.",
  "keywords": "Real Ubersuggest volume for each keyword, minus zero-volume terms, plus free autocomplete phrases marked Est. (tier estimates, not data). Difficulty shown as ~N is a rough proxy; plain N is verified. Not pre-filtered by difficulty — sort to judge the tradeoff.",
  "aeo": "Real questions AI assistants (ChatGPT, Perplexity, etc.) get asked about this topic. Writing the article to directly answer these is what AEO (answer-engine optimization) means in practice.",
  "competitor-snapshot": "The real top-10 Google results for this exact phrase right now, each page fetched and measured: length, headings, tables, FAQ. It shows what an article has to beat to rank, whoever publishes the competing pages.",
  "health-score": "Ubersuggest's overall technical health score for the last completed crawl, 0-100. Green ≥90, gold 70-89, terracotta below 70.",
  "traffic-value": "Ubersuggest's estimate of this site's organic traffic value. Shows — when Ubersuggest's plan doesn't return this figure, rather than guessing.",
  "indexed-pages": "How many of this site's known pages Google has actually indexed, from Search Console's URL Inspection API — a truer signal than a crawler simply finding a page.",
  "crawl-issues": "Everything Ubersuggest's crawler flagged on the last run, grouped by severity. Click a row to see why it matters and which pages are affected.",
  "page-speed": "A single synthetic Lighthouse test run against one URL — a snapshot, not real-user data. See Field below for what actual visitors experience.",
  "core-web-vitals": "Google's three ranking-relevant speed metrics (LCP, CLS, INP) from that same single Lighthouse run.",
  "field-vitals": "Real Chrome users' actual experience on this site over the last 28 days, from Google's Chrome UX Report — the metric Google's ranking systems actually use, unlike the single-test Lab view.",
  "search-performance": "Real clicks, impressions, and ranking position from Google Search Console — not estimated. Compare against the prior period of equal length.",
  "top-queries": "Every query this site got real impressions for in the selected window, sorted however you click a column header.",
  "striking-distance": "Queries ranking positions 4-20 with real impressions but a click-through rate below what's typical for that position — these move fastest with a content update to an existing page, not a whole new article.",
  "index-coverage": "Indexed vs. excluded page counts from Google's URL Inspection API, with the real reason Google gives for each excluded page.",
  "competitive-standing": "How this site compares to realistic peer competitors on domain authority, traffic, and keyword overlap — not aspirational giants, sites actually worth competing against.",
  "competitor-audit": "Claude reads a competitor's site directly and compares content quality, topical authority, and AEO surface against ours — click a competitor above to run it.",
  "fix-list": "Every technical issue and content opportunity above, merged into one ranked list — a first-pass weighting of impact vs. effort, not a guarantee of order.",
};
// Bound directly per-button (not via document delegation) to match the
// existing profile.js/clients.js pattern — dashboard.js's own generic
// .dash-info-btn handler calls stopPropagation(), which would otherwise
// prevent a document-level delegated listener from ever seeing the click.
let seoOpenTooltip = null;
document.querySelectorAll("[data-seo-tooltip]").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (seoOpenTooltip) {
      seoOpenTooltip.remove();
      seoOpenTooltip = null;
      if (btn.dataset.wasOpen) {
        delete btn.dataset.wasOpen;
        return;
      }
    }
    const tip = document.createElement("div");
    tip.className = "dash-tooltip";
    tip.textContent = SEO_TOOLTIP_COPY[btn.dataset.seoTooltip] || "";
    document.body.appendChild(tip);
    const rect = btn.getBoundingClientRect();
    tip.style.top = `${rect.bottom + window.scrollY + 8}px`;
    tip.style.left = `${Math.min(rect.left, window.innerWidth - 280)}px`;
    seoOpenTooltip = tip;
    btn.dataset.wasOpen = "true";
    setTimeout(() => {
      delete btn.dataset.wasOpen;
    }, 0);
  });
});
document.addEventListener("click", () => {
  if (seoOpenTooltip) {
    seoOpenTooltip.remove();
    seoOpenTooltip = null;
  }
});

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
  briefId: null,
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
  if (!res.ok) {
    if (payload.code === "connection_expired") showGscExpiredBanner();
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

/** Google Search Console refresh tokens expire in Testing mode — show the shared Reconnect banner atop Site Audit instead of leaving sections blank. */
async function showGscExpiredBanner() {
  const el = document.getElementById("seo-audit-gsc-expired");
  if (!el || !window.renderReconnectBanner) return;
  let clientId = "";
  try {
    const cs = (await (await fetch("/api/clients")).json()).clients;
    clientId = (cs.find((c) => c.isActive) || {}).id || "";
  } catch {}
  window.renderReconnectBanner(el, "Google Search Console", `/api/gsc/authorize?clientId=${encodeURIComponent(clientId)}`);
  if (auditEls.gscPill) auditEls.gscPill.hidden = true;
}

function seoEscapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// The topic box's example text comes from the active client's own guidelines (see /api/seo/topic-example).
window.refreshSeoTopicExample = async function refreshSeoTopicExample() {
  try {
    const payload = await seoFetchJson("/api/seo/topic-example");
    if (payload.topic) seoEls.topicInput.placeholder = "e.g. " + payload.topic;
  } catch {
    /* keep the generic placeholder */
  }
};
window.refreshSeoTopicExample();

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
    const payload = await catJobs.run("/api/seo/titles", { topic }, { tool: "seo", tab: "generator", kind: "seo.titles" });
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
  seoLoader.show(seoEls.keywordsLoading, "keywords");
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
    const payload = await catJobs.run("/api/seo/keywords", { topic: seoState.topic }, { tool: "seo", tab: "generator", kind: "seo.keywords" });
    seoState.primaryKeyword = payload.primary;
    seoState.keywordPool = payload.pool || [];
    seoState.keywordFallbackActive = Boolean(payload.fallbackActive);
    seoState.keywordsExpanded = false;

    seoEls.keywordsQuotaBanner.hidden = !seoState.keywordFallbackActive;
    if (seoState.keywordFallbackActive) {
      seoEls.keywordsQuotaBanner.textContent = SEO_FALLBACK_BANNER_TEXT;
    }

    renderSeoKeywords();

    seoLoader.hide(seoEls.keywordsLoading); // competitors load next with their own loader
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
    seoLoader.hide(seoEls.keywordsLoading);
  }
}

function formatDifficulty(difficulty, proxy) {
  // Difficulty can legitimately still be null even for a real, verified,
  // non-zero-volume keyword — Ubersuggest just hasn't scored some newer
  // or rarer terms yet (seo_difficulty is null while search_volume is
  // populated). That's a real "not yet scored" state, not a fetch failure.
  return difficulty == null ? "—" : proxy ? `~${difficulty}` : difficulty;
}

function formatKeywordVolume(k) {
  return k.isFallback ? `Est. ${k.volumeTier}` : k.volume.toLocaleString();
}

function formatKeywordDifficulty(k) {
  return k.isFallback ? `Est. ${k.difficultyTier}` : formatDifficulty(k.difficulty, k.difficultyProxy);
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

  seoLoader.show(seoEls.aeoLoading, "aeo");
  seoEls.aeoList.innerHTML = "";
  seoEls.aeoMoreBtn.hidden = true;

  try {
    const payload = await catJobs.run("/api/seo/prompts", { topic: seoState.topic }, { tool: "seo", tab: "generator", kind: "seo.prompts" });
    seoState.aeoPrompts = payload.prompts || [];
    seoState.aeoDegraded = Boolean(payload.degraded);
    seoState.aeoLoadedForTopic = seoState.topic;
    seoState.aeoExpanded = false;
    renderSeoAeoPrompts();
  } catch (err) {
    seoEls.aeoList.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoLoader.hide(seoEls.aeoLoading);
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
  seoLoader.show(seoEls.competitorsLoading, "competitors");
  seoEls.competitorsBody.hidden = true;

  try {
    const payload = await catJobs.run("/api/seo/competitors", { keyword }, { tool: "seo", tab: "generator", kind: "seo.competitors" });
    seoState.competitors = payload;
    renderSeoCompetitors();
  } catch (err) {
    seoEls.competitorsBody.hidden = false;
    seoEls.competitorsBody.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoLoader.hide(seoEls.competitorsLoading);
  }
}

function renderSeoCompetitors() {
  const data = seoState.competitors;
  if (!data) return;
  seoEls.competitorsBody.hidden = false;
  const bar = data.bar || {};
  const a = data.analysis || {};
  const stat = (value, label) => `<div class="pl-stat"><b>${value}</b><span>${label}</span></div>`;
  const stats = bar.articles
    ? `<div class="pl-stats">
        ${stat(Number(bar.medianWords).toLocaleString(), "median words")}
        ${stat("~" + bar.avgOutline, "headings each")}
        ${stat(`${bar.withTable} of ${bar.articles}`, "have a table")}
        ${stat(`${bar.withFaq} of ${bar.articles}`, "have a FAQ")}
        ${a.recommended_words ? stat(Number(a.recommended_words).toLocaleString(), "target words") : ""}
      </div>`
    : "";

  const verdict = a.verdict
    ? `<div class="seo-gap-box"><div class="seo-gap-title">The bar to beat</div><div>${seoEscapeHtml(a.verdict)}</div></div>`
    : "";
  const chips = (a.common_topics || []).length
    ? `<div class="pl-block"><div class="pl-block-title">Most ranking articles cover</div><div class="pl-chips">${a.common_topics.map((t) => `<span class="pl-chip">${seoEscapeHtml(t)}</span>`).join("")}</div></div>`
    : "";
  const gaps = (a.gaps || []).length
    ? `<div class="pl-block"><div class="pl-block-title">What they skip (your opening)</div><ul class="pl-list">${a.gaps.map((g) => `<li>${seoEscapeHtml(g)}</li>`).join("")}</ul></div>`
    : "";

  const KIND = { article: ["Article", "is-article"], other: ["Not an article", "is-other"], unreadable: ["Couldn't read", "is-unread"] };
  const { shown, moreBtnHtml } = seoTruncated(data.top10 || [], "competitor-snapshot", 5);
  const tableRows = shown
    .map((r) => {
      const [kindLabel, kindClass] = KIND[r.kind] || KIND.other;
      const title = r.title ? seoEscapeHtml(r.title.length > 70 ? r.title.slice(0, 70) + "…" : r.title) : seoEscapeHtml(r.url);
      return `<div class="dash-table-row pl-rank-row">
        <span class="dash-table-num">${r.position ?? "—"}</span>
        <div class="pl-rank-main"><a href="${seoEscapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${title}</a><span>${seoEscapeHtml(r.domain)}</span></div>
        <span class="pl-kind ${kindClass}">${kindLabel}</span>
        <span class="dash-table-num">${r.words ? r.words.toLocaleString() : "—"}</span>
        <span class="dash-table-num">${r.headings || "—"}</span>
        <span class="dash-table-num">${r.authority ?? "—"}</span>
      </div>`;
    })
    .join("");

  seoEls.competitorsBody.innerHTML = `${stats}${verdict}${chips}${gaps}
    <div class="dash-table pl-rank-table">
      <div class="dash-table-head pl-rank-row"><span>Pos</span><span>Ranking page</span><span>Type</span><span>Words</span><span>Headings</span><span>Authority</span></div>
      ${tableRows}
    </div>
    ${moreBtnHtml}`;
  seoWireMoreButtons(seoEls.competitorsBody, renderSeoCompetitors);
}

/** What the brief builder is told about the ranking articles (replaces the old single "verdict" line). */
function seoCompetitorBriefing() {
  const d = seoState.competitors;
  if (!d || !d.analysis) return "";
  const a = d.analysis;
  const parts = [a.verdict];
  if (d.bar && d.bar.articles) parts.push(`Ranking articles: median ${d.bar.medianWords} words, about ${d.bar.avgOutline} headings each, ${d.bar.withFaq} of ${d.bar.articles} with a FAQ, ${d.bar.withTable} of ${d.bar.articles} with a table; target about ${a.recommended_words || d.bar.medianWords} words.`);
  if ((a.common_topics || []).length) parts.push("Topics most of them cover: " + a.common_topics.join("; ") + ".");
  if ((a.gaps || []).length) parts.push("What they skip: " + a.gaps.join("; ") + ".");
  return parts.filter(Boolean).join("\n");
}

// --- Section 6: article brief (pure synthesis) ---

function seoUsesFallbackData() {
  return (
    Boolean(seoState.primaryKeyword && seoState.primaryKeyword.isFallback) ||
    seoState.keywordPool.some((k) => k.isFallback && !k.fromAutocomplete) ||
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

// runCreateSeoBrief, the loading screen, and the brief markdown renderer live in seo-brief.js.

seoEls.briefBtn.addEventListener("click", onCreateSeoBriefClick);

// --- Sub-tab switcher: Article Planner / Article Producer / Site Audit, mirrors app.js's
// hidden-attribute view switching (see sidebarItems in dashboard.js). ---
window.openSeoTab = function openSeoTab(name) {
  document.querySelectorAll(".seo-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.seoTab === name));
  document.querySelectorAll(".seo-tab-panel").forEach((p) => (p.hidden = p.id !== `seo-tab-${name}`));
  document.querySelector("#view-seo .dash-page").classList.toggle("is-wide", name === "producer");
  if (name === "producer" && window.producerOnOpen) window.producerOnOpen();
  if (window.catJobs && !document.getElementById("view-seo").hidden) window.catJobs.openScope("seo", name);
};
document.querySelectorAll(".seo-tab").forEach((btn) => {
  btn.addEventListener("click", () => window.openSeoTab(btn.dataset.seoTab));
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
  gscPill: document.getElementById("seo-audit-gsc-pill"),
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
  const r = 20;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  return {
    band,
    label,
    svg: `<svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="24" r="${r}" fill="none" stroke="var(--dash-card-border)" stroke-width="4.5"/><circle cx="24" cy="24" r="${r}" fill="none" stroke="${color}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 24 24)"/></svg>`,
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
    seoCrawlMap.set(document.getElementById("seo-audit-crawl-map"), pct);
    auditEls.progressCount.textContent = `${crawlCount} / ${crawlMaxPages} pages crawled`;
  } else {
    auditEls.progressFill.classList.add("is-indeterminate");
    seoCrawlMap.set(document.getElementById("seo-audit-crawl-map"), null);
    auditEls.progressCount.textContent = "Starting crawl…";
  }
}

function seoAuditShowStatusMessage(text) {
  seoAuditHideProgress();
  auditEls.statusLine.hidden = false;
  auditEls.statusLine.textContent = text;
}

// The crawl runs at Ubersuggest and this page polls it, so the paw follows the whole run (start and every poll) from here.
function seoAuditRunClick() {
  return catJobs.trackLocal(seoAuditRunClickInner(), { tool: "seo", tab: "audit", label: "Site audit" });
}

async function seoAuditRunClickInner() {
  auditEls.runBtn.disabled = true;
  auditEls.runBtn.textContent = "Starting…";
  seoAuditShowProgress();
  seoAuditUpdateProgressBar(null, null);
  fetch("/api/seo/gsc/index-coverage/refresh", { method: "POST" }).catch(() => {}); // fire-and-forget

  try {
    const start = await catJobs.run("/api/seo/site-audit", {}, { tool: "seo", tab: "audit", kind: "seo.audit.start" });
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

// The part of an audit the saved copy holds: when it was done, the headline numbers (with what grew or fell since the audit before) and the
// issues. The sections below it (speed, Search Console, competitors) are live data and load only for a fresh run.
function seoAuditRenderSummary(payload) {
  auditEls.statusLine.hidden = true;
  auditEls.lastRun.textContent = `Audited ${seoAuditFormatTimestamp(payload.auditedAt || payload.lastRunAt)}`;

  auditEls.overview.hidden = false;
  if (payload.healthScore != null) {
    const score = Math.round(payload.healthScore);
    auditEls.kpiHealth.innerHTML = `${score}<span>/100</span>`;
    const ring = healthRingSvg(score);
    auditEls.healthFace.innerHTML = ring.svg;
    auditEls.healthFace.hidden = false;
    auditEls.healthStatusLabel.textContent = ring.label;
    auditEls.healthStatusLabel.dataset.band = ring.band;
  } else {
    auditEls.kpiHealth.textContent = "—";
    auditEls.healthFace.hidden = true;
    auditEls.healthStatusLabel.textContent = "";
  }
  document.getElementById("seo-audit-kpi-traffic-note").hidden = payload.trafficValue != null;
  auditState.trafficValue = payload.trafficValue ?? null;
  auditEls.kpiTraffic.textContent = payload.trafficValue != null ? `$${Number(payload.trafficValue).toLocaleString()}` : "—";
  auditEls.kpiErrors.textContent = payload.errors ?? "—";
  auditEls.kpiErrors.classList.toggle("is-error", payload.errors > 0);
  seoAuditShowDeltas(payload);

  auditState.issues = payload.issues || [];
  auditState.comparison = payload.comparison || null;
  auditState.healthScore = payload.healthScore ?? null;
  auditState.issueExplanations = {};
  auditState.expandedIssues = new Set();
  auditState.gapResults = {};
  auditState.striking = null;
  auditEls.technicalCard.hidden = false;
  renderSeoAuditIssues();
}

function seoAuditRenderResults(payload) {
  seoAuditRenderSummary(payload);
  if (payload.unchanged) seoAuditShowStatusMessage(`No changes since your last audit (${seoAuditFormatTimestamp(payload.auditedAt)}).`);
  seoAuditLoadHistory(payload.auditId);

  auditEls.pagespeedCard.hidden = false;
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
  return `<svg viewBox="0 0 100 100" width="88" height="88"><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--dash-card-border)" stroke-width="10"/><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--dash-accent)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}" transform="rotate(-90 50 50)"/></svg>`;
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
  const { shown, moreBtnHtml } = seoTruncated(payload.exclusionReasons, "index-coverage-reasons", 5);
  el.innerHTML = `
    <div class="seo-index-donut">${donutSvg(payload.indexed, payload.total)}<div class="sa-idx-num"><strong>${payload.indexed}</strong><span>Indexed</span></div><div class="sa-idx-num is-excluded"><strong>${payload.excluded}</strong><span>Excluded</span></div></div>
    ${progressLine}
    ${uninspectedNote}
    <div class="seo-index-reasons">
      <div class="sa-label">Exclusion reasons</div>
      ${shown.map((r) => {
        // Only cross-reference when the counts genuinely line up with a duplicate crawl issue.
        const dup = /duplicate/i.test(r.reason) ? auditState.issues.find((i) => /duplicate/i.test(i.issue) && i.pageCount === r.count) : null;
        return `<div class="sa-reason${dup ? " is-linked" : ""}"><div class="sa-reason-row"><span>${seoEscapeHtml(r.reason)}</span><span>${r.count} page${r.count === 1 ? "" : "s"}</span></div>${dup ? `<div class="sa-reason-note">↳ same ${r.count} pages flagged under ${seoEscapeHtml(dup.issue)} above</div>` : ""}</div>`;
      }).join("")}
      ${moreBtnHtml}
    </div>`;
  seoWireMoreButtons(el, () => renderIndexCoverageSection(payload));
}

let auditIndexCoveragePolling = false;
let auditIndexAutoStarted = false;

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
  // Nothing inspected yet (first visit, or the crawl-time refresh never ran): start it now.
  if (payload.uninspected > 0 && !payload.runState.running && !payload.runState.throttled && !auditIndexAutoStarted) {
    auditIndexAutoStarted = true;
    fetch("/api/seo/gsc/index-coverage/refresh", { method: "POST" }).then(() => setTimeout(loadSeoAuditIndexCoverage, 1500)).catch(() => {});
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

// --- What grew or fell since the audit before. Every chip carries an arrow and words, so it never relies on color alone. ---

/** goodWhenUp: a rising number is good (health) or bad (errors, warnings, pages with an issue). */
function seoAuditDelta(delta, { goodWhenUp, unit, noun }) {
  if (delta == null) return "";
  if (delta === 0) return `<span class="sa-delta is-flat">No change in ${noun}</span>`;
  const up = delta > 0;
  return `<span class="sa-delta ${up === goodWhenUp ? "is-good" : "is-bad"}">${up ? "▲ +" : "▼ −"}${Math.abs(delta)} ${unit}</span>`;
}

function seoAuditShowDeltas(payload) {
  const c = payload.comparison;
  const since = c ? `<span class="sa-delta-since">since ${seoAuditFormatTimestamp(c.since)}</span>` : "";
  const place = (valueEl, html) => {
    let slot = valueEl.nextElementSibling;
    if (!slot || !slot.classList.contains("sa-delta-slot")) {
      slot = document.createElement("div");
      slot.className = "sa-delta-slot";
      valueEl.after(slot);
    }
    slot.innerHTML = html;
  };
  place(auditEls.kpiHealth, c ? seoAuditDelta(c.healthDelta, { goodWhenUp: true, unit: "pts", noun: "health" }) + since : "");
  place(
    auditEls.kpiErrors,
    c ? seoAuditDelta(c.errorsDelta, { goodWhenUp: false, unit: "errors", noun: "errors" }) + seoAuditDelta(c.warningsDelta, { goodWhenUp: false, unit: "warnings", noun: "warnings" }) + since : "",
  );
}

function seoAuditIssueBadge(issueId) {
  const change = auditState.comparison && auditState.comparison.issues[issueId];
  if (!change || change.change === "same") return "";
  if (change.change === "new") return '<span class="sa-delta is-bad">New</span>';
  return seoAuditDelta(change.delta, { goodWhenUp: false, unit: "pages", noun: "pages" });
}

function seoAuditResolvedHtml() {
  const c = auditState.comparison;
  if (!c || !c.resolved.length) return "";
  const names = c.resolved.map((r) => `${seoEscapeHtml(r.issue)} (${r.was} page${r.was === 1 ? "" : "s"})`).join(", ");
  return `<div class="sa-resolved"><span class="sa-delta is-good">✓ Fixed since ${seoEscapeHtml(seoAuditFormatTimestamp(c.since))}</span> ${names}</div>`;
}

// --- Saved audits: a picker for past ones, and the newest comes back on its own after a reload (no new crawl) ---

async function seoAuditLoadHistory(selectedId) {
  let audits = [];
  try {
    audits = (await seoFetchJson("/api/seo/site-audit/history")).audits || [];
  } catch {
    return;
  }
  let select = document.getElementById("seo-audit-history");
  if (audits.length < 2) {
    if (select) select.hidden = true;
    return;
  }
  if (!select) {
    select = document.createElement("select");
    select.id = "seo-audit-history";
    select.className = "sa-history";
    select.setAttribute("aria-label", "Past audits");
    auditEls.lastRun.after(select);
    select.addEventListener("change", seoAuditOpenSaved);
  }
  select.hidden = false;
  select.innerHTML = audits.map((a, i) => `<option value="${a.id}"${a.id === selectedId ? " selected" : ""}>${seoAuditFormatTimestamp(a.at)} · health ${a.healthScore ?? "—"}${i === 0 ? " (latest)" : ""}</option>`).join("");
  select.dataset.latest = audits[0].id;
}

async function seoAuditOpenSaved(event) {
  const select = event.target;
  try {
    const { audit } = await seoFetchJson(`/api/seo/site-audit/history/${select.value}`);
    seoAuditRenderSummary(audit);
    if (select.value !== select.dataset.latest) {
      seoAuditShowStatusMessage(`Viewing the audit from ${seoAuditFormatTimestamp(audit.auditedAt)}. The sections below show current data.`);
    }
  } catch (err) {
    seoAuditShowStatusMessage(err.message);
  }
}

async function seoAuditRestoreSaved() {
  try {
    const { audit } = await seoFetchJson("/api/seo/site-audit/latest");
    if (!audit || !auditEls.overview.hidden) return; // nothing saved, or a run has already drawn the screen
    seoAuditRenderSummary(audit);
    seoAuditShowStatusMessage("Showing your last saved audit. Run Site Audit to check again and load the sections below.");
    seoAuditLoadHistory(audit.auditId);
  } catch {
    /* nothing to restore: the screen stays as it is until an audit runs */
  }
}

function renderSeoAuditIssues() {
  const counts = { all: auditState.issues.length, errors: auditState.issues.filter((i) => i.severity === "error").length, warnings: auditState.issues.filter((i) => i.severity === "warning").length };
  auditEls.issueFilterBtns.forEach((btn) => {
    const label = btn.dataset.issueFilter === "all" ? "All" : btn.dataset.issueFilter === "errors" ? "Errors" : "Warnings";
    btn.textContent = `${label} · ${counts[btn.dataset.issueFilter]}`;
  });
  const sorted = sortedAuditIssues();
  auditEls.issuesEmpty.hidden = sorted.length > 0;
  const { shown, moreBtnHtml } = seoTruncated(sorted, "audit-issues", 5);
  auditEls.issuesList.innerHTML = seoAuditResolvedHtml() + shown
    .map((issue) => {
      const isExpanded = auditState.expandedIssues.has(issue.id);
      const explanation = auditState.issueExplanations[issue.id];
      return `<div class="seo-audit-issue-row severity-${issue.severity}${isExpanded ? " is-expanded" : ""}" data-issue-id="${seoEscapeHtml(issue.id)}">
        <button type="button" class="seo-audit-issue-summary">
          <span class="sa-dot severity-${issue.severity}"></span>
          <span class="seo-audit-issue-name">${seoEscapeHtml(issue.issue)}</span>
          <span class="seo-audit-issue-count">${issue.pageCount} page${issue.pageCount === 1 ? "" : "s"}</span>
          ${seoAuditIssueBadge(issue.id)}
          <span class="seo-audit-severity-tag severity-${issue.severity}">${seoEscapeHtml(issue.severity)}</span>
          <span class="seo-audit-effort-tag">${seoAuditEffortForIssue(issue)}</span>
          <span class="seo-audit-issue-chevron">⌄</span>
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
    .join("") + moreBtnHtml;

  auditEls.issuesList.querySelectorAll(".seo-audit-issue-row").forEach((row) => {
    const issue = sorted.find((i) => i.id === row.dataset.issueId);
    row.querySelector(".seo-audit-issue-summary").addEventListener("click", () => toggleSeoAuditIssue(issue));
  });
  seoWireMoreButtons(auditEls.issuesList, renderSeoAuditIssues);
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
    const payload = await catJobs.run("/api/seo/site-audit/issue-explain", { issueId: issue.id, issue: issue.issue, severity: issue.severity }, { tool: "seo", tab: "audit", kind: "seo.audit.explain" });
    auditState.issueExplanations[issue.id] = payload.explanation;
    renderSeoAuditIssues();
  } catch (err) {
    auditState.issueExplanations[issue.id] = { what: "", why: "", fix: `Couldn't load explanation: ${err.message}` };
    renderSeoAuditIssues();
  }
}

// --- Page Speed + Core Web Vitals ---

function metricCellHtml(key, value, device) {
  const t = METRIC_THRESHOLDS[key];
  const band = metricBand(key, value);
  const short = t.label.match(/\((\w+)\)/)?.[1] ?? key.toUpperCase();
  return `<div class="seo-audit-vital-cell${band ? ` is-${band}` : ""}" title="${seoEscapeHtml(t.tip)}">
    <div class="seo-audit-vital-label">${short} (${device})</div>
    <div class="seo-audit-vital-value">${value != null ? `${value}${t.unit}` : "—"}</div>
    <div class="seo-audit-vital-band">${band ? (band === "good" ? "Good" : band === "moderate" ? "Needs improvement" : "Poor") : "Not measured"}</div>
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
  seoLoader.show(auditEls.pagespeedRow, "pagespeed");
  auditEls.vitalsRow.innerHTML = "";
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
        return metricCellHtml("lcp", m?.lcp, label) + metricCellHtml("cls", m?.cls, label) + metricCellHtml("inp", null, label);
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
    auditEls.fieldVitalsBody.hidden = view !== "field";
    if (view === "field" && !auditFieldVitalsLoaded) {
      auditFieldVitalsLoaded = true;
      loadSeoAuditFieldVitals();
    }
  });
});

// --- Search Performance (GSC Search Analytics) ---

function deltaLabel(value, invert = false, suffix = "", decimals = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return `<span class="is-neutral">—</span>`;
  const rounded = Number(value.toFixed(decimals));
  const good = invert ? rounded < 0 : rounded > 0;
  const arrow = rounded > 0 ? "↑" : rounded < 0 ? "↓" : "";
  return `<span class="${good ? "is-good" : rounded === 0 ? "is-neutral" : "is-poor"}">${arrow} ${Math.abs(rounded).toFixed(decimals)}${suffix}</span>`;
}

/** Percent change vs the prior period; null when there is no prior baseline to compare against. */
function pctChange(cur, prior) {
  return prior > 0 ? ((cur - prior) / prior) * 100 : null;
}

function fmtShortDate(iso) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Round a max up to a tidy axis ceiling (1/2/5 x 10^k) so 4 gridline steps land on round numbers. */
function niceMax(max) {
  if (max <= 0) return 4;
  const step = max / 4;
  const pow = 10 ** Math.floor(Math.log10(step));
  const n = step / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow * 4;
}

function fmtAxis(n) {
  return n >= 1000 ? `${+(n / 1000).toFixed(1)}K` : String(+n.toFixed(1));
}

// Estimated value of organic clicks if they had been bought as ads. No real CPC data is
// wired in, so this uses one flat assumed CPC: an analytical estimate, not a measured figure.
const SEO_ASSUMED_CPC = 4;

function trendPolyline(points, key, width, height, max) {
  if (points.length === 0) return "";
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
  auditEls.gscPill.hidden = !payload.ok;
  const el = auditEls.searchPerf;
  el.querySelector(".seo-audit-empty-note")?.remove();
  if (!payload.ok) {
    if (payload.code === "connection_expired") showGscExpiredBanner();
    const note = payload.code === "connection_expired" ? "Search Console connection expired — reconnect above to see search performance." : payload.reason === "not_connected" ? "Connect Search Console to see real search performance here." : "Search performance data isn't available yet.";
    el.insertAdjacentHTML("beforeend", `<p class="seo-audit-empty-note">${note}</p>`);
    return null;
  }
  el.querySelector('[data-field="clicks"]').textContent = payload.totals.clicks.toLocaleString();
  const prior = payload.priorTotals;
  el.querySelector('[data-field="clicks-delta"]').innerHTML = deltaLabel(pctChange(payload.totals.clicks, prior.clicks), false, "%");
  el.querySelector('[data-field="impressions"]').textContent = payload.totals.impressions.toLocaleString();
  el.querySelector('[data-field="impressions-delta"]').innerHTML = deltaLabel(pctChange(payload.totals.impressions, prior.impressions), false, "%");
  el.querySelector('[data-field="ctr"]').textContent = payload.totals.ctr === null ? "—" : `${(payload.totals.ctr * 100).toFixed(1)}%`;
  // deltas.ctr is a raw fraction (e.g. 0.012 for +1.2pp) — multiply by 100
  // before formatting, else .toFixed(1) rounds every real change to "0.0".
  el.querySelector('[data-field="ctr-delta"]').innerHTML = deltaLabel(payload.deltas.ctr === null ? null : payload.deltas.ctr * 100, false, "pt", 2);
  el.querySelector('[data-field="position"]').textContent = payload.totals.position === null ? "—" : payload.totals.position.toFixed(1);
  // Avg Position: a NEGATIVE delta means position improved (moved toward #1)
  // — invert=true is what makes deltaLabel render that as good/green.
  el.querySelector('[data-field="position-delta"]').innerHTML = deltaLabel(payload.deltas.position, true);

  const w = payload.window, pw = payload.priorWindow;
  document.getElementById("seo-audit-perf-dates").textContent = `${fmtShortDate(w.startDate)} – ${fmtShortDate(w.endDate)}, ${w.endDate.slice(0, 4)} · compared with ${fmtShortDate(pw.startDate)} – ${fmtShortDate(pw.endDate)} · latest final data from Google`;

  // Traffic value KPI: normalise whatever window is showing to a 28-day month of clicks.
  if (auditState.trafficValue == null) {
    const days = payload.trend.length || 28;
    const est = Math.round(((payload.totals.clicks / days) * 28 * SEO_ASSUMED_CPC) / 10) * 10;
    auditEls.kpiTraffic.textContent = `$${est.toLocaleString()}`;
    const note = document.getElementById("seo-audit-kpi-traffic-note");
    note.hidden = false;
    note.textContent = `Est. per month · clicks × $${SEO_ASSUMED_CPC} assumed CPC`;
  }

  const maxImpr = niceMax(Math.max(...payload.trend.map((p) => p.impressions), 0));
  const maxClicks = niceMax(Math.max(...payload.trend.map((p) => p.clicks), 0));
  const width = 700, height = 160;
  el.querySelector(".seo-perf-chart-impr").setAttribute("points", trendPolyline(payload.trend, "impressions", width, height, maxImpr));
  el.querySelector(".seo-perf-chart-clicks").setAttribute("points", trendPolyline(payload.trend, "clicks", width, height, maxClicks));
  document.getElementById("seo-audit-grid").innerHTML = [0, 1, 2, 3, 4].map((i) => `<line x1="0" x2="${width}" y1="${(i * height) / 4}" y2="${(i * height) / 4}" class="sa-gridline"/>`).join("");
  const ticks = (max) => [4, 3, 2, 1, 0].map((i) => `<span>${fmtAxis((max * i) / 4)}</span>`).join("");
  document.getElementById("seo-audit-y-left").innerHTML = ticks(maxClicks);
  document.getElementById("seo-audit-y-right").innerHTML = ticks(maxImpr);
  const n = payload.trend.length;
  const labelCount = Math.min(7, n);
  const idxs = n > 1 ? [...new Set(Array.from({ length: labelCount }, (_, k) => Math.round((k * (n - 1)) / (labelCount - 1))))] : n === 1 ? [0] : [];
  document.getElementById("seo-audit-x-axis").innerHTML = idxs.map((i) => `<span>${fmtShortDate(payload.trend[i].date)}</span>`).join("");

  lastSearchPerfQueries = payload.queries;
  renderSeoAuditTopQueries(payload.queries);
  renderSeoAuditStrikingDistance(payload.queries);
  return payload;
}

let queriesSortField = "clicks";
function renderSeoAuditTopQueries(queries) {
  const sorted = [...queries].sort((a, b) => (queriesSortField === "position" ? a.position - b.position : b[queriesSortField] - a[queriesSortField]));
  const { shown, moreBtnHtml } = seoTruncated(sorted, "top-queries", 7);
  const rows = shown
    .map((q) => `<tr><td>${seoEscapeHtml(q.query)}</td><td>${q.clicks}</td><td>${q.impressions.toLocaleString()}</td><td>${(q.ctr * 100).toFixed(1)}%</td><td>${q.position.toFixed(1)}</td></tr>`)
    .join("");
  // A <button> can't be a direct <tbody> child — wrap it in its own full-width row.
  const moreRow = moreBtnHtml ? `<tr class="sa-more-row"><td colspan="5">${moreBtnHtml.replace(/\+(\d+) more/, "+$1 more queries")}</td></tr>` : "";
  auditEls.topQueriesBody.innerHTML = rows + moreRow;
  seoWireMoreButtons(auditEls.topQueriesBody, () => renderSeoAuditTopQueries(queries));
}

// Rows come from the fix-list endpoint (28d only) when loaded — it adds the matched content gap and
// estimated extra clicks; otherwise fall back to the same position band derived from the query list.
function renderSeoAuditStrikingDistance(queryRows) {
  const enriched = searchPerfRange === "28d" ? auditState.striking : null;
  const striking = enriched ?? queryRows.filter((q) => q.position >= 4 && q.position <= 20).sort((a, b) => b.impressions - a.impressions);
  const { shown, moreBtnHtml } = seoTruncated(striking, "striking-distance", 5);
  auditEls.strikingDistanceBody.innerHTML =
    (shown.length === 0 ? `<p class="seo-audit-empty-note">No striking-distance queries in this window.</p>` : "") +
    shown
      .map(
        (q) => `<div class="sa-strike">
          <div class="sa-strike-main">
            <span class="sa-strike-query">${seoEscapeHtml(q.query)}</span>
            <span class="sa-strike-stats"><span>pos ${q.position.toFixed(1)}</span><span class="is-impr">${q.impressions.toLocaleString()} impr.</span><span class="is-ctr">${(q.ctr * 100).toFixed(1)}% CTR</span>${q.extraClicks > 0 ? `<span class="is-gain">+${q.extraClicks.toLocaleString()} clicks/mo</span>` : ""}</span>
          </div>
          ${q.matchedGap ? `<div class="sa-strike-gap">↳ matches content gap: ${seoEscapeHtml(q.matchedGap)}</div>` : ""}
        </div>`,
      )
      .join("") + moreBtnHtml;
  seoWireMoreButtons(auditEls.strikingDistanceBody, () => renderSeoAuditStrikingDistance(queryRows));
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
    document.querySelectorAll(".seo-perf-sortable").forEach((h) => {
      h.classList.toggle("is-active", h === th);
      h.querySelector(".sa-arrow").textContent = h === th ? (h.dataset.sortField === "position" ? "↑" : "↓") : "↕";
    });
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
    <span class="dash-table-num sa-da">${c.domainAuthority != null ? daBar(c.domainAuthority) : ""}${c.domainAuthority ?? "—"}</span>
    <span class="dash-table-num">${c.organicTraffic != null ? c.organicTraffic.toLocaleString() : "—"}</span>
    <span class="dash-table-num">${c.commonKeywords ?? "—"}</span>
    <span class="dash-table-num">${c.gapKeywords || "—"}</span>
  </div>`;
}

function renderSeoAuditCompetitors() {
  const groups = { partner: [], realistic: [], reference: [], unverified: [], other: [] };
  auditState.competitors.forEach((c) => groups[c.group]?.push(c));

  const order = ["partner", "realistic", "reference", "unverified", "other"];
  const head = `<div class="dash-table-head seo-audit-competitor-row"><span>Domain</span><span>DA</span><span>Traffic</span><span>Common KW</span><span>Gap KW</span></div>`;

  auditEls.competitorsBody.innerHTML = order
    .filter((g) => groups[g].length > 0)
    .map((g) => {
      const { shown, moreBtnHtml } = seoTruncated(groups[g], `competitors-${g}`, 5);
      return `<div class="seo-audit-competitor-group">
        <div class="seo-audit-competitor-group-title">${seoAuditGroupLabel(g)}</div>
        <div class="dash-table">${head}${shown.map(seoAuditCompetitorRow).join("")}</div>
        ${moreBtnHtml}
      </div>`;
    })
    .join("");

  auditEls.competitorsBody.querySelectorAll(".seo-audit-competitor-row[data-domain]").forEach((row) => {
    const domain = row.dataset.domain;
    const stats = auditState.competitors.find((c) => c.domain === domain) || null;
    row.addEventListener("click", () => loadSeoAuditGapAnalysis(domain, stats));
  });
  seoWireMoreButtons(auditEls.competitorsBody, renderSeoAuditCompetitors);
}

async function loadSeoAuditCompetitors() {
  seoLoader.show(auditEls.competitorsBody, "auditCompetitors");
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

function seoAuditGapList(label, items, icon, key) {
  if (!items || items.length === 0) return `<div class="seo-audit-gap-list"><div class="seo-audit-gap-list-title">${label}</div><p class="seo-empty-text">None found.</p></div>`;
  const { shown, moreBtnHtml } = seoTruncated(items, key, 5);
  return `<div class="seo-audit-gap-list">
    <div class="seo-audit-gap-list-title">${label}</div>
    <ul class="seo-audit-gap-ul">${shown.map((s) => `<li>${icon ? `<span class="seo-gap-icon-wrap">${icon}</span>` : ""}${seoEscapeHtml(s)}</li>`).join("")}</ul>
    ${moreBtnHtml}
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
          ${seoAuditGapList("Their strengths", a.strengths, SEO_CHECK_ICON, `gap-strengths-${domain}`)}
          ${seoAuditGapList("Their weaknesses", a.weaknesses, SEO_X_ICON, `gap-weaknesses-${domain}`)}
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
              ? (() => {
                  const { shown, moreBtnHtml } = seoTruncated(a.gaps, `gap-content-${domain}`, 5);
                  return `<ul class="seo-audit-gap-ul">${shown.map((g) => `<li><strong>${seoEscapeHtml(g.topic)}</strong> — ${seoEscapeHtml(g.opportunity)}</li>`).join("")}</ul>${moreBtnHtml}`;
                })()
              : '<p class="seo-empty-text">None found.</p>'
          }
        </div>
        ${a.keywordFocus && a.keywordFocus.length > 0 ? `<div class="seo-audit-gap-tags">${a.keywordFocus.map((k) => `<span class="dash-badge seo-audit-effort-tag">${seoEscapeHtml(k)}</span>`).join("")}</div>` : ""}
      </div>`;
    })
    .join("");

  seoWireMoreButtons(auditEls.gapBody, renderSeoAuditGaps);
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
    const payload = await catJobs.run("/api/seo/site-audit/competitor-analysis", {
        domain,
        competitorStats: competitorStats
          ? { domainAuthority: competitorStats.domainAuthority, organicTraffic: competitorStats.organicTraffic, commonKeywords: competitorStats.commonKeywords }
          : null,
        ourHealthScore: auditState.healthScore,
        ourIssues: auditState.issues,
      }, { tool: "seo", tab: "audit", kind: "seo.audit.competitor" });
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
  auditState.striking = payload.strikingDistance ?? null;
  if (auditState.striking) renderSeoAuditStrikingDistance(lastSearchPerfQueries);
  renderFixListFrom(renumbered);
}

function fixTagClass(tag) {
  return /technical/i.test(tag) ? "is-tech" : /search console/i.test(tag) ? "is-gsc" : "is-gap";
}

function renderFixListFrom(renumbered) {
  const { shown, moreBtnHtml } = seoTruncated(renumbered, "fix-list", 5);
  auditEls.fixListBody.innerHTML = shown
    .map(
      (r) => `<div class="sa-fix">
        <span class="sa-fix-rank">${r.rank}</span>
        <div class="sa-fix-body">
          <div class="sa-fix-title"><strong>${seoEscapeHtml(r.title)}</strong>${r.sourceTags.map((t) => `<span class="sa-tag ${fixTagClass(t)}">${seoEscapeHtml(t)}</span>`).join("")}</div>
          <p>${seoEscapeHtml(r.reason)}</p>
        </div>
        <div class="sa-fix-labels"><span class="is-impact-${seoEscapeHtml(String(r.impact).toLowerCase())}">${seoEscapeHtml(r.impact)} impact</span><span>${seoEscapeHtml(r.effort)} effort</span></div>
      </div>`,
    )
    .join("") + moreBtnHtml;
  seoWireMoreButtons(auditEls.fixListBody, () => renderFixListFrom(renumbered));
}

// Section chips: smooth-scroll to a card (a still-hidden section just doesn't move the page).
document.querySelectorAll("[data-sa-target]").forEach((chip) => {
  chip.addEventListener("click", () => document.getElementById(chip.dataset.saTarget)?.scrollIntoView({ behavior: "smooth", block: "start" }));
});


// --- The Planner keeps its place across a reload ---
// Switching tabs or tools never loses anything (the views are only hidden). A reload does, so the Planner's results are saved in this
// browser per client and put back on load. A client switch reloads the app, so one client's results never show under another.
const SEO_SNAPSHOT_FIELDS = ["topic", "titles", "selectedTitle", "primaryKeyword", "keywordPool", "keywordFallbackActive", "aeoPrompts", "aeoLoadedForTopic", "aeoDegraded", "competitors", "briefId"];
const seoSnapshotKey = (clientId) => "cat.planner." + clientId;
let seoLastSnapshot = "";
let seoBootClientId = null; // the client this page was loaded for; it never saves under another one

function seoSaveSnapshot() {
  // if another tab switched the active client, this page is stale: saving now would put this client's Planner under the other one's key
  const clientId = seoBootClientId;
  if (!clientId || window.catJobs.clientId() !== clientId || !seoState.topic) return;
  const snapshot = {};
  SEO_SNAPSHOT_FIELDS.forEach((f) => (snapshot[f] = seoState[f]));
  const json = JSON.stringify(snapshot);
  if (json === seoLastSnapshot) return;
  try {
    localStorage.setItem(seoSnapshotKey(clientId), json);
    seoLastSnapshot = json;
  } catch {
    /* storage full or blocked: the Planner just starts empty after a reload */
  }
}

async function seoRestoreSnapshot() {
  try {
    await window.catJobs.refresh();
    const clientId = window.catJobs.clientId();
    seoBootClientId = clientId;
    const raw = clientId && localStorage.getItem(seoSnapshotKey(clientId));
    if (!raw) return;
    const s = JSON.parse(raw);
    SEO_SNAPSHOT_FIELDS.forEach((f) => s[f] !== undefined && (seoState[f] = s[f]));
    seoLastSnapshot = raw;
    seoEls.topicInput.value = seoState.topic || "";
    if (seoState.titles.length) {
      seoEls.titlesCard.hidden = false;
      renderSeoTitles();
    }
    if (seoState.selectedTitle || seoState.primaryKeyword) {
      seoEls.keywordsCard.hidden = false;
      seoEls.aeoCard.hidden = false;
    }
    if (seoState.primaryKeyword || seoState.keywordPool.length) {
      seoEls.keywordsQuotaBanner.hidden = !seoState.keywordFallbackActive;
      if (seoState.keywordFallbackActive) seoEls.keywordsQuotaBanner.textContent = SEO_FALLBACK_BANNER_TEXT;
      renderSeoKeywords();
    }
    if (seoState.aeoPrompts.length || seoState.aeoDegraded) renderSeoAeoPrompts();
    if (seoState.competitors) {
      seoEls.competitorsCard.hidden = false;
      renderSeoCompetitors();
    }
    if (seoState.primaryKeyword) seoEls.briefBtn.hidden = false;
    if (seoState.briefId) {
      const { brief } = await seoFetchJson("/api/producer/briefs/" + seoState.briefId);
      renderSeoBrief(brief.markdown, "", brief.id);
    }
  } catch (err) {
    console.warn("[planner] could not restore after reload:", err.message);
  }
}

setInterval(seoSaveSnapshot, 2000);
seoRestoreSnapshot();

seoAuditRestoreSaved();
