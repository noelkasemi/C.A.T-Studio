// --- SEO > Article Producer: write a full article from a saved brief, score it against the top-ranking articles, revise it. ---
// Long runs (write / revise / score) are server-side jobs that report a real stage; this file polls them, so a reload resumes
// the job instead of losing it. Shares seoFetchJson / seoEscapeHtml / seoMarkdownToHtml from seo.js and seo-brief.js.
(function () {
  const root = document.getElementById("producer-root");
  if (!root) return;

  const esc = (s) => seoEscapeHtml(String(s ?? ""));
  const api = (url, options) => seoFetchJson(url, options);
  const post = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const BAND = { high: { label: "Strong", color: "var(--dash-good)" }, medium: { label: "Needs work", color: "var(--dash-positive)" }, low: { label: "Weak", color: "#e0705a" } };
  const bandOf = (n) => (n >= 75 ? "high" : n >= 55 ? "medium" : "low"); // the article scorer is stricter than the page scorecard
  const GOOD = "var(--dash-good)";
  const WARN = "var(--dash-positive)";
  const BADC = "#e0705a";
  const colorOf = (v) => (v >= 0.7 ? GOOD : v >= 0.4 ? WARN : BADC);
  const JOB_KEY = "producer-job";
  const INSTRUCTION_MAX = 300;

  const P = {
    state: null,
    loading: false,
    error: "",
    view: "home", // home | article
    focusBriefId: null,
    article: null,
    versionId: null,
    tab: "article", // article | meta | input
    highlight: true,
    showChanges: false,
    editing: false,
    job: null, // { id, kind, title }
    jobError: "",
    pollTimer: null,
    clientId: null,
    crawling: false,
    guidelinesDraft: null,
    guidelinesSaved: "",
  };

  // ---------- small helpers ----------
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 2 ? "just now" : m < 90 ? `${m} min ago` : m < 60 * 36 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const dateLong = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const num = (n) => Number(n || 0).toLocaleString();
  const KIND_LABEL = { write: "Written", revise: "Revised", edit: "Edited" };

  function gauge(score, band) {
    const len = Math.PI * 70;
    return `<svg viewBox="0 0 180 104" class="sc-gauge" aria-hidden="true">
      <path d="M20 90 A70 70 0 0 1 160 90" class="sc-gauge-bg"/>
      <path d="M20 90 A70 70 0 0 1 160 90" class="sc-gauge-fg" style="stroke:${BAND[band].color}" stroke-dasharray="${len}" stroke-dashoffset="${len}" data-target="${len * (1 - score / 100)}"/>
      <text x="90" y="82" text-anchor="middle" class="sc-gauge-num">${score}</text><text x="90" y="100" text-anchor="middle" class="sc-gauge-unit">out of 100</text></svg>`;
  }
  function miniRing(score) {
    const r = 18;
    const c = 2 * Math.PI * r;
    const band = bandOf(score);
    return `<span class="sc-ring"><svg viewBox="0 0 44 44" class="sc-mini" aria-hidden="true"><circle cx="22" cy="22" r="${r}" class="sc-mini-bg"/><circle cx="22" cy="22" r="${r}" class="sc-mini-fg" style="stroke:${BAND[band].color}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}"/></svg><b>${score}</b></span>`;
  }
  const checkIcon = (v) =>
    v >= 0.7
      ? `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="${GOOD}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>`
      : v >= 0.4
        ? `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="${WARN}" stroke-width="2.2" stroke-linecap="round"><path d="M4 8h8"/></svg>`
        : `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="${BADC}" stroke-width="2.2" stroke-linecap="round"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg>`;
  const bar = (v) => `<div class="geo-track"><i class="is-in" style="--w:${Math.round(Math.max(0, Math.min(1, v)) * 100)}%;--c:${colorOf(v)}"></i></div>`;

  // ---------- state loading ----------
  async function loadState(silent) {
    if (!silent) {
      P.loading = true;
      render();
    }
    try {
      const data = await api("/api/producer/state");
      if (P.clientId && P.clientId !== data.client.id) {
        // the active client changed: drop everything tied to the old one
        stopPolling();
        P.view = "home";
        P.article = null;
        P.job = null;
        P.guidelinesDraft = null;
        sessionStorage.removeItem(JOB_KEY);
      }
      P.clientId = data.client.id;
      P.state = data;
      P.error = "";
    } catch (err) {
      P.error = err.message;
    }
    P.loading = false;
    render();
  }

  window.producerOnOpen = function () {
    if (!P.state) loadState();
    else loadState(true);
    resumeJob();
  };
  window.producerRefresh = function () {
    if (!root.closest(".seo-tab-panel").hidden || !P.state) loadState(true);
    else P.state = null; // reload next time the tab opens
  };
  window.producerOpenBrief = function (briefId) {
    P.view = "home";
    P.focusBriefId = briefId;
    loadState(true).then(() => {
      const el = root.querySelector(`[data-brief="${briefId}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  // ---------- jobs ----------
  function stopPolling() {
    clearInterval(P.pollTimer);
    P.pollTimer = null;
  }

  function startPolling(job, title) {
    P.job = { id: job.id, kind: job.kind, title, stages: job.stages };
    P.jobError = "";
    sessionStorage.setItem(JOB_KEY, JSON.stringify(P.job));
    render();
    stopPolling();
    const tick = async () => {
      try {
        const { job: j } = await api(`/api/producer/jobs/${P.job.id}`);
        const el = document.getElementById("pr-loader");
        if (P.job) P.job.stage = j.stage;
        if (el) seoLoader.setStage(el, j.stage);
        if (j.status === "done") {
          stopPolling();
          sessionStorage.removeItem(JOB_KEY);
          P.job = null;
          await loadState(true);
          await openArticle(j.articleId, j.versionId);
        } else if (j.status === "error") {
          stopPolling();
          sessionStorage.removeItem(JOB_KEY);
          P.jobError = j.error || "The job failed.";
          P.job = null;
          render();
        }
      } catch (err) {
        // The server restarted mid-job (jobs live in memory): the article, if it finished, is in the saved list.
        stopPolling();
        sessionStorage.removeItem(JOB_KEY);
        P.job = null;
        P.jobError = "Lost track of the running job (the server may have restarted). Check your articles list; if it isn't there, run it again.";
        await loadState(true);
      }
    };
    P.pollTimer = setInterval(tick, 2000);
    tick();
  }

  function resumeJob() {
    if (P.job || P.pollTimer) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(JOB_KEY) || "null");
      if (saved && saved.id) startPolling({ id: saved.id, kind: saved.kind, stages: saved.stages }, saved.title);
    } catch {
      /* ignore */
    }
  }

  async function startWrite(briefId) {
    const brief = P.state.briefs.find((b) => b.id === briefId);
    P.jobError = "";
    try {
      const { job } = await post("/api/producer/write", { briefId });
      startPolling(job, brief ? brief.title : "Article");
    } catch (err) {
      P.jobError = err.message;
      render();
    }
  }

  async function startRevise() {
    const instruction = (document.getElementById("pr-instruction") || {}).value || "";
    const btn = document.getElementById("pr-revise-btn");
    if (btn) btn.disabled = true;
    try {
      const { job } = await post(`/api/producer/articles/${P.article.id}/revise`, { versionId: P.versionId, instruction });
      startPolling(job, P.article.title);
    } catch (err) {
      P.jobError = err.message;
      if (btn) btn.disabled = false;
      render();
    }
  }

  async function startRescore() {
    try {
      const { job } = await post(`/api/producer/articles/${P.article.id}/rescore`, { versionId: P.versionId });
      startPolling(job, P.article.title);
    } catch (err) {
      P.jobError = err.message;
      render();
    }
  }

  async function saveEdit() {
    const text = document.getElementById("pr-edit-text").value;
    try {
      const { job } = await post(`/api/producer/articles/${P.article.id}/edit`, { text });
      P.editing = false;
      startPolling(job, P.article.title);
    } catch (err) {
      P.jobError = err.message;
      render();
    }
  }

  async function openArticle(articleId, versionId) {
    try {
      const { article } = await api(`/api/producer/articles/${articleId}`);
      P.article = article;
      P.versionId = versionId && article.versions.some((v) => v.id === versionId) ? versionId : article.versions[article.versions.length - 1].id;
      P.view = "article";
      P.tab = "article";
      P.editing = false;
      P.showChanges = false;
    } catch (err) {
      P.error = err.message;
    }
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- render: shell ----------
  function render() {
    if (P.loading && !P.state) {
      root.innerHTML = `<div class="geo-state"><div class="geo-orbit"><span></span><span></span><span></span></div><div class="geo-state-title">Opening the Producer</div></div>`;
      return;
    }
    if (P.error && !P.state) {
      root.innerHTML = `<div class="geo-state is-error"><div class="geo-state-title">Couldn't load the Producer</div><div class="geo-state-sub">${esc(P.error)}</div><button type="button" class="geo-btn" id="pr-retry">Try again</button></div>`;
      document.getElementById("pr-retry").addEventListener("click", () => loadState());
      return;
    }
    if (!P.state) {
      root.innerHTML = "";
      return;
    }
    if (P.job) return renderJob();
    if (P.view === "article" && P.article) return renderArticleView();
    renderHome();
  }

  function renderJob() {
    const titles = { write: "Writing your article", revise: "Revising your article", score: "Scoring your article" };
    root.innerHTML = `<div class="pr-job">
      <div class="pr-job-head"><span class="pr-eyebrow">${esc(P.job.title)}</span>
        <p>You can switch tabs or reload while this runs. It keeps going on the server and picks up where it left off.</p></div>
      <div id="pr-loader" class="seo-loading"></div>
    </div>`;
    const el = document.getElementById("pr-loader");
    seoLoader.show(el, P.job.kind, { title: titles[P.job.kind], stages: P.job.stages });
    seoLoader.setStage(el, P.job.stage || 0);
  }

  // ---------- render: home ----------
  function renderHome() {
    const s = P.state;
    const g = s.articleGuidelines;
    const draft = P.guidelinesDraft === null ? g.content : P.guidelinesDraft;
    const briefs = s.briefs
      .map((b) => {
        const arts = s.articles.filter((a) => a.briefId === b.id);
        return `<div class="pr-brief${P.focusBriefId === b.id ? " is-focus" : ""}" data-brief="${esc(b.id)}">
          <div class="pr-brief-main">
            <div class="pr-brief-title">${esc(b.title)}</div>
            <div class="pr-brief-meta"><span class="pr-pill">${esc(b.primaryKeyword)}</span><span>Brief from ${esc(dateLong(b.createdAt))}</span>${arts.length ? `<span>${arts.length} article${arts.length === 1 ? "" : "s"} written</span>` : ""}</div>
          </div>
          <div class="pr-brief-actions">
            <button type="button" class="geo-btn is-primary" data-write="${esc(b.id)}">${arts.length ? "Write again" : "Write the article"}</button>
            <button type="button" class="pr-icon-btn" data-del-brief="${esc(b.id)}" aria-label="Delete this brief" title="Delete this brief and its articles">&times;</button>
          </div>
        </div>`;
      })
      .join("");

    const articles = s.articles
      .map(
        (a) => `<button type="button" class="pr-article-row" data-open="${esc(a.id)}">
          ${a.score !== null ? miniRing(a.score) : `<span class="sc-ring"><b>–</b></span>`}
          <span class="pr-article-main"><span class="pr-article-title">${esc(a.title)}</span>
            <span class="pr-article-meta">${esc(a.primaryKeyword)} · ${a.versions} version${a.versions === 1 ? "" : "s"} · updated ${esc(ago(a.updatedAt))}</span></span>
          <span class="pr-chevron">&rsaquo;</span></button>`,
      )
      .join("");

    const idx = s.blogIndex;
    const guidelinesStatus = g.content ? `Using this client's own guidelines (version ${g.versions}, saved ${esc(ago(g.updatedAt))})` : "Using the built-in defaults";

    root.innerHTML = `
      <section class="pr-hero">
        <div>
          <div class="pr-eyebrow">Article Producer</div>
          <h2>From brief to publish-ready article</h2>
          <p>Writes the full article from a finished brief, scores it against the pages that rank today, then revises what's missing. Built to read like a human wrote it and to be quotable by AI assistants.</p>
        </div>
        <div class="pr-hero-side"><span class="pr-model">${esc(s.model.name.replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-/g, " "))} · ${esc(s.model.effort)} effort</span><span class="pr-client">${esc(s.client.name)}</span></div>
      </section>
      ${P.jobError ? `<div class="pr-alert">${esc(P.jobError)}</div>` : ""}
      <div class="pr-grid">
        <div class="pr-col">
          <div class="dash-card pr-card">
            <h3 class="pr-card-title">Briefs ready to write</h3>
            <p class="pr-card-sub">Every brief you build in the Article Planner is saved here.</p>
            ${briefs || `<div class="pr-empty"><b>No briefs yet.</b><span>Build one in the Article Planner and it appears here.</span><button type="button" class="geo-btn" id="pr-go-planner">Open the Article Planner</button></div>`}
          </div>
          ${s.articles.length ? `<div class="dash-card pr-card"><h3 class="pr-card-title">Your articles</h3><p class="pr-card-sub">Open one to read, score, revise or export it.</p>${articles}</div>` : ""}
        </div>
        <aside class="pr-col pr-side">
          <div class="dash-card pr-card">
            <h3 class="pr-card-title">Article guidelines <span class="pr-opt">optional</span></h3>
            <p class="pr-card-sub">How this client's articles should be written: structure, length, point of view, required sections, CTA wording, words to use or avoid. They sit on top of the brand guidelines and are also on the Profile page. Empty is fine: the built-in rules already cover human voice, SEO and AI-readiness.</p>
            <textarea id="pr-guidelines" class="pr-textarea" rows="8" maxlength="20000" placeholder="Example: Write in first person plural. 1,800-2,500 words. End every article with a one-line CTA to book a call. Never mention specific product names.">${esc(draft)}</textarea>
            <div class="pr-row"><span class="pr-status" id="pr-guidelines-status">${esc(P.guidelinesSaved || guidelinesStatus)}</span>
              <button type="button" class="geo-btn is-small" id="pr-guidelines-save">Save guidelines</button></div>
          </div>
          <div class="dash-card pr-card">
            <h3 class="pr-card-title">Blog library</h3>
            <p class="pr-card-sub">The writer may only link to real posts from this list, so no link is ever invented.</p>
            ${
              P.crawling
                ? `<div class="pr-crawl"><div id="pr-crawl-map" class="ld-crawl"></div><span>Reading the sitemap and each post…</span></div>`
                : idx
                  ? `<div class="pr-lib-count"><b>${num(idx.count)}</b> post${idx.count === 1 ? "" : "s"} found<span>${idx.source === "sitemap" ? "from the sitemap" : idx.source === "blog-page" ? "from the blog page" : "none found"} · ${esc(ago(idx.crawledAt))}</span></div>`
                  : `<p class="pr-muted">Not crawled yet. It runs automatically the first time you write an article, or you can run it now.</p>`
            }
            ${idx && idx.count === 0 ? `<p class="pr-muted">No blog posts were found at ${esc(s.client.website || "this client's website")}. Articles will be written without internal links.</p>` : ""}
            ${!s.client.website ? `<p class="pr-muted">Add this client's website on the Profile page to enable internal links.</p>` : `<button type="button" class="geo-btn is-small" id="pr-crawl" ${P.crawling ? "disabled" : ""}>${idx ? "Refresh the library" : "Crawl the blog now"}</button>`}
          </div>
        </aside>
      </div>`;
    wireHome();
    const map = document.getElementById("pr-crawl-map");
    if (map) seoCrawlMap.set(map, null);
  }

  function wireHome() {
    root.querySelectorAll("[data-write]").forEach((b) => b.addEventListener("click", () => startWrite(b.dataset.write)));
    root.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openArticle(b.dataset.open)));
    root.querySelectorAll("[data-del-brief]").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!window.confirm("Delete this brief and every article written from it?")) return;
        await api(`/api/producer/briefs/${b.dataset.delBrief}`, { method: "DELETE" });
        loadState(true);
      }),
    );
    const planner = document.getElementById("pr-go-planner");
    if (planner) planner.addEventListener("click", () => window.openSeoTab("generator"));
    const ta = document.getElementById("pr-guidelines");
    ta.addEventListener("input", () => {
      P.guidelinesDraft = ta.value;
      P.guidelinesSaved = "";
    });
    document.getElementById("pr-guidelines-save").addEventListener("click", async () => {
      const btn = document.getElementById("pr-guidelines-save");
      btn.disabled = true;
      try {
        const res = await api("/api/producer/article-guidelines", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: ta.value }) });
        P.state.articleGuidelines = res.articleGuidelines;
        P.guidelinesDraft = null;
        P.guidelinesSaved = res.articleGuidelines.content ? "Saved. Used for every new article and revision." : "Cleared. The built-in defaults apply.";
        if (window.refreshActiveClientBadge) window.refreshActiveClientBadge();
        renderHome();
      } catch (err) {
        document.getElementById("pr-guidelines-status").textContent = err.message;
        btn.disabled = false;
      }
    });
    const crawl = document.getElementById("pr-crawl");
    if (crawl)
      crawl.addEventListener("click", async () => {
        P.crawling = true;
        renderHome();
        try {
          await post("/api/producer/blog-index/refresh");
        } catch (err) {
          P.jobError = err.message;
        }
        P.crawling = false;
        await loadState(true);
      });
  }

  // ---------- render: article workspace ----------
  const version = () => P.article.versions.find((v) => v.id === P.versionId);
  const prevVersion = () => {
    const i = P.article.versions.findIndex((v) => v.id === P.versionId);
    return i > 0 ? P.article.versions[i - 1] : null;
  };
  const fullText = (v) => `---\ntitle_tag: ${v.meta.titleTag}\nmeta_description: ${v.meta.metaDescription}\nslug: ${v.meta.slug}\n${(v.meta.altText || []).map((a) => `alt: ${a}`).join("\n")}\n---\n\n${v.body}`;

  function collectGaps(score) {
    const out = [];
    for (const r of score.rules) if (r.value < 0.8 && r.key !== "markers") out.push({ source: "Rules", issue: r.label, detail: r.detail, fix: r.advice, items: r.items, weight: r.weight * (1 - r.value) });
    for (const c of score.structure.gaps.filter((x) => x.key !== "search")) out.push({ source: "Structure", issue: c.label, detail: c.detail, fix: c.advice, items: [], weight: c.weight * (1 - c.value) });
    for (const g of (score.editorial && score.editorial.gaps) || []) out.push({ source: "Editor", issue: g.issue, detail: g.where, fix: g.fix, items: [], weight: 10 });
    return out.sort((a, b) => b.weight - a.weight);
  }

  function renderArticleView() {
    const a = P.article;
    const v = version();
    const prev = prevVersion();
    const score = v.score;
    const h1 = (v.body.match(/^#\s+(.+)$/m) || [])[1] || a.title;
    const delta = score && prev && prev.score ? score.overall - prev.score.overall : null;
    const needs = score ? score.needsInput.length : 0;

    root.innerHTML = `
      <div class="pr-bar">
        <button type="button" class="geo-btn is-small is-ghost" id="pr-back">&larr; All briefs</button>
        <div class="pr-bar-actions">
          <select id="pr-version" class="pr-select" aria-label="Version">${a.versions
            .map((x, i) => `<option value="${esc(x.id)}" ${x.id === P.versionId ? "selected" : ""}>v${i + 1} · ${KIND_LABEL[x.kind]}${x.score ? ` · ${x.score.overall}` : ""}</option>`)
            .join("")}</select>
          <button type="button" class="geo-btn is-small" id="pr-copy">Copy for CMS</button>
          <button type="button" class="geo-btn is-small" id="pr-copy-md">Copy Markdown</button>
          <button type="button" class="geo-btn is-small" id="pr-dl-md">Download .md</button>
          <button type="button" class="geo-btn is-small" id="pr-dl-html">Download .html</button>
          <button type="button" class="geo-btn is-small" id="pr-edit">${P.editing ? "Cancel edit" : "Edit text"}</button>
        </div>
      </div>
      ${P.jobError ? `<div class="pr-alert">${esc(P.jobError)}</div>` : ""}
      <div class="pr-work">
        <section class="pr-paper-wrap">
          <div class="pr-tabs" role="tablist">
            <button type="button" class="pr-tab${P.tab === "article" ? " is-active" : ""}" data-tab="article">Article</button>
            <button type="button" class="pr-tab${P.tab === "meta" ? " is-active" : ""}" data-tab="meta">Metadata and schema</button>
            <button type="button" class="pr-tab${P.tab === "input" ? " is-active" : ""}" data-tab="input">Needs your input${needs ? `<em>${needs}</em>` : ""}</button>
            <span class="pr-tab-spacer"></span>
            ${P.tab === "article" && !P.editing ? `<label class="pr-switch"><input type="checkbox" id="pr-hl" ${P.highlight ? "checked" : ""}/><span>Highlight problems</span></label>${prev ? `<label class="pr-switch"><input type="checkbox" id="pr-changes" ${P.showChanges ? "checked" : ""}/><span>Show changes</span></label>` : ""}` : ""}
          </div>
          <div class="pr-paper" id="pr-paper">${tabBody(v, h1)}</div>
          <div class="pr-meta-line">${num(score ? score.words : 0)} words · ~${Math.max(1, Math.round((score ? score.words : 0) / 230))} min read · ${esc(KIND_LABEL[v.kind])} ${esc(ago(v.createdAt))}${v.instruction ? ` · your note: “${esc(v.instruction)}”` : ""}</div>
        </section>
        <aside class="pr-score" id="pr-score">${score ? scorePanel(score, delta, prev) : `<div class="pr-empty"><b>No score for this version.</b><button type="button" class="geo-btn is-primary" id="pr-rescore">Score it now</button></div>`}${revisePanel(score)}${historyPanel()}</aside>
      </div>`;
    wireArticle(v);
    afterPaper(v, prev);
    requestAnimationFrame(() => requestAnimationFrame(() => root.querySelectorAll(".sc-gauge-fg").forEach((g) => g.setAttribute("stroke-dashoffset", g.dataset.target))));
  }

  function tabBody(v, h1) {
    if (P.editing) {
      return `<div class="pr-edit"><p class="pr-muted">Edit the markdown directly. The block at the top holds the title tag, meta description and slug. Saving creates a new version and scores it.</p>
        <textarea id="pr-edit-text" class="pr-textarea pr-edit-text" spellcheck="true">${esc(fullText(v))}</textarea>
        <div class="pr-row"><span class="pr-status"></span><button type="button" class="geo-btn is-primary" id="pr-edit-save">Save as a new version and score it</button></div></div>`;
    }
    if (P.tab === "meta") return metaTab(v, h1);
    if (P.tab === "input") return inputTab(v);
    return `<article class="pr-article" id="pr-article"></article>`;
  }

  function metaTab(v) {
    const m = v.meta;
    const len = (s, lo, hi) => `<span class="pr-len ${s.length >= lo && s.length <= hi ? "is-ok" : "is-off"}">${s.length} chars · target ${lo}-${hi}</span>`;
    const field = (label, value, extra, id) => `<div class="pr-field"><div class="pr-field-head"><b>${label}</b>${extra || ""}<button type="button" class="pr-copy-btn" data-copy="${id}">Copy</button></div><div class="pr-field-val" id="${id}">${esc(value) || '<em class="pr-muted">Not set</em>'}</div></div>`;
    return `<div class="pr-meta">
      ${field("Title tag", m.titleTag, len(m.titleTag || "", 50, 60), "pr-f-title")}
      ${field("Meta description", m.metaDescription, len(m.metaDescription || "", 140, 155), "pr-f-desc")}
      ${field("URL slug", m.slug, `<span class="pr-len ${m.slug && m.slug.length < 60 ? "is-ok" : "is-off"}">${(m.slug || "").length} chars · under 60</span>`, "pr-f-slug")}
      ${(m.altText || []).length ? field("Image alt text", m.altText.join("\n"), "", "pr-f-alt") : ""}
      <div class="pr-field"><div class="pr-field-head"><b>Structured data (JSON-LD)</b><button type="button" class="pr-copy-btn" data-copy="pr-f-jsonld">Copy</button></div>
        <pre class="pr-code" id="pr-f-jsonld">Loading…</pre></div></div>`;
  }

  function inputTab(v) {
    const items = v.score ? v.score.needsInput : [];
    if (!items.length) return `<div class="pr-empty is-good"><b>Nothing is waiting on you.</b><span>Every figure in this version has a source. Still check the facts before publishing.</span></div>`;
    return `<div class="pr-needs"><p class="pr-muted">The writer was not given a verified source for these, so it left a marker instead of inventing a number. Supply each one from a real source (or cut the claim), then use Edit text and save.</p>${items.map((i) => `<div class="pr-need"><span class="pr-need-dot"></span>${esc(i)}</div>`).join("")}</div>`;
  }

  // ----- score panel -----
  function scorePanel(score, delta, prev) {
    const band = bandOf(score.overall);
    const b = BAND[band];
    const gaps = collectGaps(score);
    const doing = [];
    for (const s of (score.editorial && score.editorial.strengths) || []) doing.push(s);
    for (const c of score.structure.strengths.filter((x) => x.key !== "search")) doing.push(`${c.label}: ${c.detail}`);
    const clean = score.rules.filter((r) => r.value >= 0.95).map((r) => r.label);
    if (clean.length) doing.push(`Clean on: ${clean.slice(0, 5).join(", ")}`);
    const part = (label, value, note) => `<div class="pr-part"><div class="pr-part-top"><b>${label}</b><span>${value === null ? "n/a" : value}</span></div>${value === null ? "" : bar(value / 100)}<div class="pr-part-note">${note}</div></div>`;

    return `<div class="dash-card pr-card pr-scorecard">
      <div class="pr-score-top">
        <div class="sc-gauge-wrap">${gauge(score.overall, band)}<div class="sc-band" style="--c:${b.color}">${b.label}</div>${delta !== null ? `<div class="pr-delta ${delta >= 0 ? "is-up" : "is-down"}">${delta >= 0 ? "+" : ""}${delta} since v${P.article.versions.indexOf(prev) + 1}</div>` : ""}</div>
        <div class="pr-parts">
          ${part("Structure and GEO", score.parts.structure, "Same method as the competitor pages")}
          ${part("Rules and SEO", score.parts.rules, "Banned words, headings, keywords, links")}
          ${part("Editor review", score.parts.editorial, score.editorial ? "Voice, brand fit, depth" : "The editor review didn't run")}
        </div>
      </div>
      <p class="sc-note">An estimate against our SEO and GEO rules and the pages ranking today. It doesn't predict rankings, and a person should still read the article before it is published.</p>
      <div class="sc-two pr-two">
        <div class="sc-box is-good"><h4>Doing well</h4>${doing.length ? doing.slice(0, 5).map((d) => `<div class="sc-pt">${checkIcon(1)}<span>${esc(d)}</span></div>`).join("") : `<p class="geo-muted">Nothing scores strongly yet.</p>`}</div>
        <div class="sc-box is-gap"><h4>To fix${gaps.length ? ` (${gaps.length})` : ""}</h4>${
          gaps.length
            ? gaps.slice(0, 8).map((g) => `<div class="sc-pt">${checkIcon(0)}<span><b>${esc(g.issue)}</b> <i class="pr-src">${g.source}</i>${g.detail ? ` ${esc(g.detail)}.` : ""}<em>${esc(g.fix)}</em></span></div>`).join("")
            : `<p class="geo-muted">No problems found.</p>`
        }</div>
      </div>
      ${compareBlock(score)}
      ${editorialBlock(score)}
      <details class="pr-details"><summary>Rule checks (${score.rules.length})</summary>${score.rules
        .map((r) => `<div class="sc-line"><span class="sc-line-ico">${checkIcon(r.value)}</span><div class="sc-line-main"><div class="sc-line-top"><b>${esc(r.label)}</b><span>${Math.round(r.value * 100)}%</span></div>${bar(r.value)}<div class="sc-line-detail">${esc(r.detail)}</div>${r.items.length ? `<ul class="pr-items">${r.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}</div></div>`)
        .join("")}</details>
      <details class="pr-details"><summary>Structure and GEO (${score.structure.components.length})</summary>${score.structure.components
        .filter((c) => c.key !== "search")
        .map((c) => `<div class="sc-line"><span class="sc-line-ico">${checkIcon(c.value)}</span><div class="sc-line-main"><div class="sc-line-top"><b>${esc(c.label)}</b><span>${c.points}/${c.weight}</span></div>${bar(c.value)}<div class="sc-line-detail">${esc(c.detail)}</div></div></div>`)
        .join("")}</details>
    </div>`;
  }

  function compareBlock(score) {
    const cmp = score.comparison;
    if (!cmp) return `<div class="pr-cmp-empty">No ranking articles could be read for this keyword, so there is no head-to-head comparison.</div>`;
    const rows = [cmp.you, ...cmp.competitors];
    const maxWords = Math.max(...rows.map((r) => r.words), 1);
    const tick = (b) => (b ? `<span class="pr-yes">✓</span>` : `<span class="pr-no">–</span>`);
    return `<div class="pr-cmp"><h4>Against the top-ranking articles</h4>
      <div class="pr-cmp-table">
        <div class="pr-cmp-row is-head"><span>Page</span><span>Words</span><span>Headings</span><span>Table</span><span>FAQ</span><span>Figures</span><span>Score</span></div>
        ${rows
          .map(
            (r, i) => `<div class="pr-cmp-row${i === 0 ? " is-you" : ""}"><span class="pr-cmp-name">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.label)}</a>` : esc(r.label)}</span>
              <span><i class="pr-wbar" style="--w:${Math.round((r.words / maxWords) * 100)}%"></i>${num(r.words)}</span><span>${r.outline}</span><span>${tick(r.tables)}</span><span>${tick(r.hasFaq)}</span><span>${r.figures}</span><span><b>${r.score}</b></span></div>`,
          )
          .join("")}
      </div>
      ${(score.editorial && score.editorial.vsCompetitors.length) ? `<ul class="pr-vs">${score.editorial.vsCompetitors.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}</div>`;
  }

  function editorialBlock(score) {
    if (!score.editorial) return "";
    return `<details class="pr-details" open><summary>Editor review</summary>${score.editorial.dimensions
      .map((d) => `<div class="sc-line"><span class="sc-line-ico">${checkIcon(d.score / 100)}</span><div class="sc-line-main"><div class="sc-line-top"><b>${esc(d.label)}</b><span>${d.score}</span></div>${bar(d.score / 100)}<div class="sc-line-detail">${esc(d.note)}</div></div></div>`)
      .join("")}</details>`;
  }

  function revisePanel(score) {
    const gaps = score ? collectGaps(score).length : 0;
    const needs = score ? score.needsInput.length : 0;
    return `<div class="dash-card pr-card pr-revise">
      <h3 class="pr-card-title">Revise</h3>
      <p class="pr-card-sub">${gaps ? `Claude fixes the ${gaps} problem${gaps === 1 ? "" : "s"} listed above, then scores the result again.` : "No problems were found. You can still ask for a specific change."}${needs ? ` ${needs} fact${needs === 1 ? "" : "s"} still need${needs === 1 ? "s" : ""} a sourced figure from you. Revising can't invent those; see \"Needs your input\".` : ""}</p>
      <label class="pr-label" for="pr-instruction">Anything specific? <span class="pr-opt">optional</span></label>
      <textarea id="pr-instruction" class="pr-textarea" rows="3" maxlength="${INSTRUCTION_MAX}" placeholder="One or two short, clear sentences. Example: make the intro shorter and add a worked example in section 3."></textarea>
      <div class="pr-row"><span class="pr-hint">Keep it short and very clear. Long or vague notes get vague results.</span><span class="pr-count" id="pr-count">0/${INSTRUCTION_MAX}</span></div>
      <button type="button" class="geo-btn is-primary pr-wide" id="pr-revise-btn">Revise the article</button>
    </div>`;
  }

  function historyPanel() {
    const vs = P.article.versions;
    if (vs.length < 2) return "";
    return `<div class="dash-card pr-card"><h3 class="pr-card-title">Versions</h3><div class="pr-versions">${[...vs]
      .map((x, i) => ({ x, n: i + 1 }))
      .reverse()
      .map(({ x, n }) => `<button type="button" class="pr-ver${x.id === P.versionId ? " is-active" : ""}" data-ver="${esc(x.id)}"><span class="pr-ver-n">v${n}</span><span class="pr-ver-main"><b>${KIND_LABEL[x.kind]}</b><i>${esc(ago(x.createdAt))}${x.instruction ? ` · “${esc(x.instruction.slice(0, 60))}${x.instruction.length > 60 ? "…" : ""}”` : ""}</i></span>${x.score ? miniRing(x.score.overall) : ""}</button>`)
      .join("")}</div></div>`;
  }

  // ----- article body -----
  function normalize(s) {
    return s.replace(/\s+/g, " ").trim().toLowerCase();
  }

  function renderArticleBody(v, prev) {
    const el = document.getElementById("pr-article");
    if (!el) return;
    const prevBlocks = new Set(prev ? prev.body.split(/\n\s*\n/).map(normalize) : []);
    const blocks = v.body.split(/\n\s*\n/).filter((b) => b.trim());
    el.innerHTML = blocks
      .map((b) => {
        const changed = P.showChanges && prev && !prevBlocks.has(normalize(b));
        return `<div class="pr-block${changed ? " is-changed" : ""}">${seoMarkdownToHtml(b)}</div>`;
      })
      .join("");
    if (P.highlight && v.score) markProblems(el, v.score.aiPhrases);
  }

  /** Wrap banned phrases and NEEDS DATA / VERIFY markers in <mark> without touching markup. */
  function markProblems(container, phrases) {
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = [...(phrases || []).filter((p) => !p.includes("…")).map((p) => `(?<![\\w-])${escRe(p)}(?![\\w-])`), "NEEDS DATA[^<\\n.|)]*", "VERIFY[^<\\n.|)]*"];
    const re = new RegExp(parts.join("|"), "gi");
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.nodeValue;
      re.lastIndex = 0;
      if (!re.test(text)) continue;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = re.exec(text))) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const mark = document.createElement("mark");
        mark.className = /^(NEEDS DATA|VERIFY)/.test(m[0]) ? "pr-need-mark" : "pr-ai-mark";
        mark.title = mark.className === "pr-need-mark" ? "Needs a sourced figure from you" : "AI-sounding phrase: rewrite it";
        mark.textContent = m[0];
        frag.appendChild(mark);
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  async function afterPaper(v, prev) {
    if (P.tab === "article" && !P.editing) renderArticleBody(v, prev);
    if (P.tab === "meta") {
      const el = document.getElementById("pr-f-jsonld");
      try {
        const ex = await api(`/api/producer/articles/${P.article.id}/export/${v.id}`);
        if (el) el.textContent = ex.jsonLd.map((n) => `<script type="application/ld+json">\n${JSON.stringify(n, null, 2)}\n</script>`).join("\n\n");
      } catch (err) {
        if (el) el.textContent = err.message;
      }
    }
  }

  // ----- wiring -----
  function flash(btn, text) {
    if (!btn) return;
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => (btn.textContent = old), 1500);
  }

  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function wireArticle(v) {
    const slug = v.meta.slug || "article";
    document.getElementById("pr-back").addEventListener("click", () => {
      P.view = "home";
      P.jobError = "";
      render();
    });
    document.getElementById("pr-version").addEventListener("change", (e) => {
      P.versionId = e.target.value;
      P.editing = false;
      render();
    });
    root.querySelectorAll(".pr-tab").forEach((t) =>
      t.addEventListener("click", () => {
        P.tab = t.dataset.tab;
        P.editing = false;
        render();
      }),
    );
    root.querySelectorAll("[data-ver]").forEach((b) => b.addEventListener("click", () => {
      P.versionId = b.dataset.ver;
      P.editing = false;
      render();
    }));
    const hl = document.getElementById("pr-hl");
    if (hl) hl.addEventListener("change", () => ((P.highlight = hl.checked), render()));
    const ch = document.getElementById("pr-changes");
    if (ch) ch.addEventListener("change", () => ((P.showChanges = ch.checked), render()));
    document.getElementById("pr-edit").addEventListener("click", () => {
      P.editing = !P.editing;
      P.tab = "article";
      render();
    });
    const save = document.getElementById("pr-edit-save");
    if (save) save.addEventListener("click", saveEdit);

    const exportData = () => api(`/api/producer/articles/${P.article.id}/export/${v.id}`);
    document.getElementById("pr-copy").addEventListener("click", async (e) => {
      try {
        const ex = await exportData();
        const html = `${ex.html}${ex.jsonLd.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("")}`;
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([ex.html], { type: "text/html" }), "text/plain": new Blob([ex.markdown], { type: "text/plain" }) })]);
        } else {
          await navigator.clipboard.writeText(html);
        }
        flash(e.target, "Copied");
      } catch (err) {
        flash(e.target, "Copy failed");
      }
    });
    document.getElementById("pr-copy-md").addEventListener("click", async (e) => {
      try {
        await navigator.clipboard.writeText(fullText(v));
        flash(e.target, "Copied");
      } catch {
        flash(e.target, "Copy failed");
      }
    });
    document.getElementById("pr-dl-md").addEventListener("click", () => download(`${slug}.md`, fullText(v), "text/markdown"));
    document.getElementById("pr-dl-html").addEventListener("click", async () => {
      const ex = await exportData();
      const page = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ex.meta.titleTag)}</title><meta name="description" content="${esc(ex.meta.metaDescription)}">${ex.jsonLd.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("")}</head><body>${ex.html}</body></html>`;
      download(`${slug}.html`, page, "text/html");
    });
    root.querySelectorAll("[data-copy]").forEach((b) =>
      b.addEventListener("click", async () => {
        const target = document.getElementById(b.dataset.copy);
        try {
          await navigator.clipboard.writeText(target.textContent);
          flash(b, "Copied");
        } catch {
          flash(b, "Failed");
        }
      }),
    );

    const rescore = document.getElementById("pr-rescore");
    if (rescore) rescore.addEventListener("click", startRescore);
    const ta = document.getElementById("pr-instruction");
    const count = document.getElementById("pr-count");
    ta.addEventListener("input", () => (count.textContent = `${ta.value.length}/${INSTRUCTION_MAX}`));
    document.getElementById("pr-revise-btn").addEventListener("click", startRevise);
  }

})();
