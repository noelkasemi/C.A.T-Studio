// Background jobs, seen from the page. Long work runs on the server as a job: `catJobs.run` starts one and resolves with the same payload the
// old request returned, so a call site changes by one line. The page keeps polling, so the paw can show what is happening in any tool.
// Reloading the page stops the jobs that page started (nothing keeps spending credits with no way to stop it); jobs finished in the
// meantime come back, painted by the handlers each feature registers with `catJobs.on`.
(function () {
  /** "working" while anything in the scope runs; else "problem" for an unseen failure; else "done" for an unseen finish; else "idle". */
  function catIndicatorState(jobs, scope) {
    const mine = jobs.filter((j) => j.tool === scope.tool && (scope.tab === undefined || j.tab === scope.tab));
    if (mine.some((j) => j.status === "running")) return "working";
    if (mine.some((j) => !j.seen && (j.status === "error" || j.status === "interrupted"))) return "problem";
    if (mine.some((j) => !j.seen && j.status === "done")) return "done";
    return "idle";
  }

  /** The most urgent of several paw states (for a sidebar group): working, then problem, then done, else idle. */
  function catStrongestState(states) {
    return ["working", "problem", "done"].find((s) => states.includes(s)) || "idle";
  }

  /**
   * The usage-limit text, with the reset time in the VIEWER's timezone (the server only knows its own clock, and the people using one running
   * app can be in different timezones). Mirrors limitMessage in src/agent/claudeLimit.ts: keep the two texts the same.
   */
  function catLimitMessage(kind, resetAt, now) {
    if (kind === "overloaded") return "Claude is busy right now · try again in a minute";
    if (!resetAt) return "Claude usage reached · resets soon";
    const d = new Date(resetAt);
    const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
    const sameDay = d.toDateString() === new Date(now === undefined ? Date.now() : now).toDateString();
    return "Claude usage reached · resets " + (sameDay ? "at " : d.toLocaleDateString("en-GB", { weekday: "short" }) + " ") + time;
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { catIndicatorState, catLimitMessage, catStrongestState };
  if (typeof window === "undefined") return;

  // ---- which page started a job (so a reload stops only this tab's work) ----
  const PAGE_KEY = "cat.pageId";
  const pageId = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random();

  // Pages answer "alive" when asked about their own id. A duplicated tab inherits sessionStorage, so the id it finds may belong to the
  // original tab, which is still open and must keep its jobs; only an id nobody answers for belongs to a page that was reloaded away.
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("cat-pages") : null;
  if (channel) {
    channel.addEventListener("message", (e) => {
      if (e.data && e.data.type === "ping" && e.data.id === pageId) channel.postMessage({ type: "alive", id: pageId });
    });
  }
  function pageAlive(id) {
    return new Promise((resolve) => {
      if (!channel) return resolve(false);
      const onMessage = (e) => e.data && e.data.type === "alive" && e.data.id === id && done(true);
      const done = (alive) => {
        channel.removeEventListener("message", onMessage);
        resolve(alive);
      };
      channel.addEventListener("message", onMessage);
      channel.postMessage({ type: "ping", id });
      setTimeout(() => done(false), 250);
    });
  }

  try {
    const previous = sessionStorage.getItem(PAGE_KEY);
    sessionStorage.setItem(PAGE_KEY, pageId);
    if (previous) {
      pageAlive(previous).then((alive) => {
        if (alive) return; // the original of a duplicated tab: leave its jobs alone
        fetch("/api/jobs/cancel", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ owner: previous }) }).catch(() => {});
      });
    }
  } catch {
    /* sessionStorage blocked: a reload then leaves the old jobs running, they still finish normally */
  }

  // Requests that stay plain (their routes answer with their own contracts, e.g. the usage gate's 503 with a resume time) still show on the
  // paw while they are in flight. The server drops their work if the page disconnects (a reload), see requestAbort.
  const TRACKED = [
    [/^\/api\/(legacy\/)?suggest/, { tool: "compose", label: "AI suggestion" }],
    [/^\/api\/(legacy\/)?publish/, { tool: "compose", label: "Publishing the broadcast" }],
    [/^\/api\/template-manifest\/analyze/, { tool: "compose", label: "Analyzing the email template" }],
    [/^\/api\/analyze/, { tool: "analyze", label: "Analyzing newsletters" }],
  ];
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input && input.url;
    if (typeof url === "string" && url.startsWith("/api/")) {
      const headers = new Headers((init && init.headers) || (input && input.headers));
      headers.set("X-Cat-Page", pageId);
      init = Object.assign({}, init, { headers });
    }
    const request = nativeFetch(input, init);
    const tracked = typeof url === "string" && TRACKED.find(([re]) => re.test(url));
    if (tracked) trackLocal(request.then((res) => (res.ok ? res : Promise.reject(new Error("HTTP " + res.status)))), tracked[1]).catch(() => {});
    return request;
  };

  const RUNNING_MS = 1500;
  const IDLE_MS = 20000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let server = { jobs: [], claudeLimit: null, clientId: null };
  let local = [];
  let localSeq = 0;
  const subscribers = [];
  const handlers = {};
  const handled = new Set(); // jobs this page already painted (it started them), so they are not painted twice

  const merged = () => ({ jobs: [...local, ...server.jobs], claudeLimit: server.claudeLimit });
  const notify = () => subscribers.forEach((fn) => fn(merged().jobs, server.claudeLimit));

  async function parse(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`Server returned a non-JSON response (HTTP ${res.status})`);
    }
  }

  /** The tool (and SEO sub-tab) on screen right now. */
  function currentScope() {
    const item = document.querySelector(".sidebar-item.is-active");
    const tool = item ? item.dataset.view : undefined;
    const tab = tool === "seo" ? (document.querySelector(".seo-tab.is-active") || {}).dataset?.seoTab : undefined;
    return { tool, tab };
  }
  /** When work finishes while the person is already looking at its tool, the result is in front of them: no green paw for it. */
  function seenIfInView(tool, tab) {
    if (document.hidden) return;
    const now = currentScope();
    if (now.tool !== tool || (tool === "seo" && tab !== undefined && now.tab !== tab)) return;
    fetch("/api/jobs/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool, tab }) }).then(poll, () => {});
  }

  // ---- polling for the paw ----
  let timer = null;
  async function poll() {
    try {
      const data = await parse(await fetch("/api/jobs"));
      if (data.ok) {
        server = { jobs: data.jobs, claudeLimit: data.claudeLimit, clientId: data.clientId };
        notify();
      }
    } catch {
      /* server briefly away: the next tick tries again */
    }
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    const busy = server.jobs.some((j) => j.status === "running") || local.some((j) => j.status === "running");
    timer = setTimeout(() => (document.hidden ? schedule() : poll()), busy ? RUNNING_MS : IDLE_MS);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) poll();
  });

  // ---- running a job ----
  async function waitFor(jobId, onStage, scope) {
    let misses = 0;
    for (;;) {
      let data;
      try {
        data = await parse(await fetch(`/api/jobs/${jobId}`));
        misses = 0;
      } catch (err) {
        if (++misses >= 5) throw new Error("Lost contact with the server while this was running. Check that it is still up, then run it again.");
        await sleep(RUNNING_MS);
        continue;
      }
      if (!data.ok) throw new Error(data.error === "Job not found" ? "The server restarted while this was running. Run it again." : data.error || "The job could not be found.");
      const job = data.job;
      if (job.status === "running") {
        if (onStage) onStage(job.stage, job);
        await sleep(RUNNING_MS);
        continue;
      }
      handled.add(jobId);
      if (scope) seenIfInView(scope.tool, scope.tab);
      poll();
      if (job.status === "done") return job.result;
      const limited = job.errorKind === "usage_limit" || job.errorKind === "overloaded";
      const err = new Error(limited ? catLimitMessage(job.errorKind, job.resetAt) : job.error || "The job did not finish.");
      err.errorKind = job.errorKind;
      throw err;
    }
  }

  async function run(url, body, opts) {
    const get = opts && opts.method === "GET";
    const res = await fetch(url, get ? undefined : { method: "POST", headers: { "Content-Type": "application/json", "X-Cat-Page": pageId }, body: JSON.stringify(body || {}) });
    const payload = await parse(res);
    if (!res.ok || payload.ok === false) throw new Error(payload.error || `Request failed (HTTP ${res.status})`);
    if (!payload.jobId) return payload; // not a job route: it already sent its payload
    poll();
    return waitFor(payload.jobId, opts && opts.onStage, opts && opts.tool ? { tool: opts.tool, tab: opts.tab } : null);
  }

  /** A short synchronous action (publishing) shown on the paw while it runs. Lives only in this page. */
  function trackLocal(promise, opts) {
    const job = { id: `local-${++localSeq}`, tool: opts.tool, tab: opts.tab, label: opts.label, status: "running", seen: false, startedAt: Date.now() };
    local.push(job);
    notify();
    schedule();
    const end = (status) => {
      job.status = status;
      if (!document.hidden && currentScope().tool === opts.tool && (opts.tool !== "seo" || opts.tab === undefined || currentScope().tab === opts.tab)) job.seen = true;
      notify();
    };
    promise.then(() => end("done"), () => end("error"));
    return promise;
  }

  // ---- opening a tool or sub-tab: bring back results that finished while the page was away, then mark them seen ----
  async function openScope(tool, tab) {
    local.forEach((j) => j.tool === tool && (tab === undefined || j.tab === tab) && j.status !== "running" && (j.seen = true));
    try {
      await poll();
      for (const job of [...server.jobs].reverse()) {
        const h = handlers[job.kind];
        if (job.tool !== tool || (tab !== undefined && job.tab !== tab) || job.status !== "done" || job.seen || handled.has(job.id) || !h || !h.onDone) continue;
        handled.add(job.id);
        const data = await parse(await fetch(`/api/jobs/${job.id}`));
        if (data.ok && data.job.result) h.onDone(data.job.result, data.job);
      }
      await fetch("/api/jobs/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool, tab }) });
      await poll();
    } catch {
      /* the paw simply stays as it was */
    }
    notify();
  }

  window.catIndicatorState = catIndicatorState;
  window.catStrongestState = catStrongestState;
  window.catLimitMessage = catLimitMessage;
  window.catJobs = {
    pageId,
    run,
    trackLocal,
    openScope,
    on: (kind, h) => void (handlers[kind] = h),
    subscribe: (fn) => {
      subscribers.push(fn);
      fn(merged().jobs, server.claudeLimit);
    },
    refresh: poll,
    /** The active client as of the last poll (null before the first). */
    clientId: () => server.clientId,
  };
  poll();
})();
