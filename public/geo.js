// --- GEO view: AI Visibility (Ubersuggest AI Search Visibility) + Citation Lab (live Claude runs) ---
(function () {
  const root = document.getElementById("geo-root");
  if (!root) return;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u)) ? u : "#");
  const num = (n) => Math.round(n).toLocaleString("en-US");
  const pct = (n) => `${Number(n).toFixed(n % 1 === 0 ? 0 : 1)}%`;
  const favicon = (domain) => `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(domain)}`;
  const dateShort = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 2) return "just now";
    if (m < 90) return `${m} min ago`;
    if (m < 60 * 36) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} d ago`;
  };

  // The slow routes run as background jobs (they keep going while the person is elsewhere); the page scorecard list answers with
  // structured errors the job layer would flatten, so it stays a plain request shown on the paw while it runs.
  const JOB_ROUTES = ["/api/geo/visibility", "/api/geo/prompts", "/api/geo/run", "/api/geo/explain", "/api/geo/page/competitor", "/api/geo/page/analyze"];
  async function api(url, body) {
    const path = url.split("?")[0];
    if (JOB_ROUTES.includes(path)) return catJobs.run(url, body, { tool: "geo", method: body === undefined ? "GET" : "POST" });
    const request = plainApi(url, body);
    return path === "/api/geo/pages" ? catJobs.trackLocal(request, { tool: "geo", label: "Page scorecard" }) : request;
  }
  async function plainApi(url, body) {
    const res = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await res.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`Server returned a non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok || payload.ok === false) throw new Error(payload.error || `Request failed (HTTP ${res.status})`);
    return payload;
  }

  const PROVIDERS = {
    openai: { label: "ChatGPT", glyph: "C", hue: "#10a37f" },
    gemini: { label: "Gemini", glyph: "G", hue: "#7b8cff" },
    google_aio: { label: "Google AI Overviews", glyph: "AI", hue: "#f5a04a" },
  };
  const provider = (key) => PROVIDERS[key] || { label: key, glyph: String(key || "?").slice(0, 1).toUpperCase(), hue: "#8b93a1" };

  const brandHue = (name) => {
    let h = 0;
    for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
    return h;
  };
  const brandDot = (name, big) =>
    `<span class="geo-dot${big ? " is-big" : ""}" style="--h:${brandHue(name)}">${esc(String(name).trim().slice(0, 1).toUpperCase())}</span>`;

  // ---------- state ----------
  const state = {
    clientId: null,
    ctx: null,
    tab: "visibility",
    vis: { status: "idle", data: null, fetchedAt: null, error: null, filter: "", onlyOwn: false, showAllBrands: false, open: new Set() },
    lab: { topic: "", status: "idle", prompts: [], error: null, selected: -1, runs: {}, explains: {}, view: "citations", filter: "all" },
  };
  let built = false;
  let timers = [];
  const clearTimers = () => {
    timers.forEach(clearInterval);
    timers = [];
  };

  // ---------- shell ----------
  function build() {
    built = true;
    root.innerHTML = `
      <header class="geo-hero">
        <div class="geo-hero-text">
          <div class="geo-eyebrow"><span class="geo-eyebrow-dot"></span>GEO · generative engine optimization</div>
          <h1 class="geo-title">How AI assistants see <span class="geo-client" id="geo-client"></span></h1>
          <p class="geo-sub">Track whether ChatGPT, Gemini and Claude mention and cite this client, and learn what the pages that get cited do differently.</p>
        </div>
        <div class="geo-seg" id="geo-seg" role="tablist">
          <span class="geo-seg-pill" id="geo-seg-pill"></span>
          <button type="button" class="geo-seg-btn is-active" role="tab" data-tab="visibility">AI Visibility</button>
          <button type="button" class="geo-seg-btn" role="tab" data-tab="lab">Citation Lab</button>
          <button type="button" class="geo-seg-btn" role="tab" data-tab="scorecard">Page Scorecard</button>
        </div>
      </header>
      <section id="geo-visibility"></section>
      <section id="geo-lab" hidden></section>
      <section id="geo-scorecard" hidden></section>`;
    root.querySelectorAll(".geo-seg-btn").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
    renderLabShell();
    window.geoScorecard.mount(document.getElementById("geo-scorecard"), {
      api,
      esc,
      favicon,
      num,
      testPrompt: (text) => {
        labAddPrompt(text, "tracked");
        setTab("lab");
      },
    });
    window.addEventListener("resize", movePill);
  }

  function movePill() {
    const active = root.querySelector(".geo-seg-btn.is-active");
    const pill = document.getElementById("geo-seg-pill");
    if (active && pill) {
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.transform = `translateX(${active.offsetLeft - 4}px)`;
    }
  }

  function setTab(tab) {
    state.tab = tab;
    root.querySelectorAll(".geo-seg-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === tab));
    document.getElementById("geo-visibility").hidden = tab !== "visibility";
    document.getElementById("geo-lab").hidden = tab !== "lab";
    document.getElementById("geo-scorecard").hidden = tab !== "scorecard";
    if (tab === "scorecard") window.geoScorecard.show();
    movePill();
    if (tab === "visibility" && state.vis.status === "idle") loadVisibility(false);
  }

  function renderClientChip() {
    const el = document.getElementById("geo-client");
    const c = state.ctx;
    el.innerHTML = c ? `<img src="${favicon(c.domain)}" alt="" /><span>${esc(c.name)}</span>` : "";
  }

  // =====================================================================
  //  AI VISIBILITY
  // =====================================================================
  async function loadVisibility(refresh) {
    const v = state.vis;
    v.status = "loading";
    v.error = null;
    renderVisibility();
    try {
      const res = await api(`/api/geo/visibility${refresh ? "?refresh=1" : ""}`);
      v.data = res.data;
      v.fetchedAt = res.fetchedAt;
      v.status = "ready";
    } catch (err) {
      v.status = "error";
      v.error = err.message;
    }
    renderVisibility();
  }

  const ring = (value, color, label, sub, big) => {
    const r = 34;
    const c = 2 * Math.PI * r;
    return `<div class="geo-ring-card">
      <svg viewBox="0 0 84 84" class="geo-ring" aria-hidden="true">
        <circle cx="42" cy="42" r="${r}" class="geo-ring-bg"/>
        <circle cx="42" cy="42" r="${r}" class="geo-ring-fg" style="stroke:${color}" stroke-dasharray="${c}" stroke-dashoffset="${c}" data-target="${c * (1 - Math.max(0, Math.min(100, value)) / 100)}"/>
      </svg>
      <div class="geo-ring-body"><div class="geo-ring-label">${esc(label)}</div><div class="geo-ring-value">${big}</div><div class="geo-ring-sub">${sub}</div></div>
    </div>`;
  };

  function insightLine(d) {
    const top = d.brands.filter((b) => !b.isUser).sort((a, b) => b.visibility - a.visibility)[0];
    if (d.totals.answers === 0) return `No AI answers have been collected for ${esc(d.brandName)} yet. Ubersuggest fills this in at its next scheduled update.`;
    if (d.mentions === 0)
      return `<b>${esc(d.brandName)}</b> appeared in <b>0 of ${num(d.totals.answers)}</b> tracked AI answers.${top ? ` <b>${esc(top.name)}</b> leads with ${pct(top.visibility)} visibility.` : ""}`;
    return `<b>${esc(d.brandName)}</b> appeared in <b>${pct(d.visibility)}</b> of ${num(d.totals.answers)} tracked AI answers (${num(d.mentions)} mentions, ${pct(d.shareOfVoice)} share of voice).${top && top.visibility > d.visibility ? ` <b>${esc(top.name)}</b> leads with ${pct(top.visibility)}.` : ""}`;
  }

  function renderVisibility() {
    const el = document.getElementById("geo-visibility");
    const v = state.vis;
    if (v.status === "idle" || v.status === "loading") {
      el.innerHTML = `<div class="geo-state"><div class="geo-orbit"><span></span><span></span><span></span></div>
        <div class="geo-state-title">Reading AI Search Visibility</div>
        <div class="geo-state-sub">Pulling tracked prompts and brand rankings from Ubersuggest. This takes about a minute the first time.</div></div>`;
      return;
    }
    if (v.status === "error") {
      el.innerHTML = `<div class="geo-state is-error"><div class="geo-state-title">Couldn't load AI Visibility</div><div class="geo-state-sub">${esc(v.error)}</div>
        <button type="button" class="geo-btn" id="geo-vis-retry">Try again</button></div>`;
      document.getElementById("geo-vis-retry").addEventListener("click", () => loadVisibility(true));
      return;
    }
    const d = v.data;
    if (!d.hasBrand) {
      el.innerHTML = `<div class="geo-state"><div class="geo-state-title">No AI Search Visibility brand for ${esc(state.ctx.domain)}</div>
        <div class="geo-state-sub">Set the brand up in Ubersuggest (AI Search Visibility) with a topic and a few prompts, and its tracking will appear here. You can still test prompts live in Citation Lab.</div>
        <button type="button" class="geo-btn" id="geo-to-lab">Open Citation Lab</button></div>`;
      document.getElementById("geo-to-lab").addEventListener("click", () => setTab("lab"));
      return;
    }

    const tracked = (d.promptsUpdatedAt && dateShort(d.promptsUpdatedAt + "T00:00:00")) || null;
    const providers = d.byProvider.length ? d.byProvider : [];
    const intents = Object.entries(d.intents || {}).filter(([, n]) => n > 0);
    const intentTotal = intents.reduce((s, [, n]) => s + n, 0) || 1;
    const INTENT_COLORS = { informational: "#4fa3e3", commercial: "#e0a458", navigational: "#9aa1ac", transactional: "#7fc49a" };

    el.innerHTML = `
      <div class="geo-status">
        <div class="geo-status-left"><span class="geo-live"></span><b>Tracked by Ubersuggest</b>
          ${providers.map((p) => `<span class="geo-chip" style="--c:${provider(p.provider).hue}"><i>${esc(provider(p.provider).glyph)}</i>${esc(provider(p.provider).label)}</span>`).join("")}</div>
        <div class="geo-status-right">${tracked ? `Prompts set ${esc(tracked)} · ` : ""}refreshes ${esc((d.frequency || "monthly").toLowerCase())} · loaded ${esc(ago(v.fetchedAt))}
          <button type="button" class="geo-btn is-small" id="geo-vis-refresh">Refresh</button></div>
      </div>

      <div class="geo-insight"><span class="geo-insight-icon">✦</span><p>${insightLine(d)}</p></div>

      <div class="geo-rings">
        ${ring(d.visibility, "var(--dash-accent)", "Brand visibility", `${num(d.mentions)} mentions in ${num(d.totals.answers)} answers`, pct(d.visibility))}
        ${ring(d.shareOfVoice, "var(--dash-positive)", "Share of voice", `of all brand mentions across ${num(d.totals.competitors)} brands`, pct(d.shareOfVoice))}
        ${ring(d.averageRank ? Math.max(8, 100 - (d.averageRank - 1) * 12) : 0, "var(--dash-good)", "Average rank", d.averageRank ? "position when mentioned" : "not mentioned yet", d.averageRank ? `#${Number(d.averageRank).toFixed(1)}` : "—")}
        ${ring(d.sentiment && d.sentiment.score != null ? d.sentiment.score : 0, "#b58cff", "Sentiment", d.sentiment ? esc(d.sentiment.label || "") : "no mentions to rate", d.sentiment && d.sentiment.score != null ? `${d.sentiment.score}` : "—")}
      </div>

      <div class="geo-grid">
        <div class="geo-card">
          <div class="geo-card-head"><h2>By AI assistant</h2><span>visibility of ${esc(d.brandName)}</span></div>
          ${
            providers.length
              ? providers
                  .map((p) => {
                    const pv = provider(p.provider);
                    return `<div class="geo-prow"><span class="geo-pglyph" style="--c:${pv.hue}">${esc(pv.glyph)}</span>
                      <div class="geo-pmain"><div class="geo-pline"><b>${esc(pv.label)}</b><span>${pct(p.visibility)} · ${num(p.mentions)} mentions${p.averageRank ? ` · rank #${Number(p.averageRank).toFixed(1)}` : ""}</span></div>
                      <div class="geo-track"><i style="--w:${Math.max(p.visibility, p.visibility > 0 ? 2 : 0)}%;--c:${pv.hue}"></i></div></div></div>`;
                  })
                  .join("")
              : `<p class="geo-muted">No per-assistant breakdown yet.</p>`
          }
          ${
            intents.length
              ? `<div class="geo-subhead">Intent of the tracked prompts (share of prompts)</div>
                 <div class="geo-stack">${intents.map(([k, n]) => `<i title="${esc(k)} ${n}%" style="--w:${(n / intentTotal) * 100}%;--c:${INTENT_COLORS[k] || "#9aa1ac"}"></i>`).join("")}</div>
                 <div class="geo-legend">${intents.map(([k, n]) => `<span><i style="background:${INTENT_COLORS[k] || "#9aa1ac"}"></i>${esc(k)} ${Math.round(n)}%</span>`).join("")}</div>`
              : ""
          }
        </div>

        <div class="geo-card">
          <div class="geo-card-head"><h2>Who AI recommends instead</h2>
            <button type="button" class="geo-link" id="geo-brands-toggle">${v.showAllBrands ? "Show top 10" : `Show all ${d.brands.length}`}</button></div>
          <div id="geo-leaderboard"></div>
          ${d.brandsNote ? `<p class="geo-fine">${esc(d.brandsNote)}</p>` : ""}
        </div>
      </div>

      <div class="geo-card">
        <div class="geo-card-head"><h2>Tracked prompts</h2><span>${num(d.prompts.length)} of ${d.limits ? num(d.limits.prompts) : "?"} slots used</span></div>
        <div class="geo-tools">
          <label class="geo-search"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5 17 17"/></svg>
            <input id="geo-prompt-filter" type="search" placeholder="Filter prompts" value="${esc(v.filter)}" /></label>
          <button type="button" class="geo-toggle${v.onlyOwn ? " is-on" : ""}" id="geo-only-own">Only where ${esc(d.brandName.split(" ")[0])} appears</button>
        </div>
        <div id="geo-prompt-list"></div>
      </div>`;

    document.getElementById("geo-vis-refresh").addEventListener("click", () => loadVisibility(true));
    document.getElementById("geo-brands-toggle").addEventListener("click", () => {
      v.showAllBrands = !v.showAllBrands;
      renderVisibility();
    });
    document.getElementById("geo-only-own").addEventListener("click", () => {
      v.onlyOwn = !v.onlyOwn;
      document.getElementById("geo-only-own").classList.toggle("is-on", v.onlyOwn);
      renderPromptList();
    });
    document.getElementById("geo-prompt-filter").addEventListener("input", (e) => {
      v.filter = e.target.value;
      renderPromptList();
    });
    renderLeaderboard();
    renderPromptList();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        el.querySelectorAll(".geo-ring-fg").forEach((c) => c.setAttribute("stroke-dashoffset", c.dataset.target));
        el.querySelectorAll(".geo-track i, .geo-stack i, .geo-bar i").forEach((i) => i.classList.add("is-in"));
      }),
    );
  }

  function renderLeaderboard() {
    const d = state.vis.data;
    const sorted = [...d.brands].sort((a, b) => b.visibility - a.visibility || b.mentions - a.mentions);
    const limit = state.vis.showAllBrands ? sorted.length : 10;
    const shown = sorted.slice(0, limit);
    const user = sorted.find((b) => b.isUser);
    const userRank = user ? sorted.indexOf(user) + 1 : 0;
    const max = Math.max(1, ...sorted.map((b) => b.visibility));
    const row = (b, i) => `<div class="geo-brow${b.isUser ? " is-user" : ""}" style="--d:${i * 40}ms" title="${esc(b.name)}: ${pct(b.visibility)} visibility, ${num(b.mentions)} mentions">
      <span class="geo-rank">${i + 1}</span>${brandDot(b.name)}
      <span class="geo-bname">${esc(b.name)}${b.isUser ? ` <em>You</em>` : ""}</span>
      <span class="geo-bar"><i style="--w:${(b.visibility / max) * 100}%"></i></span>
      <span class="geo-bval">${pct(b.visibility)}</span></div>`;
    let html = shown.map((b, i) => row(b, sorted.indexOf(b))).join("");
    if (user && userRank > limit) html += `<div class="geo-gap">···</div>` + row(user, userRank - 1);
    document.getElementById("geo-leaderboard").innerHTML = html || `<p class="geo-muted">No brand data yet.</p>`;
  }

  function renderPromptList() {
    const d = state.vis.data;
    const v = state.vis;
    const q = v.filter.trim().toLowerCase();
    const list = d.prompts
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => (!q || p.text.toLowerCase().includes(q)) && (!v.onlyOwn || p.mentions > 0));
    const el = document.getElementById("geo-prompt-list");
    if (!list.length) {
      el.innerHTML = `<p class="geo-muted geo-pad">${v.onlyOwn ? "No tracked prompt mentions this brand yet." : "No prompts match."}</p>`;
      return;
    }
    el.innerHTML = list
      .map(({ p, i }) => {
        const open = v.open.has(i);
        const brands = [...p.brandsFound].sort((a, b) => b.visibility - a.visibility);
        const maxB = Math.max(1, ...brands.map((b) => b.visibility));
        return `<div class="geo-prompt${open ? " is-open" : ""}" data-i="${i}">
          <button type="button" class="geo-prompt-head" aria-expanded="${open}">
            <span class="geo-prompt-text">${esc(p.text)}</span>
            <span class="geo-prompt-meta">
              ${p.intents.map((t) => `<span class="geo-tag">${esc(t)}</span>`).join("")}
              <span class="geo-faces">${brands.slice(0, 3).map((b) => brandDot(b.name)).join("")}${brands.length > 3 ? `<em>+${brands.length - 3}</em>` : ""}</span>
              <span class="geo-you ${p.mentions > 0 ? "is-in" : ""}">${p.mentions > 0 ? (p.rank ? `You · #${Number(p.rank).toFixed(1)}` : "You · mentioned") : "Not mentioned"}</span>
              <svg class="geo-caret" viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5 6 7.5 9 4.5"/></svg>
            </span>
          </button>
          <div class="geo-prompt-body"><div>
            ${
              brands.length
                ? `<div class="geo-subhead">Brands the AI named (${num(p.answers)} answers)</div>` +
                  brands
                    .slice(0, 8)
                    .map(
                      (b) => `<div class="geo-brow is-compact">${brandDot(b.name)}<span class="geo-bname">${esc(b.name)}</span>
                        <span class="geo-bar"><i class="is-in" style="--w:${(b.visibility / maxB) * 100}%"></i></span><span class="geo-bval">${pct(b.visibility)}</span></div>`,
                    )
                    .join("")
                : `<p class="geo-muted">No brands recorded for this prompt yet.</p>`
            }
            <button type="button" class="geo-btn is-small is-ghost" data-lab="${i}">Test this prompt live in Citation Lab →</button>
          </div></div>
        </div>`;
      })
      .join("");
    el.querySelectorAll(".geo-prompt-head").forEach((h) =>
      h.addEventListener("click", () => {
        const i = Number(h.closest(".geo-prompt").dataset.i);
        v.open.has(i) ? v.open.delete(i) : v.open.add(i);
        h.closest(".geo-prompt").classList.toggle("is-open", v.open.has(i));
        h.setAttribute("aria-expanded", v.open.has(i));
      }),
    );
    el.querySelectorAll("[data-lab]").forEach((b) =>
      b.addEventListener("click", () => {
        labAddPrompt(d.prompts[Number(b.dataset.lab)].text);
        setTab("lab");
      }),
    );
  }

  // =====================================================================
  //  CITATION LAB
  // =====================================================================
  const TYPE_INFO = {
    gov: { label: "Government", color: "#7fc49a" },
    edu: { label: "Education", color: "#b58cff" },
    org: { label: "Nonprofit / org", color: "#4fd1c5" },
    com: { label: "Commercial", color: "#6c87a8" },
  };
  const domainType = (d) => (/\.(gov|mil)(\.|$)/.test(d) ? "gov" : /\.edu(\.|$)/.test(d) ? "edu" : /\.org(\.|$)/.test(d) ? "org" : "com");
  const RECENT_KEY = "geo-recent-topics";
  const recentTopics = () => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) || "{}")[state.clientId] || [];
    } catch {
      return [];
    }
  };
  const saveRecent = (t) => {
    try {
      const all = JSON.parse(localStorage.getItem(RECENT_KEY) || "{}");
      all[state.clientId] = [t, ...(all[state.clientId] || []).filter((x) => x !== t)].slice(0, 5);
      localStorage.setItem(RECENT_KEY, JSON.stringify(all));
    } catch {
      /* storage is a nicety only */
    }
  };

  function renderLabShell() {
    document.getElementById("geo-lab").innerHTML = `
      <div class="geo-lab-hero">
        <div class="geo-lab-copy"><h2>Test what AI actually cites</h2>
          <p>Enter a topic. Claude writes five prompts real people would ask, then runs any of them live with web search and shows every page that came back, whoever it belongs to.</p></div>
        <form class="geo-ask" id="geo-ask" autocomplete="off">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5 17 17"/></svg>
          <input id="geo-topic" type="text" placeholder="A topic or keyword, e.g. TSP withdrawal strategies" />
          <button type="submit" class="geo-btn is-primary" id="geo-gen">Generate prompts</button>
        </form>
        <div class="geo-recent" id="geo-recent"></div>
        <form class="geo-own" id="geo-own" autocomplete="off">
          <label for="geo-own-text">Or test your own prompt</label>
          <div class="geo-own-row"><input id="geo-own-text" type="text" placeholder="Write the exact question a person would ask an AI assistant" />
          <button type="submit" class="geo-btn" id="geo-own-go">Run my prompt</button></div>
        </form>
      </div>
      <div id="geo-lab-body"></div>`;
    document.getElementById("geo-own").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("geo-own-text");
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      labAddPrompt(text, "custom");
    });
    document.getElementById("geo-ask").addEventListener("submit", (e) => {
      e.preventDefault();
      generatePrompts(document.getElementById("geo-topic").value);
    });
  }

  function renderRecent() {
    const el = document.getElementById("geo-recent");
    const r = recentTopics();
    el.innerHTML = r.length ? `<span>Recent</span>${r.map((t) => `<button type="button" class="geo-pill" data-t="${esc(t)}">${esc(t)}</button>`).join("")}` : "";
    el.querySelectorAll("[data-t]").forEach((b) =>
      b.addEventListener("click", () => {
        document.getElementById("geo-topic").value = b.dataset.t;
        generatePrompts(b.dataset.t);
      }),
    );
  }

  async function generatePrompts(topicRaw) {
    const topic = topicRaw.trim();
    const L = state.lab;
    if (!topic || L.status === "loading") return;
    L.topic = topic;
    L.status = "loading";
    L.error = null;
    L.selected = -1;
    document.getElementById("geo-gen").disabled = true;
    renderLabBody();
    try {
      const res = await api("/api/geo/prompts", { topic });
      L.prompts = [...L.prompts.filter((p) => p.intent === "custom" || p.intent === "tracked"), ...res.prompts];
      L.status = "ready";
      saveRecent(topic);
      renderRecent();
    } catch (err) {
      L.status = "error";
      L.error = err.message;
    }
    document.getElementById("geo-gen").disabled = false;
    renderLabBody();
  }

  function labAddPrompt(text, intent = "tracked") {
    const L = state.lab;
    let idx = L.prompts.findIndex((p) => p.text === text);
    if (idx < 0) {
      L.prompts.unshift({ text, intent });
      idx = 0;
    }
    L.status = "ready";
    L.selected = idx;
    renderLabBody();
    runPrompt(idx, false);
  }

  const runKey = (i) => state.lab.prompts[i].text;

  async function runPrompt(i, refresh) {
    const L = state.lab;
    const key = runKey(i);
    const entry = L.runs[key];
    if (entry && entry.status === "running") return;
    if (entry && entry.status === "done" && !refresh) return;
    L.runs[key] = { status: "running", startedAt: Date.now() };
    delete L.explains[key];
    renderLabBody();
    try {
      const res = await api("/api/geo/run", { prompt: key, refresh: Boolean(refresh) });
      L.runs[key] = { status: "done", data: res };
    } catch (err) {
      L.runs[key] = { status: "error", error: err.message };
    }
    renderLabBody();
  }

  async function explain(i) {
    const L = state.lab;
    const key = runKey(i);
    const run = L.runs[key];
    if (!run || run.status !== "done") return;
    const cur = L.explains[key];
    if (cur && cur.status === "running") return;
    L.explains[key] = { status: "running", startedAt: Date.now() };
    renderLabBody();
    try {
      const res = await api("/api/geo/explain", {
        prompt: key,
        sources: run.data.sources.map((s) => ({ url: s.url, title: s.title, cited: s.cited })),
        ownCited: run.data.ownCited,
        ownSurfaced: run.data.ownSurfaced,
      });
      L.explains[key] = { status: "done", analysis: res.analysis };
    } catch (err) {
      L.explains[key] = { status: "error", error: err.message };
    }
    renderLabBody();
  }

  function verdictOf(data) {
    if (data.ownCited) return { tone: "win", title: `${data.client.name} was cited`, sub: "Claude relied on a page from this site in its answer." };
    if (data.ownSurfaced) return { tone: "warn", title: "Your site surfaced but wasn't cited", sub: "A page from this site came back in the search results, but the answer didn't use it." };
    return { tone: "miss", title: "Your site wasn't in the results", sub: "None of the pages Claude found for this prompt belong to this client. The cards below show who got the citations instead." };
  }

  function renderLabBody() {
    const L = state.lab;
    const el = document.getElementById("geo-lab-body");
    clearTimers();
    if (L.status === "idle") {
      el.innerHTML = "";
      return;
    }
    if (L.status === "loading") {
      el.innerHTML = `<div class="geo-state"><div class="geo-orbit"><span></span><span></span><span></span></div>
        <div class="geo-state-title">Writing five prompts for "${esc(L.topic)}"</div><div class="geo-state-sub">Phrased the way people actually talk to an assistant.</div></div>`;
      return;
    }
    if (L.status === "error") {
      el.innerHTML = `<div class="geo-state is-error"><div class="geo-state-title">Couldn't generate prompts</div><div class="geo-state-sub">${esc(L.error)}</div></div>`;
      return;
    }
    el.innerHTML = `<div class="geo-lab-grid">
      <aside class="geo-rail"><div class="geo-rail-head"><span>Prompts for</span><b>${esc(L.topic || "Your prompts")}</b></div><div id="geo-cards"></div>
        <p class="geo-fine">Each run is one live Claude search and uses some of your Claude usage, so prompts only run when you click one. Results are saved for a week.</p></aside>
      <div class="geo-result" id="geo-result"></div></div>`;
    renderPromptCards();
    renderResult();
  }

  function renderPromptCards() {
    const L = state.lab;
    document.getElementById("geo-cards").innerHTML = L.prompts
      .map((p, i) => {
        const run = L.runs[p.text];
        let status = `<span class="geo-pstatus">Run in Claude <b>→</b></span>`;
        if (run && run.status === "running") status = `<span class="geo-pstatus is-run"><i></i><i></i><i></i> searching</span>`;
        if (run && run.status === "error") status = `<span class="geo-pstatus is-err">Failed · click to retry</span>`;
        if (run && run.status === "done") {
          const d = run.data;
          const cls = d.ownCited ? "is-win" : d.ownSurfaced ? "is-warn" : "is-miss";
          status = `<span class="geo-pstatus ${cls}">${d.ownCited ? "Cited ✓" : d.ownSurfaced ? "Surfaced" : "Not cited"}</span><span class="geo-pcount">${d.sources.filter((s) => s.cited).length} cited · ${d.sources.length} found</span>`;
        }
        return `<button type="button" class="geo-pcard${L.selected === i ? " is-selected" : ""}" data-i="${i}" style="--d:${i * 60}ms">
          <span class="geo-pnum">${i + 1}</span>
          <span class="geo-pbody"><span class="geo-ptext">${esc(p.text)}</span>
            <span class="geo-pfoot">${p.intent ? `<span class="geo-tag">${esc(p.intent)}</span>` : ""}${status}</span></span></button>`;
      })
      .join("");
    document.querySelectorAll(".geo-pcard").forEach((c) =>
      c.addEventListener("click", () => {
        const i = Number(c.dataset.i);
        L.selected = i;
        const run = L.runs[runKey(i)];
        if (!run || run.status === "error") runPrompt(i, false);
        else {
          renderPromptCards();
          renderResult();
        }
      }),
    );
  }

  const RUN_STEPS = ["Searching the web", "Reading the results", "Choosing sources", "Writing the answer"];

  function renderResult() {
    const L = state.lab;
    const el = document.getElementById("geo-result");
    if (!el) return;
    clearTimers();
    if (L.selected < 0) {
      el.innerHTML = `<div class="geo-empty"><svg viewBox="0 0 120 90" width="120" height="90" fill="none" aria-hidden="true">
        <rect x="14" y="14" width="64" height="44" rx="10" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M26 30h40M26 40h26" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".55"/>
        <circle cx="86" cy="58" r="16" stroke="var(--dash-accent)" stroke-width="2.4"/><path d="m98 70 12 12" stroke="var(--dash-accent)" stroke-width="2.6" stroke-linecap="round"/><path d="M80 58h12M86 52v12" stroke="var(--dash-accent)" stroke-width="2" stroke-linecap="round" opacity=".7"/></svg>
        <h3>Pick a prompt to run</h3><p>Claude will search the web for it and every page it finds will show up here, cited or not.</p></div>`;
      return;
    }
    const prompt = L.prompts[L.selected];
    const run = L.runs[prompt.text];
    const bubble = `<div class="geo-bubble"><span class="geo-bubble-who">Prompt</span>${esc(prompt.text)}</div>`;
    if (!run) {
      el.innerHTML = bubble;
      return;
    }
    if (run.status === "running") {
      el.innerHTML = `${bubble}<div class="geo-running"><div class="geo-radar"><span></span><span></span><span></span></div>
        <div><div class="geo-run-title" id="geo-run-step">${RUN_STEPS[0]}…</div><div class="geo-run-sub">Claude is running a live web search. This usually takes 30 to 90 seconds. <b id="geo-run-time">0:00</b></div></div></div>
        <div class="geo-skel"><i></i><i></i><i></i><i></i></div>`;
      const t0 = run.startedAt;
      timers.push(
        setInterval(() => {
          const s = Math.floor((Date.now() - t0) / 1000);
          const time = document.getElementById("geo-run-time");
          const step = document.getElementById("geo-run-step");
          if (time) time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
          if (step) step.textContent = `${RUN_STEPS[Math.min(RUN_STEPS.length - 1, Math.floor(s / 14))]}…`;
        }, 500),
      );
      return;
    }
    if (run.status === "error") {
      el.innerHTML = `${bubble}<div class="geo-state is-error"><div class="geo-state-title">That run failed</div><div class="geo-state-sub">${esc(run.error)}</div>
        <button type="button" class="geo-btn" id="geo-retry">Try again</button></div>`;
      document.getElementById("geo-retry").addEventListener("click", () => runPrompt(L.selected, true));
      return;
    }

    const d = run.data;
    const verdict = verdictOf(d);
    const cited = d.sources.filter((s) => s.cited);
    const domains = new Set(d.sources.map((s) => s.domain));
    const mix = {};
    cited.forEach((s) => (mix[domainType(s.domain)] = (mix[domainType(s.domain)] || 0) + 1));
    const mixTotal = cited.length || 1;
    const exp = L.explains[prompt.text];
    const view = L.view;
    const filtered = d.sources
      .filter((s) => (L.filter === "cited" ? s.cited : L.filter === "surfaced" ? !s.cited : true))
      .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.cited) - Number(a.cited) || a.rank - b.rank);
    const expMap = {};
    if (exp && exp.status === "done") exp.analysis.sources.forEach((s) => (expMap[s.url.replace(/\/+$/, "")] = s));

    el.innerHTML = `${bubble}
      <div class="geo-verdict is-${verdict.tone}">
        <div class="geo-verdict-icon">${verdict.tone === "win" ? "✓" : verdict.tone === "warn" ? "!" : "✕"}</div>
        <div class="geo-verdict-text"><h3>${esc(verdict.title)}</h3><p>${esc(verdict.sub)}</p></div>
        <div class="geo-verdict-meta">Sampled ${esc(ago(d.ranAt))}${d.cached ? " · saved result" : ""}<button type="button" class="geo-btn is-small is-ghost" id="geo-rerun">Re-run</button></div>
      </div>
      <div class="geo-stats">
        <div><b>${cited.length}</b><span>pages cited</span></div><div><b>${d.sources.length}</b><span>pages found</span></div>
        <div><b>${domains.size}</b><span>domains</span></div><div><b>${d.queries.length}</b><span>searches run</span></div>
        <div class="geo-mix"><span>Who gets cited</span><div class="geo-stack">${Object.entries(mix)
          .map(([k, n]) => `<i title="${TYPE_INFO[k].label}: ${n}" style="--w:${(n / mixTotal) * 100}%;--c:${TYPE_INFO[k].color}"></i>`)
          .join("") || "<i style='--w:100%;--c:var(--dash-card-border)'></i>"}</div>
          <div class="geo-legend">${Object.entries(mix).map(([k, n]) => `<span><i style="background:${TYPE_INFO[k].color}"></i>${TYPE_INFO[k].label} ${n}</span>`).join("")}</div></div>
      </div>
      <div class="geo-subtabs">
        ${["citations", "answer", "searches"].map((t) => `<button type="button" class="geo-subtab${view === t ? " is-active" : ""}" data-v="${t}">${{ citations: `Citations <em>${d.sources.length}</em>`, answer: "Answer", searches: `Searches <em>${d.queries.length}</em>` }[t]}</button>`).join("")}
      </div>
      <div id="geo-view"></div>`;

    document.getElementById("geo-rerun").addEventListener("click", () => runPrompt(L.selected, true));
    el.querySelectorAll(".geo-subtab").forEach((b) =>
      b.addEventListener("click", () => {
        L.view = b.dataset.v;
        renderResult();
      }),
    );

    const v = document.getElementById("geo-view");
    if (view === "answer") {
      v.innerHTML = `<div class="geo-answer seo-brief-body">${typeof seoMarkdownToHtml === "function" ? seoMarkdownToHtml(d.answer) : `<p>${esc(d.answer)}</p>`}</div>`;
      return;
    }
    if (view === "searches") {
      v.innerHTML = d.queries.length
        ? `<ol class="geo-queries">${d.queries.map((q) => `<li><span>${esc(q)}</span></li>`).join("")}</ol>`
        : `<p class="geo-muted geo-pad">No search queries were recorded for this run.</p>`;
      return;
    }

    // citations view: analysis call-to-action, filters, cards
    let analysisHtml = "";
    if (!exp || exp.status === "error") {
      analysisHtml = `<div class="geo-why"><div><h4>Why did these pages win?</h4><p>Claude reads the top cited pages and explains what each did right, then lists what ${esc(d.client.name)}'s content needs to compete.</p>
        ${exp && exp.status === "error" ? `<p class="geo-err">${esc(exp.error)}</p>` : ""}</div>
        <button type="button" class="geo-btn is-primary" id="geo-explain">Analyze the winners</button></div>`;
    } else if (exp.status === "running") {
      analysisHtml = `<div class="geo-why is-running"><div><h4>Reading the cited pages…</h4><p>Claude is opening up to five pages and comparing how they're written. This takes a minute or two. <b id="geo-exp-time">0:00</b></p><div class="geo-progress"><i></i></div></div></div>`;
    } else {
      const a = exp.analysis;
      analysisHtml = `<div class="geo-analysis"><div class="geo-analysis-sum"><span class="geo-insight-icon">✦</span><p>${esc(a.summary)}</p></div>
        ${a.gaps.length ? `<h4>${d.ownCited || d.ownSurfaced ? "How to make your page win more often" : `What ${esc(d.client.name)} needs to compete`}</h4><ul class="geo-gaps">${a.gaps.map((g) => `<li><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.5 3 3 6-7"/></svg><span>${esc(g)}</span></li>`).join("")}</ul>` : ""}</div>`;
    }
    v.innerHTML = `${analysisHtml}
      <div class="geo-filters">${[["all", "All", d.sources.length], ["cited", "Cited", cited.length], ["surfaced", "Only surfaced", d.sources.length - cited.length]]
        .map(([k, l, n]) => `<button type="button" class="geo-pill${L.filter === k ? " is-on" : ""}" data-f="${k}">${l} <em>${n}</em></button>`)
        .join("")}</div>
      <div class="geo-sources">${filtered
        .map((s, i) => {
          const info = expMap[s.url.replace(/\/+$/, "")];
          let path = "";
          try {
            path = new URL(s.url).pathname.replace(/\/$/, "");
          } catch {
            /* keep empty */
          }
          return `<a class="geo-src${s.own ? " is-own" : ""}${s.cited ? " is-cited" : ""}" href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer" style="--d:${Math.min(i, 12) * 35}ms">
            <span class="geo-src-rank" title="Position ${i + 1} in this list. Found #${s.rank} in Claude's raw search results.">${i + 1}</span><img src="${favicon(s.domain)}" alt="" loading="lazy" />
            <span class="geo-src-main"><span class="geo-src-title">${esc(s.title)}</span><span class="geo-src-url">${esc(s.domain)}<em>${esc(path.length > 46 ? path.slice(0, 46) + "…" : path)}</em><span class="geo-src-found">search #${s.rank}</span></span>
              ${info ? `<span class="geo-src-traits">${info.traits.map((t) => `<b>${esc(t)}</b>`).join("")}</span>${info.note ? `<span class="geo-src-note">${esc(info.note)}</span>` : ""}` : ""}</span>
            <span class="geo-src-badges">${s.own ? `<b class="is-own">Your site</b>` : ""}<b class="${s.cited ? "is-cited" : "is-soft"}">${s.cited ? "Cited" : "Surfaced"}</b></span></a>`;
        })
        .join("") || `<p class="geo-muted geo-pad">Nothing in this filter.</p>`}</div>`;

    const btn = document.getElementById("geo-explain");
    if (btn) btn.addEventListener("click", () => explain(L.selected));
    v.querySelectorAll("[data-f]").forEach((b) =>
      b.addEventListener("click", () => {
        L.filter = b.dataset.f;
        renderResult();
      }),
    );
    if (exp && exp.status === "running") {
      timers.push(
        setInterval(() => {
          const t = document.getElementById("geo-exp-time");
          if (t) {
            const s = Math.floor((Date.now() - exp.startedAt) / 1000);
            t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
          }
        }, 500),
      );
    }
  }

  // ---------- the Citation Lab keeps its place across a reload ----------
  // Visibility and the page scorecard come back from the server's caches; the lab (topic, prompts, finished runs and explanations) lived only on
  // the page, so it is saved in this browser per client. Runs that were still going are dropped: a reload stops them.
  const labKey = (clientId) => "cat.geolab." + clientId;
  let labSaved = "";

  function saveLab() {
    const L = state.lab;
    if (!state.clientId || !L.prompts.length) return;
    const done = (map) => Object.fromEntries(Object.entries(map).filter(([, v]) => v && v.status === "done"));
    const json = JSON.stringify({ topic: L.topic, prompts: L.prompts, selected: L.selected, view: L.view, filter: L.filter, runs: done(L.runs), explains: done(L.explains) });
    if (json === labSaved) return;
    try {
      localStorage.setItem(labKey(state.clientId), json);
      labSaved = json;
    } catch {
      /* storage full or blocked: the lab just starts empty after a reload */
    }
  }

  function restoreLab() {
    if (state.lab.prompts.length || state.lab.status !== "idle") return; // already has its own content
    try {
      const raw = localStorage.getItem(labKey(state.clientId));
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved.prompts) || !saved.prompts.length) return;
      state.lab = { topic: saved.topic || "", status: "ready", prompts: saved.prompts, error: null, selected: Number.isInteger(saved.selected) ? saved.selected : -1, runs: saved.runs || {}, explains: saved.explains || {}, view: saved.view || "citations", filter: saved.filter || "all" };
      labSaved = raw;
      document.getElementById("geo-topic").value = state.lab.topic;
      renderLabBody();
    } catch (err) {
      console.warn("[geo] could not restore the Citation Lab:", err.message);
    }
  }
  setInterval(saveLab, 2000);

  // ---------- entry ----------
  window.initGeoPage = async function initGeoPage() {
    if (!built) build();
    try {
      const ctx = await api("/api/geo/context");
      if (state.clientId && state.clientId !== ctx.clientId) {
        // Different client than last time: nothing cached on screen belongs to them.
        state.vis = { status: "idle", data: null, fetchedAt: null, error: null, filter: "", onlyOwn: false, showAllBrands: false, open: new Set() };
        state.lab = { topic: "", status: "idle", prompts: [], error: null, selected: -1, runs: {}, explains: {}, view: "citations", filter: "all" };
        document.getElementById("geo-topic").value = "";
        window.geoScorecard.reset();
        renderLabBody();
      }
      state.clientId = ctx.clientId;
      state.ctx = ctx;
      restoreLab();
      renderClientChip();
      renderRecent();
    } catch (err) {
      document.getElementById("geo-visibility").innerHTML = `<div class="geo-state is-error"><div class="geo-state-title">Couldn't load the active client</div><div class="geo-state-sub">${esc(err.message)}</div></div>`;
      return;
    }
    movePill();
    if (state.tab === "visibility" && state.vis.status === "idle") loadVisibility(false);
    else if (state.tab === "visibility") renderVisibility();
  };
})();
