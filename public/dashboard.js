// --- sidebar view switching (client-side only, no reload) ---
const sidebarItems = document.querySelectorAll(".sidebar-item");
const viewCompose = document.getElementById("view-compose");
const viewDashboard = document.getElementById("view-dashboard");
const viewAnalyze = document.getElementById("view-analyze");
const viewSeo = document.getElementById("view-seo");
const viewGeo = document.getElementById("view-geo");
const viewAnalytics = document.getElementById("view-analytics");
const viewLinkedin = document.getElementById("view-linkedin");
const viewReports = document.getElementById("view-reports");
const viewClients = document.getElementById("view-clients");
const viewProfile = document.getElementById("view-profile");

let dashboardLoadedOnce = false;

// --- Newsletters group: the parent row only opens/closes the list; its children are ordinary views ---
const newsletterToggle = document.getElementById("nav-newsletters-toggle");
const newsletterGroup = document.getElementById("nav-newsletters");
const NEWSLETTER_GROUP_KEY = "cat-nav-newsletters";

/** Opens or closes the group; `persist` remembers the person's own choice (auto-opening for an active child does not). */
function setNewsletterGroup(open, persist) {
  newsletterGroup.hidden = !open;
  newsletterToggle.setAttribute("aria-expanded", String(open));
  if (persist) {
    try {
      localStorage.setItem(NEWSLETTER_GROUP_KEY, open ? "open" : "closed");
    } catch {}
  }
  document.dispatchEvent(new CustomEvent("cat-nav-toggle")); // the paw on the parent row depends on open/closed
}

newsletterToggle.addEventListener("click", () => setNewsletterGroup(newsletterGroup.hidden, true));
let newsletterGroupOpen = true;
try {
  newsletterGroupOpen = localStorage.getItem(NEWSLETTER_GROUP_KEY) !== "closed";
} catch {}
setNewsletterGroup(newsletterGroupOpen, false);
newsletterToggle.classList.toggle("has-active-child", Boolean(newsletterGroup.querySelector(".sidebar-item.is-active")));

function switchView(view) {
  sidebarItems.forEach((b) => b.classList.toggle("is-active", b.dataset.view === view));
  const inNewsletters = Boolean(newsletterGroup.querySelector(`[data-view="${view}"]`));
  newsletterToggle.classList.toggle("has-active-child", inNewsletters);
  if (inNewsletters && newsletterGroup.hidden) setNewsletterGroup(true, false);
  viewCompose.hidden = view !== "compose";
  viewDashboard.hidden = view !== "dashboard";
  viewAnalyze.hidden = view !== "analyze";
  viewSeo.hidden = view !== "seo";
  viewGeo.hidden = view !== "geo";
  viewAnalytics.hidden = view !== "analytics";
  viewLinkedin.hidden = view !== "linkedin";
  viewReports.hidden = view !== "reports";
  viewClients.hidden = view !== "clients";
  viewProfile.hidden = view !== "profile";
  if (window.catJobs) {
    // opening a tool brings back results that finished while the page was away, and clears its paw
    const seoTab = document.querySelector(".seo-tab.is-active");
    window.catJobs.openScope(view, view === "seo" && seoTab ? seoTab.dataset.seoTab : undefined);
  }
  if (view === "dashboard" && !dashboardLoadedOnce) {
    dashboardLoadedOnce = true;
    initDashboard();
  }
  if (view === "analyze" && window.initAnalyzePage) {
    window.initAnalyzePage();
  }
  if (view === "seo" && window.initSeoPage) {
    window.initSeoPage();
  }
  if (view === "geo" && window.initGeoPage) {
    window.initGeoPage();
  }
  if (view === "analytics" && window.initAnalyticsPage) {
    window.initAnalyticsPage();
  }
  if (view === "linkedin" && window.initLinkedinPage) {
    window.initLinkedinPage();
  }
  if (view === "reports" && window.initReportsPage) {
    window.initReportsPage();
  }
  if (view === "clients" && window.initClientsPage) {
    window.initClientsPage();
  }
}

sidebarItems.forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

// --- active-client avatar badge (pinned to sidebar, visible on every page) ---

/** A favicon-based avatar for a client's own site — no scraping or storage, just the site's own favicon via Google's public favicon service. sz=256 requests the largest size Google serves, so it stays sharp even at the Profile page's 80px avatar (most favicons are still smaller than that in practice, but this avoids compounding blur from also downscaling a small source). */
window.clientAvatarUrl = function clientAvatarUrl(website) {
  if (!website) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
    return `https://www.google.com/s2/favicons?sz=256&domain=${encodeURIComponent(url.hostname)}`;
  } catch {
    return null;
  }
};

window.renderClientAvatar = function renderClientAvatar(imgEl, fallbackEl, client) {
  const url = window.clientAvatarUrl(client && client.website);
  if (url) {
    imgEl.src = url;
    imgEl.hidden = false;
    fallbackEl.hidden = true;
  } else {
    imgEl.hidden = true;
    fallbackEl.hidden = false;
    fallbackEl.textContent = ((client && client.name) || "?").trim().charAt(0).toUpperCase();
  }
};

const activeClientBadgeEls = {
  badge: document.getElementById("active-client-badge"),
  avatar: document.getElementById("active-client-avatar"),
  avatarFallback: document.getElementById("active-client-avatar-fallback"),
  name: document.getElementById("active-client-name"),
};

if (activeClientBadgeEls.badge) {
  activeClientBadgeEls.badge.addEventListener("click", () => {
    switchView("profile");
    if (window.loadActiveClientProfile) window.loadActiveClientProfile();
  });
}

/** Re-reads /api/clients and updates the badge — called on page load, and again by clients.js after any save/activate so switching clients reflects here immediately, not just on next reload. */
window.refreshActiveClientBadge = async function refreshActiveClientBadge(clientsAlreadyFetched) {
  if (!activeClientBadgeEls.badge) return;
  try {
    const clients = clientsAlreadyFetched || (await (await fetch("/api/clients")).json()).clients;
    const active = clients.find((c) => c.isActive) || clients[0];
    if (!active) {
      activeClientBadgeEls.name.textContent = "No clients yet";
      return;
    }
    activeClientBadgeEls.name.textContent = active.name;
    const seoTitle = document.getElementById("seo-client-title");
    if (seoTitle) seoTitle.textContent = active.name;
    if (window.refreshSeoTopicExample) window.refreshSeoTopicExample(); // example topic follows the active client
    if (window.producerRefresh) window.producerRefresh(); // Article Producer follows the active client too
    window.renderClientAvatar(activeClientBadgeEls.avatar, activeClientBadgeEls.avatarFallback, active);
  } catch (err) {
    console.error("[active-client-badge] failed to load", err);
  }
};

window.refreshActiveClientBadge();

// --- dashboard state + elements ---
const dashEls = {
  dataThrough: document.getElementById("dash-data-through"),
  sendPickerWrap: document.getElementById("dash-send-picker-wrap"),
  sendPicker: document.getElementById("dash-send-picker"),
  kpiClick: document.getElementById("dash-kpi-click"),
  kpiClickCaption: document.getElementById("dash-kpi-click-caption"),
  kpiOpen: document.getElementById("dash-kpi-open"),
  kpiOpenCaption: document.getElementById("dash-kpi-open-caption"),
  kpiGrowthLabel: document.getElementById("dash-kpi-growth-label"),
  kpiGrowth: document.getElementById("dash-kpi-growth"),
  kpiGrowthCaption: document.getElementById("dash-kpi-growth-caption"),
  kpiBadgeLabel: document.getElementById("dash-kpi-badge-label"),
  kpiBadge: document.getElementById("dash-kpi-badge"),
  kpiBadgeCaption: document.getElementById("dash-kpi-badge-caption"),
  chartSubtitle: document.getElementById("dash-chart-subtitle"),
  trendChart: document.getElementById("dash-trend-chart"),
  growthBars: document.getElementById("dash-growth-bars"),
  growthExpand: document.getElementById("dash-growth-expand"),
  growthDetail: document.getElementById("dash-growth-detail"),
  growthList: document.getElementById("dash-growth-list"),
  wireframeCards: document.getElementById("dash-wireframe-cards"),
  wireframeEmpty: document.getElementById("dash-wireframe-empty"),
  recentSends: document.getElementById("dash-recent-sends"),
  fillerUsage: document.getElementById("dash-filler-usage"),
  loading: document.getElementById("dash-loading"),
  content: document.getElementById("dash-content"),
  growthTitle: document.getElementById("dash-growth-title"),
};

function showDashLoading() {
  dashEls.loading.classList.add("is-visible");
  dashEls.content.classList.add("is-loading");
}

function hideDashLoading() {
  dashEls.loading.classList.remove("is-visible");
  dashEls.content.classList.remove("is-loading");
}

/** The days-range the growth panel should reflect for the currently selected window toggle. */
function growthWindowDays() {
  return dashState.window === "90" ? 90 : 30;
}

const TOOLTIP_COPY = {
  "recent-sends":
    '"Dip week" flags a send that landed inside a recurring low-engagement window (early January, mid-May to mid-June, or August), when open and click rates drop across every subject line tested. It means the low number is likely seasonal, not a sign the subject line failed.',
  "filler-usage":
    "From the tracking sheet, cross-referenced with Kit's link-click history. Articles never used, or not used recently, are good candidates for the next filler slot.",
};

let dashState = { window: "latest", sendId: null, sends: [] };

function fmtPct(n) {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

function fmtDateShort(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function fmtDateMed(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

async function fetchJson(url) {
  const res = await fetch(url);
  const payload = await res.json();
  if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  return payload;
}

async function initDashboard() {
  showDashLoading();
  try {
    const sendsPayload = await fetchJson("/api/dashboard/sends");
    dashState.sends = sendsPayload.sends;
    if (dashState.sends.length === 0) return;

    dashEls.dataThrough.textContent = fmtDateMed(dashState.sends[0].sendAt);
    populateSendPicker();
    dashState.sendId = dashState.sends[0].id;
    dashEls.sendPicker.value = String(dashState.sendId);

    await refreshOverview();
  } catch (err) {
    dashEls.trendChart.innerHTML = `<p style="color:var(--dash-negative);font-size:13px;">${err.message || "Failed to load dashboard"}</p>`;
  } finally {
    hideDashLoading();
  }
}

function populateSendPicker() {
  dashEls.sendPicker.innerHTML = "";
  dashState.sends
    .slice()
    .reverse()
    .forEach((s) => {
      const opt = document.createElement("option");
      opt.value = String(s.id);
      const shortSubject = s.subject.length > 46 ? `${s.subject.slice(0, 46)}…` : s.subject;
      opt.textContent = `${fmtDateShort(s.sendAt)} — ${shortSubject}`;
      dashEls.sendPicker.appendChild(opt);
    });
}

document.querySelectorAll("#view-dashboard .dash-toggle-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#view-dashboard .dash-toggle-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
    dashState.window = btn.dataset.window;
    dashEls.sendPickerWrap.style.display = dashState.window === "latest" ? "flex" : "none";
    refreshOverview();
  });
});

dashEls.sendPicker.addEventListener("change", () => {
  // Send ids are opaque strings, not necessarily numeric — Mailchimp
  // campaign ids are alphanumeric, unlike Kit's broadcast ids.
  dashState.sendId = dashEls.sendPicker.value;
  refreshOverview();
});

async function refreshOverview() {
  const params = new URLSearchParams({ window: dashState.window });
  if (dashState.window === "latest" && dashState.sendId) params.set("sendId", String(dashState.sendId));

  const days = growthWindowDays();
  dashEls.growthTitle.textContent = `Growth, last ${days} days`;

  // The growth panel (bars + optional expanded list) is refreshed
  // independently, with its own small loading state, so a slow subscriber
  // lookup never blocks the KPI cards / chart / tables from showing.
  renderGrowthBars();
  if (growthListLoaded) loadGrowthList();

  showDashLoading();
  try {
    const data = await fetchJson(`/api/dashboard/overview?${params}`);
    renderKpis(data);
    renderTrendChart(data);
    renderRecentSends(data.recentSends);
    renderFillerUsage(data.fillerUsage);
    renderWireframeAB(data.wireframeAB);
    renderPostClickStrip(data);
  } catch (err) {
    dashEls.trendChart.innerHTML = `<p style="color:var(--dash-negative);font-size:13px;">${err.message || "Failed to load"}</p>`;
  } finally {
    hideDashLoading();
  }
}

// --- GA4 post-click results strip: what readers did on the site after clicking ---
let stripSeq = 0;

async function renderPostClickStrip(data) {
  const el = document.getElementById("dash-ga4-strip");
  if (!el || !window.ga4Fetch) return;
  const token = ++stripSeq;
  const d = await window.ga4Fetch("/api/ga4/campaigns?range=90d");
  if (token !== stripSeq) return; // selection or client changed while this was in flight

  if (!d.ok) {
    if (d.code === "connection_expired") {
      let clientId = "";
      try {
        const cs = (await (await fetch("/api/clients")).json()).clients;
        clientId = (cs.find((c) => c.isActive) || {}).id || "";
      } catch {}
      if (token !== stripSeq) return;
      window.renderReconnectBanner(el, "Google Analytics", `/api/ga4/authorize?clientId=${encodeURIComponent(clientId)}`);
    } else if (d.code === "ga4_not_connected" || d.code === "ga4_no_property") {
      // A client that simply hasn't connected GA4 isn't an error — keep this quiet.
      el.innerHTML = `<div class="pc-quiet">Post-click results need Google Analytics. <button type="button" class="pc-link" id="pc-connect">Connect it in the client profile</button></div>`;
      el.querySelector("#pc-connect").addEventListener("click", () => {
        switchView("profile");
        if (window.loadActiveClientProfile) window.loadActiveClientProfile();
      });
    } else {
      el.innerHTML = `<div class="pc-quiet">Post-click results unavailable: ${escapeHtml(d.error || "unknown error")}</div>`;
    }
    return;
  }

  const num = (x) => Number(x || 0).toLocaleString();
  const rate = (x) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(1)}%`);
  const metric = (label, value, note) => `<div class="pc-metric"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  let title = "Post-click results";
  let body;

  if (data.window === "latest") {
    const sendId = data.kpis.selectedSendId;
    const send = dashState.sends.find((s) => s.id === sendId);
    const hit = d.matched.find((m) => m.send.id === sendId);
    if (hit) {
      body = `<div class="pc-grid">
        ${metric("Site sessions", num(hit.sessions), hit.processing ? "Still processing — numbers will grow" : "from this send's links")}
        ${metric("Engagement rate", rate(hit.engagementRate), "engaged ÷ sessions")}
        ${metric("Key events", num(hit.keyEvents), "conversions in GA4")}
        ${metric("Sessions per click", hit.clicksToSessions === null ? "—" : hit.clicksToSessions.toFixed(2), "well under 1 can mean scanner/prefetch clicks")}
      </div>`;
    } else if (send && Date.now() - new Date(send.sendAt).getTime() < 48 * 3_600_000) {
      body = `<p class="pc-quiet">Sent under 48 hours ago — GA4 is still processing this send's traffic.</p>`;
    } else {
      body = `<p class="pc-quiet">No GA4 sessions recorded for this send in the last 90 days.</p>`;
    }
  } else {
    const days = data.window === "30" ? 30 : 90;
    const cutoff = Date.now() - days * 86_400_000;
    const inWindow = new Set(dashState.sends.filter((s) => new Date(s.sendAt).getTime() >= cutoff).map((s) => s.id));
    const hits = d.matched.filter((m) => inWindow.has(m.send.id));
    title = `Post-click results · last ${days === 30 ? "30 days" : "3 months"}`;
    if (hits.length === 0) {
      body = `<p class="pc-quiet">No GA4 sessions matched a send in this window.</p>`;
    } else {
      const sessions = hits.reduce((a, h) => a + h.sessions, 0);
      const engaged = hits.reduce((a, h) => a + h.engagedSessions, 0);
      const keyEvents = hits.reduce((a, h) => a + h.keyEvents, 0);
      body = `<div class="pc-grid">
        ${metric("Site sessions", num(sessions), `across ${hits.length} of ${inWindow.size} sends`)}
        ${metric("Avg per send", num(Math.round(sessions / hits.length)), "sessions per matched send")}
        ${metric("Engagement rate", rate(sessions > 0 ? engaged / sessions : null), "engaged ÷ sessions")}
        ${metric("Key events", num(keyEvents), "conversions in GA4")}
      </div>`;
    }
  }
  el.innerHTML = `<div class="dash-card pc-card"><div class="pc-head"><h3>${title}</h3><button type="button" class="pc-link" id="pc-more">Open Analytics →</button></div>${body}</div>`;
  el.querySelector("#pc-more").addEventListener("click", () => switchView("analytics"));
}

function renderKpis(data) {
  const { kpis, allTimeAvgClick, allTimeAvgOpen, window } = data;

  dashEls.kpiClick.textContent = fmtPct(kpis.clickRate);
  dashEls.kpiOpen.textContent = fmtPct(kpis.openRate);

  if (window === "latest") {
    const selected = dashState.sends.find((s) => s.id === kpis.selectedSendId);
    const dateLabel = selected ? fmtDateShort(selected.sendAt) : "";
    const clickDiff = kpis.clickRate - allTimeAvgClick;
    const openDiff = kpis.openRate - allTimeAvgOpen;
    dashEls.kpiClickCaption.textContent = `${dateLabel} · ${clickDiff >= 0 ? "+" : ""}${clickDiff.toFixed(1)}pts vs avg`;
    dashEls.kpiOpenCaption.textContent = `${dateLabel} · ${openDiff >= 0 ? "+" : ""}${openDiff.toFixed(1)}pts vs avg`;
    dashEls.kpiGrowthLabel.textContent = "Net growth, latest send";
    dashEls.kpiBadgeLabel.textContent = "vs. 21-send average";
    dashEls.kpiBadgeCaption.textContent = `${clickDiff >= 0 ? "+" : ""}${clickDiff.toFixed(1)}pts vs avg click · ${openDiff >= 0 ? "+" : ""}${openDiff.toFixed(1)}pts vs avg open`;
  } else {
    const label = window === "30" ? "last 30 days" : "last 3 months";
    dashEls.kpiClickCaption.textContent = `Average, ${label}`;
    dashEls.kpiOpenCaption.textContent = `Average, ${label}`;
    dashEls.kpiGrowthLabel.textContent = "Net growth";
    dashEls.kpiBadgeLabel.textContent = "vs. prior period";
    dashEls.kpiBadgeCaption.textContent = kpis.netGrowthCaption;
  }

  dashEls.kpiGrowth.textContent = String(kpis.netGrowth);
  dashEls.kpiGrowthCaption.textContent = kpis.netGrowthCaption;

  dashEls.kpiBadge.textContent = kpis.badge.label;
  dashEls.kpiBadge.className = `dash-badge dash-badge-${kpis.badge.kind}`;
}

// --- trend chart (inline SVG, no external chart lib) ---
function renderTrendChart(data) {
  const { trend, seasonalBands, kpis, window } = data;
  if (!trend || trend.length === 0) {
    dashEls.trendChart.innerHTML = "";
    return;
  }

  const W = 1200;
  const H = 260;
  const padL = 34;
  const padR = 10;
  const padT = 10;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const first = new Date(trend[0].sendAt).getTime();
  const last = new Date(trend[trend.length - 1].sendAt).getTime();
  const span = Math.max(1, last - first);
  const x = (iso) => padL + ((new Date(iso).getTime() - first) / span) * plotW;
  const y = (val) => padT + plotH - (Math.max(0, Math.min(100, val)) / 100) * plotH;

  const path = (key) => trend.map((t, i) => `${i === 0 ? "M" : "L"}${x(t.sendAt).toFixed(1)},${y(t[key]).toFixed(1)}`).join(" ");

  const year = new Date(trend[trend.length - 1].sendAt).getFullYear();
  const bandRects = (seasonalBands || [])
    .map((band) => {
      const startIso = `${year}-${band.start}`;
      const endIso = `${year}-${band.end}`;
      const x1 = x(startIso);
      const x2 = x(endIso);
      if (x2 < padL || x1 > W - padR) return "";
      return `<rect x="${Math.max(padL, x1).toFixed(1)}" y="${padT}" width="${(Math.min(W - padR, x2) - Math.max(padL, x1)).toFixed(1)}" height="${plotH}" fill="#c4573f" opacity="0.12" />
        <text x="${((Math.max(padL, x1) + Math.min(W - padR, x2)) / 2).toFixed(1)}" y="${padT + 14}" fill="#c4573f" font-size="10" text-anchor="middle" opacity="0.8">${band.label}</text>`;
    })
    .join("");

  const selected = window === "latest" ? trend.find((t) => t.id === kpis.selectedSendId) : null;
  const guide = selected
    ? `<line x1="${x(selected.sendAt).toFixed(1)}" y1="${padT}" x2="${x(selected.sendAt).toFixed(1)}" y2="${padT + plotH}" stroke="#4fa3e3" stroke-width="1" stroke-dasharray="4,4" opacity="0.6" />
       <circle cx="${x(selected.sendAt).toFixed(1)}" cy="${y(selected.openRate).toFixed(1)}" r="5" fill="#12151a" stroke="#ffffff" stroke-width="2" />
       <circle cx="${x(selected.sendAt).toFixed(1)}" cy="${y(selected.clickRate).toFixed(1)}" r="5" fill="#12151a" stroke="#4fa3e3" stroke-width="2" />`
    : "";

  const startLabel = fmtDateShort(trend[0].sendAt);
  const endLabel = fmtDateMed(trend[trend.length - 1].sendAt);

  dashEls.chartSubtitle.textContent = `${startLabel} – ${endLabel} · shaded bands are recurring low-engagement weeks, not content failures`;

  dashEls.trendChart.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
      ${bandRects}
      <path d="${path("openRate")}" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.85" />
      <path d="${path("clickRate")}" fill="none" stroke="#4fa3e3" stroke-width="2" />
      ${guide}
      <text x="${padL}" y="${H - 6}" fill="#5c6472" font-size="10">${startLabel}</text>
      <text x="${W - padR}" y="${H - 6}" fill="#5c6472" font-size="10" text-anchor="end">${endLabel}</text>
    </svg>`;
}

function renderRecentSends(rows) {
  if (!rows || rows.length === 0) {
    dashEls.recentSends.innerHTML = `<p class="dash-empty-cell">No sends yet.</p>`;
    return;
  }
  const head = `<div class="dash-table-head"><span>Subject</span><span>Date</span><span>Open</span><span>Click</span></div>`;
  const body = rows
    .map(
      (r) => `<div class="dash-table-row">
        <div class="dash-table-subject">${escapeHtml(r.subject)}${r.dipWeek ? '<span class="dash-dip-tag">dip week</span>' : ""}</div>
        <span class="dash-table-date">${fmtDateShort(r.sendAt)}</span>
        <span class="dash-table-num">${fmtPct(r.openRate)}</span>
        <span class="dash-table-num is-click">${fmtPct(r.clickRate)}</span>
      </div>`,
    )
    .join("");
  dashEls.recentSends.innerHTML = head + body;
}

function renderFillerUsage(rows) {
  if (!rows || rows.length === 0) {
    dashEls.fillerUsage.innerHTML = `<p class="dash-empty-cell">No tracking sheet data available (SHEET_CSV_URL not set, or sheet empty).</p>`;
    return;
  }
  const head = `<div class="dash-filler-table-head"><span>Article</span><span style="text-align:right">Last used</span></div>`;
  const body = rows
    .map(
      (r) => `<div class="dash-filler-row">
        <div class="dash-filler-article">${escapeHtml(r.article)}</div>
        <div class="dash-filler-lastused ${r.lastUsed === "Never" ? "is-never" : ""}">${r.lastUsed}</div>
      </div>`,
    )
    .join("");
  dashEls.fillerUsage.innerHTML = head + body;
}

function renderWireframeAB(ab) {
  dashEls.wireframeCards.innerHTML = `
    <div class="dash-wireframe-sub">
      <div class="dash-wireframe-label">Old layout</div>
      <div class="dash-wireframe-value">${ab.old.sends} sends</div>
    </div>
    <div class="dash-wireframe-sub">
      <div class="dash-wireframe-label">New layout</div>
      <div class="dash-wireframe-value" style="${ab.new.sends === 0 ? "color:var(--dash-text-faint);" : ""}">${ab.new.sends} sends</div>
    </div>`;

  if (ab.ready) {
    dashEls.wireframeEmpty.hidden = true;
    dashEls.wireframeCards.innerHTML += `
      <div class="dash-wireframe-sub" style="grid-column:1 / -1;">
        <div class="dash-wireframe-stats">Old: ${fmtPct(ab.old.avgOpen)} open / ${fmtPct(ab.old.avgClick)} click avg &nbsp;·&nbsp; New: ${fmtPct(ab.new.avgOpen)} open / ${fmtPct(ab.new.avgClick)} click avg</div>
      </div>`;
  } else {
    dashEls.wireframeEmpty.hidden = false;
  }
}

// --- growth panel expand/filter ---
let growthListLoaded = false;
let growthFilter = "all";

dashEls.growthExpand.addEventListener("click", async () => {
  const expanded = !dashEls.growthDetail.hidden;
  dashEls.growthDetail.hidden = expanded;
  dashEls.growthExpand.textContent = expanded ? "Show subscribers" : "Hide subscribers";
  if (!expanded && !growthListLoaded) {
    growthListLoaded = true;
    await loadGrowthList();
  }
});

document.querySelectorAll(".dash-filter-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".dash-filter-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
    growthFilter = btn.dataset.filter;
    loadGrowthList();
  });
});

async function loadGrowthList() {
  dashEls.growthList.innerHTML = `<div class="dash-growth-list-empty"><img src="/loading-cat.gif" class="loader-gif loader-gif-medium" alt="Loading" /></div>`;
  try {
    const data = await fetchJson(`/api/dashboard/subscribers?filter=${growthFilter}&days=${growthWindowDays()}`);
    if (data.rows.length === 0) {
      dashEls.growthList.innerHTML = `<div class="dash-growth-list-empty">No subscriber activity in this window.</div>`;
      return;
    }
    dashEls.growthList.innerHTML = data.rows
      .map(
        (r) => `<div class="dash-growth-list-row">
          <span class="dash-growth-list-email">${escapeHtml(r.email)} <span style="color:${r.kind === "new" ? "var(--dash-positive)" : "var(--dash-negative)"};font-size:11px;">${r.kind === "new" ? "new" : "unsub"}</span></span>
          <span class="dash-growth-list-date">${fmtDateShort(r.date)}</span>
        </div>`,
      )
      .join("");
  } catch (err) {
    dashEls.growthList.innerHTML = `<div class="dash-growth-list-empty">${err.message || "Failed to load subscribers"}</div>`;
  }
}

async function renderGrowthBars() {
  dashEls.growthBars.innerHTML = `<div class="dash-growth-bars-loading"><img src="/loading-cat.gif" class="loader-gif loader-gif-medium" alt="Loading" /></div>`;
  try {
    const data = await fetchJson(`/api/dashboard/subscribers?filter=all&days=${growthWindowDays()}`);
    const newCount = data.counts.new;
    const unsubCount = data.counts.unsubscribed;
    const max = Math.max(newCount, unsubCount, 1);
    dashEls.growthBars.innerHTML = `
      <div class="dash-growth-bar-row">
        <div class="dash-growth-bar-labels"><span>New subscribers</span><span>${newCount}</span></div>
        <div class="dash-growth-bar-track"><div class="dash-growth-bar-fill positive" style="width:${(newCount / max) * 100}%"></div></div>
      </div>
      <div class="dash-growth-bar-row">
        <div class="dash-growth-bar-labels"><span>Cancellations</span><span>${unsubCount}</span></div>
        <div class="dash-growth-bar-track"><div class="dash-growth-bar-fill negative" style="width:${(unsubCount / max) * 100}%"></div></div>
      </div>`;
  } catch (err) {
    dashEls.growthBars.innerHTML = `<p class="dash-empty-cell">${err.message || "Failed to load growth"}</p>`;
  }
}

// --- info tooltips ---
let openTooltip = null;
document.querySelectorAll(".dash-info-btn").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (openTooltip) {
      openTooltip.remove();
      openTooltip = null;
      if (btn.dataset.wasOpen) {
        delete btn.dataset.wasOpen;
        return;
      }
    }
    const tip = document.createElement("div");
    tip.className = "dash-tooltip";
    tip.textContent = TOOLTIP_COPY[btn.dataset.tooltip] || "";
    document.body.appendChild(tip);
    const rect = btn.getBoundingClientRect();
    tip.style.top = `${rect.bottom + window.scrollY + 8}px`;
    tip.style.left = `${Math.min(rect.left, window.innerWidth - 280)}px`;
    openTooltip = tip;
    btn.dataset.wasOpen = "true";
    setTimeout(() => {
      delete btn.dataset.wasOpen;
    }, 0);
  });
});
document.addEventListener("click", () => {
  if (openTooltip) {
    openTooltip.remove();
    openTooltip = null;
  }
});

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// After a client switch the app reloads itself; land back on the view that triggered it.
window.addEventListener("load", () => {
  try {
    const view = sessionStorage.getItem("cat-view");
    sessionStorage.removeItem("cat-view");
    if (view) switchView(view);
  } catch {}
});
