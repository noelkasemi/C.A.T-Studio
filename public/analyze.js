// --- Analyze page: list of emails, each analyzable in place, read-only diagnosis ---
const analyzeEls = {
  list: document.getElementById("analyze-list"),
  listLoading: document.getElementById("analyze-list-loading"),
  result: document.getElementById("analyze-result"),
  resultSubject: document.getElementById("analyze-result-subject"),
  kpiOpen: document.getElementById("analyze-kpi-open"),
  kpiOpenCaption: document.getElementById("analyze-kpi-open-caption"),
  kpiClick: document.getElementById("analyze-kpi-click"),
  kpiClickCaption: document.getElementById("analyze-kpi-click-caption"),
  kpiRank: document.getElementById("analyze-kpi-rank"),
  kpiRankCaption: document.getElementById("analyze-kpi-rank-caption"),
  verdictBadge: document.getElementById("analyze-verdict-badge"),
  verdictCaption: document.getElementById("analyze-verdict-caption"),
  linksChart: document.getElementById("analyze-links-chart"),
  linksEmpty: document.getElementById("analyze-links-empty"),
  diagnosis: document.getElementById("analyze-diagnosis"),
  recommendations: document.getElementById("analyze-recommendations"),
};

const ANALYZE_STATUS_MESSAGES = [
  "Pulling this send's performance…",
  "Comparing against 21 other sends…",
  "Checking the click pattern…",
  "Writing the verdict…",
];

const ANALYZE_STAR_SVG = `<svg viewBox="0 0 24 24" class="analyze-star" xmlns="http://www.w3.org/2000/svg">
  <path d="M12 0 L14.5 9.5 L24 12 L14.5 14.5 L12 24 L9.5 14.5 L0 12 L9.5 9.5 Z" fill="currentColor" />
</svg>`;

let analyzeRows = []; // { kind: "draft" | "send", id, subject, sendAt, openRate, clickRate }
let analyzeBusy = false;

async function analyzeFetchJson(url, options) {
  const res = await fetch(url, options);
  const rawText = await res.text();
  let payload;
  try {
    // The server pads slow responses with leading whitespace to keep the
    // connection alive (see src/routes/analyze.ts) — JSON.parse ignores it.
    payload = JSON.parse(rawText);
  } catch {
    const snippet = rawText.trim().slice(0, 200);
    throw new Error(
      `Server returned a non-JSON response (HTTP ${res.status})${snippet ? `: ${snippet}` : " (empty body)"} — ` +
        `this usually means the request was interrupted before it finished, e.g. by a proxy or tunnel dropping a ` +
        `long-running connection. Try again.`,
    );
  }
  if (!res.ok || !payload.ok) throw new Error(payload.error || `Request failed (${res.status})`);
  return payload;
}

function analyzeEscapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function analyzeFmtPct(n) {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

function analyzeFmtDateShort(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

async function loadAnalyzeList() {
  analyzeEls.listLoading.style.display = "flex";
  analyzeEls.list.innerHTML = "";
  try {
    const payload = await analyzeFetchJson("/api/dashboard/sends");
    analyzeRows = [
      { kind: "draft", id: "draft", subject: "Current draft (unsent)", sendAt: null, openRate: null, clickRate: null },
      ...payload.sends
        .slice()
        .reverse()
        .map((s) => ({ kind: "send", id: s.id, subject: s.subject, sendAt: s.sendAt, openRate: s.openRate, clickRate: s.clickRate })),
    ];
  } catch {
    analyzeRows = [{ kind: "draft", id: "draft", subject: "Current draft (unsent)", sendAt: null, openRate: null, clickRate: null }];
  } finally {
    analyzeEls.listLoading.style.display = "none";
    renderAnalyzeList();
  }
}

function renderAnalyzeList() {
  const head = `<div class="dash-table-head analyze-table-head">
    <span>Subject</span><span>Date</span><span>Open</span><span>Click</span><span></span>
  </div>`;
  const rows = analyzeRows
    .map(
      (r, i) => `<div class="dash-table-row analyze-table-row" data-row-index="${i}">
        <div class="dash-table-subject">${analyzeEscapeHtml(r.subject)}</div>
        <span class="dash-table-date">${r.sendAt ? analyzeFmtDateShort(r.sendAt) : "—"}</span>
        <span class="dash-table-num">${r.openRate != null ? analyzeFmtPct(r.openRate) : "—"}</span>
        <span class="dash-table-num is-click">${r.clickRate != null ? analyzeFmtPct(r.clickRate) : "—"}</span>
        <span class="analyze-row-action" data-row-action="${i}">
          <button type="button" class="dash-pill-btn analyze-btn" data-row-btn="${i}" ${analyzeBusy ? "disabled" : ""}>Analyze</button>
        </span>
      </div>`,
    )
    .join("");
  analyzeEls.list.innerHTML = head + rows;

  analyzeEls.list.querySelectorAll("[data-row-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.rowBtn);
      runAnalyze(i);
    });
  });
}

function setRowLoading(index, isLoading) {
  const rowEl = analyzeEls.list.querySelector(`.analyze-table-row[data-row-index="${index}"]`);
  const actionEl = analyzeEls.list.querySelector(`[data-row-action="${index}"]`);
  if (!rowEl || !actionEl) return;

  if (isLoading) {
    rowEl.classList.add("is-analyzing");
    actionEl.innerHTML = `${ANALYZE_STAR_SVG}<span class="analyze-status-text"></span>`;
    const statusEl = actionEl.querySelector(".analyze-status-text");
    let msgIndex = 0;
    statusEl.textContent = ANALYZE_STATUS_MESSAGES[0];
    const timer = setInterval(() => {
      msgIndex = (msgIndex + 1) % ANALYZE_STATUS_MESSAGES.length;
      statusEl.textContent = ANALYZE_STATUS_MESSAGES[msgIndex];
    }, 850);
    rowEl.dataset.statusTimer = "active";
    rowEl._analyzeTimer = timer;
  } else {
    rowEl.classList.remove("is-analyzing");
    if (rowEl._analyzeTimer) clearInterval(rowEl._analyzeTimer);
    delete rowEl._analyzeTimer;
  }
}

function verdictBadgeKind(verdict) {
  if (verdict === "Winning pattern") return "positive";
  if (verdict === "Losing pattern") return "negative";
  return "neutral";
}

function renderAnalyzeLinksChart(links) {
  if (!links || links.length === 0) {
    analyzeEls.linksChart.innerHTML = "";
    analyzeEls.linksEmpty.hidden = false;
    return;
  }
  analyzeEls.linksEmpty.hidden = true;
  const max = Math.max(...links.map((l) => l.clicks), 1);
  analyzeEls.linksChart.innerHTML = links
    .map((l) => {
      const pct = (l.clicks / max) * 100;
      return `<div class="dash-growth-bar-row">
        <div class="dash-growth-bar-labels"><span>${analyzeEscapeHtml(l.url)}</span><span>${l.clicks}</span></div>
        <div class="dash-growth-bar-track"><div class="dash-growth-bar-fill positive" style="width:${pct}%"></div></div>
      </div>`;
    })
    .join("");
}

function renderAnalyzeResult(data) {
  const { email, performance, linkBreakdown, analysis } = data;

  analyzeEls.resultSubject.textContent = email.subject || "(untitled)";

  if (performance) {
    analyzeEls.kpiOpen.textContent = `${performance.openRate.toFixed(1)}%`;
    analyzeEls.kpiClick.textContent = `${performance.clickRate.toFixed(1)}%`;
    analyzeEls.kpiOpenCaption.textContent = performance.dipWeek ? "Falls in a known dip window" : "";
    analyzeEls.kpiClickCaption.textContent = performance.dipWeek ? "Falls in a known dip window" : "";
    analyzeEls.kpiRank.textContent = `#${performance.rank}`;
    analyzeEls.kpiRankCaption.textContent = `of ${performance.total} completed sends, by click rate`;
  } else {
    analyzeEls.kpiOpen.textContent = "—";
    analyzeEls.kpiClick.textContent = "—";
    analyzeEls.kpiOpenCaption.textContent = email.isDraft ? "Not yet sent" : "";
    analyzeEls.kpiClickCaption.textContent = email.isDraft ? "Not yet sent" : "";
    analyzeEls.kpiRank.textContent = "—";
    analyzeEls.kpiRankCaption.textContent = email.isDraft ? "Structural read only" : "No stats available";
  }

  analyzeEls.verdictBadge.textContent = analysis.verdict || "—";
  analyzeEls.verdictBadge.className = `dash-badge dash-badge-${verdictBadgeKind(analysis.verdict)}`;
  analyzeEls.verdictCaption.textContent = analyzeEscapeHtml(email.subject);

  renderAnalyzeLinksChart(linkBreakdown);

  analyzeEls.diagnosis.textContent = analysis.diagnosis || "";
  analyzeEls.recommendations.innerHTML = (analysis.recommendations || [])
    .map((r) => `<li class="analyze-recommendation-item">${analyzeEscapeHtml(r)}</li>`)
    .join("");

  analyzeEls.result.hidden = false;
  analyzeEls.result.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function runAnalyze(index) {
  if (analyzeBusy) return;
  const row = analyzeRows[index];
  if (!row) return;

  analyzeBusy = true;
  analyzeEls.list.querySelectorAll(".analyze-btn").forEach((b) => (b.disabled = true));
  setRowLoading(index, true);

  try {
    let body;
    if (row.kind === "draft") {
      const draftState = window.getComposeDraftState ? window.getComposeDraftState() : null;
      if (!draftState) throw new Error("Open Compose at least once before analyzing the current draft.");
      body = { draft: true, ...draftState };
    } else {
      body = { broadcastId: row.id };
    }

    const data = await analyzeFetchJson("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    renderAnalyzeResult(data);
  } catch (err) {
    analyzeEls.result.hidden = false;
    analyzeEls.resultSubject.textContent = row.subject;
    analyzeEls.diagnosis.textContent = err.message || "Analysis failed.";
    analyzeEls.recommendations.innerHTML = "";
    analyzeEls.linksChart.innerHTML = "";
    analyzeEls.linksEmpty.hidden = true;
    analyzeEls.verdictBadge.textContent = "Error";
    analyzeEls.verdictBadge.className = "dash-badge dash-badge-negative";
  } finally {
    setRowLoading(index, false);
    analyzeBusy = false;
    analyzeEls.list.querySelectorAll(".analyze-btn").forEach((b) => (b.disabled = false));
  }
}

let analyzeInitialized = false;

window.initAnalyzePage = async function () {
  if (analyzeInitialized) return;
  analyzeInitialized = true;
  await loadAnalyzeList();
};
