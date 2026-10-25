// Article brief flow for the SEO tab (loaded after seo.js, shares its globals: seoEls, seoState, seoFetchJson, seoEscapeHtml).
//
// Two real steps run back to back: live web research, then the brief written from it. The loading
// screen is a bar that fills as those steps complete, eased in between so it never looks frozen,
// with a running cat riding the fill front. Stage states are derived from the fill percentage.

const BRIEF_STAGES = [
  { label: "Reading brand guidelines", from: 0 },
  { label: "Researching the topic and sources", from: 8 },
  { label: "Studying top-ranking competitors", from: 30 },
  { label: "Mapping entities and facts", from: 45 },
  { label: "Writing the brief", from: 60 },
];
// [phase start %, phase end %, expected seconds]. The bar eases toward the end % but never reaches it until the step really finishes.
const BRIEF_PHASES = { research: [0, 60, 210], write: [60, 96, 270] };

const CAT_SVG = `<svg class="brief-cat" viewBox="0 0 64 40" aria-hidden="true">
  <g class="brief-cat-tail"><path d="M10 18 C2 14 2 6 8 5" fill="none" stroke="#3d4148" stroke-width="5" stroke-linecap="round"/><path d="M10 18 C2 14 2 6 8 5" fill="none" stroke="#f5a04a" stroke-width="2.4" stroke-linecap="round"/></g>
  <g class="brief-cat-leg brief-cat-leg-b1"><rect x="14" y="24" width="5" height="12" rx="2.5" fill="#d98630" stroke="#3d4148" stroke-width="1.6"/></g>
  <g class="brief-cat-leg brief-cat-leg-f1"><rect x="40" y="24" width="5" height="12" rx="2.5" fill="#d98630" stroke="#3d4148" stroke-width="1.6"/></g>
  <g class="brief-cat-body"><ellipse cx="30" cy="20" rx="20" ry="10" fill="#f5a04a" stroke="#3d4148" stroke-width="2"/><ellipse cx="30" cy="23" rx="12" ry="4.5" fill="#ffc27d"/>
  <path d="M46 14 L49 5 L54 11 Z" fill="#f5a04a" stroke="#3d4148" stroke-width="1.8" stroke-linejoin="round"/><circle cx="53" cy="16" r="9" fill="#f5a04a" stroke="#3d4148" stroke-width="2"/>
  <path d="M55 7 L59 2 L61 10 Z" fill="#f5a04a" stroke="#3d4148" stroke-width="1.8" stroke-linejoin="round"/><circle cx="56" cy="15" r="1.4" fill="#3d4148"/><path d="M60.5 18 l2 .8" stroke="#3d4148" stroke-width="1.4" stroke-linecap="round"/></g>
  <g class="brief-cat-leg brief-cat-leg-b2"><rect x="20" y="24" width="5" height="12" rx="2.5" fill="#f5a04a" stroke="#3d4148" stroke-width="1.6"/></g>
  <g class="brief-cat-leg brief-cat-leg-f2"><rect x="34" y="24" width="5" height="12" rx="2.5" fill="#f5a04a" stroke="#3d4148" stroke-width="1.6"/></g>
</svg>`;

function briefStageIndex(pct) {
  let idx = 0;
  BRIEF_STAGES.forEach((st, i) => {
    if (pct >= st.from) idx = i;
  });
  return idx;
}

function renderBriefLoader(title) {
  seoEls.briefCard.hidden = false;
  seoEls.briefCard.innerHTML = `
    <div class="brief-loader">
      <div class="brief-loader-head">
        <div>
          <h2 class="dash-card-title brief-loader-title">Building your brief</h2>
          <p class="brief-loader-sub">${seoEscapeHtml(title)}</p>
        </div>
        <div class="brief-loader-pct" id="brief-loader-pct">0%</div>
      </div>
      <div class="brief-track">
        <div class="brief-track-fill" id="brief-track-fill"></div>
        <div class="brief-cat-wrap" id="brief-cat-wrap">${CAT_SVG}</div>
      </div>
      <ul class="brief-stages" id="brief-stages">
        ${BRIEF_STAGES.map((st) => `<li class="brief-stage"><span class="brief-stage-dot"></span><span>${st.label}</span></li>`).join("")}
      </ul>
      <div class="brief-loader-foot"><span id="brief-loader-note">Live research runs first, then the brief is written from it.</span><span id="brief-loader-time">0:00</span></div>
    </div>`;
}

function startBriefProgress() {
  const fill = document.getElementById("brief-track-fill");
  const cat = document.getElementById("brief-cat-wrap");
  const pctEl = document.getElementById("brief-loader-pct");
  const timeEl = document.getElementById("brief-loader-time");
  const stageEls = [...document.querySelectorAll("#brief-stages .brief-stage")];
  const startedAt = Date.now();
  let phase = "research";
  let phaseStart = startedAt;
  let floor = 0; // the bar never moves backwards
  let shown = 0;

  const tick = () => {
    const [from, to, expectedSec] = BRIEF_PHASES[phase];
    const elapsed = (Date.now() - phaseStart) / 1000;
    const target = from + (to - from) * (1 - Math.exp(-elapsed / (expectedSec / 2.2)));
    shown = Math.max(floor, shown, target);
    fill.style.width = shown + "%";
    cat.style.left = shown + "%";
    pctEl.textContent = Math.floor(shown) + "%";
    const current = briefStageIndex(shown);
    stageEls.forEach((el, i) => {
      el.classList.toggle("is-done", i < current || shown >= 100);
      el.classList.toggle("is-active", i === current && shown < 100);
    });
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    timeEl.textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
  };
  tick();
  const timer = setInterval(tick, 250);

  return {
    /** The research step finished (or failed): jump to where the writing phase starts and ease through it. */
    startWriting(note) {
      floor = BRIEF_PHASES.write[0];
      phase = "write";
      phaseStart = Date.now();
      if (note) document.getElementById("brief-loader-note").textContent = note;
    },
    finish() {
      clearInterval(timer);
      floor = 100;
      shown = 100;
      tick();
      return new Promise((resolve) => setTimeout(resolve, 600));
    },
    stop() {
      clearInterval(timer);
    },
  };
}

async function runCreateSeoBrief(usedFallbackData) {
  seoEls.briefBtn.disabled = true;
  seoEls.briefBtn.textContent = "Building brief…";
  const title = seoState.selectedTitle || seoState.topic;
  renderBriefLoader(title);
  const progress = startBriefProgress();

  const post = (url, body) =>
    seoFetchJson(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // the long steps run as background jobs (they keep going if the person changes tabs); saving a brief is a plain request
  const job = (url, body) => catJobs.run(url, body, { tool: "seo", tab: "generator", kind: url });
  const competitorAnalysis =
    typeof seoCompetitorBriefing === "function" ? seoCompetitorBriefing() : "";

  try {
    // Step 1: live web research (facts with named sources, top competitors' techniques, entities, internal link targets).
    // If it fails the brief is still built, but with NEEDS DATA placeholders instead of facts, and says so.
    let dossier = null;
    let researchNote = "";
    try {
      const research = await job("/api/seo/brief/research", {
        title,
        primaryKeyword: seoState.primaryKeyword,
        keywordPool: seoState.keywordPool,
        competitorAnalysis,
      });
      dossier = research.dossier;
      progress.startWriting("Research done. Writing the brief from it.");
    } catch (err) {
      researchNote = "Live research failed (" + err.message + "), so facts in this brief are marked NEEDS DATA.";
      progress.startWriting("Research failed, writing the brief without it.");
    }

    // Step 2: the brief itself, built only from the dossier, the keyword pool, and the client's guidelines.
    const payload = await job("/api/seo/brief", {
      title,
      primaryKeyword: seoState.primaryKeyword,
      keywordPool: seoState.keywordPool,
      aeoPrompts: seoState.aeoPrompts.map((p) => p.prompt),
      competitorAnalysis,
      usedFallbackData,
      dossier,
    });
    await progress.finish();
    // Save the brief so the Article Producer can write from it (and it survives a reload). A failed save never loses the brief on screen.
    let briefId = null;
    try {
      const saved = await post("/api/producer/briefs", {
        title,
        primaryKeyword: seoState.primaryKeyword ? seoState.primaryKeyword.keyword : title,
        markdown: payload.brief,
        dossier,
        competitorVerdict: competitorAnalysis,
        keywordPool: [...seoState.keywordPool].filter((k) => !k.isFallback).sort((a, b) => (b.volume || 0) - (a.volume || 0)).slice(0, 30),
        aeoPrompts: seoState.aeoPrompts.map((p) => p.prompt),
      });
      briefId = saved.briefId;
      seoState.briefId = briefId; // remembered so the Planner can bring the brief back after a reload
      if (window.producerRefresh) window.producerRefresh();
    } catch (saveErr) {
      researchNote = (researchNote ? researchNote + " " : "") + "The brief couldn't be saved for the Article Producer (" + saveErr.message + "). Copy it from here before leaving.";
    }
    renderSeoBrief(payload.brief, researchNote, briefId);
  } catch (err) {
    progress.stop();
    seoEls.briefCard.hidden = false;
    seoEls.briefCard.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
  } finally {
    seoEls.briefBtn.disabled = false;
    seoEls.briefBtn.textContent = "Create Article Brief";
  }
}

// Minimal markdown renderer for the brief: headings, bullet and numbered lists, pipe tables,
// bold, italics, code spans, rules, and paragraphs are all this structured output uses.
function seoMarkdownToHtml(markdown) {
  const lines = (markdown || "").split("\n");
  let html = "";
  let listTag = null;
  let table = null;

  const inline = (text) =>
    seoEscapeHtml(text)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => (/^(https?:\/\/|\/)/.test(href) ? '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + label + "</a>" : m))
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  const closeList = () => {
    if (listTag) {
      html += "</" + listTag + ">";
      listTag = null;
    }
  };
  const closeTable = () => {
    if (!table) return;
    const [head, ...body] = table;
    html +=
      "<div class='seo-brief-table-wrap'><table class='seo-brief-table'><thead><tr>" +
      head.map((c) => "<th>" + inline(c) + "</th>").join("") +
      "</tr></thead><tbody>" +
      body.map((row) => "<tr>" + row.map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") +
      "</tbody></table></div>";
    table = null;
  };
  const splitRow = (line) =>
    line
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("|") && line.endsWith("|")) {
      closeList();
      if (/^\|[\s:|-]+\|$/.test(line)) continue; // header separator row
      (table = table || []).push(splitRow(line));
      continue;
    }
    closeTable();
    if (!line) {
      closeList();
      continue;
    }
    if (/^---+$/.test(line)) {
      closeList();
      html += "<hr>";
      continue;
    }
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      closeList();
      const level = Math.min(headingMatch[1].length + 2, 6); // ## -> h4, ### -> h5, keeps h1/h2/h3 for page chrome
      html += "<h" + level + ">" + inline(headingMatch[2]) + "</h" + level + ">";
      continue;
    }
    const bullet = line.match(/^[-*]\s+(.*)$/);
    const numbered = line.match(/^\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const tag = bullet ? "ul" : "ol";
      if (listTag !== tag) {
        closeList();
        html += "<" + tag + ">";
        listTag = tag;
      }
      html += "<li>" + inline((bullet || numbered)[1]) + "</li>";
      continue;
    }
    closeList();
    html += "<p>" + inline(line) + "</p>";
  }
  closeList();
  closeTable();
  return html;
}

// Edit a saved brief on the page itself, like a document: click into the formatted brief and type, with a small toolbar for bold,
// headings, lists and table rows. Nobody sees the underlying text format. Save sends the edited page to the server, which stores it as
// the brief the Article Producer reads, so whatever is saved here is what the article gets written from. Used by the Planner and by
// the Producer's brief list. onDone(result) gets { markdown, edited } after a save or revert, or null when cancelled.
async function seoBriefEditor(host, { briefId, onDone }) {
  host.innerHTML = `<p class="pl-brief-saved">Opening the brief…</p>`;
  let brief;
  try {
    brief = (await seoFetchJson(`/api/producer/briefs/${briefId}`)).brief;
  } catch (err) {
    host.innerHTML = `<p class="seo-error-text">${seoEscapeHtml(err.message)}</p>`;
    return;
  }
  host.innerHTML = `
    <div class="pl-edit">
      <p class="pl-edit-hint">Click anywhere in the brief to change it. Delete what you don't want and type what you want added. Select words to make them bold.</p>
      <div class="pl-edit-bar" role="toolbar" aria-label="Formatting">
        <button type="button" data-cmd="bold" title="Bold the selected words"><b>B</b></button>
        <button type="button" data-cmd="h2" title="Make this line a heading">Heading</button>
        <button type="button" data-cmd="h3" title="Make this line a smaller heading">Subheading</button>
        <button type="button" data-cmd="p" title="Make this line normal text">Normal text</button>
        <button type="button" data-cmd="ul" title="Bullet list">&bull; List</button>
        <button type="button" data-cmd="ol" title="Numbered list">1. List</button>
        <button type="button" data-cmd="row-add" title="Add a row under the one you are in" disabled>+ Table row</button>
        <button type="button" data-cmd="row-del" title="Delete the row you are in" disabled>&minus; Table row</button>
      </div>
      <div class="pl-edit-area seo-brief-body" contenteditable="true" spellcheck="true"></div>
      <p class="seo-error-text" data-edit-error hidden></p>
      <div class="pl-edit-actions">
        <button type="button" class="seo-cta-btn" data-edit-act="save">Save changes</button>
        <button type="button" class="geo-btn is-small is-ghost" data-edit-act="cancel">Cancel</button>
        ${brief.edited ? '<button type="button" class="geo-btn is-small is-ghost" data-edit-act="revert">Revert to original</button>' : ""}
      </div>
    </div>`;
  const area = host.querySelector(".pl-edit-area");
  const errorEl = host.querySelector("[data-edit-error]");
  const actions = [...host.querySelectorAll("[data-edit-act]")];
  area.innerHTML = brief.html;
  // Same table look as the read-only brief.
  area.querySelectorAll("table").forEach((t) => {
    t.classList.add("seo-brief-table");
    const wrap = document.createElement("div");
    wrap.className = "seo-brief-table-wrap";
    t.replaceWith(wrap);
    wrap.appendChild(t);
  });
  document.execCommand("defaultParagraphSeparator", false, "p");

  const rowOf = () => {
    const sel = window.getSelection();
    const node = sel && sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    return node && area.contains(node) ? node.closest("tr") : null;
  };
  const bar = host.querySelector(".pl-edit-bar");
  const syncBar = () => {
    const inTable = Boolean(rowOf());
    bar.querySelector('[data-cmd="row-add"]').disabled = !inTable;
    bar.querySelector('[data-cmd="row-del"]').disabled = !inTable;
  };
  document.addEventListener("selectionchange", syncBar);
  bar.addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection while a toolbar button is pressed
  bar.addEventListener("click", (e) => {
    const cmd = e.target.closest("[data-cmd]")?.dataset.cmd;
    if (!cmd) return;
    area.focus();
    if (cmd === "bold") document.execCommand("bold");
    else if (cmd === "ul") document.execCommand("insertUnorderedList");
    else if (cmd === "ol") document.execCommand("insertOrderedList");
    else if (cmd === "h2" || cmd === "h3" || cmd === "p") document.execCommand("formatBlock", false, cmd);
    else {
      const tr = rowOf();
      if (!tr) return;
      if (cmd === "row-add") {
        const copy = tr.cloneNode(true);
        copy.querySelectorAll("th, td").forEach((c) => {
          const td = document.createElement("td");
          td.innerHTML = "<br>";
          c.replaceWith(td);
        });
        tr.after(copy);
      } else if (tr.parentElement.querySelectorAll("tr").length > 1 && window.confirm("Delete this table row?")) tr.remove();
    }
    syncBar();
  });
  // Pasting brings only the words, never another page's fonts and colours.
  area.addEventListener("paste", (e) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain"));
  });

  const finish = (result) => {
    document.removeEventListener("selectionchange", syncBar);
    onDone(result);
  };
  const put = async (body) => {
    actions.forEach((b) => (b.disabled = true));
    errorEl.hidden = true;
    try {
      const out = await seoFetchJson(`/api/producer/briefs/${briefId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      finish({ markdown: out.markdown, edited: out.edited });
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
      actions.forEach((b) => (b.disabled = false));
    }
  };
  host.querySelector('[data-edit-act="save"]').addEventListener("click", () => put({ html: area.innerHTML }));
  host.querySelector('[data-edit-act="cancel"]').addEventListener("click", () => finish(null));
  const revert = host.querySelector('[data-edit-act="revert"]');
  if (revert) revert.addEventListener("click", () => window.confirm("Throw away your edits and go back to the brief the Planner wrote?") && put({ revert: true }));
}

function renderSeoBrief(brief, researchNote, briefId) {
  if (!brief) return;
  seoEls.briefCard.hidden = false;
  seoEls.briefCard.innerHTML = `
    <div class="pl-brief-head">
      <h2 class="dash-card-title">Article brief — ${seoEscapeHtml(seoState.selectedTitle || seoState.topic)}</h2>
      ${briefId ? '<div class="pl-brief-btns"><button type="button" class="geo-btn is-small is-ghost" id="seo-brief-edit">Edit brief</button><button type="button" class="seo-cta-btn pl-send-btn" id="seo-brief-to-producer">Write the article &rarr;</button></div>' : ""}
    </div>
    ${briefId ? '<p class="pl-brief-saved">Brief saved. The Article Producer writes the full article from it. You can edit it first.</p>' : ""}
    ${researchNote ? `<p class="seo-error-text">${seoEscapeHtml(researchNote)}</p>` : ""}
    <div id="seo-brief-host"><div class="seo-brief-body">${seoMarkdownToHtml(brief)}</div></div>`;
  const editBtn = document.getElementById("seo-brief-edit");
  if (editBtn) {
    editBtn.addEventListener("click", () => {
      editBtn.hidden = true;
      seoBriefEditor(document.getElementById("seo-brief-host"), {
        briefId,
        onDone: (result) => renderSeoBrief(result ? result.markdown : brief, researchNote, briefId),
      });
    });
  }
  const toProducer = document.getElementById("seo-brief-to-producer");
  if (toProducer) {
    toProducer.addEventListener("click", () => {
      window.openSeoTab("producer");
      if (window.producerOpenBrief) window.producerOpenBrief(briefId);
    });
  }
}
