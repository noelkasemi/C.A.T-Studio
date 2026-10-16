// --- Analytics view: GA4 traffic, channels, newsletter post-click results, landing pages ---
(function () {
  const root = document.getElementById("analytics-root");
  const PURPOSE = "Where visitors come from and what they do after clicking a newsletter.";
  const RANGES = [
    { key: "7d", label: "7 days" },
    { key: "28d", label: "28 days" },
    { key: "90d", label: "90 days" },
  ];

  let range = "28d";
  let pagesScope = "all";
  let pageSearch = "";
  let seq = 0; // guards against a slow response painting after the user switched range/client
  let pagesSeq = 0; // the landing-pages card loads on its own too (scope toggle), so it needs its own guard
  let built = false;
  let lastTrend = null;
  let campaignsData = null;
  let pagesData = null;
  const campSort = { key: "sendAt", dir: -1 };
  const pageSort = { key: "sessions", dir: -1 };

  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (x) => Number(x || 0).toLocaleString();
  const pct = (x) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(1)}%`);
  const dur = (s) => {
    const t = Math.round(s);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  };
  // GA4 trend dates are date-only ("2026-09-15"); new Date() reads those as UTC midnight, which renders a day early west of UTC.
  const parseDay = (iso) => (/^d{4}-d{2}-d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso));
  const dateShort = (iso) => parseDay(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  // Shared with the Dashboard strip: structured errors ({ok:false, code}) resolve, never throw.
  window.ga4Fetch = async function ga4Fetch(url) {
    try {
      const res = await fetch(url);
      return await res.json();
    } catch (err) {
      return { ok: false, error: err.message || "Network error" };
    }
  };

  function build() {
    built = true;
    root.innerHTML = `
      <header class="dash-header">
        <div>
          <div class="dash-eyebrow">Website · Google Analytics 4</div>
          <h1 class="dash-title">Website Traffic</h1>
          <p id="an-subtitle" class="dash-subtitle">${PURPOSE}</p>
        </div>
        <div class="dash-window-toggle" id="an-range" role="tablist">
          ${RANGES.map((r) => `<button type="button" class="dash-toggle-btn ${r.key === range ? "is-active" : ""}" data-range="${r.key}">${r.label}</button>`).join("")}
        </div>
      </header>
      <div id="an-state"></div>
      <div id="an-body">
        <div id="an-kpis" class="an-kpis"></div>
        <div class="an-row">
          <section class="dash-card an-card an-trend-card"><div class="an-card-head"><h2 class="dash-card-title">Traffic trend</h2><div class="an-legend"><span><i class="an-dot an-dot-sessions"></i>Sessions</span><span><i class="an-dot an-dot-engaged"></i>Engaged</span></div></div><div id="an-trend"></div></section>
          <section class="dash-card an-card"><div class="an-card-head"><h2 class="dash-card-title">Where visitors come from</h2></div><p class="dash-card-subtitle">Bar length = sessions, shade = engagement rate. Email and Organic are the channels this studio influences.</p><div id="an-channels"></div></section>
        </div>
        <section class="dash-card an-card">
          <div class="an-card-head"><h2 class="dash-card-title">Newsletter results</h2><span id="an-camp-note" class="an-note"></span></div>
          <p class="dash-card-subtitle">What readers did on the site after clicking each send. Sessions are matched to sends automatically from the campaign tag Kit/Mailchimp adds to links.</p>
          <div id="an-campaigns"></div>
        </section>
        <section class="dash-card an-card">
          <div class="an-card-head">
            <h2 class="dash-card-title">Top landing pages</h2>
            <div class="an-tools">
              <input id="an-page-search" class="an-search" type="search" placeholder="Filter pages…" />
              <div class="dash-window-toggle" id="an-scope"><button type="button" class="dash-toggle-btn is-active" data-scope="all">All traffic</button><button type="button" class="dash-toggle-btn" data-scope="organic">Organic search</button></div>
            </div>
          </div>
          <p id="an-pages-sub" class="dash-card-subtitle">The first page visitors land on, from every source.</p>
          <div id="an-pages"></div>
        </section>
      </div>`;

    root.querySelector("#an-range").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-range]");
      if (!btn || btn.dataset.range === range) return;
      range = btn.dataset.range;
      root.querySelectorAll("#an-range .dash-toggle-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      load();
    });
    root.querySelector("#an-scope").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-scope]");
      if (!btn || btn.dataset.scope === pagesScope) return;
      pagesScope = btn.dataset.scope;
      root.querySelectorAll("#an-scope .dash-toggle-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      root.querySelector("#an-pages-sub").textContent =
        pagesScope === "organic" ? "Pages Google search sends people to — the SEO view. Compare with All traffic to see what search contributes." : "The first page visitors land on, from every source.";
      loadPages();
    });
    root.querySelector("#an-page-search").addEventListener("input", (e) => {
      pageSearch = e.target.value.trim().toLowerCase();
      renderPages();
    });
  }

  const skeleton = `<div class="an-loading"><img src="/loading-cat.gif" class="loader-gif loader-gif-medium" alt="Loading" /></div>`;

  async function showState(d) {
    const el = root.querySelector("#an-state");
    root.querySelector("#an-body").hidden = true;
    if (d.code === "connection_expired") {
      let clientId = "";
      try {
        const cs = (await (await fetch("/api/clients")).json()).clients;
        clientId = (cs.find((c) => c.isActive) || {}).id || "";
      } catch {}
      window.renderReconnectBanner(el, "Google Analytics", `/api/ga4/authorize?clientId=${encodeURIComponent(clientId)}`);
      return;
    }
    const title = d.code === "ga4_no_property" ? "No matching GA4 property" : d.code === "ga4_not_connected" ? "Google Analytics isn't connected" : "Couldn't load Analytics";
    el.innerHTML = `<div class="dash-card an-state-card"><h2 class="dash-empty-title">${esc(title)}</h2><p class="dash-empty-body">${esc(d.error || "Something went wrong.")}</p>${
      d.code ? `<button type="button" class="dash-pill-btn" id="an-go-profile">Open client profile</button>` : ""
    }</div>`;
    const go = el.querySelector("#an-go-profile");
    if (go) go.addEventListener("click", () => { switchView("profile"); if (window.loadActiveClientProfile) window.loadActiveClientProfile(); });
  }

  async function load() {
    const token = ++seq;
    const pagesToken = ++pagesSeq;
    root.querySelector("#an-state").innerHTML = "";
    root.querySelector("#an-body").hidden = false;
    ["an-kpis", "an-trend", "an-channels", "an-campaigns", "an-pages"].forEach((id) => (root.querySelector(`#${id}`).innerHTML = skeleton));
    const [overview, campaigns, pages] = await Promise.all([
      window.ga4Fetch(`/api/ga4/overview?range=${range}`),
      window.ga4Fetch(`/api/ga4/campaigns?range=${range === "7d" ? "28d" : range}`),
      window.ga4Fetch(`/api/ga4/pages?range=${range}&scope=${pagesScope}`),
    ]);
    if (token !== seq) return;
    if (!overview.ok) return showState(overview);
    root.querySelector("#an-subtitle").textContent = `${PURPOSE} · Google Analytics 4${overview.propertyName ? ` · ${overview.propertyName}` : ""}`;
    renderKpis(overview);
    renderTrend(overview.trend);
    renderChannels(overview.channels);
    campaignsData = campaigns;
    renderCampaigns();
    // If the user flipped the pages scope while this load was in flight, that newer request owns the card.
    if (pagesToken === pagesSeq) {
      pagesData = pages;
      renderPages();
    }
  }

  async function loadPages() {
    const token = ++pagesSeq;
    root.querySelector("#an-pages").innerHTML = skeleton;
    const pages = await window.ga4Fetch(`/api/ga4/pages?range=${range}&scope=${pagesScope}`);
    if (token !== pagesSeq) return;
    pagesData = pages;
    renderPages();
  }

  // ---- KPIs ----
  function deltaBadge(delta, prior, kind) {
    if (delta === null || delta === undefined) return `<span class="an-delta is-flat">— vs prior</span>`;
    let text;
    if (kind === "rate") text = `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(1)} pts`;
    else if (!prior) text = delta === 0 ? "no change" : "new";
    else text = `${delta >= 0 ? "+" : ""}${((delta / prior) * 100).toFixed(0)}%`;
    const cls = delta === 0 ? "is-flat" : delta > 0 ? "is-up" : "is-down";
    return `<span class="an-delta ${cls}">${delta > 0 ? "▲" : delta < 0 ? "▼" : "•"} ${text} vs prior</span>`;
  }

  function renderKpis(o) {
    const t = o.totals;
    const noKeyEvents = t.keyEvents === 0 && o.prior.keyEvents === 0;
    const cards = [
      { label: "Sessions", value: num(t.sessions), badge: deltaBadge(o.deltas.sessions, o.prior.sessions), cap: `${dur(t.avgSessionSeconds)} avg session` },
      { label: "Engaged sessions", value: num(t.engagedSessions), badge: deltaBadge(o.deltas.engagedSessions, o.prior.engagedSessions), cap: "10s+, a key event, or 2+ pages" },
      { label: "Engagement rate", value: pct(t.engagementRate), badge: deltaBadge(o.deltas.engagementRate, o.prior.engagementRate, "rate"), cap: "engaged ÷ sessions" },
      { label: "Key events", value: num(t.keyEvents), badge: noKeyEvents ? "" : deltaBadge(o.deltas.keyEvents, o.prior.keyEvents), cap: noKeyEvents ? "None recorded — mark conversions as key events in GA4 to track them here" : "conversions marked in GA4" },
    ];
    root.querySelector("#an-kpis").innerHTML = cards
      .map((c) => `<div class="dash-card dash-kpi an-kpi"><div class="dash-kpi-label">${c.label}</div><div class="dash-kpi-value">${c.value}</div>${c.badge}<div class="dash-kpi-caption">${esc(c.cap)}</div></div>`)
      .join("");
  }

  // ---- Trend chart (SVG, hover tooltip) ----
  function renderTrend(trend) {
    const el = root.querySelector("#an-trend");
    if (!trend || trend.length === 0) return (el.innerHTML = `<p class="dash-empty-cell">No traffic recorded for this range.</p>`);
    lastTrend = trend;
    const W = Math.max(240, el.clientWidth || 720), H = 300, padL = 40, padR = 12, padT = 12, padB = 26;
    const maxY = Math.max(1, ...trend.map((d) => d.sessions));
    const x = (i) => padL + (trend.length === 1 ? 0.5 : i / (trend.length - 1)) * (W - padL - padR);
    const y = (v) => padT + (1 - v / maxY) * (H - padT - padB);
    const line = (key) => trend.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
    const area = `${line("sessions")} L${x(trend.length - 1).toFixed(1)},${H - padB} L${x(0).toFixed(1)},${H - padB} Z`;
    const ticks = [0, 0.5, 1].map((f) => ({ v: Math.round(maxY * f), y: y(maxY * f) }));
    el.innerHTML = `
      <div class="an-chart" id="an-chart-wrap">
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Sessions per day">
          ${ticks.map((t) => `<line x1="${padL}" x2="${W - padR}" y1="${t.y}" y2="${t.y}" class="an-grid"/><text x="${padL - 6}" y="${t.y + 3}" class="an-axis" text-anchor="end">${num(t.v)}</text>`).join("")}
          <path d="${area}" class="an-area"/>
          <path d="${line("sessions")}" class="an-line an-line-sessions"/>
          <path d="${line("engagedSessions")}" class="an-line an-line-engaged"/>
          <text x="${padL}" y="${H - 6}" class="an-axis">${dateShort(trend[0].date)}</text>
          <text x="${W - padR}" y="${H - 6}" class="an-axis" text-anchor="end">${dateShort(trend[trend.length - 1].date)}</text>
          <g id="an-guide" hidden><line class="an-guide-line" y1="${padT}" y2="${H - padB}"/><circle r="4" class="an-guide-dot"/></g>
        </svg>
        <div class="an-tooltip" id="an-tooltip" hidden></div>
      </div>`;
    const wrap = el.querySelector("#an-chart-wrap");
    const svg = wrap.querySelector("svg");
    const guide = svg.querySelector("#an-guide");
    const tip = wrap.querySelector("#an-tooltip");
    wrap.addEventListener("mousemove", (e) => {
      const rect = svg.getBoundingClientRect();
      const fx = ((e.clientX - rect.left) / rect.width) * W;
      const i = Math.max(0, Math.min(trend.length - 1, Math.round(((fx - padL) / (W - padL - padR)) * (trend.length - 1))));
      const d = trend[i];
      guide.hidden = false;
      guide.querySelector("line").setAttribute("x1", x(i));
      guide.querySelector("line").setAttribute("x2", x(i));
      guide.querySelector("circle").setAttribute("cx", x(i));
      guide.querySelector("circle").setAttribute("cy", y(d.sessions));
      tip.hidden = false;
      tip.innerHTML = `<strong>${parseDay(d.date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</strong><span>${num(d.sessions)} sessions</span><span>${num(d.engagedSessions)} engaged</span>`;
      const left = (x(i) / W) * rect.width;
      tip.style.left = `${Math.min(rect.width - 150, Math.max(0, left + 12))}px`;
      tip.style.top = `${(y(d.sessions) / H) * rect.height - 8}px`;
    });
    wrap.addEventListener("mouseleave", () => {
      guide.hidden = true;
      tip.hidden = true;
    });
  }

  // ---- Channels ----
  function renderChannels(channels) {
    const el = root.querySelector("#an-channels");
    if (!channels || channels.length === 0) return (el.innerHTML = `<p class="dash-empty-cell">No channel data.</p>`);
    const max = Math.max(1, ...channels.map((c) => c.sessions));
    el.innerHTML = `<div class="an-channel-list">${channels
      .map((c) => {
        const focus = c.channel === "Email" || c.channel === "Organic Search" ? " is-focus" : "";
        const shade = 0.35 + 0.65 * Math.min(1, c.engagementRate || 0);
        return `<div class="an-channel${focus}" title="${esc(c.channel)}: ${num(c.sessions)} sessions · ${pct(c.engagementRate)} engaged · ${num(c.keyEvents)} key events">
          <div class="an-channel-top"><span class="an-channel-name">${esc(c.channel)}</span><span class="an-channel-val">${num(c.sessions)}</span></div>
          <div class="an-bar"><div class="an-bar-fill" style="width:${((c.sessions / max) * 100).toFixed(1)}%;opacity:${shade.toFixed(2)}"></div></div>
          <div class="an-channel-meta">${pct(c.engagementRate)} engaged${c.keyEvents ? ` · ${num(c.keyEvents)} key events` : ""}</div>
        </div>`;
      })
      .join("")}</div>`;
  }

  // ---- Sortable table helper ----
  function sortRows(rows, sort, get) {
    return rows.slice().sort((a, b) => {
      const av = get(a, sort.key);
      const bv = get(b, sort.key);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (av > bv ? 1 : -1) * sort.dir;
    });
  }

  function headerRow(cols, sort) {
    return `<div class="an-thead">${cols
      .map((c) => `<button type="button" class="an-th ${c.align === "left" ? "" : "is-num"} ${sort.key === c.key ? "is-sorted" : ""}" data-sort="${c.key}">${c.label}<span class="sa-arrow">${sort.key === c.key ? (sort.dir < 0 ? "↓" : "↑") : "↕"}</span></button>`)
      .join("")}</div>`;
  }

  // ---- Newsletter results ----
  function renderCampaigns() {
    const el = root.querySelector("#an-campaigns");
    const note = root.querySelector("#an-camp-note");
    const d = campaignsData;
    if (!d || !d.ok) {
      note.textContent = "";
      el.innerHTML = d && d.code === "connection_expired" ? "" : `<p class="dash-empty-cell">${esc((d && d.error) || "Newsletter results unavailable.")}</p>`;
      return;
    }
    note.textContent = `${d.platform} · last ${range === "7d" ? "28 days" : range === "28d" ? "28 days" : "90 days"}`;
    if (d.matched.length === 0) {
      el.innerHTML = `<p class="dash-empty-cell">No GA4 sessions matched a send in this window.</p>${unmatchedHtml(d.unmatched)}`;
      return;
    }
    const cols = [
      { key: "sendAt", label: "Send", align: "left" },
      { key: "sessions", label: "Sessions" },
      { key: "engagementRate", label: "Engaged" },
      { key: "keyEvents", label: "Key events" },
      { key: "clicksToSessions", label: "Sessions per click" },
    ];
    const get = (r, k) => (k === "sendAt" ? r.send.sendAt : r[k]);
    const rows = sortRows(d.matched, campSort, get);
    const max = Math.max(1, ...d.matched.map((r) => r.sessions));
    el.innerHTML = `<div class="an-table an-table-camp">${headerRow(cols, campSort)}${rows
      .map(
        (r) => `<div class="an-trow">
        <div class="an-cell-main"><span class="an-cell-title">${esc(r.send.subject.trim())}</span><span class="an-cell-sub">${dateShort(r.send.sendAt)} · <code>${esc(r.send.id)}</code>${r.processing ? ' <span class="an-chip">still processing</span>' : ""}</span></div>
        <div class="an-cell is-num"><span>${num(r.sessions)}</span><div class="an-mini"><i style="width:${((r.sessions / max) * 100).toFixed(0)}%"></i></div></div>
        <div class="an-cell is-num">${pct(r.engagementRate)}</div>
        <div class="an-cell is-num">${num(r.keyEvents)}</div>
        <div class="an-cell is-num" title="GA4 sessions per click the platform recorded. Well under 1 can mean clicks from email scanners or prefetch, not people.">${r.clicksToSessions === null ? "—" : r.clicksToSessions.toFixed(2)}</div>
      </div>`,
      )
      .join("")}</div>${unmatchedHtml(d.unmatched)}`;
    el.querySelectorAll(".an-th").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.sort;
        if (campSort.key === k) campSort.dir *= -1;
        else { campSort.key = k; campSort.dir = -1; }
        renderCampaigns();
      }),
    );
  }

  function unmatchedHtml(rows) {
    if (!rows || rows.length === 0) return "";
    return `<details class="an-unmatched"><summary>Unmatched campaigns (${rows.length})</summary><p class="an-note">Sessions tagged with a campaign that didn't match a send in the current history — old sends, resends, or other tools.</p>${rows
      .map((r) => `<div class="an-unmatched-row"><span>${esc(r.campaign)}</span><span>${num(r.sessions)}</span></div>`)
      .join("")}</details>`;
  }

  // ---- Landing pages ----
  function renderPages() {
    const el = root.querySelector("#an-pages");
    const d = pagesData;
    if (!d || !d.ok) {
      el.innerHTML = `<p class="dash-empty-cell">${esc((d && d.error) || "Landing pages unavailable.")}</p>`;
      return;
    }
    let rows = d.pages.filter((p) => !pageSearch || p.path.toLowerCase().includes(pageSearch));
    if (rows.length === 0) return (el.innerHTML = `<p class="dash-empty-cell">${pageSearch ? "No pages match that filter." : "No landing-page data for this range."}</p>`);
    const cols = [
      { key: "path", label: "Page", align: "left" },
      { key: "sessions", label: "Sessions" },
      { key: "engagementRate", label: "Engaged" },
      { key: "keyEvents", label: "Key events" },
    ];
    rows = sortRows(rows, pageSort, (r, k) => (k === "path" ? r.path.toLowerCase() : r[k]));
    const max = Math.max(1, ...d.pages.map((p) => p.sessions));
    el.innerHTML = `<div class="an-table an-table-pages">${headerRow(cols, pageSort)}${rows
      .map(
        (r) => `<div class="an-trow">
        <div class="an-cell-main"><span class="an-cell-title an-path" title="${esc(r.path)}">${esc(r.path)}</span></div>
        <div class="an-cell is-num"><span>${num(r.sessions)}</span><div class="an-mini"><i style="width:${((r.sessions / max) * 100).toFixed(0)}%"></i></div></div>
        <div class="an-cell is-num">${pct(r.engagementRate)}</div>
        <div class="an-cell is-num">${num(r.keyEvents)}</div>
      </div>`,
      )
      .join("")}</div>`;
    el.querySelectorAll(".an-th").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.sort;
        if (pageSort.key === k) pageSort.dir *= -1;
        else { pageSort.key = k; pageSort.dir = k === "path" ? 1 : -1; }
        renderPages();
      }),
    );
  }

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (built && lastTrend && !root.closest("[hidden]")) renderTrend(lastTrend); }, 150);
  });

  window.initAnalyticsPage = function initAnalyticsPage() {
    if (!built) build();
    load();
  };
})();
