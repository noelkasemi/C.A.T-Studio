// Custom loading screens (SEO generator tools, site audit, reports). Each gets its own animation, and a stage list
// that matches what its endpoint really does. Most endpoints are single requests with no progress events, so stages
// advance on elapsed time (the last one holds until the request finishes); the site audit crawl is driven by real page counts.
// Usage: seoLoader.show(el, kind) / seoLoader.hide(el).

const SEO_LOADER_VIZ = {
  // Candidates fall into a funnel; most are filtered out sideways, a few survive to the bottom.
  keywords: `<svg class="ld-viz ld-funnel" viewBox="0 0 220 120" aria-hidden="true">
    <path class="ld-funnel-shape" d="M16 8 H204 L128 66 V108 H92 V66 Z" fill="none" stroke-width="2" stroke-linejoin="round"/>
    <line class="ld-funnel-cut" x1="62" y1="38" x2="158" y2="38" stroke-width="1.5" stroke-dasharray="3 4"/>
    ${[40, 62, 84, 106, 128, 150, 172, 70, 140, 100]
      .map((x, i) => {
        const rejected = i % 3 !== 2;
        return `<circle class="ld-dot ${rejected ? "is-rejected" : "is-kept"}" cx="${x}" cy="12" r="4.5" style="--dx:${110 - x}px;--sx:${x < 110 ? -1 : 1};animation-delay:${(i * 0.45).toFixed(2)}s"/>`;
      })
      .join("")}
  </svg>`,
  // A chat: a person asks, the AI is typing, then it answers and names a brand.
  aeo: `<div class="ld-viz ld-chat" aria-hidden="true">
    <div class="ld-bubble is-ask" style="animation-delay:0s"><i style="width:78%"></i><i style="width:46%"></i></div>
    <div class="ld-bubble is-ans" style="animation-delay:1.3s"><i style="width:92%"></i><i style="width:70%"></i><span class="ld-brand">your brand</span></div>
    <div class="ld-bubble is-ask" style="animation-delay:2.6s"><i style="width:60%"></i></div>
    <div class="ld-bubble is-typing" style="animation-delay:3.7s"><b></b><b></b><b></b></div>
  </div>`,
  // A top-10 leaderboard is scanned row by row; one realistic peer lights up.
  competitors: `<div class="ld-viz ld-serp" aria-hidden="true">
    ${[88, 74, 92, 61, 70, 48, 55, 38, 44, 30]
      .map(
        (w, i) =>
          `<div class="ld-serp-row${i === 5 ? " is-peer" : ""}"><span>${i + 1}</span><div><i style="width:${w}%;animation-delay:${(i * 0.18).toFixed(2)}s"></i></div></div>`,
      )
      .join("")}
    <div class="ld-scan"></div>
  </div>`,
  // Two gauges spin while Lighthouse tests the homepage on desktop and mobile.
  pagespeed: `<div class="ld-viz ld-gauges" aria-hidden="true">
    ${["Desktop", "Mobile"].map((d, i) => `<div><svg viewBox="0 0 56 56"><circle class="ld-ring-bg" cx="28" cy="28" r="22"/><circle class="ld-ring" cx="28" cy="28" r="22" style="animation-delay:${i * 0.4}s"/></svg><span>${d}</span></div>`).join("")}
  </div>`,
  // Smaller leaderboard for the audit's competitor list (no peer highlight).
  auditCompetitors: `<div class="ld-viz ld-serp is-short" aria-hidden="true">
    ${[90, 72, 64, 50, 38, 28].map((w, i) => `<div class="ld-serp-row"><span>${i + 1}</span><div><i style="width:${w}%;animation-delay:${(i * 0.2).toFixed(2)}s"></i></div></div>`).join("")}
    <div class="ld-scan"></div>
  </div>`,
  // Four sources flow in parallel into one report page.
  reports: `<div class="ld-viz ld-report" aria-hidden="true">
    <div class="ld-lanes">${["Website traffic", "Search Console", "Newsletters", "LinkedIn"].map((n, i) => `<div class="ld-lane"><b>${n}</b><em><u style="animation-delay:${(i * 0.5).toFixed(1)}s"></u></em></div>`).join("")}</div>
    <div class="ld-doc"><i style="width:55%"></i><i style="width:80%"></i><svg viewBox="0 0 100 34"><polyline points="0,28 14,22 28,25 42,14 56,17 70,8 84,12 100,3" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" pathLength="100"/></svg><div class="ld-doc-tiles"><s></s><s></s><s></s></div></div>
  </div>`,
  // A page fills with text line by line while the article is written.
  write: `<div class="ld-viz ld-paper" aria-hidden="true">
    <i class="is-h" style="--w:62%;animation-delay:0s"></i>
    ${[92, 84, 96, 70, 88, 52, 94, 78].map((w, i) => `<i style="--w:${w}%;animation-delay:${(0.5 + i * 0.55).toFixed(2)}s"></i>`).join("")}
    <b class="ld-pen"></b>
  </div>`,
  // Old lines get struck through and replaced by the revised line.
  revise: `<div class="ld-viz ld-redline" aria-hidden="true">
    ${[90, 76, 94, 66, 84].map((w, i) => `<div style="animation-delay:${(i * 0.7).toFixed(1)}s"><i class="old" style="width:${w}%"></i><i class="new" style="width:${Math.max(40, w - 8)}%"></i></div>`).join("")}
  </div>`,
  // A gauge needle swings while the draft is scored.
  score: `<svg class="ld-viz ld-meter" viewBox="0 0 160 96" aria-hidden="true">
    <path class="ld-meter-track" d="M20 84 A60 60 0 0 1 140 84" fill="none" stroke-width="10" stroke-linecap="round"/>
    <path class="ld-meter-fill" d="M20 84 A60 60 0 0 1 140 84" fill="none" stroke-width="10" stroke-linecap="round" pathLength="100"/>
    <g class="ld-needle"><line x1="80" y1="84" x2="80" y2="34" stroke-width="3" stroke-linecap="round"/><circle cx="80" cy="84" r="6"/></g>
  </svg>`,
};

// [seconds in, label]. Times are approximate for each tool's real pipeline.
const SEO_LOADERS = {
  keywords: {
    title: "Researching keywords",
    stages: [
      [0, "Scoping the topic to your industry"],
      [6, "Discovering real search candidates"],
      [25, "Filtering out off-topic keywords"],
      [50, "Verifying volume and difficulty"],
      [110, "Another round if the pool is still thin"],
    ],
    note: "Every keyword is checked against real search data, so this is the slowest step. Usually 2–4 minutes.",
  },
  aeo: {
    title: "Collecting AI questions",
    stages: [
      [0, "Scoping the topic to your industry"],
      [5, "Finding what people ask AI assistants"],
      [20, "Checking which questions mention your brand"],
    ],
    note: "Questions are tuned to your industry, not just the wording of the topic.",
  },
  competitors: {
    title: "Scanning the top 10",
    stages: [
      [0, "Pulling the live top 10 for this phrase"],
      [6, "Measuring domain authority against yours"],
      [14, "Picking a realistic peer to beat"],
      [24, "Comparing their page to what you'd write"],
    ],
    note: "Only competitors within reach of your authority count as realistic.",
  },
  pagespeed: {
    title: "Running Lighthouse",
    stages: [],
    note: "Your homepage is tested live on desktop and on mobile, so this can take a moment.",
  },
  auditCompetitors: {
    title: "Finding competitors",
    stages: [],
    note: "Looking for sites that rank for the same keywords as you.",
  },
  reports: {
    title: "Building the report",
    stages: [],
    note: "Pulling Google Analytics, Search Console, your newsletter platform and LinkedIn at the same time, plus the previous period and last year for comparison.",
  },
  // The Article Producer's loaders get their stage list from the server's real job progress (see producer.js).
  write: {
    title: "Writing your article",
    stages: [],
    note: "Sonnet 5.5 writes the full article from your brief, the ranking articles and your guidelines. This usually takes several minutes, and it keeps running if you leave this page.",
  },
  revise: {
    title: "Revising your article",
    stages: [],
    note: "Only what the checks flagged (and your instruction) gets rewritten. The result is scored again so you can see the change.",
  },
  score: {
    title: "Scoring your article",
    stages: [],
    note: "Rule checks run first, then an editor reviews voice, brand fit and depth against the top-ranking articles.",
  },
};

const seoLoader = {
  /** opts.stages (labels) switches to server-driven mode: call setStage(el, i) as the real work advances. */
  show(el, kind, opts) {
    this.hide(el);
    const base = SEO_LOADERS[kind];
    const manual = Boolean(opts && opts.stages);
    const cfg = { ...base, ...(opts || {}), stages: manual ? opts.stages.map((label) => [0, label]) : base.stages };
    el._ldManual = manual;
    el._ldStage = 0;
    el.classList.add("ld-wrap");
    el.innerHTML = `<div class="ld-card" role="status" aria-live="polite" aria-label="${cfg.title}">
      <div class="ld-head"><span class="ld-title">${cfg.title}</span><span class="ld-time">0:00</span></div>
      ${SEO_LOADER_VIZ[kind]}
      ${cfg.stages.length ? `<ul class="brief-stages ld-stages">${cfg.stages.map(([, label]) => `<li class="brief-stage"><span class="brief-stage-dot"></span><span>${label}</span></li>`).join("")}</ul>` : ""}
      <div class="ld-note">${cfg.note}</div>
    </div>`;
    const stageEls = [...el.querySelectorAll(".brief-stage")];
    const timeEl = el.querySelector(".ld-time");
    const startedAt = Date.now();
    const tick = () => {
      if (!timeEl.isConnected) return clearInterval(el._ldTimer); // the caller replaced the loader with results
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      let current = 0;
      if (el._ldManual) current = el._ldStage;
      else {
        cfg.stages.forEach(([from], i) => {
          if (secs >= from) current = i;
        });
      }
      stageEls.forEach((s, i) => {
        s.classList.toggle("is-done", i < current);
        s.classList.toggle("is-active", i === current);
      });
      timeEl.textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
    };
    tick();
    el._ldTimer = setInterval(tick, 500);
    el.hidden = false;
  },
  setStage(el, index) {
    el._ldStage = index;
  },
  hide(el) {
    clearInterval(el._ldTimer);
    el.hidden = true;
  },
};

// Site audit crawl: a site tree whose pages light up as the crawler reports real counts.
const CRAWL_NODES = [[80, 10], [30, 42], [80, 42], [130, 42], ...[30, 80, 130].flatMap((x) => [-18, 0, 18].map((d) => [x + d, 82]))];
const CRAWL_EDGES = CRAWL_NODES.map((_, i) => (i === 0 ? null : [i <= 3 ? 0 : Math.floor((i - 4) / 3) + 1, i])).filter(Boolean);

const seoCrawlMap = {
  html: () => `<svg class="ld-crawl-svg" viewBox="0 0 160 96" aria-hidden="true">
    ${CRAWL_EDGES.map(([a, b]) => `<line x1="${CRAWL_NODES[a][0]}" y1="${CRAWL_NODES[a][1]}" x2="${CRAWL_NODES[b][0]}" y2="${CRAWL_NODES[b][1]}"/>`).join("")}
    ${CRAWL_NODES.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5"/>`).join("")}
  </svg>`,
  /** pct = real crawled share (0-100), or null before the crawler has reported counts. */
  set(el, pct) {
    if (!el.firstChild) el.innerHTML = this.html();
    const lit = pct == null ? 1 : Math.max(1, Math.round((pct / 100) * CRAWL_NODES.length));
    el.querySelectorAll("circle").forEach((c, i) => {
      c.classList.toggle("is-lit", i < lit);
      c.classList.toggle("is-next", i === lit);
    });
    el.querySelectorAll("line").forEach((l, i) => l.classList.toggle("is-lit", i + 1 < lit));
    const title = el.closest(".seo-audit-progress")?.querySelector(".seo-audit-progress-title");
    if (title) {
      title.textContent =
        pct == null ? "Starting the crawler…" : pct < 50 ? "Following links and reading pages…" : pct < 90 ? "Flagging technical issues…" : "Scoring your site health…";
    }
  },
};
