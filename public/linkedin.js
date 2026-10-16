// --- LinkedIn tracker view: shell, Profile tab, Page tab (charts live in linkedin-charts.js, importing in linkedin-import.js) ---
(function () {
  const root = document.getElementById("linkedin-root");
  const { combo, line, hbars, sparkline, esc, fmt, day } = window.lkCharts;

  const PURPOSE = "Import LinkedIn exports and track profile and company-page performance over time.";
  const RANGES = [["7d", "7 days"], ["28d", "28 days"], ["90d", "90 days"], ["all", "All time"]];
  const state = {
    range: "28d", tab: "profile", personId: null, summary: null,
    topPostsBy: "engagements", demoCat: null,
    batchSort: { key: "weekStart", dir: -1 }, expanded: new Set(),
    pageMetric: "impressions", pageSort: { key: "impressions", dir: -1 }, pageFilter: "",
  };
  let seq = 0;
  let built = false;

  const pct = (x, d = 1) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(d)}%`);
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u)) ? u : "#");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const initials = (n) => String(n).split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const dayShort = (iso) => (iso ? day(iso) : "—");

  function postTitle(url) {
    try {
      const m = decodeURIComponent(url).match(/posts\/[^_]+_(.+?)-(?:share|activity|ugcPost)-\d+/i);
      if (m) return cap(m[1].replace(/-/g, " "));
    } catch {}
    return "LinkedIn post";
  }

  async function getJson(url) {
    try {
      const r = await fetch(url);
      return await r.json();
    } catch (e) {
      return { ok: false, error: e.message || "Network error" };
    }
  }

  // ---------- shell ----------
  function build() {
    built = true;
    root.innerHTML = `
      <header class="dash-header lk-header">
        <div class="lk-title-wrap">
          <span id="lk-avatar" class="lk-avatar"></span>
          <div>
            <div class="dash-eyebrow">LinkedIn · Social</div>
            <h1 class="dash-title">LinkedIn</h1>
            <p id="lk-subtitle" class="dash-subtitle">${PURPOSE}</p>
          </div>
        </div>
        <div class="lk-header-actions">
          <div class="lk-pills" id="lk-range" role="tablist" aria-label="Date range">${RANGES.map(([k, l]) => `<button type="button" class="lk-pill ${k === state.range ? "is-active" : ""}" data-range="${k}">${l}</button>`).join("")}</div>
          <button type="button" class="lk-import-btn" id="lk-import-btn"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>Import files</button>
        </div>
      </header>
      <div class="lk-subbar">
        <div class="lk-tabs" role="tablist" aria-label="LinkedIn sections">
          <button type="button" role="tab" class="lk-tab is-active" data-tab="profile" aria-selected="true">Profile</button>
          <button type="button" role="tab" class="lk-tab" data-tab="page" aria-selected="false">Page</button>
        </div>
        <span id="lk-lastimport" class="lk-chip"></span>
      </div>
      <div id="lk-content"></div>`;

    root.querySelector("#lk-range").addEventListener("click", (e) => {
      const b = e.target.closest("[data-range]");
      if (!b || b.dataset.range === state.range) return;
      state.range = b.dataset.range;
      root.querySelectorAll("#lk-range .lk-pill").forEach((x) => x.classList.toggle("is-active", x === b));
      load();
    });
    const tabs = root.querySelector(".lk-tabs");
    tabs.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (b) setTab(b.dataset.tab);
    });
    tabs.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      setTab(state.tab === "profile" ? "page" : "profile");
      tabs.querySelector(".lk-tab.is-active").focus();
    });
    root.querySelector("#lk-import-btn").addEventListener("click", openImport);
  }

  function setTab(tab) {
    state.tab = tab;
    root.querySelectorAll(".lk-tab").forEach((t) => {
      const on = t.dataset.tab === tab;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", String(on));
    });
    renderContent();
  }

  function openImport() {
    if (window.lkOpenImport) window.lkOpenImport({ summary: state.summary, refresh: load });
  }

  // ---------- loading ----------
  async function load() {
    const token = ++seq;
    // Drop the previous client's summary right away so the Import drawer can never target a stale client while this loads.
    state.summary = null;
    root.querySelector("#lk-import-btn").disabled = true;
    const content = root.querySelector("#lk-content");
    content.innerHTML = `<div class="lk-loading"><img src="/loading-cat.gif" class="loader-gif loader-gif-medium" alt="Loading" /></div>`;
    const s = await getJson(`/api/linkedin/summary?range=${state.range}`);
    if (token !== seq) return; // range or client changed meanwhile
    if (!s.ok) {
      content.innerHTML = `<div class="dash-card lk-state-card"><h2 class="dash-empty-title">Couldn't load LinkedIn data</h2><p class="dash-empty-body">${esc(s.error || "Something went wrong.")}</p></div>`;
      return;
    }
    state.summary = s;
    root.querySelector("#lk-import-btn").disabled = false;
    if (!state.personId || !s.people.some((p) => p.id === state.personId)) state.personId = s.people[0]?.id ?? null;
    renderHeader();
    renderContent();
  }

  function renderHeader() {
    const s = state.summary;
    const av = root.querySelector("#lk-avatar");
    const url = window.clientAvatarUrl && window.clientAvatarUrl(s.website);
    av.innerHTML = url ? `<img src="${esc(url)}" alt="" />` : esc(initials(s.clientName));
    root.querySelector("#lk-subtitle").textContent = `${s.clientName} · ${PURPOSE}`;
    const last = s.imports[0];
    const chip = root.querySelector("#lk-lastimport");
    chip.textContent = last ? `Last import ${new Date(last.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${last.fileName.length > 34 ? last.fileName.slice(0, 32) + "…" : last.fileName}` : "No imports yet";
  }

  function renderContent() {
    const s = state.summary;
    if (!s) return;
    const content = root.querySelector("#lk-content");
    if (state.tab === "page") renderPage(content, s.page);
    else renderProfile(content, s);
  }

  // ---------- shared bits ----------
  function delta(k, rate) {
    if (!k || k.value === null || k.value === undefined || k.prior === null || k.prior === undefined) return "";
    const d = k.value - k.prior;
    let text;
    if (rate) text = `${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)} pts`;
    else if (k.prior === 0) text = d === 0 ? "no change" : "new";
    else text = `${d >= 0 ? "+" : ""}${((d / k.prior) * 100).toFixed(0)}%`;
    const cls = d === 0 ? "is-flat" : d > 0 ? "is-up" : "is-down";
    return `<span class="lk-delta ${cls}">${d > 0 ? "▲" : d < 0 ? "▼" : "•"} ${text}</span>`;
  }

  function kpiCard({ label, k, fmtFn = fmt, rate = false, spark = "", missing = "" }) {
    const empty = k.value === null || k.value === undefined;
    return `<div class="dash-card lk-kpi">
      <div class="lk-kpi-top"><span class="dash-kpi-label">${esc(label)}</span>${spark}</div>
      <div class="lk-kpi-value">${empty ? "—" : esc(fmtFn(k.value))}</div>
      ${empty ? `<div class="lk-kpi-note">${esc(missing)}</div>` : `<div class="lk-kpi-foot">${delta(k, rate)}${delta(k, rate) ? `<span class="lk-kpi-vs">vs prior period</span>` : ""}</div>`}
    </div>`;
  }

  function emptyState(title, body, cta = true) {
    return `<div class="dash-card lk-state-card"><div class="lk-empty-icon"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg></div><h2 class="dash-empty-title">${esc(title)}</h2><p class="dash-empty-body">${esc(body)}</p>${cta ? `<button type="button" class="lk-import-btn" data-act="import">Import files</button>` : ""}</div>`;
  }

  function wireImportButtons(scope) {
    scope.querySelectorAll('[data-act="import"]').forEach((b) => b.addEventListener("click", openImport));
  }

  function sortRows(rows, sort, get) {
    return rows.slice().sort((a, b) => {
      const av = get(a, sort.key), bv = get(b, sort.key);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (av > bv ? 1 : -1) * sort.dir;
    });
  }

  function thead(cols, sort) {
    return `<div class="lk-thead">${cols.map((c) => `<button type="button" class="lk-th ${c.left ? "" : "is-num"} ${sort.key === c.key ? "is-sorted" : ""}" data-sort="${c.key}">${c.label}<span>${sort.key === c.key ? (sort.dir < 0 ? "↓" : "↑") : "↕"}</span></button>`).join("")}</div>`;
  }

  // ---------- Profile tab ----------
  function renderProfile(content, s) {
    if (s.people.length === 0) {
      content.innerHTML = emptyState("No people yet", "Add the people whose LinkedIn profiles you track (Import files → People), or import a file and pick who it belongs to.");
      wireImportButtons(content);
      return;
    }
    const chips = s.people
      .map((p) => `<button type="button" class="lk-person ${p.id === state.personId ? "is-active" : ""}" data-person="${esc(p.id)}"><span class="lk-person-av">${esc(initials(p.name))}</span>${esc(p.name)}</button>`)
      .join("");
    const ps = s.profile[state.personId];
    content.innerHTML = `<div class="lk-persons" role="tablist" aria-label="People">${chips}</div><div id="lk-person-body"></div>`;
    content.querySelector(".lk-persons").addEventListener("click", (e) => {
      const b = e.target.closest("[data-person]");
      if (!b || b.dataset.person === state.personId) return;
      state.personId = b.dataset.person;
      state.demoCat = null;
      renderProfile(content, s);
    });
    renderPerson(content.querySelector("#lk-person-body"), ps);
  }

  function renderPerson(el, ps) {
    if (!ps.hasData) {
      el.innerHTML = emptyState(`No data for ${ps.name} yet`, "Drop this person's LinkedIn profile analytics export, their Waalaxy invitations CSV, or the weekly connections sheet into Import files.");
      wireImportButtons(el);
      return;
    }
    const k = ps.kpis;
    const sparkF = sparkline(ps.followerSeries.map((x) => x.total));
    const sparkI = sparkline(ps.reachSeries.map((x) => x.impressions));
    el.innerHTML = `
      <div class="lk-kpis">
        ${kpiCard({ label: "Followers", k: k.followers, spark: sparkF, missing: "Import profile analytics" })}
        ${kpiCard({ label: "New followers", k: k.newFollowers, missing: "Import profile analytics" })}
        ${kpiCard({ label: "Impressions", k: k.impressions, spark: sparkI, missing: "Import profile analytics" })}
        ${kpiCard({ label: "Engagements", k: k.engagements, missing: "Import profile analytics" })}
        ${kpiCard({ label: "Members reached", k: k.membersReached, missing: "Import profile analytics" })}
        ${kpiCard({ label: "Invitations sent", k: k.sent, missing: "Import Waalaxy CSV or weekly sheet" })}
        ${kpiCard({ label: "Accepted", k: k.accepted, missing: "Import Waalaxy CSV or weekly sheet" })}
        ${kpiCard({ label: "Acceptance rate", k: k.acceptanceRate, fmtFn: (v) => pct(v), rate: true, missing: "Needs invitations sent" })}
      </div>
      <div class="lk-row">
        <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Audience growth</h2><div class="lk-legend"><span><i style="background:var(--dash-accent)"></i>New followers / day</span><span><i style="background:var(--dash-positive)"></i>Total followers</span></div></div><div id="lk-growth"></div></section>
        <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Reach &amp; engagement</h2><div class="lk-legend"><span><i style="background:var(--dash-accent)"></i>Impressions</span><span><i style="background:var(--dash-good)"></i>Engagements</span></div></div><div id="lk-reach"></div></section>
      </div>
      <section class="dash-card lk-card">
        <div class="lk-card-head"><h2 class="dash-card-title">Outreach</h2><div class="lk-legend"><span><i style="background:var(--dash-accent);opacity:.4"></i>Invitations sent</span><span><i style="background:var(--dash-accent)"></i>Accepted</span>${ps.outreach.mode === "weekly" ? `<span><i style="background:var(--dash-positive)"></i>Acceptance rate</span>` : ""}</div></div>
        <div id="lk-outreach-chart"></div>
        <div id="lk-outreach-detail"></div>
      </section>
      <div class="lk-row lk-row-even">
        <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Top posts</h2><div class="lk-seg" id="lk-postseg"><button type="button" data-by="engagements" class="${state.topPostsBy === "engagements" ? "is-active" : ""}">Engagements</button><button type="button" data-by="impressions" class="${state.topPostsBy === "impressions" ? "is-active" : ""}">Impressions</button></div></div><div id="lk-posts"></div></section>
        <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Audience</h2></div><div id="lk-demo"></div></section>
      </div>`;

    combo(el.querySelector("#lk-growth"), {
      label: "Follower growth",
      data: ps.followerSeries.map((x) => ({ date: x.date, added: x.added, total: x.total })),
      bars: [{ key: "added", label: "New followers", color: "var(--dash-accent)" }],
      line: { key: "total", label: "Total followers", color: "var(--dash-positive)", zero: false },
      empty: "Import this person's profile analytics export to see follower growth.",
    });
    combo(el.querySelector("#lk-reach"), {
      label: "Impressions and engagements",
      data: ps.reachSeries,
      bars: [{ key: "impressions", label: "Impressions", color: "var(--dash-accent)" }],
      line: { key: "engagements", label: "Engagements", color: "var(--dash-good)" },
      empty: "Import this person's profile analytics export to see reach and engagement.",
    });
    renderOutreach(el, ps);

    const seg = el.querySelector("#lk-postseg");
    const postsEl = el.querySelector("#lk-posts");
    const drawPosts = () => renderTopPosts(postsEl, ps);
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("[data-by]");
      if (!b) return;
      state.topPostsBy = b.dataset.by;
      seg.querySelectorAll("button").forEach((x) => x.classList.toggle("is-active", x === b));
      drawPosts();
    });
    drawPosts();
    renderDemo(el.querySelector("#lk-demo"), ps);
  }

  function renderOutreach(el, ps) {
    const o = ps.outreach;
    const chart = el.querySelector("#lk-outreach-chart");
    const detail = el.querySelector("#lk-outreach-detail");
    if (o.mode === "none") {
      chart.innerHTML = `<p class="lk-empty-inline">No outreach in this range. Drop this person's Waalaxy invitations CSV (Date, Accepted, Sent) or the weekly connections sheet.</p>`;
      return;
    }
    if (o.mode === "weekly") {
      const data = o.batches.slice().reverse().map((b) => ({ date: b.weekStart, sent: b.sent, accepted: b.accepted, rate: b.rate }));
      combo(chart, { label: "Weekly outreach", data, overlay: true, bars: [{ key: "sent", label: "Sent", color: "var(--dash-accent)" }, { key: "accepted", label: "Accepted", color: "var(--dash-accent)" }], line: { key: "rate", label: "Acceptance rate", color: "var(--dash-positive)", format: (v) => `${(v * 100).toFixed(1)}%` } });
    } else {
      combo(chart, { label: "Daily outreach", data: o.daily, overlay: true, bars: [{ key: "sent", label: "Sent", color: "var(--dash-accent)" }, { key: "accepted", label: "Accepted", color: "var(--dash-accent)" }] });
    }
    if (o.batches.length === 0) {
      detail.innerHTML = "";
      return;
    }
    detail.innerHTML = `<div class="lk-outreach-grid"><div><h3 class="lk-sub">Weekly batches</h3><div id="lk-batches"></div></div><div><h3 class="lk-sub">Who accepts <small>(top titles)</small></h3><div id="lk-titles"></div></div></div>`;
    hbars(detail.querySelector("#lk-titles"), o.topTitles.map((t) => ({ label: t.title, value: t.count, display: String(t.count) })), { empty: "Accepter titles appear once weekly-sheet batches are imported.", color: "var(--dash-good)" });
    const draw = () => drawBatches(detail.querySelector("#lk-batches"), o.batches);
    draw();
  }

  function drawBatches(el, batches) {
    const cols = [{ key: "weekStart", label: "Week of", left: true }, { key: "sent", label: "Sent" }, { key: "accepted", label: "Accepted" }, { key: "rate", label: "Rate" }];
    const rows = sortRows(batches, state.batchSort, (r, k) => r[k]);
    const maxRate = Math.max(...batches.map((b) => b.rate || 0), 0.0001);
    el.innerHTML = `<div class="lk-table lk-table-batches">${thead(cols, state.batchSort)}<div class="lk-tbody">${rows
      .map((r) => {
        const open = state.expanded.has(r.weekStart);
        const who = open ? `<div class="lk-accepters">${r.accepters.length ? r.accepters.map((a) => `<div class="lk-accepter"><a href="${esc(safeUrl(a.url.startsWith("http") ? a.url : "https://" + a.url))}" target="_blank" rel="noopener">${esc(a.name)}</a><span>${esc(a.title)}</span></div>`).join("") : `<p class="lk-empty-inline">No accepters listed for this week.</p>`}</div>` : "";
        return `<div class="lk-row-wrap"><button type="button" class="lk-trow ${open ? "is-open" : ""}" data-week="${esc(r.weekStart)}" aria-expanded="${open}"><span class="lk-caret">▸</span><span class="lk-cell-main">${day(r.weekStart)}</span><span class="lk-num">${fmt(r.sent)}</span><span class="lk-num">${fmt(r.accepted)}</span><span class="lk-num lk-rate">${pct(r.rate)}<i style="width:${(((r.rate || 0) / maxRate) * 100).toFixed(0)}%"></i></span></button>${who}</div>`;
      })
      .join("")}</div></div>`;
    el.querySelectorAll(".lk-th").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.sort;
        if (state.batchSort.key === k) state.batchSort.dir *= -1;
        else state.batchSort = { key: k, dir: -1 };
        drawBatches(el, batches);
      }),
    );
    el.querySelectorAll(".lk-trow").forEach((b) =>
      b.addEventListener("click", () => {
        const w = b.dataset.week;
        if (state.expanded.has(w)) state.expanded.delete(w);
        else state.expanded.add(w);
        drawBatches(el, batches);
      }),
    );
  }

  function renderTopPosts(el, ps) {
    const list = state.topPostsBy === "engagements" ? ps.topPosts.byEngagements : ps.topPosts.byImpressions;
    if (!list.length) {
      el.innerHTML = `<p class="lk-empty-inline">Top posts come from the profile analytics export.</p>`;
      return;
    }
    const key = state.topPostsBy;
    const max = Math.max(...list.map((p) => p[key] || 0), 1);
    el.innerHTML = `<ol class="lk-posts">${list
      .map((p, i) => `<li><a class="lk-post" href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener"><span class="lk-rank">${i + 1}</span><span class="lk-post-main"><span class="lk-post-title">${esc(postTitle(p.url))}</span><span class="lk-post-sub">${p.publishedAt ? dayShort(p.publishedAt) : ""}</span><span class="lk-mini"><i style="width:${(((p[key] || 0) / max) * 100).toFixed(0)}%"></i></span></span><span class="lk-post-val">${fmt(p[key])}</span></a></li>`)
      .join("")}</ol>`;
  }

  function renderDemo(el, ps) {
    const d = ps.demographics;
    if (!d) {
      el.innerHTML = `<p class="lk-empty-inline">Audience demographics come from the profile analytics export.</p>`;
      return;
    }
    if (!state.demoCat || !d.categories.some((c) => c.category === state.demoCat)) state.demoCat = d.categories[0].category;
    el.innerHTML = `<div class="lk-seg lk-seg-wrap" id="lk-demotabs">${d.categories.map((c) => `<button type="button" data-cat="${esc(c.category)}" class="${c.category === state.demoCat ? "is-active" : ""}">${esc(c.category)}</button>`).join("")}</div><div id="lk-demobars"></div><p class="lk-note">As of ${dayShort(d.asOf)} · “&lt; 1%” is shown as 0.5%.</p>`;
    const draw = () => {
      const cat = d.categories.find((c) => c.category === state.demoCat);
      hbars(el.querySelector("#lk-demobars"), cat.rows.map((r) => ({ label: r.value, value: r.pct, display: r.pct < 1 ? "< 1%" : `${r.pct}%` })));
    };
    el.querySelector("#lk-demotabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-cat]");
      if (!b) return;
      state.demoCat = b.dataset.cat;
      el.querySelectorAll("#lk-demotabs button").forEach((x) => x.classList.toggle("is-active", x === b));
      draw();
    });
    draw();
  }

  // ---------- Page tab ----------
  const PAGE_METRICS = [["impressions", "Impressions"], ["uniqueImpressions", "Unique impressions"], ["clicks", "Clicks"], ["reactions", "Reactions"], ["comments", "Comments"], ["reposts", "Reposts"]];

  function renderPage(content, pg) {
    if (!pg.hasData) {
      content.innerHTML = emptyState("No page data yet", "Drop the company page's content export (.xls with Metrics and All posts sheets) into Import files.");
      wireImportButtons(content);
      return;
    }
    const k = pg.kpis;
    const sp = (key) => sparkline(pg.series.map((x) => x[key]));
    content.innerHTML = `
      <div class="lk-kpis">
        ${kpiCard({ label: "Impressions", k: k.impressions, spark: sp("impressions"), missing: "Import the page export" })}
        ${kpiCard({ label: "Unique impressions", k: k.uniqueImpressions, spark: sp("uniqueImpressions"), missing: "Import the page export" })}
        ${kpiCard({ label: "Clicks", k: k.clicks, spark: sp("clicks"), missing: "Import the page export" })}
        ${kpiCard({ label: "Reactions", k: k.reactions, spark: sp("reactions"), missing: "Import the page export" })}
        ${kpiCard({ label: "Comments", k: k.comments, missing: "Import the page export" })}
        ${kpiCard({ label: "Reposts", k: k.reposts, missing: "Import the page export" })}
        ${kpiCard({ label: "Engagement rate", k: k.engagementRate, fmtFn: (v) => pct(v, 2), rate: true, missing: "Needs impressions" })}
      </div>
      <div class="lk-row">
        <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Daily performance</h2><div class="lk-seg lk-seg-wrap" id="lk-metricseg">${PAGE_METRICS.map(([key, label]) => `<button type="button" data-metric="${key}" class="${key === state.pageMetric ? "is-active" : ""}">${label}</button>`).join("")}</div></div><div id="lk-pagechart"></div></section>
        <section class="dash-card lk-card" id="lk-best"></section>
      </div>
      <section class="dash-card lk-card"><div class="lk-card-head"><h2 class="dash-card-title">Posts</h2><input id="lk-postfilter" class="lk-search" type="search" placeholder="Filter posts…" value="${esc(state.pageFilter)}" /></div><div id="lk-pageposts"></div></section>`;

    const drawChart = () => {
      const label = PAGE_METRICS.find(([key]) => key === state.pageMetric)[1];
      line(content.querySelector("#lk-pagechart"), { label, key: state.pageMetric, color: "var(--dash-accent)", data: pg.series });
    };
    drawChart();
    content.querySelector("#lk-metricseg").addEventListener("click", (e) => {
      const b = e.target.closest("[data-metric]");
      if (!b) return;
      state.pageMetric = b.dataset.metric;
      content.querySelectorAll("#lk-metricseg button").forEach((x) => x.classList.toggle("is-active", x === b));
      drawChart();
    });

    const best = pg.best;
    content.querySelector("#lk-best").innerHTML = best
      ? `<div class="lk-card-head"><h2 class="dash-card-title">Best post</h2><span class="lk-chip">by impressions</span></div><a class="lk-best" href="${esc(safeUrl(best.link))}" target="_blank" rel="noopener"><p class="lk-best-text">${esc(postText(best.title))}</p><div class="lk-best-stats"><div><b>${fmt(best.impressions)}</b><span>impressions</span></div><div><b>${fmt(best.clicks)}</b><span>clicks</span></div><div><b>${best.ctr === null ? "—" : pct(best.ctr)}</b><span>CTR</span></div><div><b>${best.engagementRate === null ? "—" : pct(best.engagementRate)}</b><span>engagement</span></div></div><span class="lk-post-sub">${best.createdAt ? dayShort(best.createdAt) : ""}${best.postedBy ? " · " + esc(best.postedBy) : ""}</span></a>`
      : `<div class="lk-card-head"><h2 class="dash-card-title">Best post</h2></div><p class="lk-empty-inline">Post rows come from the “All posts” sheet.</p>`;

    const pageEl = content.querySelector("#lk-pageposts");
    const drawPosts = () => drawPagePosts(pageEl, pg.posts);
    content.querySelector("#lk-postfilter").addEventListener("input", (e) => {
      state.pageFilter = e.target.value;
      drawPosts();
    });
    drawPosts();
  }

  const postText = (t) => String(t ?? "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 190) || "(no text)";

  function drawPagePosts(el, posts) {
    const q = state.pageFilter.trim().toLowerCase();
    let rows = posts.filter((p) => !q || p.title.toLowerCase().includes(q));
    if (!rows.length) {
      el.innerHTML = `<p class="lk-empty-inline">${q ? "No posts match that filter." : "No posts imported yet."}</p>`;
      return;
    }
    const cols = [
      { key: "title", label: "Post", left: true }, { key: "impressions", label: "Impr." }, { key: "views", label: "Views" }, { key: "clicks", label: "Clicks" },
      { key: "ctr", label: "CTR" }, { key: "likes", label: "Likes" }, { key: "comments", label: "Comm." }, { key: "reposts", label: "Reposts" }, { key: "follows", label: "Follows" }, { key: "engagementRate", label: "Eng. rate" },
    ];
    rows = sortRows(rows, state.pageSort, (r, k) => (k === "title" ? r.title.toLowerCase() : r[k]));
    const max = Math.max(...posts.map((p) => p.impressions || 0), 1);
    const num = (v) => (v === null || v === undefined ? "—" : fmt(v));
    el.innerHTML = `<div class="lk-table lk-table-posts">${thead(cols, state.pageSort)}<div class="lk-tbody">${rows
      .map((r) => `<a class="lk-trow lk-prow" href="${esc(safeUrl(r.link))}" target="_blank" rel="noopener"><span class="lk-cell-main"><span class="lk-post-title">${esc(postText(r.title))}</span><span class="lk-post-sub">${r.createdAt ? dayShort(r.createdAt) : ""}${r.type ? ` <em class="lk-tag">${esc(r.type)}</em>` : ""}${r.contentType ? ` <em class="lk-tag">${esc(r.contentType)}</em>` : ""}</span></span><span class="lk-num">${num(r.impressions)}<span class="lk-mini"><i style="width:${(((r.impressions || 0) / max) * 100).toFixed(0)}%"></i></span></span><span class="lk-num">${num(r.views)}</span><span class="lk-num">${num(r.clicks)}</span><span class="lk-num">${r.ctr === null ? "—" : pct(r.ctr)}</span><span class="lk-num">${num(r.likes)}</span><span class="lk-num">${num(r.comments)}</span><span class="lk-num">${num(r.reposts)}</span><span class="lk-num">${num(r.follows)}</span><span class="lk-num">${r.engagementRate === null ? "—" : pct(r.engagementRate)}</span></a>`)
      .join("")}</div></div>`;
    el.querySelectorAll(".lk-th").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.sort;
        if (state.pageSort.key === k) state.pageSort.dir *= -1;
        else state.pageSort = { key: k, dir: k === "title" ? 1 : -1 };
        drawPagePosts(el, posts);
      }),
    );
  }

  window.lkRefresh = () => load();
  window.lkGetSummary = () => state.summary;
  window.initLinkedinPage = function initLinkedinPage() {
    if (!built) build();
    load();
  };
})();
