// Draws the cat paw wherever work is happening: beside each tool in the sidebar, on the SEO sub-tabs, in the browser tab's icon and title,
// and as a pill when Claude's usage limit is reached. State comes from catJobs (public/jobs.js).
(function () {
  const TOOLS = ["compose", "dashboard", "analyze", "seo", "geo", "analytics", "linkedin", "reports", "clients"];
  const COLORS = { working: "#8a929c", done: "#2fb36d", problem: "#e5484d" };
  const PREFIX = { working: "Working… · ", done: "Done · ", problem: "Problem · " };

  const pawShapes = `<ellipse class="pad" cx="12" cy="16.6" rx="5.4" ry="4.3"/>
    <ellipse class="toe" cx="4.9" cy="11.2" rx="2.1" ry="2.8" transform="rotate(-18 4.9 11.2)"/>
    <ellipse class="toe" cx="9.2" cy="6.9" rx="2.2" ry="3"/>
    <ellipse class="toe" cx="14.8" cy="6.9" rx="2.2" ry="3"/>
    <ellipse class="toe" cx="19.1" cy="11.2" rx="2.1" ry="2.8" transform="rotate(18 19.1 11.2)"/>`;
  const pawSvg = (state) => `<svg class="cat-paw is-${state}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${pawShapes}</svg>`;
  const faviconUrl = (state) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${COLORS[state]}">${pawShapes}</svg>`);

  // Slots are added here so the sidebar and tab markup stay as they are.
  document.querySelectorAll(".sidebar-item[data-view]").forEach((b) => {
    const slot = document.createElement("span");
    slot.className = "cat-paw-slot";
    slot.dataset.pawScope = `tool:${b.dataset.view}`;
    b.appendChild(slot);
  });
  // The sidebar group's parent row rolls up its children's paws, but only while it is collapsed (render below).
  const groupToggle = document.querySelector(".sidebar-group-toggle[data-paw-group]");
  const groupSlot = document.createElement("span");
  groupSlot.className = "cat-paw-slot";
  if (groupToggle) groupToggle.insertBefore(groupSlot, groupToggle.querySelector(".sidebar-group-chevron"));
  let lastJobs = null;
  let lastLimit = null;

  document.querySelectorAll(".seo-tab[data-seo-tab]").forEach((b) => {
    const slot = document.createElement("span");
    slot.className = "cat-paw-slot";
    slot.dataset.pawScope = `tab:seo:${b.dataset.seoTab}`;
    b.appendChild(slot);
  });

  const banner = document.createElement("div");
  banner.id = "cat-limit-banner";
  banner.className = "cat-limit-banner";
  banner.hidden = true;
  document.body.appendChild(banner);

  const baseTitle = document.title;
  let icon = document.getElementById("cat-favicon");

  const scopeOf = (s) => {
    const [kind, tool, tab] = s.split(":");
    return kind === "tab" ? { tool, tab } : { tool };
  };
  const elapsed = (ms) => {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)} min`;
  };

  /** What hovering the paw says: the running job and how long it has run, or what finished or failed. */
  function tooltip(jobs, scope, state, limit) {
    const mine = jobs.filter((j) => j.tool === scope.tool && (scope.tab === undefined || j.tab === scope.tab));
    if (state === "working") {
      const j = mine.find((x) => x.status === "running");
      return j ? `${j.label} · working for ${elapsed(j.startedAt)}` : "Working";
    }
    if (state === "problem") {
      const j = mine.find((x) => !x.seen && (x.status === "error" || x.status === "interrupted"));
      if (j && (j.errorKind === "usage_limit" || j.errorKind === "overloaded")) return window.catLimitMessage(j.errorKind, j.resetAt);
      return j ? `${j.label} · ${j.error || "something went wrong"}` : "Something went wrong";
    }
    const j = mine.find((x) => !x.seen && x.status === "done");
    return j ? `${j.label} · finished` : "Finished";
  }

  function renderGroup(jobs, limit) {
    if (!groupToggle) return;
    const tools = groupToggle.dataset.pawGroup.split(" ");
    const open = groupToggle.getAttribute("aria-expanded") === "true";
    const states = tools.map((t) => window.catIndicatorState(jobs, { tool: t }));
    const state = open ? "idle" : window.catStrongestState(states);
    if (groupSlot.dataset.state !== state) {
      groupSlot.dataset.state = state;
      groupSlot.innerHTML = state === "idle" ? "" : pawSvg(state);
    }
    if (state === "idle") {
      groupSlot.title = "";
      return;
    }
    const child = tools[states.indexOf(state)];
    const label = document.querySelector(`.sidebar-item[data-view="${child}"] .sidebar-item-label`);
    groupSlot.title = `${label ? label.textContent : child} · ${tooltip(jobs, { tool: child }, state, limit)}`;
  }

  function render(jobs, limit) {
    lastJobs = jobs;
    lastLimit = limit;
    renderGroup(jobs, limit);
    document.querySelectorAll("[data-paw-scope]").forEach((slot) => {
      const scope = scopeOf(slot.dataset.pawScope);
      const state = window.catIndicatorState(jobs, scope);
      if (slot.dataset.state !== state) {
        // only redraw when the state changes, so the animation is not restarted on every poll
        slot.dataset.state = state;
        slot.innerHTML = state === "idle" ? "" : pawSvg(state);
      }
      slot.title = state === "idle" ? "" : tooltip(jobs, scope, state, limit);
    });

    // browser tab: icon and title
    const states = TOOLS.map((t) => window.catIndicatorState(jobs, { tool: t }));
    const page = states.includes("working") ? "working" : states.includes("problem") ? "problem" : states.includes("done") ? "done" : "idle";
    if (page === "idle") {
      if (icon) icon.remove(), (icon = null);
      document.title = baseTitle;
    } else {
      if (!icon) {
        icon = document.createElement("link");
        icon.id = "cat-favicon";
        icon.rel = "icon";
        icon.type = "image/svg+xml";
        document.head.appendChild(icon);
      }
      icon.href = faviconUrl(page);
      document.title = PREFIX[page] + baseTitle;
    }

    // Claude usage limit
    if (limit) {
      const message = window.catLimitMessage(limit.kind, limit.resetAt); // this viewer's own timezone
      if (banner.dataset.message !== message) {
        banner.dataset.message = message;
        banner.innerHTML = `${pawSvg("problem")}<span>${message}</span>`;
      }
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  // opening or closing the group changes what its parent row shows, without any job changing
  document.addEventListener("cat-nav-toggle", () => lastJobs && renderGroup(lastJobs, lastLimit));

  window.catPaw = { html: pawSvg };
  window.catJobs.subscribe(render);
})();
