// --- Reports view: an editable, branded report for a month, quarter, last 90 days or custom range (data from /api/reports/monthly, edits saved as a draft) ---
(function () {
  const root = document.getElementById("reports-root");
  const { combo, line, hbars, esc, fmt } = window.lkCharts;

  const PURPOSE = "Build the client report from newsletter, website, search and LinkedIn data, edit it, then export to PDF.";
  const SECTION_ORDER = ["traffic", "search", "newsletter", "linkedin"];
  // `month` holds the period key (a month, quarter, "last90" or "custom:START_END"); the name is historical.
  const state = { month: null, periods: null, data: null, draft: null };
  let seq = 0;
  let built = false;
  let saveTimer = null;

  // ---------- formatting (mirrors src/reports/callouts.ts) ----------
  const trim = (s) => s.replace(/\.0$/, "");
  const trimZeros = (s) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  // Two decimals under 10% so small rates (a 0.98% click rate) keep their precision.
  const pct1 = (v) => `${trimZeros(v * 100 < 10 ? (v * 100).toFixed(2) : (v * 100).toFixed(1))}%`;
  function fmtMetric(v, format) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (format === "pct") return pct1(v);
    if (format === "position") return trim(v.toFixed(1));
    if (format === "seconds") {
      const t = Math.round(v);
      return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    }
    return Math.round(v).toLocaleString("en-US");
  }
  const pctText = (x) => (x === null || x === undefined ? "—" : pct1(x));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u)) ? u : "#");
  const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");

  function chip(m, base, label, full) {
    if (m.value === null || m.value === undefined || base === null || base === undefined) return "";
    let arrow, text, good;
    if (/(^|:)followers$/.test(m.key)) {
      // Follower counts move by a few people: the head-count says more than a percentage.
      const d = m.value - base;
      if (d === 0) return "";
      arrow = d > 0 ? "▲" : "▼";
      text = `${d > 0 ? "+" : "−"}${Math.abs(d).toLocaleString("en-US")}`;
      good = d > 0;
    } else if (m.format === "position") {
      const d = base - m.value;
      if (Math.abs(d) < 0.05) return "";
      arrow = d > 0 ? "▲" : "▼";
      text = `${Math.abs(d).toFixed(1)} places`;
      good = d > 0;
    } else if (m.format === "pct") {
      const d = (m.value - base) * 100;
      if (Math.abs(d) < 0.05) return "";
      arrow = d > 0 ? "▲" : "▼";
      text = `${Math.abs(d).toFixed(1)}%`;
      good = d > 0;
    } else {
      if (base === 0) return "";
      const d = (m.value - base) / base;
      if (Math.abs(d) < 0.0005) return "";
      arrow = d > 0 ? "▲" : "▼";
      text = `${Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)}%`;
      good = d > 0;
    }
    return `<span class="rp-chip ${good ? "is-up" : "is-down"}" title="Compared with ${esc(full || label)}">${arrow} ${text}<em>vs ${esc(label)}</em></span>`;
  }

  /** A count gained over the period (the page's new followers) as the tile's one badge: green when there are some. */
  function gainChip(n) {
    return `<span class="rp-chip ${n > 0 ? "is-up" : ""}" title="New followers in this period">${n > 0 ? "▲ +" : ""}${fmt(n)} new</span>`;
  }

  function tile(m, cmp) {
    const chips = typeof m.gain === "number" ? gainChip(m.gain) : [chip(m, m.prior, cmp.priorLabel, cmp.priorRange), chip(m, m.yoy, cmp.yoyLabel, cmp.yoyRange)].filter(Boolean).join("");
    return `<div class="rp-tile"><span class="rp-tile-label">${esc(m.label)}</span><strong>${esc(fmtMetric(m.value, m.format))}</strong><div class="rp-chips">${chips || `<span class="rp-nochip">${m.value === null ? "no data" : "no comparison"}</span>`}</div></div>`;
  }

  // ---------- shell ----------
  const CUSTOM = "__custom__";
  const isCustom = (p) => typeof p === "string" && p.startsWith("custom:");
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  function build() {
    built = true;
    root.innerHTML = `
      <header class="dash-header rp-toolbar">
        <div><div class="dash-eyebrow">Reports · Monthly</div><h1 class="dash-title">Client Reports</h1><p class="dash-subtitle" id="rp-sub">${PURPOSE}</p></div>
        <div class="rp-controls">
          <label class="rp-month"><span>Period</span><select id="rp-month"></select></label>
          <div class="rp-custom" id="rp-custom" hidden>
            <label class="rp-month"><span>From</span><input type="date" id="rp-from" /></label>
            <label class="rp-month"><span>To</span><input type="date" id="rp-to" /></label>
            <button type="button" class="rp-btn" id="rp-apply">Apply</button>
          </div>
          <button type="button" class="rp-btn" id="rp-refresh" title="Rebuild from live data">↻ Refresh</button>
          <button type="button" class="rp-btn is-primary" id="rp-print">Export PDF</button>
        </div>
        <p class="rp-custom-err" id="rp-custom-err" hidden></p>
      </header>
      <div class="rp-bar rp-toolbar">
        <div class="rp-toggles" id="rp-toggles" aria-label="Sections in the report"></div>
        <span class="rp-status" id="rp-status"></span>
      </div>
      <div id="rp-stage"></div>`;
    root.querySelector("#rp-month").addEventListener("change", (e) => {
      if (e.target.value === CUSTOM) {
        showCustom(true);
        return;
      }
      showCustom(false);
      state.month = e.target.value;
      load();
    });
    root.querySelector("#rp-apply").addEventListener("click", applyCustom);
    root.querySelectorAll("#rp-from, #rp-to").forEach((i) => i.addEventListener("keydown", (e) => e.key === "Enter" && applyCustom()));
    root.querySelector("#rp-refresh").addEventListener("click", () => load());
    root.querySelector("#rp-print").addEventListener("click", () => window.print());
  }

  const customErr = (msg) => {
    const el = root.querySelector("#rp-custom-err");
    el.textContent = msg || "";
    el.hidden = !msg;
  };

  /** Shows the From/To inputs, filled from the current custom range or, failing that, the last 30 complete days. */
  function showCustom(show) {
    root.querySelector("#rp-custom").hidden = !show;
    customErr("");
    if (!show) return;
    const from = root.querySelector("#rp-from");
    const to = root.querySelector("#rp-to");
    const today = state.periods?.today;
    if (today) from.max = to.max = today;
    if (isCustom(state.month)) {
      [from.value, to.value] = state.month.slice("custom:".length).split("_");
    } else if (!from.value || !to.value) {
      to.value = today ? addDays(today, -1) : "";
      from.value = today ? addDays(today, -30) : "";
    }
  }

  function applyCustom() {
    const from = root.querySelector("#rp-from").value;
    const to = root.querySelector("#rp-to").value;
    const today = state.periods?.today;
    const max = state.periods?.maxCustomDays ?? 366;
    if (!from || !to) return customErr("Pick both a start and an end date.");
    if (from > to) return customErr("The start date must be on or before the end date.");
    if (today && to > today) return customErr("The end date can't be in the future.");
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 > max) return customErr(`A custom range can cover at most ${max} days.`);
    customErr("");
    state.month = `custom:${from}_${to}`;
    load();
  }

  const setStatus = (t) => {
    const el = root.querySelector("#rp-status");
    if (el) el.textContent = t;
  };

  async function getJson(url, init) {
    try {
      const r = await fetch(url, init);
      return await r.json();
    } catch (e) {
      return { ok: false, error: e.message || "Network error" };
    }
  }

  function fillPeriods(p) {
    const sel = root.querySelector("#rp-month");
    const opt = (v, label) => `<option value="${esc(v)}">${esc(label)}</option>`;
    sel.innerHTML =
      `<optgroup label="Quick range">${p.rolling.map((x) => opt(x.period, x.label)).join("")}</optgroup>` +
      `<optgroup label="Quarters">${p.quarters.map((x) => opt(x.period, `${x.label}${x.partial ? " (in progress)" : ""}`)).join("")}</optgroup>` +
      `<optgroup label="Months">${p.months.map((x) => opt(x.month, `${x.label}${x.partial ? " (month to date)" : ""}`)).join("")}</optgroup>` +
      `<optgroup label="Other">${opt(CUSTOM, "Custom range…")}</optgroup>`;
  }

  async function load() {
    const token = ++seq;
    const stage = root.querySelector("#rp-stage");
    stage.innerHTML = `<div class="rp-loading" id="rp-loader"></div>`;
    seoLoader.show(stage.firstChild, "reports");
    setStatus("");
    if (!state.periods) {
      const m = await getJson("/api/reports/months");
      if (token !== seq) return;
      if (!m.ok || !m.months || m.months.length === 0) {
        stage.innerHTML = `<div class="dash-card rp-error"><h2 class="dash-empty-title">Couldn't load the period list</h2><p class="dash-empty-body">${esc(m.error || "Try again in a moment.")}</p></div>`;
        return;
      }
      state.periods = m;
      fillPeriods(m);
      // Default to the last completed month — the one a client report is normally about.
      state.month = state.month || (m.months[1] ?? m.months[0]).month;
    }
    const sel = root.querySelector("#rp-month");
    if (isCustom(state.month)) {
      sel.value = CUSTOM;
      showCustom(true);
    } else {
      sel.value = state.month;
    }
    const res = await getJson(`/api/reports/monthly?period=${encodeURIComponent(state.month)}`);
    if (token !== seq) return; // period or client changed meanwhile
    if (!res.ok) {
      stage.innerHTML = `<div class="dash-card rp-error"><h2 class="dash-empty-title">Couldn't build this report</h2><p class="dash-empty-body">${esc(res.error || "Something went wrong.")}</p></div>`;
      return;
    }
    state.data = res;
    state.draft = { hidden: res.draft.hidden || [], callouts: res.draft.callouts || {}, notes: res.draft.notes || {} };
    root.querySelector("#rp-sub").textContent = `${res.report.client.name} · ${res.report.monthLabel} · ${PURPOSE}`;
    render();
  }

  // ---------- rendering ----------
  function render() {
    const { report } = state.data;
    renderToggles(report);
    const stage = root.querySelector("#rp-stage");
    stage.innerHTML = paperHtml(report);
    mountCharts(report);
    wireEditing(report);
  }

  function renderToggles(report) {
    const box = root.querySelector("#rp-toggles");
    box.innerHTML = `<span class="rp-toggles-label">Include</span>${report.sections
      .map((s) => `<button type="button" class="rp-toggle ${state.draft.hidden.includes(s.id) ? "" : "is-on"} ${s.available ? "" : "is-off-data"}" data-sec="${esc(s.id)}" aria-pressed="${!state.draft.hidden.includes(s.id)}">${esc(s.title)}${s.available ? "" : " ·"}</button>`)
      .join("")}`;
    box.querySelectorAll(".rp-toggle").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.dataset.sec;
        const h = state.draft.hidden;
        state.draft.hidden = h.includes(id) ? h.filter((x) => x !== id) : [...h, id];
        scheduleSave();
        render();
      }),
    );
  }

  function paperHtml(r) {
    const accent = /^#[0-9a-f]{6}$/i.test(r.brand.accent) ? r.brand.accent : "#4fa3e3";
    const secs = r.sections.filter((s) => !state.draft.hidden.includes(s.id));
    return `<article class="rp-paper" style="--rp-accent:${accent}">
      <header class="rp-cover">
        <div class="rp-logo">${r.brand.logoUrl ? `<img src="${esc(r.brand.logoUrl)}" alt="" />` : esc(r.client.name.slice(0, 1))}</div>
        <div class="rp-cover-text"><span class="rp-eyebrow">${r.kind === "month" ? "Monthly marketing report" : r.kind === "quarter" ? "Quarterly marketing report" : "Marketing report"}</span><h1>${esc(r.client.name)}</h1><p>${esc(r.monthLabel)}</p></div>
        <div class="rp-cover-meta"><span>Prepared</span><b>${new Date(r.generatedAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</b></div>
      </header>
      ${r.monthToDate ? `<p class="rp-banner"><b>${r.kind === "month" ? "Month to date." : "Period in progress."}</b> ${r.kind === "month" ? "This month" : "This period"} isn't over yet, so no comparisons or call-outs are generated — numbers will keep growing.</p>` : ""}
      ${summaryHtml(r, secs)}
      ${secs.map((s) => sectionHtml(s, r)).join("")}
      <footer class="rp-foot">Compared with ${esc(r.compare.priorRange || r.compare.priorLabel)} and ${esc(r.compare.yoyRange || r.compare.yoyLabel)} where the source has that history. Figures come straight from Google Analytics, Search Console, the newsletter platform and the LinkedIn tracker.</footer>
    </article>`;
  }

  function calloutText(c) {
    return state.draft.callouts[c.id] ?? c.text;
  }

  /** Escapes a sentence and colours each bracketed change: "(up 38%)" green, "(down 5.8%)" red. Editing still works on the plain text. */
  const decorate = (text) => esc(text).replace(/\((up|down) [^)]*\)/g, (m, dir) => `<b class="rp-delta is-${dir}">${m}</b>`);

  const AREA = { traffic: "Website", search: "SEO", newsletter: "Email", linkedin: "LinkedIn" };

  /** `withArea` puts the area name in front (the Highlights list mixes all areas; a section's own list does not need it). */
  function calloutsHtml(list, withArea = false) {
    if (!list.length) return "";
    return `<ul class="rp-callouts">${list
      .map((c) => {
        const edited = c.id in state.draft.callouts;
        return `<li class="rp-callout is-${c.tone}"><i>${c.tone === "down" ? "▼" : c.tone === "up" ? "▲" : "•"}</i>${withArea ? `<b class="rp-area">${esc(AREA[c.section] || c.section)}:</b>` : ""}<span contenteditable="true" spellcheck="true" data-cid="${esc(c.id)}">${decorate(calloutText(c))}</span><button type="button" class="rp-reset" data-reset="${esc(c.id)}" ${edited ? "" : "hidden"} title="Restore the generated sentence">↺</button></li>`;
      })
      .join("")}</ul>`;
  }

  const noteHtml = (id, placeholder) => `<textarea class="rp-note" rows="2" data-note="${esc(id)}" placeholder="${esc(placeholder)}">${esc(state.draft.notes[id] ?? "")}</textarea>`;

  function summaryHtml(r, secs) {
    const glance = [["traffic", "sessions"], ["traffic", "calendlyClicks"], ["traffic", "contactViews"], ["search", "clicks"], ["newsletter", "openRate"], ["linkedin", null]]
      .map(([sid, key]) => {
        const s = secs.find((x) => x.id === sid && x.available);
        if (!s) return "";
        // LinkedIn has one followers figure per person: every person gets a tile, not just whoever is listed first.
        if (sid === "linkedin") {
          const followers = s.metrics.filter((x) => x.key.endsWith(":followers") && x.value !== null);
          if (followers.length) return followers.map((x) => tile(x, r.compare)).join("");
        }
        const m = key ? s.metrics.find((x) => x.key === key) : s.metrics.find((x) => x.value !== null);
        return m ? tile(m, r.compare) : "";
      })
      .join("");
    const shown = r.highlights.filter((c) => secs.some((s) => s.id === c.section));
    return `<section class="rp-section rp-summary"><h2>At a glance</h2>${glance ? `<div class="rp-tiles">${glance}</div>` : ""}${
      shown.length ? `<h3>Highlights</h3>${calloutsHtml(shown, true)}` : `<p class="rp-quiet">No metric moved enough versus the previous period to call out.</p>`
    }${noteHtml("summary", "Add your own summary for the client…")}</section>`;
  }

  function sectionHtml(s, r) {
    const head = `<div class="rp-sec-head"><h2>${esc(s.title)}</h2>${s.partial ? `<span class="rp-partial" title="The last days of the period may not be final yet">latest days still settling</span>` : ""}</div>`;
    if (!s.available) {
      return `<section class="rp-section rp-unavailable" data-sec="${esc(s.id)}">${head}<div class="rp-empty"><b>Not available</b><p>${esc(s.reason || "No data for this section.")}</p></div></section>`;
    }
    const callouts = calloutsHtml(r.callouts.filter((c) => c.section === s.id));
    const body = { traffic: trafficHtml, search: searchHtml, newsletter: newsletterHtml, linkedin: linkedinHtml }[s.id](s, r);
    return `<section class="rp-section" data-sec="${esc(s.id)}">${head}${callouts}${body}${noteHtml(s.id, `Notes on ${s.title.toLowerCase()}…`)}</section>`;
  }

  // A tile with no value is left out of the report (an empty "—" card reads as a mistake to a client). What was left out is
  // listed in a small note that shows on screen only, never in the exported PDF.
  const tiles = (s, r, keys) => {
    const wanted = s.metrics.filter((m) => !keys || keys.includes(m.key));
    const shown = wanted.filter((m) => m.value !== null && m.value !== undefined);
    const missing = wanted.filter((m) => !shown.includes(m));
    return `<div class="rp-tiles">${shown.map((m) => tile(m, r.compare)).join("")}</div>${
      missing.length ? `<p class="rp-missing">Left out, no data from the source: ${missing.map((m) => esc(m.label)).join(", ")}.</p>` : ""
    }`;
  };

  function trafficHtml(s, r) {
    const cal = (s.calendlyByPage || []).length
      ? `<div class="rp-card"><h3>Calendly link clicks <small>where on the site they happened</small></h3>${table(["Page", "Calendly link", "Clicks"], s.calendlyByPage.map((x) => [`<span class="rp-mono" title="${esc(x.page)}">${esc(x.page)}</span>`, `<span class="rp-mono" title="${esc(x.link)}">${esc(calendlyName(x.link))}</span>`, fmt(x.clicks)]), [2])}<p class="rp-defn">These count clicks on Calendly links from the site, not calls actually booked.</p></div>`
      : "";
    return `${tiles(s, r)}
      <p class="rp-defn">An engaged session is a visit that lasted at least 10 seconds, or included a conversion event, or viewed 2 or more pages (Google Analytics' definition).</p>
      <div class="rp-grid-2">
        <div class="rp-card"><h3>Sessions per day</h3><div id="rp-traffic-daily"></div></div>
        <div class="rp-card"><h3>Where visitors came from</h3><div id="rp-traffic-channels"></div></div>
      </div>
      ${cal}
      <div class="rp-card"><h3>Top landing pages</h3>${table(["Page", "Sessions", "Engaged", "Key events"], s.pages.map((p) => [`<span class="rp-mono" title="${esc(p.path)}">${esc(p.path)}</span>`, fmt(p.sessions), pctText(p.engagementRate), fmt(p.keyEvents)]), [1, 2, 3])}</div>`;
  }

  /** A Calendly link's last path part, readable: .../thriveretire/30-minute-touchbase-with-tony -> 30 minute touchbase with tony. */
  function calendlyName(url) {
    const last = String(url).split(/[?#]/)[0].replace(/\/+$/, "").split("/").pop() || "Calendly";
    return last.replace(/-/g, " ");
  }

  function searchHtml(s, r) {
    const rising = s.risingQueries.length
      ? `<div class="rp-card"><h3>Rising queries <small>impressions gained vs ${esc(r.compare.priorLabel)}</small></h3><ul class="rp-rising">${s.risingQueries.map((q) => `<li><span>${esc(q.query)}</span><b>+${fmt(q.gain)}</b><em>${fmt(q.impressions)} impressions${q.priorImpressions ? ` (from ${fmt(q.priorImpressions)})` : " · new"}</em></li>`).join("")}</ul></div>`
      : "";
    return `${tiles(s, r)}${rankingsHtml(s.rankings)}
      <div class="rp-card"><h3>Clicks &amp; impressions per day</h3><div id="rp-search-daily"></div></div>
      <div class="rp-grid-2">
        <div class="rp-card"><h3>Top pages</h3>${table(["Page", "Clicks", "Impr."], s.topPages.map((p) => [`<span class="rp-mono" title="${esc(p.page)}">${esc(p.page.replace(/^https?:\/\/[^/]+/, "") || "/")}</span>`, fmt(p.clicks), fmt(p.impressions)]), [1, 2])}</div>
        <div class="rp-card"><h3>Top queries</h3>${table(["Query", "Clicks", "Impr.", "Pos."], s.topQueries.map((q) => [esc(q.query), fmt(q.clicks), fmt(q.impressions), q.position.toFixed(1)]), [1, 2, 3])}</div>
      </div>${rising}`;
  }

  /** The keywords the agency tracks for the client (Ubersuggest rank tracking): where each stood at the start of the period and where it stands now. */
  function rankingsHtml(k) {
    if (!k || !k.rows.length) return "";
    const pos = (p) => (p === null ? '<span class="rp-dim">100+</span>' : `#${p}`);
    const move = (x) => {
      if (x.start === null && x.end === null) return '<span class="rp-dim">—</span>';
      if (x.start === null) return '<span class="rp-up">▲ new</span>';
      if (x.end === null) return '<span class="rp-down" title="Dropped out of the top 100">▼ out</span>';
      const d = x.start - x.end;
      return d === 0 ? '<span class="rp-dim">–</span>' : `<span class="${d > 0 ? "rp-up" : "rp-down"}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}</span>`;
    };
    const rows = k.rows.map((x) => [`<span title="${esc(x.url || "")}">${esc(x.keyword)}</span>`, x.volume === null ? "—" : fmt(x.volume), pos(x.start), pos(x.end), move(x)]);
    return `<div class="rp-card"><h3>Tracked keyword rankings <small>${fmt(k.top10)} of ${fmt(k.tracked)} in the top 10 · ${fmt(k.improved)} improved · ${fmt(k.declined)} declined</small></h3>${table(["Keyword", "Searches / mo", "Start of period", "Now", "Change"], rows, [1, 2, 3, 4])}<p class="rp-defn">Google positions for the keywords we are working to rank for, from Ubersuggest rank tracking${k.asOf ? `, last checked ${esc(shortDate(k.asOf))}` : ""}. #1 is the top result; 100+ means not in the top 100.</p></div>`;
  }

  function newsletterHtml(s, r) {
    const rows = s.sends.map((x) => [
      `<span class="rp-subject" title="${esc(x.subject)}">${esc(x.subject)}</span><span class="rp-sub">${shortDate(x.sendAt)}${x.variants > 1 ? ` · ${x.variants} audiences` : ""}</span>`,
      x.recipients === null ? "—" : fmt(x.recipients),
      x.openRate === null ? "—" : `<span class="rp-bar-cell">${pctText(x.openRate)}<i style="width:${Math.min(100, x.openRate * 100)}%"></i></span>`,
      x.clickRate === null ? "—" : pctText(x.clickRate),
      x.sessions === null ? "—" : fmt(x.sessions),
    ]);
    return `${tiles(s, r)}<div class="rp-card"><h3>Newsletters sent</h3>${table(["Newsletter", "Sent to", "Open rate", "Click rate", "Site sessions"], rows, [1, 2, 3, 4])}</div>`;
  }

  function linkedinHtml(s, r) {
    const people = s.people
      .filter((p) => p.metrics.some((m) => m.value !== null))
      .map((p) => `<div class="rp-card"><h3>${esc(p.name)}</h3><div class="rp-tiles rp-tiles-sm">${p.metrics.filter((m) => m.value !== null).map((m) => tile(m, r.compare)).join("")}</div>${
        p.topPosts.length ? `<h4>Top posts</h4><ul class="rp-posts">${p.topPosts.map((x) => `<li><a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener">${esc(postTitle(x.url))}</a><b>${fmt(x.impressions ?? x.engagements)} ${x.impressions !== undefined ? "impressions" : "engagements"}</b></li>`).join("")}</ul>` : ""
      }</div>`)
      .join("");
    const pageOk = s.page.metrics.some((m) => m.value !== null);
    const pagePosts = s.page.topPosts || [];
    const page = pageOk ? `<div class="rp-card"><h3>Company page</h3><div class="rp-tiles rp-tiles-sm">${s.page.metrics.filter((m) => m.value !== null).map((m) => tile(m, r.compare)).join("")}</div>${
      pagePosts.length
        ? `<h4>Top posts</h4><ul class="rp-posts">${pagePosts.map((x) => `<li><a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener" title="${esc(x.title)}">${esc(x.title || "LinkedIn post")}</a><b>${fmt(x.impressions)} impressions</b></li>`).join("")}</ul>`
        : `<p class="rp-missing">No company-page posts from this period are in the imported page export.</p>`
    }</div>` : "";
    return `<div class="rp-grid-2">${page}${people}</div>`;
  }

  function postTitle(url) {
    try {
      const m = decodeURIComponent(url).match(/posts\/[^_]+_(.+?)-(?:share|activity|ugcPost)-\d+/i);
      if (m) return m[1].replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
    } catch {}
    return "LinkedIn post";
  }

  /** cells are trusted HTML built above from escaped values; numericCols right-aligns. */
  function table(head, rows, numericCols = []) {
    if (!rows.length) return `<p class="rp-quiet">Nothing to show for this period.</p>`;
    const cls = (i) => (numericCols.includes(i) ? ' class="is-num"' : "");
    return `<table class="rp-table"><thead><tr>${head.map((h, i) => `<th${cls(i)}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c, i) => `<td${cls(i)}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }

  // ---------- charts ----------
  function mountCharts(report) {
    const get = (id) => report.sections.find((s) => s.id === id && s.available && !state.draft.hidden.includes(id));
    const t = get("traffic");
    if (t) {
      line(root.querySelector("#rp-traffic-daily"), { label: "Sessions per day", key: "sessions", color: "var(--rp-accent)", data: t.daily, height: 210, empty: "No daily data." });
      const ch = t.channels.filter((c) => c.sessions > 0);
      hbars(root.querySelector("#rp-traffic-channels"), ch.map((c) => {
        const d = c.priorSessions ? (c.sessions - c.priorSessions) / c.priorSessions : null;
        return { label: c.channel, value: c.sessions, display: `${fmt(c.sessions)}${d === null ? "" : `  ${d >= 0 ? "▲" : "▼"} ${Math.abs(d * 100).toFixed(0)}%`}` };
      }), { color: "var(--rp-accent)" });
    }
    const s = get("search");
    if (s) {
      combo(root.querySelector("#rp-search-daily"), {
        label: "Search clicks and impressions per day", data: s.daily, height: 220,
        bars: [{ key: "clicks", label: "Clicks", color: "var(--rp-accent)" }],
        line: { key: "impressions", label: "Impressions", color: "var(--dash-positive)" },
      });
    }
  }

  // ---------- editing + saving ----------
  function wireEditing(report) {
    const byId = Object.fromEntries(report.callouts.map((c) => [c.id, c]));
    root.querySelectorAll("[data-cid]").forEach((el) => {
      el.addEventListener("input", () => {
        const c = byId[el.dataset.cid];
        const text = el.textContent.trim();
        if (text === c.text || text === "") delete state.draft.callouts[c.id];
        else state.draft.callouts[c.id] = text;
        const reset = el.parentElement.querySelector(".rp-reset");
        reset.hidden = !(c.id in state.draft.callouts);
        scheduleSave();
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          el.blur();
        }
      });
    });
    root.querySelectorAll("[data-reset]").forEach((b) =>
      b.addEventListener("click", () => {
        const c = byId[b.dataset.reset];
        delete state.draft.callouts[c.id];
        b.parentElement.querySelector("[data-cid]").innerHTML = decorate(c.text);
        b.hidden = true;
        scheduleSave();
      }),
    );
    root.querySelectorAll("[data-note]").forEach((ta) => {
      autosize(ta);
      ta.addEventListener("input", () => {
        autosize(ta);
        if (ta.value.trim()) state.draft.notes[ta.dataset.note] = ta.value;
        else delete state.draft.notes[ta.dataset.note];
        scheduleSave();
      });
    });
  }

  // Notes grow with their text so nothing is clipped on screen or in the PDF.
  function autosize(ta) {
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight + 2}px`;
  }
  window.addEventListener("beforeprint", () => root.querySelectorAll("[data-note]").forEach(autosize));

  function scheduleSave() {
    setStatus("Unsaved changes…");
    clearTimeout(saveTimer);
    const snapshot = { month: state.month, clientId: state.data?.clientId, body: JSON.stringify(state.draft) };
    saveTimer = setTimeout(async () => {
      const res = await getJson(`/api/reports/draft?period=${encodeURIComponent(snapshot.month)}&clientId=${encodeURIComponent(snapshot.clientId ?? "")}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: snapshot.body,
      });
      if (snapshot.month !== state.month) return;
      setStatus(res.ok ? "Saved" : `Couldn't save: ${res.error || "error"}`);
    }, 700);
  }

  window.initReportsPage = function initReportsPage() {
    if (!built) build();
    load();
  };
})();
