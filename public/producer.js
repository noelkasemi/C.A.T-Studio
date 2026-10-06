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
    tab: "read", // read | score | revise | meta | input
    briefInfo: null, // the open article's brief: facts found for it, and what had no public source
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
      P.tab = "read";
      P.briefInfo = null;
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
  const readMins = (w) => Math.max(1, Math.round((w || 0) / 230));

  function collectGaps(score) {
    const out = [];
    for (const r of score.rules) if (r.value < 0.8 && r.key !== "markers") out.push({ source: "Rules", issue: r.label, detail: r.detail, fix: r.advice, items: r.items, weight: r.weight * (1 - r.value) });
    for (const c of score.structure.gaps.filter((x) => x.key !== "search")) out.push({ source: "Structure", issue: c.label, detail: c.detail, fix: c.advice, items: [], weight: c.weight * (1 - c.value) });
    for (const g of ((score.editorial && score.editorial.gaps) || []).filter((x) => x.severity !== "minor")) out.push({ source: "Editor", issue: g.issue, detail: g.where, fix: g.fix, items: [], weight: 10 });
    return out.sort((a, b) => b.weight - a.weight);
  }
  const polishGaps = (score) => ((score.editorial && score.editorial.gaps) || []).filter((g) => g.severity === "minor");

  /** Each distinct request once (older stored scores list a repeated marker several times). */
  const uniqueNeeds = (score) => [...new Map(score.needsInput.map((s) => [s.toLowerCase(), s])).values()];

  const siteHost = () => (P.state.client.website || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase();
  function internalLinkCount(body) {
    const host = siteHost();
    return [...body.matchAll(/\]\(([^)\s]+)\)/g)].filter((m) => m[1].startsWith("/") || (host && m[1].replace(/^https?:\/\/(www\.)?/, "").toLowerCase().startsWith(host))).length;
  }

  function renderArticleView() {
    const a = P.article;
    const v = version();
    const prev = prevVersion();
    const score = v.score;
    const h1 = (v.body.match(/^#\s+(.+)$/m) || [])[1] || a.title;
    const gaps = score ? collectGaps(score) : [];
    const needs = score ? uniqueNeeds(score).length : 0;
    const words = score ? score.words : 0;
    const tab = (id, label, badge, tone) => `<button type="button" class="pr-tab${P.tab === id ? " is-active" : ""}" data-tab="${id}">${label}${badge ? `<em class="${tone || ""}">${badge}</em>` : ""}</button>`;

    root.innerHTML = `
      <section class="pr-ahead">
        <div class="pr-ahead-top">
          <button type="button" class="geo-btn is-small is-ghost" id="pr-back">&larr; All briefs</button>
          <div class="pr-ahead-actions">
            <select id="pr-version" class="pr-select" aria-label="Version">${a.versions
              .map((x, i) => `<option value="${esc(x.id)}" ${x.id === P.versionId ? "selected" : ""}>v${i + 1} · ${KIND_LABEL[x.kind]}${x.score ? ` · ${x.score.overall}` : ""}</option>`)
              .join("")}</select>
            <button type="button" class="geo-btn is-small" id="pr-copy">Copy for CMS</button>
            <button type="button" class="geo-btn is-small" id="pr-copy-md">Copy Markdown</button>
            <button type="button" class="geo-btn is-small" id="pr-dl-md">.md</button>
            <button type="button" class="geo-btn is-small" id="pr-dl-html">.html</button>
          </div>
        </div>
        <div class="pr-ahead-main">
          <div class="pr-ahead-title">
            <div class="pr-ahead-kw"><span class="pr-pill">${esc(a.primaryKeyword)}</span><span class="pr-dim">${esc(KIND_LABEL[v.kind])} ${esc(ago(v.createdAt))}</span></div>
            <h2>${esc(h1)}</h2>
            <div class="pr-facts"><span><b>${num(words)}</b> words</span><span><b>${readMins(words)}</b> min read</span><span><b>${internalLinkCount(v.body)}</b> internal links</span>${v.instruction ? `<span class="pr-note">Your note: “${esc(v.instruction)}”</span>` : ""}</div>
          </div>
          ${score ? scoreBadge(score, prev) : `<div class="pr-ahead-score"><button type="button" class="geo-btn is-primary" id="pr-rescore">Score this version</button></div>`}
        </div>
        <nav class="pr-tabs" role="tablist">
          ${tab("read", "Read")}
          ${tab("score", "Scorecard", gaps.length ? gaps.length : "", "is-warn")}
          ${tab("revise", "Revise")}
          ${tab("meta", "Metadata and schema")}
          ${tab("input", "Needs your input", needs ? needs : "", "is-warn")}
        </nav>
      </section>
      ${P.jobError ? `<div class="pr-alert">${esc(P.jobError)}</div>` : ""}
      <div class="pr-body" id="pr-body">${bodyFor(v, score, gaps, needs, h1)}</div>`;
    wireArticle(v);
    afterRender(v, prev);
    requestAnimationFrame(() => requestAnimationFrame(() => root.querySelectorAll(".sc-gauge-fg").forEach((g) => g.setAttribute("stroke-dashoffset", g.dataset.target))));
  }

  function scoreBadge(score, prev) {
    const band = bandOf(score.overall);
    const delta = prev && prev.score ? score.overall - prev.score.overall : null;
    const part = (label, value) => `<div class="pr-mini"><div class="pr-mini-top"><span>${label}</span><b>${value === null ? "n/a" : value}</b></div>${value === null ? "" : bar(value / 100)}</div>`;
    return `<div class="pr-ahead-score">
      <div class="sc-gauge-wrap">${gauge(score.overall, band)}<div class="sc-band" style="--c:${BAND[band].color}">${BAND[band].label}</div>${delta !== null ? `<div class="pr-delta ${delta >= 0 ? "is-up" : "is-down"}">${delta >= 0 ? "+" : ""}${delta} since v${P.article.versions.indexOf(prev) + 1}</div>` : ""}</div>
      <div class="pr-minis">${part("Structure and GEO", score.parts.structure)}${part("Rules and SEO", score.parts.rules)}${part("Editor review", score.parts.editorial)}${headerReport()}</div>
    </div>`;
  }

  /** One line under the sub-scores: what the last revision really fixed. */
  function headerReport() {
    const r = version().report;
    if (!r) return "";
    const fixed = r.problems.filter((p) => p.status === "resolved").length;
    return `<button type="button" class="pr-reportline" data-goto="score" title="Open the revision report">${r.problems.length ? `${fixed} of ${r.problems.length} flagged fixed` : "No flagged problems"}${r.regressed.length ? ` · ${r.regressed.length} worse` : ""} &rsaquo;</button>`;
  }

  /** The honest before/after of a revision: which flagged problems were fixed, which checks moved. */
  function reportCard(v) {
    const r = v.report;
    if (!r) return "";
    const idx = P.article.versions.indexOf(v);
    const chip = (label, [b, a]) => (b === null || a === null ? "" : `<div class="pr-rep-num"><span>${label}</span><b>${b} <i>&rarr;</i> ${a}</b><em class="${a > b ? "is-up" : a < b ? "is-down" : ""}">${a - b > 0 ? "+" : ""}${a - b}</em></div>`);
    const ICON = { resolved: checkIcon(1), partial: checkIcon(0.5), unresolved: checkIcon(0) };
    const WORD = { resolved: "Fixed", partial: "Partly", unresolved: "Not fixed" };
    const move = (m, up) => `<div class="pr-move ${up ? "is-up" : "is-down"}"><span>${up ? "&uarr;" : "&darr;"}</span><b>${esc(m.label)}</b><i>${m.source}</i><em>${m.before} &rarr; ${m.after}</em></div>`;
    return `<div class="pr-report">
      <div class="pr-report-head"><h3>What this revision changed</h3><span>v${idx} &rarr; v${idx + 1}</span></div>
      <p class="pr-report-sum">${esc(r.summary)}</p>
      <div class="pr-rep-nums">${chip("Overall", [r.overallBefore, r.overallAfter])}${chip("Structure", r.parts.structure)}${chip("Rules", r.parts.rules)}${chip("Editor", r.parts.editorial)}</div>
      <div class="pr-two-col pr-rep-cols">
        <div><h4>Problems flagged before</h4>${r.problems.length ? r.problems.map((p) => `<div class="pr-prob is-${p.status}"><span>${ICON[p.status]}</span><div><b>${esc(p.issue)}</b> <i class="pr-src">${p.source}</i><u>${WORD[p.status]}</u>${p.note ? `<em>${esc(p.note)}</em>` : ""}</div></div>`).join("") : '<p class="pr-muted">Nothing was flagged before this version.</p>'}</div>
        <div><h4>Checks that moved</h4>${r.improved.length || r.regressed.length ? r.regressed.map((m) => move(m, false)).join("") + r.improved.map((m) => move(m, true)).join("") : '<p class="pr-muted">No check moved by 5 points or more.</p>'}</div>
      </div>
    </div>`;
  }

  function bodyFor(v, score, gaps, needs, h1) {
    if (!score && P.tab !== "read" && P.tab !== "meta") return `<div class="pr-empty"><b>This version has no score yet.</b><button type="button" class="geo-btn is-primary" id="pr-rescore2">Score it now</button></div>`;
    if (P.tab === "score") return scoreTab(score, gaps, v);
    if (P.tab === "revise") return reviseTab(score, gaps, needs);
    if (P.tab === "meta") return metaTab(v);
    if (P.tab === "input") return inputTab(v, needs);
    return readTab(v, score, gaps, needs);
  }

  // ----- read -----
  function readTab(v, score, gaps, needs) {
    const prev = prevVersion();
    const top = gaps.slice(0, 3);
    return `<div class="pr-read">
      <div class="pr-read-main">
        <div class="pr-toolbar">
          ${!P.editing ? `<label class="pr-switch"><input type="checkbox" id="pr-hl" ${P.highlight ? "checked" : ""}/><span>Highlight problems</span></label>${prev ? `<label class="pr-switch"><input type="checkbox" id="pr-changes" ${P.showChanges ? "checked" : ""}/><span>Show what changed</span></label>` : ""}` : `<span class="pr-muted">Editing the markdown. The block at the top holds the title tag, meta description and slug.</span>`}
          <span class="pr-spacer"></span>
          <button type="button" class="geo-btn is-small" id="pr-edit">${P.editing ? "Cancel" : "Edit text"}</button>
        </div>
        <div class="pr-paper" id="pr-paper">${P.editing
          ? `<textarea id="pr-edit-text" class="pr-textarea pr-edit-text" spellcheck="true">${esc(fullText(v))}</textarea><div class="pr-row"><span class="pr-status">Saving creates a new version and scores it.</span><button type="button" class="geo-btn is-primary" id="pr-edit-save">Save as a new version</button></div>`
          : `<article class="pr-article" id="pr-article"></article>`}</div>
      </div>
      <aside class="pr-rail">
        <div class="pr-rail-card"><h4>Contents</h4><nav id="pr-toc" class="pr-toc"></nav></div>
        ${score ? `<div class="pr-rail-card"><h4>Fix first</h4>${top.length ? top.map((g) => `<div class="pr-fix"><b>${esc(g.issue.length > 90 ? g.issue.slice(0, 90) + "…" : g.issue)}</b></div>`).join("") : `<p class="pr-muted">Nothing the checks can fix.</p>`}
          <div class="pr-rail-actions"><button type="button" class="geo-btn is-small" data-goto="score">Full scorecard${gaps.length ? ` (${gaps.length})` : ""}</button><button type="button" class="geo-btn is-small is-primary" data-goto="revise">Revise</button></div></div>` : ""}
        ${needs ? `<div class="pr-rail-card is-warn"><h4>${needs} fact${needs === 1 ? "" : "s"} need${needs === 1 ? "s" : ""} you</h4><p class="pr-muted">Marked in amber in the text.</p><button type="button" class="geo-btn is-small" data-goto="input">See what is missing</button></div>` : ""}
      </aside>
    </div>`;
  }

  // ----- scorecard -----
  function scoreTab(score, gaps, v) {
    const doing = [];
    for (const s of (score.editorial && score.editorial.strengths) || []) doing.push(s);
    for (const c of score.structure.strengths.filter((x) => x.key !== "search")) doing.push(`${c.label}: ${c.detail}`);
    const clean = score.rules.filter((r) => r.value >= 0.95).map((r) => r.label);
    if (clean.length) doing.push(`Clean on: ${clean.slice(0, 6).join(", ")}`);
    const line = (icon, label, right, value, detail, items) =>
      `<div class="sc-line"><span class="sc-line-ico">${icon}</span><div class="sc-line-main"><div class="sc-line-top"><b>${esc(label)}</b><span>${right}</span></div>${bar(value)}<div class="sc-line-detail">${esc(detail)}</div>${items && items.length ? `<ul class="pr-items">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}</div></div>`;
    return `<div class="pr-score-page">
      ${reportCard(v)}
      <p class="sc-note">An estimate against our SEO and GEO rules and the pages ranking today. It doesn't predict rankings, and a person should still read the article before it is published. The editor part is a model's judgement and can move a few points between runs; the rule and structure checks are exact.</p>
      <div class="pr-two-col">
        <div class="sc-box is-good"><h4>Doing well</h4>${doing.length ? doing.slice(0, 7).map((d) => `<div class="sc-pt">${checkIcon(1)}<span>${esc(d)}</span></div>`).join("") : `<p class="geo-muted">Nothing scores strongly yet.</p>`}</div>
        <div class="sc-box is-gap"><h4>To fix${gaps.length ? ` (${gaps.length})` : ""}</h4>${
          gaps.length ? gaps.map((g) => `<div class="sc-pt">${checkIcon(0)}<span><b>${esc(g.issue)}</b> <i class="pr-src">${g.source}</i>${g.detail ? ` ${esc(g.detail)}.` : ""}<em>${esc(g.fix)}</em></span></div>`).join("") : `<p class="geo-muted">Nothing major left to fix.</p>`
        }${polishGaps(score).length ? `<h5 class="pr-polish-title">Polish, optional (${polishGaps(score).length})</h5>${polishGaps(score).map((g) => `<div class="sc-pt">${checkIcon(0.5)}<span><b>${esc(g.issue)}</b>${g.where ? ` ${esc(g.where)}.` : ""}<em>${esc(g.fix)}</em></span></div>`).join("")}` : ""}</div>
      </div>
      ${compareBlock(score)}
      ${score.editorial ? `<div class="pr-section"><h3>Editor review</h3><div class="pr-dims">${score.editorial.dimensions.map((d) => `<div class="pr-dim-card"><div class="pr-dim-top"><b>${esc(d.label)}</b>${miniRing(d.score)}</div><p>${esc(d.note)}</p></div>`).join("")}</div></div>` : ""}
      <div class="pr-two-col pr-checks">
        <div class="pr-section"><h3>Rule checks</h3>${score.rules.map((r) => line(checkIcon(r.value), r.label, `${Math.round(r.value * 100)}%`, r.value, r.detail, r.items)).join("")}</div>
        <div class="pr-section"><h3>Structure and GEO</h3>${score.structure.components.filter((c) => c.key !== "search").map((c) => line(checkIcon(c.value), c.label, `${c.points}/${c.weight}`, c.value, c.detail)).join("")}</div>
      </div>
    </div>`;
  }

  function compareBlock(score) {
    const cmp = score.comparison;
    if (!cmp) return `<div class="pr-section"><h3>Against the top-ranking articles</h3><p class="pr-muted">No ranking articles could be read for this keyword (it may have too little search data), so there is no head-to-head comparison.</p></div>`;
    const rows = [cmp.you, ...cmp.competitors];
    const maxWords = Math.max(...rows.map((r) => r.words), 1);
    const tick = (b) => (b ? `<span class="pr-yes">✓</span>` : `<span class="pr-no">–</span>`);
    return `<div class="pr-section"><h3>Against the top-ranking articles</h3>
      <div class="pr-cmp-table">
        <div class="pr-cmp-row is-head"><span>Page</span><span>Words</span><span>Headings</span><span>Table</span><span>FAQ</span><span>Figures</span><span>Score</span></div>
        ${rows
          .map(
            (r, i) => `<div class="pr-cmp-row${i === 0 ? " is-you" : ""}"><span class="pr-cmp-name">${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.label)}</a>` : esc(r.label)}</span>
              <span><i class="pr-wbar" style="--w:${Math.round((r.words / maxWords) * 100)}%"></i>${num(r.words)}</span><span>${r.outline}</span><span>${tick(r.tables)}</span><span>${tick(r.hasFaq)}</span><span>${r.figures}</span><span><b>${r.score}</b></span></div>`,
          )
          .join("")}
      </div>
      ${score.editorial && score.editorial.vsCompetitors.length ? `<ul class="pr-vs">${score.editorial.vsCompetitors.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}</div>`;
  }

  // ----- revise -----
  function reviseTab(score, gaps, needs) {
    const vs = P.article.versions;
    return `<div class="pr-revise-grid">
      <div class="dash-card pr-card pr-revise">
        <h3 class="pr-card-title">Revise this article</h3>
        <p class="pr-card-sub">${gaps.length ? `Claude fixes the ${gaps.length} problem${gaps.length === 1 ? "" : "s"} listed on the right, then scores the result again.` : "No problems were found. You can still ask for a specific change."}${needs ? ` ${needs} fact${needs === 1 ? "" : "s"} still need${needs === 1 ? "s" : ""} a sourced figure: use "Needs your input" to search for ${needs === 1 ? "it" : "them"}.` : ""}</p>
        <label class="pr-label" for="pr-instruction">Anything specific? <span class="pr-opt">optional</span></label>
        <textarea id="pr-instruction" class="pr-textarea" rows="4" maxlength="${INSTRUCTION_MAX}" placeholder="One or two short, clear sentences. Example: make the intro shorter and add a worked example in section 3."></textarea>
        <div class="pr-row"><span class="pr-hint">Keep it short and very clear. Long or vague notes get vague results.</span><span class="pr-count" id="pr-count">0/${INSTRUCTION_MAX}</span></div>
        <button type="button" class="geo-btn is-primary pr-wide" id="pr-revise-btn">Revise the article</button>
      </div>
      <div class="dash-card pr-card"><h3 class="pr-card-title">What will be fixed</h3>
        ${gaps.length ? gaps.slice(0, 12).map((g) => `<div class="pr-fixrow"><span>${checkIcon(0)}</span><div><b>${esc(g.issue)}</b> <i class="pr-src">${g.source}</i><em>${esc(g.fix)}</em></div></div>`).join("") : `<p class="pr-muted">Nothing the checks can fix automatically.</p>`}
      </div>
      ${vs.length > 1 ? `<div class="dash-card pr-card pr-span"><h3 class="pr-card-title">Versions</h3><div class="pr-versions">${[...vs]
        .map((x, i) => ({ x, n: i + 1 }))
        .reverse()
        .map(({ x, n }) => `<button type="button" class="pr-ver${x.id === P.versionId ? " is-active" : ""}" data-ver="${esc(x.id)}"><span class="pr-ver-n">v${n}</span><span class="pr-ver-main"><b>${KIND_LABEL[x.kind]}</b><i>${esc(ago(x.createdAt))}${x.instruction ? ` · “${esc(x.instruction.slice(0, 80))}${x.instruction.length > 80 ? "…" : ""}”` : ""}</i></span>${x.score ? miniRing(x.score.overall) : ""}</button>`)
        .join("")}</div></div>` : ""}
    </div>`;
  }

  // ----- metadata -----
  function metaTab(v) {
    const m = v.meta;
    const len = (s, lo, hi) => `<span class="pr-len ${s.length >= lo && s.length <= hi ? "is-ok" : "is-off"}">${s.length} chars · target ${lo}-${hi}</span>`;
    const field = (label, value, extra, id) => `<div class="pr-field"><div class="pr-field-head"><b>${label}</b>${extra || ""}<button type="button" class="pr-copy-btn" data-copy="${id}">Copy</button></div><div class="pr-field-val" id="${id}">${esc(value) || '<em class="pr-muted">Not set</em>'}</div></div>`;
    return `<div class="pr-meta">
      ${field("Title tag", m.titleTag, len(m.titleTag || "", 50, 60), "pr-f-title")}
      ${field("Meta description", m.metaDescription, len(m.metaDescription || "", 140, 155), "pr-f-desc")}
      ${field("URL slug", m.slug, `<span class="pr-len ${m.slug && m.slug.length < 60 ? "is-ok" : "is-off"}">${(m.slug || "").length} chars · under 60</span>`, "pr-f-slug")}
      ${(m.altText || []).length ? field("Image alt text", m.altText.join("\n"), "", "pr-f-alt") : ""}
      <div class="pr-field pr-span"><div class="pr-field-head"><b>Structured data (JSON-LD)</b><button type="button" class="pr-copy-btn" data-copy="pr-f-jsonld">Copy</button></div>
        <pre class="pr-code" id="pr-f-jsonld">Loading…</pre></div></div>`;
  }

  // ----- needs your input -----
  function inputTab(v, needs) {
    const items = v.score ? uniqueNeeds(v.score) : [];
    const info = P.briefInfo;
    const facts = (info && info.gapFacts) || [];
    // One line per request (briefs saved before the server merged sub-points can list a request several times).
    const unavailable = [...new Map(((info && info.unavailable) || []).map((u) => [u.need.split(" | ")[0].trim().toLowerCase(), { ...u, need: u.need.split(" | ")[0].trim() }])).values()];
    const factHtml = facts.length
      ? `<div class="pr-section"><h3>Verified on their source page</h3>${facts.map((f) => `<div class="pr-factcard"><div class="pr-factcard-need">${esc(f.need)}</div><div class="pr-factcard-fig">${esc(f.figure)} <i class="pr-scope">${esc(f.scope)}</i></div><div class="pr-factcard-src"><a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc([f.source, f.publisher, f.year].filter(Boolean).join(" · ") || f.url)}</a></div></div>`).join("")}</div>`
      : "";
    const missHtml = unavailable.length
      ? `<div class="pr-section"><h3>Searched, no reliable public source</h3><p class="pr-muted">The writer writes around these with a formula, a labelled illustration or a qualitative statement, and never states a number it can't source.</p>${unavailable.map((u) => `<div class="pr-need is-soft"><span class="pr-need-dot"></span>${esc(u.need)}</div>`).join("")}</div>`
      : "";
    return `<div class="pr-input">
      ${
        items.length
          ? `<div class="pr-section"><h3>Still marked in this version (${items.length})</h3><p class="pr-muted">The article never invents a number. Each marker below is either a public figure that wasn't in the research, or something only you can supply (like a byline link).</p>${items.map((i) => `<div class="pr-need"><span class="pr-need-dot"></span>${esc(i)}</div>`).join("")}
            <div class="pr-row pr-find"><span class="pr-hint">Searches the web for the public figures, keeps only numbers it can confirm on the source page, then rewrites those spots. Takes a few minutes.</span><button type="button" class="geo-btn is-primary" id="pr-find-facts">Find these facts and rewrite</button></div></div>`
          : `<div class="pr-empty is-good"><b>Nothing is waiting on you.</b><span>Every figure in this version has a source. Still check the facts before publishing.</span></div>`
      }
      ${factHtml}${missHtml}
    </div>`;
  }

  // ----- article body -----
  const normalize = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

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
    buildToc(el);
  }

  function buildToc(el) {
    const toc = document.getElementById("pr-toc");
    if (!toc) return;
    const heads = [...el.querySelectorAll("h4, h5")];
    heads.forEach((h, i) => (h.id = `pr-sec-${i}`));
    toc.innerHTML = heads.length
      ? heads.map((h) => `<a href="#${h.id}" class="${h.tagName === "H5" ? "is-sub" : ""}">${esc(h.textContent)}</a>`).join("")
      : `<p class="pr-muted">No sections yet.</p>`;
    toc.querySelectorAll("a").forEach((a) =>
      a.addEventListener("click", (e) => {
        e.preventDefault();
        document.getElementById(a.getAttribute("href").slice(1)).scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    );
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

  async function afterRender(v, prev) {
    if (P.tab === "read" && !P.editing) renderArticleBody(v, prev);
    if (P.tab === "meta") {
      const el = document.getElementById("pr-f-jsonld");
      try {
        const ex = await api(`/api/producer/articles/${P.article.id}/export/${v.id}`);
        if (el) el.textContent = ex.jsonLd.map((n) => `<script type="application/ld+json">\n${JSON.stringify(n, null, 2)}\n</script>`).join("\n\n");
      } catch (err) {
        if (el) el.textContent = err.message;
      }
    }
    if (P.tab === "input" && (!P.briefInfo || P.briefInfo.id !== P.article.briefId)) {
      try {
        const { brief } = await api(`/api/producer/briefs/${P.article.briefId}`);
        P.briefInfo = brief;
        if (P.tab === "input") renderArticleView();
      } catch {
        /* the facts list is optional */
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

  async function startFindFacts() {
    const btn = document.getElementById("pr-find-facts");
    if (btn) btn.disabled = true;
    try {
      const { job } = await post(`/api/producer/articles/${P.article.id}/find-facts`, { versionId: P.versionId });
      P.briefInfo = null;
      startPolling(job, P.article.title);
    } catch (err) {
      P.jobError = err.message;
      if (btn) btn.disabled = false;
      render();
    }
  }

  function wireArticle(v) {
    const slug = v.meta.slug || "article";
    const on = (id, fn, ev) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener(ev || "click", fn);
    };
    on("pr-back", () => {
      P.view = "home";
      P.jobError = "";
      render();
    });
    on("pr-version", (e) => {
      P.versionId = e.target.value;
      P.editing = false;
      render();
    }, "change");
    root.querySelectorAll(".pr-tab").forEach((t) =>
      t.addEventListener("click", () => {
        P.tab = t.dataset.tab;
        P.editing = false;
        render();
        document.getElementById("pr-body").scrollIntoView({ block: "start" });
      }),
    );
    root.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => ((P.tab = b.dataset.goto), render())));
    root.querySelectorAll("[data-ver]").forEach((b) =>
      b.addEventListener("click", () => {
        P.versionId = b.dataset.ver;
        P.editing = false;
        P.tab = "read";
        render();
      }),
    );
    on("pr-hl", (e) => ((P.highlight = e.target.checked), render()), "change");
    on("pr-changes", (e) => ((P.showChanges = e.target.checked), render()), "change");
    on("pr-edit", () => ((P.editing = !P.editing), render()));
    on("pr-edit-save", saveEdit);
    on("pr-rescore", startRescore);
    on("pr-rescore2", startRescore);
    on("pr-find-facts", startFindFacts);
    on("pr-revise-btn", startRevise);

    const exportData = () => api(`/api/producer/articles/${P.article.id}/export/${v.id}`);
    on("pr-copy", async (e) => {
      try {
        const ex = await exportData();
        const html = `${ex.html}${ex.jsonLd.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("")}`;
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([ex.html], { type: "text/html" }), "text/plain": new Blob([ex.markdown], { type: "text/plain" }) })]);
        } else {
          await navigator.clipboard.writeText(html);
        }
        flash(e.target, "Copied");
      } catch {
        flash(e.target, "Copy failed");
      }
    });
    on("pr-copy-md", async (e) => {
      try {
        await navigator.clipboard.writeText(fullText(v));
        flash(e.target, "Copied");
      } catch {
        flash(e.target, "Copy failed");
      }
    });
    on("pr-dl-md", () => download(`${slug}.md`, fullText(v), "text/markdown"));
    on("pr-dl-html", async () => {
      const ex = await exportData();
      const page = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(ex.meta.titleTag)}</title><meta name="description" content="${esc(ex.meta.metaDescription)}">${ex.jsonLd.map((n) => `<script type="application/ld+json">${JSON.stringify(n)}</script>`).join("")}</head><body>${ex.html}</body></html>`;
      download(`${slug}.html`, page, "text/html");
    });
    root.querySelectorAll("[data-copy]").forEach((b) =>
      b.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(document.getElementById(b.dataset.copy).textContent);
          flash(b, "Copied");
        } catch {
          flash(b, "Failed");
        }
      }),
    );
    const ta = document.getElementById("pr-instruction");
    const count = document.getElementById("pr-count");
    if (ta) ta.addEventListener("input", () => (count.textContent = `${ta.value.length}/${INSTRUCTION_MAX}`));
  }
})();
