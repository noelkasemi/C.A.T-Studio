// --- LinkedIn import drawer: drag & drop, per-file preview cards, week review, "what this tool expects", people, history ---
(function () {
  const { esc, fmt, day } = window.lkCharts;

  const KINDS = {
    waalaxy: { label: "Waalaxy invitations", tone: "blue" },
    profile: { label: "Profile analytics", tone: "green" },
    page: { label: "Page export", tone: "amber" },
    pageFollowers: { label: "Page followers", tone: "amber" },
    weekly: { label: "Weekly tracker", tone: "violet" },
  };

  const EXPECTED = [
    {
      kind: "profile", title: "LinkedIn profile analytics", file: "AggregateAnalytics_<Name>_<from>_<to>.xlsx",
      what: "One person's LinkedIn analytics export: impressions, members reached, daily engagement, followers, top posts and audience demographics.",
      from: "LinkedIn → your profile → Analytics → Export. The person is recognized from the name in the file name.",
      fills: "Profile tab: followers, new followers, impressions, engagements, top posts, audience.",
      cols: ["Sheets: DISCOVERY, ENGAGEMENT, TOP POSTS, FOLLOWERS, DEMOGRAPHICS"],
    },
    {
      kind: "page", title: "LinkedIn page content export", file: "<page-name>_content_<timestamp>.xls",
      what: "The company page's content export: a daily Metrics sheet and an All posts sheet.",
      from: "LinkedIn → company page → Analytics → Content → Export.",
      fills: "Page tab: impressions, clicks, reactions, comments, reposts, engagement rate, and every post.",
      cols: ["Sheets: Metrics (Date, Impressions, Clicks, Reactions …)", "All posts (Post title, Post link, Impressions, Views, Clicks, CTR …)"],
    },
    {
      kind: "pageFollowers", title: "LinkedIn page followers export", file: "<page-name>_followers_<timestamp>.xls",
      what: "The company page's followers export: new followers per day, and the current followers by location, job function, seniority, industry and company size.",
      from: "LinkedIn → company page → Analytics → Followers → Export.",
      fills: "Client report: company-page followers and new followers.",
      cols: ["Sheets: New followers (Date, Organic followers, Total followers …)", "Location, Job function, Seniority, Industry, Company size"],
    },
    {
      kind: "waalaxy", title: "Waalaxy invitations CSV", file: "invitations.csv",
      what: "Daily connection invitations sent and accepted from one Waalaxy account. The file has no name inside, so you choose the person here.",
      from: "Waalaxy → Statistics → Invitations → export as CSV.",
      fills: "Profile tab: invitations sent, accepted, acceptance rate, daily outreach chart.",
      cols: ["Date", "Accepted", "Sent"],
    },
    {
      kind: "weekly", title: "Weekly connections tracker", file: "Weekly LinkedIn Connections Tracking.xlsx",
      what: "The Google Sheet with one table per week (\"Week of April 21\"…), each listing who accepted and ending with a TOTAL SENT / ACCEPTED / % line.",
      from: "Google Sheets → File → Download → Microsoft Excel (.xlsx). Use .xlsx (not CSV) so the week names survive.",
      fills: "Profile tab: weekly outreach batches, acceptance rate, and the titles of the people who accept.",
      cols: ["Name", "Person Linkedin Url", "Title", "Accepted", "+ TOTAL SENT / TOTAL ACCEPTED / % ACCEPTED"],
    },
  ];

  let ctx = null; // { summary, refresh }
  let overlay = null;
  let files = [];
  let nextId = 1;
  let importing = false;
  let generation = 0; // bumps every time the drawer opens, invalidating in-flight previews from an earlier session

  const getSummary = () => (window.lkGetSummary ? window.lkGetSummary() : ctx?.summary);

  function ensureDom() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "lk-drawer-overlay";
    overlay.hidden = true;
    overlay.innerHTML = `
      <aside class="lk-drawer" role="dialog" aria-modal="true" aria-label="Import LinkedIn files" tabindex="-1">
        <header class="lk-drawer-head">
          <div><h2>Import files</h2><p id="lk-drawer-sub"></p></div>
          <button type="button" class="lk-close" aria-label="Close" id="lk-close">✕</button>
        </header>
        <div class="lk-drawer-body">
          <div class="lk-drop" id="lk-drop" tabindex="0" role="button" aria-label="Drop files here or click to choose">
            <div class="lk-drop-icon"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg></div>
            <strong>Drop files here</strong>
            <span>or click to choose · you can add several at once · .xlsx .xls .csv</span>
            <input type="file" id="lk-file-input" multiple accept=".csv,.xls,.xlsx" hidden />
          </div>
          <div id="lk-cards" class="lk-cards"></div>
          <div id="lk-expect" class="lk-expect"></div>
          <div id="lk-people" class="lk-people-box"></div>
          <div id="lk-history" class="lk-history"></div>
        </div>
        <footer class="lk-drawer-foot"><span id="lk-foot-note"></span><button type="button" class="lk-import-btn" id="lk-import-all" disabled>Import all</button></footer>
      </aside>
      <div class="lk-toast" id="lk-toast" hidden></div>`;
    document.body.appendChild(overlay);

    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay && !importing) close();
    });
    overlay.querySelector("#lk-close").addEventListener("click", () => !importing && close());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !overlay.hidden && !importing) close();
    });
    const drop = overlay.querySelector("#lk-drop");
    const input = overlay.querySelector("#lk-file-input");
    drop.addEventListener("click", () => input.click());
    drop.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", () => {
      addFiles([...input.files]);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
    ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("is-over")));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      addFiles([...(e.dataTransfer?.files ?? [])]);
    });
    overlay.querySelector("#lk-import-all").addEventListener("click", importAll);
    // Prevent the browser from navigating to a file dropped outside the zone while the drawer is open.
    overlay.addEventListener("dragover", (e) => e.preventDefault());
    overlay.addEventListener("drop", (e) => {
      e.preventDefault();
      if (!e.target.closest("#lk-drop")) addFiles([...(e.dataTransfer?.files ?? [])]);
    });
  }

  function open(c) {
    ensureDom();
    ctx = c;
    files = [];
    importing = false;
    generation++;
    overlay.hidden = false;
    document.body.classList.add("lk-drawer-open");
    renderAll();
    overlay.querySelector(".lk-drawer").focus();
  }

  function close() {
    overlay.hidden = true;
    document.body.classList.remove("lk-drawer-open");
  }

  // ---------- file handling ----------
  async function addFiles(list) {
    const fresh = list.filter((f) => f && f.name);
    // One client and one drawer session per drop: closing the drawer or switching client mid-queue must not
    // send the remaining files to somebody else's data.
    const gen = generation;
    const clientId = getSummary()?.clientId ?? "";
    for (const file of fresh) {
      if (gen !== generation) return;
      const entry = { id: nextId++, name: file.name, status: "loading", preview: null, personId: "", weekDates: {}, showAllWeeks: false, error: "", expected: [] };
      files.push(entry);
      renderCards();
      try {
        const buf = await file.arrayBuffer();
        const res = await fetch(`/api/linkedin/import/preview?clientId=${encodeURIComponent(clientId)}&fileName=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        });
        const data = await res.json();
        if (!data.ok) {
          entry.status = "error";
          entry.error = data.error || "Couldn't read this file.";
          entry.expected = data.expected || [];
        } else {
          entry.status = "ready";
          entry.preview = data;
          entry.personId = data.person?.id ?? "";
          if (data.batches) for (const b of data.batches) entry.weekDates[b.label] = b.weekStart ?? b.suggested ?? "";
        }
      } catch (err) {
        entry.status = "error";
        entry.error = err.message || "Upload failed.";
      }
      renderCards();
    }
  }

  const needsPersonKind = (k) => k !== "page" && k !== "pageFollowers";
  function cardValid(f) {
    if (f.status !== "ready") return false;
    if (needsPersonKind(f.preview.kind) && !f.personId) return false;
    if (f.preview.kind === "weekly") {
      const dates = f.preview.batches.map((b) => f.weekDates[b.label] || "");
      return dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) && new Set(dates).size === dates.length;
    }
    return true;
  }

  async function importAll() {
    const todo = files.filter((f) => f.status === "ready" && cardValid(f));
    if (!todo.length) return;
    importing = true;
    renderCards();
    for (const f of todo) {
      f.status = "importing";
      renderCards();
      try {
        const res = await fetch("/api/linkedin/import/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ previewId: f.preview.previewId, personId: f.personId || undefined, weekDates: f.preview.kind === "weekly" ? f.weekDates : undefined }),
        });
        const data = await res.json();
        if (data.ok) {
          f.status = "done";
          f.result = data.counts;
        } else {
          f.status = "error";
          f.error = res.status === 410 ? "This preview expired — drop the file again." : data.error || "Import failed.";
        }
      } catch (err) {
        f.status = "error";
        f.error = err.message || "Import failed.";
      }
      renderCards();
    }
    importing = false;
    const done = files.filter((f) => f.status === "done").length;
    if (ctx?.refresh) await ctx.refresh();
    renderAll();
    toast(done ? `Imported ${done} file${done === 1 ? "" : "s"}` : "Nothing was imported");
  }

  function toast(msg) {
    const t = overlay.querySelector("#lk-toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 3200);
  }

  // ---------- rendering ----------
  function renderAll() {
    const s = getSummary();
    overlay.querySelector("#lk-drawer-sub").textContent = s ? `${s.clientName} · everything is stored locally with history` : "";
    renderCards();
    renderExpected();
    renderPeople();
    renderHistory();
  }

  function countsHtml(c) {
    return `<span class="lk-count is-add">+${fmt(c.added)} new</span><span class="lk-count is-upd">~${fmt(c.updated)} updated</span><span class="lk-count">${fmt(c.unchanged)} unchanged</span>`;
  }

  function renderCards() {
    const box = overlay.querySelector("#lk-cards");
    const people = getSummary()?.people ?? [];
    box.innerHTML = files.map((f) => cardHtml(f, people)).join("");
    files.forEach((f) => wireCard(box.querySelector(`[data-card="${f.id}"]`), f));
    const ready = files.filter((f) => f.status === "ready");
    const valid = ready.filter(cardValid);
    const btn = overlay.querySelector("#lk-import-all");
    btn.disabled = importing || valid.length === 0 || valid.length !== ready.length;
    btn.textContent = importing ? "Importing…" : valid.length ? `Import ${valid.length} file${valid.length === 1 ? "" : "s"}` : "Import all";
    const blocked = ready.length - valid.length;
    overlay.querySelector("#lk-foot-note").textContent = blocked > 0 ? `${blocked} file${blocked === 1 ? " needs" : "s need"} a choice above` : files.length ? "" : "Drop files to begin";
  }

  function cardHtml(f, people) {
    const k = f.preview ? KINDS[f.preview.kind] : null;
    const badge = k ? `<span class="lk-badge is-${k.tone}">${k.label}</span>` : "";
    let body = "";
    if (f.status === "loading") body = `<div class="lk-card-status"><span class="lk-spin"></span>Reading file…</div>`;
    else if (f.status === "importing") body = `<div class="lk-card-status"><span class="lk-spin"></span>Importing…</div>`;
    else if (f.status === "error") {
      body = `<div class="lk-card-error"><strong>${esc(f.error)}</strong>${f.expected.length ? `<ul>${f.expected.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>`;
    } else if (f.status === "done") {
      body = `<div class="lk-card-done">✓ Imported ${countsHtml(f.result)}</div>`;
    } else {
      const p = f.preview;
      let select = "";
      if (needsPersonKind(p.kind)) {
        select = `<label class="lk-field">Whose is this?<select data-role="person"><option value="" ${f.personId ? "" : "selected"} disabled>Choose a person…</option>${people.map((x) => `<option value="${esc(x.id)}" ${x.id === f.personId ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>${p.person && f.personId === p.person.id ? `<span class="lk-matched">matched automatically</span>` : ""}`;
      }
      // The dry-run counts were computed for the person the server matched; for anyone else they're only known after importing.
      const countsKnown = !needsPersonKind(p.kind) || (p.person && f.personId === p.person.id);
      const counts = countsKnown ? countsHtml(p.counts) : `<span class="lk-count">${f.personId ? "new / updated counts are shown after importing" : "counts appear once a person is chosen"}</span>`;
      let weeks = "";
      if (p.kind === "weekly") {
        const flagged = p.batches.filter((b) => b.flags.length);
        const shown = f.showAllWeeks ? p.batches : flagged;
        const invalid = p.batches.filter((b) => !/^\d{4}-\d{2}-\d{2}$/.test(f.weekDates[b.label] || "")).length;
        weeks = `<div class="lk-weeks">
          <div class="lk-weeks-head"><strong>${flagged.length ? `${flagged.length} week${flagged.length === 1 ? "" : "s"} need a date check` : "All week dates look right"}</strong><button type="button" class="lk-linkbtn" data-role="toggleweeks">${f.showAllWeeks ? "Show flagged only" : `Show all ${p.batches.length} weeks`}</button></div>
          ${shown.length ? `<div class="lk-weeks-table"><div class="lk-weeks-row is-head"><span>Label in sheet</span><span>Date</span><span>Sent</span><span>Accepted</span></div>${shown.map((b) => `<div class="lk-weeks-row ${b.flags.length ? "is-flagged" : ""}"><span title="${esc(b.label)}">${esc(b.label.replace(/_/g, " "))}${b.flags.map((fl) => `<em class="lk-flag">${fl === "weekday" ? "not a Sun/Mon" : fl === "out_of_order" ? "out of order" : "unreadable"}</em>`).join("")}</span><span><input type="date" data-week="${esc(b.label)}" value="${esc(f.weekDates[b.label] || "")}" /></span><span>${fmt(b.sent)}</span><span>${fmt(b.acceptersCount ?? b.accepted)}${b.accepted !== b.acceptersCount && b.accepted ? ` / ${fmt(b.accepted)}` : ""}</span></div>`).join("")}</div>` : ""}
          ${invalid ? `<p class="lk-warn">${invalid} week${invalid === 1 ? "" : "s"} still need a date.</p>` : ""}
          ${(() => { const ds = p.batches.map((b) => f.weekDates[b.label]).filter(Boolean); const dupe = ds.find((d, i) => ds.indexOf(d) !== i); return dupe ? `<p class="lk-warn">Two weeks share the date ${esc(dupe)} — change one (use “Show all weeks”).</p>` : ""; })()}
          ${p.warnings?.length ? `<ul class="lk-warnings">${p.warnings.slice(0, 5).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
        </div>`;
      }
      body = `<div class="lk-card-row">${select}</div><div class="lk-card-counts">${counts}</div>${weeks}`;
    }
    const removable = !importing && f.status !== "importing";
    return `<div class="lk-file ${f.status === "error" ? "is-error" : f.status === "done" ? "is-done" : ""}" data-card="${f.id}"><div class="lk-file-head"><span class="lk-file-name" title="${esc(f.name)}">${esc(f.name)}</span>${badge}${removable ? `<button type="button" class="lk-x" data-role="remove" aria-label="Remove">✕</button>` : ""}</div>${body}</div>`;
  }

  function wireCard(el, f) {
    if (!el) return;
    el.querySelector('[data-role="remove"]')?.addEventListener("click", () => {
      files = files.filter((x) => x.id !== f.id);
      renderCards();
    });
    el.querySelector('[data-role="person"]')?.addEventListener("change", (e) => {
      f.personId = e.target.value;
      renderCards();
    });
    el.querySelector('[data-role="toggleweeks"]')?.addEventListener("click", () => {
      f.showAllWeeks = !f.showAllWeeks;
      renderCards();
    });
    el.querySelectorAll("input[data-week]").forEach((inp) =>
      inp.addEventListener("change", () => {
        f.weekDates[inp.dataset.week] = inp.value;
        renderCards();
      }),
    );
  }

  function renderExpected() {
    overlay.querySelector("#lk-expect").innerHTML = `<h3>What this tool expects</h3><p class="lk-lead">Five kinds of files. The tool recognizes each one by its structure, not its name, so you can drop them all together.</p>${EXPECTED.map((e) => `<details class="lk-exp"><summary><span class="lk-badge is-${KINDS[e.kind].tone}">${KINDS[e.kind].label}</span><strong>${esc(e.title)}</strong></summary><div class="lk-exp-body"><p>${esc(e.what)}</p><dl><dt>File</dt><dd><code>${esc(e.file)}</code></dd><dt>Where from</dt><dd>${esc(e.from)}</dd><dt>Fills in</dt><dd>${esc(e.fills)}</dd><dt>Columns</dt><dd>${e.cols.map((c) => `<code>${esc(c)}</code>`).join(" ")}</dd></dl></div></details>`).join("")}<div class="lk-tips"><strong>Good to know</strong><ul><li>Upload as often as you like — every import adds to the history and re-uploading the same file changes nothing.</li><li>Overlapping date ranges are fine; when a day appears twice, the newer number replaces the older one (LinkedIn revises the last ~2 days).</li><li>Waalaxy files don't contain a name, so you pick whose they are.</li><li>Export the weekly sheet as <b>.xlsx</b>; a CSV loses the week names.</li></ul></div>`;
  }

  async function renderPeople() {
    const box = overlay.querySelector("#lk-people");
    const s = getSummary();
    const people = s?.people ?? [];
    box.innerHTML = `<h3>People</h3><p class="lk-lead">Whose LinkedIn profiles are tracked for ${esc(s?.clientName ?? "this client")}. Aliases help match export file names to a person.</p><div class="lk-people-list">${people.map((p) => `<div class="lk-person-row"><span class="lk-person-av">${esc(p.name.slice(0, 1).toUpperCase())}</span><div><strong>${esc(p.name)}</strong><span>${p.aliases.map((a) => `<em class="lk-tag">${esc(a)}</em>`).join("")}</span></div><button type="button" class="lk-linkbtn is-danger" data-del="${esc(p.id)}">Remove</button></div>`).join("") || `<p class="lk-empty-inline">No one yet.</p>`}</div><form class="lk-add" id="lk-add"><input name="name" placeholder="Name (e.g. Tony)" required /><input name="aliases" placeholder="Aliases, comma-separated (e.g. Anthony Watson)" /><button type="submit" class="lk-linkbtn">Add person</button></form>`;
    box.querySelectorAll("[data-del]").forEach((b) =>
      b.addEventListener("click", async () => {
        const person = people.find((p) => p.id === b.dataset.del);
        if (!window.confirm(`Remove ${person.name} and all of their imported LinkedIn data? This can't be undone.`)) return;
        await fetch(`/api/linkedin/people/${encodeURIComponent(person.id)}?clientId=${encodeURIComponent(s.clientId)}&confirm=1`, { method: "DELETE" });
        if (ctx?.refresh) await ctx.refresh();
        renderAll();
      }),
    );
    box.querySelector("#lk-add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await (await fetch("/api/linkedin/people", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: s.clientId, name: fd.get("name"), aliases: String(fd.get("aliases") || "").split(",") }) })).json();
      if (!res.ok) return toast(res.error || "Couldn't add that person");
      if (ctx?.refresh) await ctx.refresh();
      renderAll();
    });
  }

  function renderHistory() {
    const s = getSummary();
    const rows = s?.imports ?? [];
    const names = Object.fromEntries((s?.people ?? []).map((p) => [p.id, p.name]));
    overlay.querySelector("#lk-history").innerHTML = `<h3>Import history</h3>${rows.length ? `<div class="lk-hist">${rows.map((r) => `<div class="lk-hist-row"><span class="lk-hist-file" title="${esc(r.fileName)}">${esc(r.fileName)}</span><span class="lk-badge is-${KINDS[r.kind]?.tone ?? "blue"}">${esc(KINDS[r.kind]?.label ?? r.kind)}</span><span class="lk-hist-who">${esc(names[r.personId] ?? (r.kind === "page" || r.kind === "pageFollowers" ? "Page" : "—"))}</span><span class="lk-hist-when">${new Date(r.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span><span class="lk-hist-n">+${fmt(r.added)} ~${fmt(r.updated)}</span></div>`).join("")}</div>` : `<p class="lk-empty-inline">Nothing imported yet.</p>`}`;
  }

  window.lkOpenImport = open;

  // Dropping files anywhere on the LinkedIn view opens the drawer with them.
  const view = document.getElementById("view-linkedin");
  if (view) {
    view.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    });
    view.addEventListener("drop", (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      open({ summary: getSummary(), refresh: window.lkRefresh });
      addFiles([...e.dataTransfer.files]);
    });
  }
})();
