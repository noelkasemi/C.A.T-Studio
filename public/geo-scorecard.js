// --- GEO > Page Scorecard: Search Console pages ranked by an AI citation score, with an on-demand competitor comparison ---
// Mounted by geo.js (which owns the shell, tabs and client switching). Scores come from the page's own HTML and its search
// strength, so ranking all pages costs no Claude usage; Claude only runs when a page is opened and a comparison is requested.
window.geoScorecard = (function () {
  let h = null; // helpers from geo.js: { api, esc, favicon, num, testPrompt }
  let root = null;
  const PAGE_STEP = 10;
  const BAND = { high: { label: "High", color: "var(--dash-good)" }, medium: { label: "Medium", color: "var(--dash-positive)" }, low: { label: "Low", color: "#e0705a" } };
  const fresh = () => ({ status: "idle", error: null, data: null, shown: PAGE_STEP, selected: null, cmp: {} });
  let st = fresh();
  let timers = [];
  const clearTimers = () => {
    timers.forEach(clearInterval);
    timers = [];
  };

  const short = (n) => (n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
  const cleanTitle = (t, path) => (t ? t.replace(/\s*[|–—-]\s*[^|–—-]{2,40}$/, "").trim() : path === "/" ? "Homepage" : path);
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 2 ? "just now" : m < 90 ? `${m} min ago` : m < 60 * 36 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const dateShort = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

  function miniRing(score, band) {
    const r = 18;
    const c = 2 * Math.PI * r;
    return `<svg viewBox="0 0 44 44" class="sc-mini" aria-hidden="true"><circle cx="22" cy="22" r="${r}" class="sc-mini-bg"/><circle cx="22" cy="22" r="${r}" class="sc-mini-fg" style="stroke:${BAND[band].color}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}"/></svg><b>${score}</b>`;
  }

  function gauge(score, band) {
    const len = Math.PI * 70;
    return `<svg viewBox="0 0 180 104" class="sc-gauge" aria-hidden="true">
      <path d="M20 90 A70 70 0 0 1 160 90" class="sc-gauge-bg"/>
      <path d="M20 90 A70 70 0 0 1 160 90" class="sc-gauge-fg" style="stroke:${BAND[band].color}" stroke-dasharray="${len}" stroke-dashoffset="${len}" data-target="${len * (1 - score / 100)}"/>
      <text x="90" y="82" text-anchor="middle" class="sc-gauge-num">${score}</text><text x="90" y="100" text-anchor="middle" class="sc-gauge-unit">out of 100</text></svg>`;
  }

  // ---------- list ----------
  async function load(refresh) {
    st.status = "loading";
    st.error = null;
    render();
    try {
      const res = await h.api(`/api/geo/pages${refresh ? "?refresh=1" : ""}`);
      st.data = res;
      st.status = "ready";
      if (!st.selected && res.connected && res.pages.length) st.selected = res.pages[0].url;
    } catch (err) {
      st.status = "error";
      st.error = err.message;
    }
    render();
  }

  function render() {
    clearTimers();
    const d = st.data;
    if (st.status === "idle" || st.status === "loading") {
      root.innerHTML = `<div class="geo-state"><div class="geo-orbit"><span></span><span></span><span></span></div>
        <div class="geo-state-title">Scoring your top pages</div>
        <div class="geo-state-sub">Pulling your most visited pages from Search Console, then reading each one's HTML for answer-first structure, figures, sources, dates and authorship. No Claude usage is spent on this step.</div></div>`;
      return;
    }
    if (st.status === "error") {
      root.innerHTML = `<div class="geo-state is-error"><div class="geo-state-title">Couldn't build the scorecard</div><div class="geo-state-sub">${h.esc(st.error)}</div><button type="button" class="geo-btn" id="sc-retry">Try again</button></div>`;
      document.getElementById("sc-retry").addEventListener("click", () => load(true));
      return;
    }
    if (!d.connected) {
      root.innerHTML = `<div class="geo-state"><div class="geo-state-title">Connect Search Console to score your pages</div>
        <div class="geo-state-sub">The scorecard ranks the pages that already get clicks and impressions. Connect Google Search Console for this client in the Clients page, then come back.</div></div>`;
      return;
    }
    const pages = d.pages;
    const avg = Math.round(pages.reduce((s, p) => s + p.score, 0) / (pages.length || 1));
    const count = (b) => pages.filter((p) => p.band === b).length;
    const citedLab = pages.filter((p) => p.citedInLab).length;
    root.innerHTML = `
      <div class="sc-top">
        <div class="sc-top-main"><h2>Which pages are ready to be cited?</h2>
          <p>Your top ${pages.length} pages by clicks, each scored for how easy it is for an AI assistant to find, read and trust. Open one to see why, and to compare it with a page AI actually cites.</p></div>
        <div class="sc-top-side"><span>Search Console · ${h.esc(dateShort(d.range.startDate))} to ${h.esc(dateShort(d.range.endDate))}</span>
          <button type="button" class="geo-btn is-small" id="sc-refresh">Refresh</button></div>
      </div>
      <div class="sc-summary">
        <div><b>${avg}</b><span>average score</span></div>
        <div><b style="color:var(--dash-good)">${count("high")}</b><span>high</span></div>
        <div><b style="color:var(--dash-positive)">${count("medium")}</b><span>medium</span></div>
        <div><b style="color:#e0705a">${count("low")}</b><span>low</span></div>
        <div><b>${citedLab}</b><span>already cited in Citation Lab</span></div>
      </div>
      <div class="sc-grid">
        <aside class="sc-list" id="sc-list"></aside>
        <div class="sc-detail" id="sc-detail"></div>
      </div>`;
    document.getElementById("sc-refresh").addEventListener("click", () => load(true));
    renderList();
    renderDetail();
  }

  function renderList() {
    const pages = st.data.pages;
    const shown = pages.slice(0, st.shown);
    document.getElementById("sc-list").innerHTML =
      shown
        .map((p, i) => {
          const b = BAND[p.band];
          return `<button type="button" class="sc-row${st.selected === p.url ? " is-selected" : ""}" data-url="${h.esc(p.url)}" style="--d:${(i % PAGE_STEP) * 40}ms;--c:${b.color}">
            <span class="sc-rank">${i + 1}</span>
            <span class="sc-row-main"><span class="sc-row-title">${h.esc(cleanTitle(p.title, p.path))}</span>
              <span class="sc-row-path">${h.esc(p.path.length > 52 ? p.path.slice(0, 52) + "…" : p.path)}</span>
              <span class="sc-row-meta"><i>${short(p.clicks)} clicks</i><i>${short(p.impressions)} impr.</i><i>pos ${p.position ? p.position.toFixed(1) : "n/a"}</i>
                ${p.isHome ? `<em>Homepage</em>` : ""}${p.citedInLab ? `<em class="is-good">Cited in Lab</em>` : ""}${p.warning ? `<em class="is-warn" title="${h.esc(p.warning)}">Check</em>` : ""}</span></span>
            <span class="sc-ring">${miniRing(p.score, p.band)}</span></button>`;
        })
        .join("") +
      (pages.length > st.shown ? `<button type="button" class="geo-btn sc-more" id="sc-more">Show ${Math.min(PAGE_STEP, pages.length - st.shown)} more</button>` : "");
    document.querySelectorAll(".sc-row").forEach((r) =>
      r.addEventListener("click", () => {
        st.selected = r.dataset.url;
        document.querySelectorAll(".sc-row").forEach((x) => x.classList.toggle("is-selected", x === r));
        renderDetail();
        if (window.innerWidth < 1100) document.getElementById("sc-detail").scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    );
    const more = document.getElementById("sc-more");
    if (more)
      more.addEventListener("click", () => {
        st.shown += PAGE_STEP;
        renderList();
      });
  }

  // ---------- detail ----------
  const checkIcon = (v) =>
    v >= 0.7
      ? `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="var(--dash-good)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg>`
      : v >= 0.4
        ? `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="var(--dash-positive)" stroke-width="2.2" stroke-linecap="round"><path d="M4 8h8"/></svg>`
        : `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="#e0705a" stroke-width="2.2" stroke-linecap="round"><path d="m4.5 4.5 7 7m0-7-7 7"/></svg>`;

  function renderDetail() {
    const el = document.getElementById("sc-detail");
    const p = st.data.pages.find((x) => x.url === st.selected);
    if (!p) {
      el.innerHTML = `<div class="geo-empty"><h3>Pick a page</h3><p>Select a page on the left to see its score breakdown.</p></div>`;
      return;
    }
    const b = BAND[p.band];
    const byKey = Object.fromEntries(p.components.map((c) => [c.key, c]));
    const strengths = p.strengths.map((k) => byKey[k]);
    const gaps = p.gaps.map((k) => byKey[k]);
    const cmp = st.cmp[p.url];
    el.innerHTML = `
      <div class="sc-head">
        <div class="sc-head-text">
          <div class="sc-badges">${p.isHome ? `<em>Homepage</em>` : ""}${p.citedInLab ? `<em class="is-good">Cited in Citation Lab</em>` : ""}</div>
          <h3>${h.esc(cleanTitle(p.title, p.path))}</h3>
          <a href="${h.esc(p.url)}" target="_blank" rel="noopener noreferrer">${h.esc(p.url.replace(/^https?:\/\/(www\.)?/, ""))}</a>
          <div class="sc-gsc"><div><b>${h.num(p.clicks)}</b><span>clicks</span></div><div><b>${h.num(p.impressions)}</b><span>impressions</span></div><div><b>${p.position ? p.position.toFixed(1) : "n/a"}</b><span>avg position</span></div><div><b>${h.num(p.words)}</b><span>words</span></div></div>
        </div>
        <div class="sc-gauge-wrap">${gauge(p.score, p.band)}<div class="sc-band" style="--c:${b.color}">${b.label} AI citation score</div></div>
      </div>
      ${p.warning ? `<div class="sc-warn">${h.esc(p.warning)}</div>` : ""}
      <p class="sc-note">An estimate from this page's structure and how well it already ranks. It isn't a measured chance of being cited. Confirm it with a live run in Citation Lab.</p>

      <div class="sc-two">
        <div class="sc-box is-good"><h4>Doing well</h4>${
          strengths.length ? strengths.map((c) => `<div class="sc-pt">${checkIcon(1)}<span><b>${h.esc(c.label)}</b> ${h.esc(c.detail)}</span></div>`).join("") : `<p class="geo-muted">Nothing scores strongly yet.</p>`
        }</div>
        <div class="sc-box is-gap"><h4>Biggest gaps</h4>${
          gaps.length ? gaps.map((c) => `<div class="sc-pt">${checkIcon(0)}<span><b>${h.esc(c.label)}</b> ${h.esc(c.detail)}.<em>${h.esc(c.advice)}</em></span></div>`).join("") : `<p class="geo-muted">No major gaps found.</p>`
        }</div>
      </div>

      <div class="sc-break"><h4>Full breakdown</h4>${p.components
        .map(
          (c) => `<div class="sc-line"><span class="sc-line-ico">${checkIcon(c.value)}</span>
            <div class="sc-line-main"><div class="sc-line-top"><b>${h.esc(c.label)}</b><span>${c.points}/${c.weight}</span></div>
              <div class="geo-track"><i class="is-in" style="--w:${Math.round(c.value * 100)}%;--c:${c.value >= 0.7 ? "var(--dash-good)" : c.value >= 0.4 ? "var(--dash-positive)" : "#e0705a"}"></i></div>
              <div class="sc-line-detail">${h.esc(c.detail)}</div></div></div>`,
        )
        .join("")}</div>

      <div id="sc-compare">${compareHtml(p, cmp)}</div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => el.querySelectorAll(".sc-gauge-fg").forEach((g) => g.setAttribute("stroke-dashoffset", g.dataset.target))));
    wireCompare(p, cmp);
  }

  // ---------- competitor comparison ----------
  const CMP_STEPS = ["Searching what AI cites for this page's top query", "Scoring the page that gets cited", "Reading both pages", "Comparing them and writing advice"];

  function compareHtml(p, cmp) {
    const q = p.topQueries[0] ? p.topQueries[0].query : cleanTitle(p.title, p.path);
    if (!cmp || cmp.status === "error") {
      return `<div class="sc-cta"><div><h4>Compare with a page AI actually cites</h4>
        <p>Claude searches the web for <b>"${h.esc(q.length > 90 ? q.slice(0, 90) + "…" : q)}"</b>, finds the competing page it cites, then reads both pages and explains what that page does better and how to match and beat it. This uses Claude usage, so it only runs when you click.</p>
        ${cmp && cmp.status === "error" ? `<p class="geo-err">${h.esc(cmp.error)}</p>` : ""}</div>
        <button type="button" class="geo-btn is-primary" id="sc-go">Find a competitor and compare</button></div>`;
    }
    if (cmp.status === "running") {
      return `<div class="sc-run"><div class="geo-radar"><span></span><span></span><span></span></div><div class="sc-run-body">
        <div class="geo-run-title" id="sc-step">${CMP_STEPS[0]}…</div><div class="geo-run-sub">This takes a few minutes in total. <b id="sc-time">0:00</b></div>
        <ol class="sc-steps">${CMP_STEPS.map((s, i) => `<li data-i="${i}">${h.esc(s)}</li>`).join("")}</ol></div></div>`;
    }
    const c = cmp.competitor;
    const a = cmp.analysis;
    const mine = Object.fromEntries(p.components.map((x) => [x.key, x]));
    const rows = c.components.filter((x) => x.key !== "search");
    const verdict = cmp.ownPageCited
      ? { tone: "win", text: "This exact page was cited for that query." }
      : cmp.ownDomainCited
        ? { tone: "warn", text: "Another page on your site was cited, but not this one." }
        : { tone: "miss", text: "This page wasn't cited for that query." };
    const list = (arr, empty) => (arr && arr.length ? `<ul>${arr.map((x) => `<li>${h.esc(x)}</li>`).join("")}</ul>` : `<p class="geo-muted">${empty}</p>`);
    const changes = (arr) =>
      arr.map((x) => `<div class="sc-change"><span class="sc-where">${h.esc(x.where || "Page")}</span><p>${h.esc(x.change)}</p>${x.why ? `<small>${h.esc(x.why)}</small>` : ""}</div>`).join("") || `<p class="geo-muted">No changes suggested.</p>`;
    return `<div class="sc-vs">
      <div class="sc-vs-head"><h4>Head to head</h4><span class="sc-verdict is-${verdict.tone}">${h.esc(verdict.text)}</span></div>
      <a class="sc-comp" href="${h.esc(c.url)}" target="_blank" rel="noopener noreferrer"><img src="${h.favicon(c.domain)}" alt="" /><span><b>${h.esc(c.title)}</b><i>${h.esc(c.domain)} · ${c.cited ? "cited by Claude" : "surfaced in search"} for "${h.esc(cmp.query.length > 60 ? cmp.query.slice(0, 60) + "…" : cmp.query)}"</i></span><em>${c.contentScore}</em></a>
      ${c.warning ? `<div class="sc-warn">${h.esc(c.warning)}</div>` : ""}
      <div class="sc-vs-legend"><span><i class="you"></i>You · content ${p.contentScore}</span><span><i class="them"></i>Them · content ${c.contentScore}</span></div>
      ${rows
        .map((r) => {
          const m = mine[r.key];
          return `<div class="sc-vs-row"><span>${h.esc(r.label)}</span><div class="sc-vs-bars"><div class="geo-track"><i class="is-in you" style="--w:${Math.round(m.value * 100)}%"></i></div><div class="geo-track"><i class="is-in them" style="--w:${Math.round(r.value * 100)}%"></i></div></div></div>`;
        })
        .join("")}
    </div>
    ${
      a
        ? `<div class="sc-analysis"><div class="geo-analysis-sum"><span class="geo-insight-icon">✦</span><p>${h.esc(a.verdict)}</p></div>
      <div class="sc-two"><div class="sc-box is-good"><h4>Your page does well</h4>${list(a.doingWell, "Nothing specific found.")}</div><div class="sc-box is-gap"><h4>Your page is missing</h4>${list(a.missing, "Nothing missing.")}</div></div>
      <div class="sc-two"><div class="sc-box"><h4>Why the competitor gets cited</h4>${list(a.competitor.whyCited, "No reasons returned.")}</div><div class="sc-box"><h4>What they do better</h4>${list(a.competitor.doesBetter, "Nothing noted.")}${a.competitor.weDoBetter.length ? `<h4 class="sc-sub">Where you're ahead</h4>${list(a.competitor.weDoBetter, "")}` : ""}</div></div>
      <h4 class="sc-h">To match them</h4><div class="sc-changes">${changes(a.toMatch)}</div>
      <h4 class="sc-h">To beat them</h4><div class="sc-changes is-beat">${changes(a.toBeat)}</div>
      <div class="sc-foot"><button type="button" class="geo-btn is-small is-ghost" id="sc-test">Test this query in Citation Lab →</button><button type="button" class="geo-btn is-small is-ghost" id="sc-redo">Redo comparison</button></div></div>`
        : ""
    }`;
  }

  function wireCompare(p, cmp) {
    const go = document.getElementById("sc-go");
    if (go) go.addEventListener("click", () => runCompare(p, false));
    const redo = document.getElementById("sc-redo");
    if (redo) redo.addEventListener("click", () => runCompare(p, true));
    const test = document.getElementById("sc-test");
    if (test) test.addEventListener("click", () => h.testPrompt(cmp.query));
    if (cmp && cmp.status === "running") {
      const t0 = cmp.startedAt;
      timers.push(
        setInterval(() => {
          const s = Math.floor((Date.now() - t0) / 1000);
          const time = document.getElementById("sc-time");
          if (time) time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
          const step = cmp.step;
          const label = document.getElementById("sc-step");
          if (label) label.textContent = `${CMP_STEPS[step]}…`;
          document.querySelectorAll(".sc-steps li").forEach((li) => {
            const i = Number(li.dataset.i);
            li.classList.toggle("is-done", i < step);
            li.classList.toggle("is-active", i === step);
          });
        }, 400),
      );
    }
  }

  async function runCompare(p, refresh) {
    const cmp = { status: "running", startedAt: Date.now(), step: 0 };
    st.cmp[p.url] = cmp;
    const stillOpen = () => st.selected === p.url;
    if (stillOpen()) renderDetail();
    let stepTimer = null;
    try {
      // Step 1 (server): who does AI cite for this page's top query, and how does that page score.
      stepTimer = setTimeout(() => (cmp.step = 1), 45_000);
      const found = await h.api("/api/geo/page/competitor", { url: p.url });
      clearTimeout(stepTimer);
      cmp.step = 2;
      Object.assign(cmp, found);
      stepTimer = setTimeout(() => (cmp.step = 3), 70_000);
      // Step 2 (Claude): read both pages and explain.
      const res = await h.api("/api/geo/page/analyze", { url: p.url, competitorUrl: found.competitor.url, query: found.query, refresh: Boolean(refresh) });
      clearTimeout(stepTimer);
      cmp.analysis = res.analysis;
      cmp.status = "done";
    } catch (err) {
      clearTimeout(stepTimer);
      cmp.status = "error";
      cmp.error = err.message;
    }
    if (stillOpen()) renderDetail();
  }

  return {
    mount(el, helpers) {
      root = el;
      h = helpers;
    },
    show() {
      if (st.status === "idle") load(false);
    },
    reset() {
      clearTimers();
      st = fresh();
      if (root) root.innerHTML = "";
    },
  };
})();
