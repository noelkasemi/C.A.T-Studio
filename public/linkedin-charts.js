// --- Small SVG chart kit for the LinkedIn view: combo (bars + line), area line, horizontal bars, sparkline ---
(function () {
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n === null || n === undefined ? "—" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 }));
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const dayLong = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

  // Charts re-render on resize (debounced); disconnected containers are dropped.
  const live = new Set();
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      for (const item of [...live]) {
        if (!item.el.isConnected) live.delete(item);
        else if (item.el.offsetParent !== null) item.draw();
      }
    }, 150);
  });
  function register(el, draw) {
    for (const item of live) if (item.el === el) live.delete(item);
    live.add({ el, draw });
    draw();
  }

  const niceMax = (v) => {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  };

  // Splits [{x,y|null}] into runs so gaps in data draw as breaks.
  function segments(points) {
    const out = [];
    let cur = [];
    for (const p of points) {
      if (p.y === null || p.y === undefined) {
        if (cur.length) out.push(cur);
        cur = [];
      } else cur.push(p);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  function sparkline(values, opts = {}) {
    const w = opts.w || 96, h = opts.h || 30, color = opts.color || "var(--dash-accent)";
    const pts = values.map((v, i) => ({ x: i, y: v === null || v === undefined ? null : Number(v) }));
    const ys = pts.filter((p) => p.y !== null).map((p) => p.y);
    if (ys.length < 2) return "";
    const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
    const X = (i) => (i / (values.length - 1)) * (w - 4) + 2;
    const Y = (v) => h - 3 - ((v - min) / span) * (h - 8);
    const d = segments(pts).map((s) => s.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ")).join(" ");
    return `<svg class="lk-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function attachTooltip(el, svg, geom, describe) {
    const tip = document.createElement("div");
    tip.className = "lk-tooltip";
    tip.hidden = true;
    el.appendChild(tip);
    const guide = svg.querySelector(".lk-guide");
    const move = (e) => {
      const rect = svg.getBoundingClientRect();
      const fx = ((e.clientX - rect.left) / rect.width) * geom.W;
      const i = Math.max(0, Math.min(geom.n - 1, Math.round((fx - geom.padL - geom.step / 2) / geom.step)));
      const cx = geom.padL + geom.step * i + geom.step / 2;
      if (guide) {
        guide.removeAttribute("hidden");
        guide.setAttribute("x1", cx);
        guide.setAttribute("x2", cx);
      }
      tip.hidden = false;
      tip.innerHTML = describe(i);
      const px = (cx / geom.W) * rect.width;
      tip.style.left = `${Math.min(rect.width - tip.offsetWidth - 4, Math.max(4, px + 14))}px`;
      tip.style.top = "8px";
    };
    el.addEventListener("mousemove", move);
    el.addEventListener("mouseleave", () => {
      tip.hidden = true;
      if (guide) guide.setAttribute("hidden", "");
    });
  }

  /**
   * Bars (+ optional overlay bars) with an optional line on a right axis.
   * opts: { data:[{date,...}], bars:[{key,label,color}], overlay?:bool (2nd bar drawn narrower on top of the 1st),
   *         line?:{key,label,color,format}, height?, empty? }
   */
  function combo(el, opts) {
    const draw = () => {
      el.classList.add("lk-chart");
      el.innerHTML = "";
      const data = opts.data || [];
      if (!data.length) {
        el.innerHTML = `<p class="lk-empty-inline">${esc(opts.empty || "No data in this range.")}</p>`;
        return;
      }
      const W = Math.max(260, el.clientWidth || 640), H = opts.height || 240;
      const padL = 40, padR = opts.line ? 44 : 12, padT = 12, padB = 26;
      const n = data.length, step = (W - padL - padR) / n;
      const leftMax = niceMax(Math.max(1, ...data.flatMap((d) => opts.bars.map((b) => Number(d[b.key]) || 0))));
      const lineVals = opts.line ? data.map((d) => (d[opts.line.key] === null || d[opts.line.key] === undefined ? null : Number(d[opts.line.key]))) : [];
      const lv = lineVals.filter((v) => v !== null);
      // A line with zero:false (e.g. total followers) uses a padded min–max axis so its trend is visible.
      const flat = lv.length && opts.line.zero === false;
      const lo = flat ? Math.min(...lv) : 0, hi = lv.length ? Math.max(...lv) : 1;
      const pad = flat ? Math.max((hi - lo) * 0.12, 1) : 0;
      const rMin = flat ? lo - pad : 0;
      const rMax = flat ? hi + pad : lv.length ? niceMax(hi) : 1;
      const Y = (v) => padT + (1 - v / leftMax) * (H - padT - padB);
      const YR = (v) => padT + (1 - (v - rMin) / ((rMax - rMin) || 1)) * (H - padT - padB);
      const fmtR = opts.line?.format || fmt;
      const grid = [0, 0.5, 1].map((f) => `<line x1="${padL}" x2="${W - padR}" y1="${Y(leftMax * f)}" y2="${Y(leftMax * f)}" class="lk-grid"/><text x="${padL - 6}" y="${Y(leftMax * f) + 3}" class="lk-axis" text-anchor="end">${fmt(leftMax * f)}</text>${opts.line ? `<text x="${W - padR + 6}" y="${Y(leftMax * f) + 3}" class="lk-axis">${esc(fmtR(flat ? Math.round(rMin + (rMax - rMin) * f) : rMin + (rMax - rMin) * f))}</text>` : ""}`).join("");
      const bw = Math.max(2, Math.min(28, step * 0.62));
      const bars = data.map((d, i) => opts.bars.map((b, bi) => {
        const v = Number(d[b.key]) || 0;
        const w = opts.overlay && bi === 1 ? bw * 0.5 : opts.overlay ? bw : bw / opts.bars.length;
        const x = padL + step * i + (step - (opts.overlay ? bw : bw)) / 2 + (opts.overlay ? (bw - w) / 2 : bi * (bw / opts.bars.length));
        const h = Math.max(v > 0 ? 1.5 : 0, (H - padB) - Y(v));
        return `<rect x="${x.toFixed(1)}" y="${(H - padB - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${b.color}" opacity="${opts.overlay && bi === 0 ? 0.35 : 0.95}"/>`;
      }).join("")).join("");
      const linePath = opts.line ? segments(lineVals.map((v, i) => ({ x: padL + step * i + step / 2, y: v === null ? null : YR(v) }))).map((s) => `<path d="${s.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}" fill="none" stroke="${opts.line.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`).join("") : "";
      const dots = opts.line && n <= 60 ? lineVals.map((v, i) => (v === null ? "" : `<circle cx="${(padL + step * i + step / 2).toFixed(1)}" cy="${YR(v).toFixed(1)}" r="2.6" fill="var(--dash-card)" stroke="${opts.line.color}" stroke-width="1.6"/>`)).join("") : "";
      const labelIdx = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i);
      const xl = labelIdx.map((i) => `<text x="${padL + step * i + step / 2}" y="${H - 7}" class="lk-axis" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${day(data[i].date)}</text>`).join("");
      el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.label || "Chart")}">${grid}${bars}${linePath}${dots}${xl}<line class="lk-guide" y1="${padT}" y2="${H - padB}" hidden/></svg>`;
      attachTooltip(el, el.querySelector("svg"), { W, n, step, padL }, (i) => {
        const d = data[i];
        const rows = opts.bars.map((b) => `<span><i style="background:${b.color}"></i>${esc(b.label)} <b>${fmt(d[b.key])}</b></span>`);
        if (opts.line) rows.push(`<span><i style="background:${opts.line.color}"></i>${esc(opts.line.label)} <b>${d[opts.line.key] === null || d[opts.line.key] === undefined ? "—" : esc(fmtR(d[opts.line.key]))}</b></span>`);
        return `<strong>${dayLong(d.date)}</strong>${rows.join("")}`;
      });
    };
    register(el, draw);
  }

  /** Single-metric area/line chart with hover. opts: { data:[{date,<key>}], key, color, label, height } */
  function line(el, opts) {
    const draw = () => {
      el.classList.add("lk-chart");
      el.innerHTML = "";
      const data = opts.data || [];
      if (!data.length) {
        el.innerHTML = `<p class="lk-empty-inline">${esc(opts.empty || "No data in this range.")}</p>`;
        return;
      }
      const W = Math.max(260, el.clientWidth || 640), H = opts.height || 260;
      const padL = 40, padR = 12, padT = 12, padB = 26;
      const n = data.length, step = (W - padL - padR) / n;
      const maxV = niceMax(Math.max(1, ...data.map((d) => Number(d[opts.key]) || 0)));
      const Y = (v) => padT + (1 - v / maxV) * (H - padT - padB);
      const pts = data.map((d, i) => ({ x: padL + step * i + step / 2, y: d[opts.key] === null || d[opts.key] === undefined ? null : Y(Number(d[opts.key])) }));
      const segs = segments(pts);
      const paths = segs.map((s) => {
        const d = s.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        return `<path d="${d} L${s[s.length - 1].x.toFixed(1)},${H - padB} L${s[0].x.toFixed(1)},${H - padB} Z" fill="${opts.color}" opacity=".13"/><path d="${d}" fill="none" stroke="${opts.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
      }).join("");
      const grid = [0, 0.5, 1].map((f) => `<line x1="${padL}" x2="${W - padR}" y1="${Y(maxV * f)}" y2="${Y(maxV * f)}" class="lk-grid"/><text x="${padL - 6}" y="${Y(maxV * f) + 3}" class="lk-axis" text-anchor="end">${fmt(maxV * f)}</text>`).join("");
      const labelIdx = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i);
      const xl = labelIdx.map((i) => `<text x="${padL + step * i + step / 2}" y="${H - 7}" class="lk-axis" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${day(data[i].date)}</text>`).join("");
      el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(opts.label || "Chart")}">${grid}${paths}${xl}<line class="lk-guide" y1="${padT}" y2="${H - padB}" hidden/></svg>`;
      attachTooltip(el, el.querySelector("svg"), { W, n, step, padL }, (i) => `<strong>${dayLong(data[i].date)}</strong><span><i style="background:${opts.color}"></i>${esc(opts.label)} <b>${fmt(data[i][opts.key])}</b></span>`);
    };
    register(el, draw);
  }

  /** Horizontal bars as plain HTML. rows: [{label, value, display?, hint?}] */
  function hbars(el, rows, opts = {}) {
    if (!rows.length) {
      el.innerHTML = `<p class="lk-empty-inline">${esc(opts.empty || "Nothing to show yet.")}</p>`;
      return;
    }
    const max = Math.max(...rows.map((r) => r.value), 1e-9);
    el.innerHTML = `<div class="lk-hbars">${rows
      .map((r) => `<div class="lk-hbar" title="${esc(r.label)}: ${esc(r.display ?? fmt(r.value))}"><div class="lk-hbar-top"><span class="lk-hbar-label">${esc(r.label)}</span><span class="lk-hbar-val">${esc(r.display ?? fmt(r.value))}</span></div><div class="lk-hbar-track"><div class="lk-hbar-fill" style="width:${((r.value / max) * 100).toFixed(1)}%;background:${opts.color || "var(--dash-accent)"}"></div></div></div>`)
      .join("")}</div>`;
  }

  window.lkCharts = { combo, line, hbars, sparkline, esc, fmt, day, dayLong };
})();
