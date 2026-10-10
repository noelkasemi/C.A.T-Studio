// --- Profile page: the active client's own identity/guidelines/connections, one level up from the Clients list ---
(function () {
  let client = null;

  const TOOLTIP_COPY = {
    website: "The client's own site. Drives the favicon shown as their avatar here and in the sidebar. Optional — later, this is also what a future AI pass could read directly to understand the client's brand and business.",
    articleGuidelines: "Optional rules for how this client's long-form articles are written in the Article Producer: structure, length, point of view, required sections, CTA language, words to use or avoid. Kept separate from the brand guidelines above, which describe the brand's voice in general. Leave it empty and the Producer still uses a strong built-in default. Each save keeps the previous version.",
    guidelines: "Free-text, no required structure. This is the raw material future AI tooling will read to build this client's voice profile and content-generation prompts, so the more real detail (voice, compliance limits, past do's/don'ts, audience notes) the better. Each save keeps the previous version rather than overwriting it.",
  };

  // Every tool shown on the profile page.
  // - live: real per-client OAuth exists (/api/<key>/authorize + callback),
  //   and matches Client.platformConnection.platform exactly.
  // - integratedPlatformWide: already really works today (Ubersuggest powers
  //   the SEO Article Generator, PageSpeed Insights powers Site Audit) but as
  //   one shared connection for the whole app, not yet scoped per client —
  //   genuinely different from GSC, which doesn't exist at all yet.
  // `domain` fetches the platform's own real favicon (same Google favicon
  // service used for client avatars — accurate, official, no hand-drawn
  // logo recreation) for the tile icon. `accent` is that platform's real
  // brand color, used for the tile's active-state border/tint.
  const PLATFORMS = [
    { key: "kit", label: "Kit", live: true, domain: "kit.com", accent: "#3B9CE9" },
    { key: "mailchimp", label: "Mailchimp", live: true, domain: "mailchimp.com", accent: "#FFE01B" },
    { key: "ubersuggest", label: "Ubersuggest", live: false, integratedPlatformWide: true, domain: "app.neilpatel.com", accent: "#7C3AED" },
    { key: "pagespeed", label: "PageSpeed Insights", live: false, integratedPlatformWide: true, domain: "pagespeed.web.dev", accent: "#FBBC05" },
    { key: "gsc", label: "Google Search Console", live: true, standalone: true, domain: "search.google.com", accent: "#4285F4" },
    { key: "ga4", label: "Google Analytics", live: true, standalone: true, domain: "analytics.google.com", accent: "#F9AB00" },
    // No API: data comes from files imported in the LinkedIn tool — always "connected", clicking opens the tool.
    { key: "linkedin", label: "LinkedIn", live: true, standalone: true, semiAutomatic: true, domain: "linkedin.com", accent: "#0A66C2" },
  ];

  const LIVE_OAUTH_AUTHORIZE_URL = {
    kit: "/api/kit/authorize",
    mailchimp: "/api/mailchimp/authorize",
    gsc: "/api/gsc/authorize",
    ga4: "/api/ga4/authorize",
  };

  const els = {
    title: document.getElementById("profile-title"),
    backBtn: document.getElementById("profile-back-btn"),
    avatar: document.getElementById("profile-avatar"),
    avatarFallback: document.getElementById("profile-avatar-fallback"),
    nameInput: document.getElementById("profile-name-input"),
    websiteInput: document.getElementById("profile-website-input"),
    guidelinesInput: document.getElementById("profile-guidelines-input"),
    guidelinesHistory: document.getElementById("profile-guidelines-history"),
    articleGuidelinesInput: document.getElementById("profile-article-guidelines-input"),
    articleGuidelinesHistory: document.getElementById("profile-article-guidelines-history"),
    platformGrid: document.getElementById("profile-platform-grid"),
    statusDot: document.getElementById("profile-status-dot"),
    statusText: document.getElementById("profile-status-text"),
    saveBtn: document.getElementById("profile-save-btn"),
    discardBtn: document.getElementById("profile-discard-btn"),
  };

  async function api(url, method, body) {
    const res = await fetch(url, {
      method: method || "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function platformKeyFor(name) {
    if (!name) return null;
    const lower = name.toLowerCase();
    return PLATFORMS.find((p) => p.key === lower)?.key ?? null;
  }

  function render() {
    if (!client) return;
    els.title.textContent = client.name;
    els.nameInput.value = client.name;
    els.websiteInput.value = client.website || "";
    if (window.renderClientAvatar) window.renderClientAvatar(els.avatar, els.avatarFallback, client);

    const isConnected = client.platformConnection?.status === "connected";
    els.statusDot.classList.toggle("is-connected", isConnected);
    els.statusText.textContent = isConnected
      ? `Active — ${client.platformConnection.platform}`
      : client.platformConnection?.platform
        ? `${client.platformConnection.platform} not connected`
        : "No platform selected";

    const latestGuidelines = client.guidelines[client.guidelines.length - 1];
    els.guidelinesInput.value = latestGuidelines ? latestGuidelines.content : "";
    els.articleGuidelinesInput.value = (client.articleGuidelines || []).at(-1)?.content || "";
    els.articleGuidelinesHistory.innerHTML = "";
    if ((client.articleGuidelines || []).length > 1) {
      const label = document.createElement("p");
      label.className = "dash-card-subtitle";
      label.textContent = `${client.articleGuidelines.length} versions saved`;
      els.articleGuidelinesHistory.appendChild(label);
    }
    els.guidelinesHistory.innerHTML = "";
    if (client.guidelines.length > 1) {
      const label = document.createElement("p");
      label.className = "dash-card-subtitle";
      label.textContent = `${client.guidelines.length} versions saved`;
      els.guidelinesHistory.appendChild(label);
      [...client.guidelines].reverse().forEach((snap) => {
        const item = document.createElement("div");
        item.className = "clients-guidelines-history-item";
        item.textContent = new Date(snap.createdAt).toLocaleString();
        els.guidelinesHistory.appendChild(item);
      });
    }

    renderPlatformGrid();
  }

  const escHtml = (t) => String(t ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

  function renderPlatformGrid() {
    const connectedKey = platformKeyFor(client.platformConnection?.platform);
    const isConnected = client.platformConnection?.status === "connected";
    const gscConnected = client.gscConnection?.status === "connected";

    els.platformGrid.innerHTML = "";
    PLATFORMS.forEach((p) => {
      const tile = document.createElement(p.live ? "button" : "div");
      tile.className = "profile-platform-tile";
      if (p.live) tile.type = "button";

      const isThisOne = connectedKey === p.key;
      let statusText;
      let active = false;
      if (p.semiAutomatic) {
        active = true;
        statusText = "Connected · Semi-automatic";
        tile.classList.add("is-semi");
        tile.title = "No API needed — you drop LinkedIn and Waalaxy exports into the LinkedIn tool. Click to open it.";
      } else if (p.standalone && p.key === "ga4") {
        const c = client.ga4Connection || { status: "not_connected" };
        active = c.status === "connected" && !!c.selectedPropertyId;
        if (c.status === "expired") statusText = "Connection expired — click to reconnect";
        else if (c.status === "connected") {
          statusText = c.selectedPropertyId
            ? `Connected as ${escHtml(c.accountEmail || "…")} — tracking ${escHtml(c.propertyName || c.selectedPropertyId)}`
            : `Connected as ${escHtml(c.accountEmail || "…")} — no Analytics property matches this client's website`;
          if (!c.selectedPropertyId) tile.title = "This Google account can't see a GA4 property whose site matches the website set above. Fix the website field or connect an account with access, then reconnect.";
        } else statusText = "Not connected";
        if (c.status === "expired") tile.classList.add("is-expired");
      } else if (p.standalone && p.key === "gsc") {
        active = gscConnected && !!client.gscConnection.matchedSite;
        if (client.gscConnection?.status === "expired") {
          statusText = "Connection expired — click to reconnect";
          tile.classList.add("is-expired");
        } else if (gscConnected) {
          const matched = client.gscConnection.matchedSite;
          statusText = matched
            ? `Connected as ${escHtml(client.gscConnection.accountEmail || "…")} — tracking ${escHtml(matched)}`
            : `Connected as ${escHtml(client.gscConnection.accountEmail || "…")} — no Search Console property matches this client's website`;
          if (!matched) tile.title = "This Google account can't see a verified Search Console property matching the website set above. Verify it in Search Console, or fix the website field, then reconnect.";
        } else {
          statusText = "Not connected";
        }
      } else if (p.live && isThisOne && isConnected) {
        active = true;
        const via = { "api-key": "API key", oauth: "OAuth" }[client.platformConnection.method];
        statusText = `Connected as ${client.platformConnection.accountName || "…"}${via ? ` · via ${via}` : ""}`;
      } else if (p.live) {
        statusText = "Not connected";
      } else if (p.integratedPlatformWide) {
        active = true;
        tile.title = "Already used by the SEO page for every client — not yet scoped per client.";
        statusText = "Integrated platform-wide";
      } else {
        tile.classList.add("is-coming-soon");
        tile.title = "Coming soon.";
        statusText = "Coming soon";
      }

      if (active) {
        tile.classList.add("is-active-tool");
        tile.style.setProperty("--tool-accent", p.accent);
      }

      const iconUrl = `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(p.domain)}`;
      tile.innerHTML = `
        <span class="profile-platform-icon">
          <img src="${iconUrl}" alt="" width="24" height="24" />
        </span>
        <span class="profile-platform-label">${p.label}</span>
        <span class="profile-platform-status">${statusText}</span>
      `;

      if (p.live) {
        tile.addEventListener("click", () => handlePlatformClick(p));
      }

      els.platformGrid.appendChild(tile);
    });
    renderGa4Panel();
  }

  function standaloneConn(key) {
    return key === "gsc" ? client.gscConnection : key === "ga4" ? client.ga4Connection : undefined;
  }

  // Shared "connection expired" state, reused by the Analytics view and the Dashboard strip.
  window.renderReconnectBanner = function renderReconnectBanner(container, label, authorizeUrl) {
    container.innerHTML = `
      <div class="reconnect-banner" role="alert">
        <div><strong>${label} connection expired</strong><span>Google access needs to be renewed — this takes a few seconds.</span></div>
        <a class="dash-pill-btn" href="${authorizeUrl}">Reconnect</a>
      </div>`;
  };

  // Only the expired state needs extra room: a full-width banner under the tile grid.
  function renderGa4Panel() {
    let panel = document.getElementById("profile-ga4-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "profile-ga4-panel";
      panel.className = "profile-ga4-panel";
      els.platformGrid.insertAdjacentElement("afterend", panel);
    }
    const expired = client.ga4Connection?.status === "expired";
    panel.hidden = !expired;
    if (expired) window.renderReconnectBanner(panel, "Google Analytics", `/api/ga4/authorize?clientId=${encodeURIComponent(client.id)}`);
  }

  async function disconnectPlatform(platform) {
    if (!window.confirm(`Disconnect ${platform.label}? You can reconnect it anytime.`)) return;
    try {
      const data = await api(`/api/clients/${client.id}/disconnect`, "POST", { platform: platform.key });
      client = data.client;
      render();
      if (window.refreshActiveClientBadge) window.refreshActiveClientBadge();
    } catch (err) {
      window.alert(err.message || "Could not disconnect");
    }
  }

  async function handlePlatformClick(platform) {
    // GSC is a standalone data source, not the exclusive newsletter platform —
    // no platformConnection bookkeeping to do, just go straight to its own OAuth.
    if (platform.semiAutomatic) {
      // Nothing to connect or disconnect — go straight to the tool where files are imported.
      if (typeof switchView === "function") switchView("linkedin");
      return;
    }
    if (platform.standalone) {
      // Expired counts as not connected here: the useful action is Reconnect, not Disconnect.
      if (standaloneConn(platform.key)?.status === "connected") {
        await disconnectPlatform(platform);
        return;
      }
      window.location.href = `${LIVE_OAUTH_AUTHORIZE_URL[platform.key]}?clientId=${encodeURIComponent(client.id)}`;
      return;
    }
    // Already connected here — clicking again offers to disconnect it, so a
    // client can switch (or reconnect) without deleting/recreating itself.
    if (platformKeyFor(client.platformConnection?.platform) === platform.key && client.platformConnection.status === "connected") {
      await disconnectPlatform(platform);
      return;
    }
    // Switching to a different platform than whatever's set invalidates the
    // old connection (same rule as the Clients page's platform buttons) —
    // commit that before leaving for the real OAuth login.
    if (client.platformConnection?.platform !== platform.label) {
      await api(`/api/clients/${client.id}`, "PUT", {
        name: client.name,
        website: client.website || "",
        guidelinesContent: "",
        platform: platform.label,
      }).catch((err) => {
        window.alert(err.message || "Could not update platform");
        throw err;
      });
    }
    if (platform.key === "kit" && !(await window.promptKitApiKey(client.id))) return;
    window.location.href = `${LIVE_OAUTH_AUTHORIZE_URL[platform.key]}?clientId=${encodeURIComponent(client.id)}`;
  }

  /** Kit connection chooser (shared with the Clients page). Resolves true only when the user picks the OAuth login; an API key is submitted from inside the dialog. */
  window.promptKitApiKey = function promptKitApiKey(clientId) {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay kit-connect-overlay";
      overlay.innerHTML = `
        <div class="kit-connect-card" role="dialog" aria-modal="true" aria-labelledby="kit-connect-title">
          <h2 id="kit-connect-title">Connect Kit</h2>
          <p class="kit-connect-sub">Choose how this client's Kit account gets linked.</p>
          <label class="kit-connect-opt">
            <input type="radio" name="kit-connect-mode" value="key" checked>
            <span class="kit-connect-opt-body">
              <strong>API key <em>simple</em></strong>
              <span>Paste a key from the client's Kit account (Settings → Developer → API Keys). No login or approval step, never expires unless revoked, and it works for any account you hold a key for.</span>
            </span>
          </label>
          <label class="kit-connect-opt">
            <input type="radio" name="kit-connect-mode" value="oauth">
            <span class="kit-connect-opt-body">
              <strong>Log in with Kit (OAuth)</strong>
              <span>Sign in to the client's Kit account and approve access, like "Log in with Google". Tokens renew automatically, but the Kit app has to be allowed for that account.</span>
            </span>
          </label>
          <div class="kit-connect-key">
            <input type="password" class="kit-connect-input" placeholder="Paste Kit API key" autocomplete="off" spellcheck="false">
          </div>
          <p class="kit-connect-error" hidden></p>
          <div class="kit-connect-actions">
            <button type="button" class="dash-pill-btn kit-connect-cancel">Cancel</button>
            <button type="button" class="action-btn kit-connect-go">Connect</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      const $ = (sel) => overlay.querySelector(sel);
      const input = $(".kit-connect-input");
      const errorEl = $(".kit-connect-error");
      const goBtn = $(".kit-connect-go");
      const mode = () => overlay.querySelector('input[name="kit-connect-mode"]:checked').value;
      const done = (useOAuth) => {
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(useOAuth);
      };
      const onKey = (e) => { if (e.key === "Escape") done(false); };
      const sync = () => {
        $(".kit-connect-key").hidden = mode() !== "key";
        goBtn.textContent = mode() === "key" ? "Connect" : "Continue to Kit";
        errorEl.hidden = true;
      };
      document.addEventListener("keydown", onKey);
      overlay.addEventListener("change", sync);
      overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) done(false); });
      $(".kit-connect-cancel").addEventListener("click", () => done(false));
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") goBtn.click(); });
      goBtn.addEventListener("click", async () => {
        if (mode() === "oauth") return done(true);
        const apiKey = input.value.trim();
        if (!apiKey) { errorEl.textContent = "Paste the API key first."; errorEl.hidden = false; return; }
        goBtn.disabled = true;
        goBtn.textContent = "Checking…";
        try {
          const r = await fetch("/api/kit/api-key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, apiKey }) });
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || r.statusText);
          window.location.href = `/?kitConnected=${encodeURIComponent(clientId)}`;
        } catch (err) {
          errorEl.textContent = `Kit rejected that: ${err.message}`;
          errorEl.hidden = false;
          goBtn.disabled = false;
          goBtn.textContent = "Connect";
        }
      });
      sync();
      input.focus();
    });
  };

  els.saveBtn.addEventListener("click", async () => {
    if (!client) return;
    const name = els.nameInput.value.trim();
    if (!name) {
      window.alert("Client name is required.");
      return;
    }
    try {
      const data = await api(`/api/clients/${client.id}`, "PUT", {
        name,
        website: els.websiteInput.value.trim(),
        guidelinesContent: els.guidelinesInput.value,
        articleGuidelinesContent: els.articleGuidelinesInput.value,
        platform: client.platformConnection?.platform || "",
      });
      client = data.client;
      render();
      if (window.refreshActiveClientBadge) window.refreshActiveClientBadge();
    } catch (err) {
      window.alert(err.message || "Save failed");
    }
  });

  if (els.discardBtn) {
    els.discardBtn.addEventListener("click", () => render());
  }

  if (els.backBtn) {
    els.backBtn.addEventListener("click", () => {
      if (typeof switchView === "function") switchView("clients");
    });
  }

  // --- info tooltips, same .dash-info-btn / .dash-tooltip pattern used elsewhere ---
  let openTooltip = null;
  document.querySelectorAll("[data-profile-tooltip]").forEach((btn) => {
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
      tip.textContent = TOOLTIP_COPY[btn.dataset.profileTooltip] || "";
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

  window.loadActiveClientProfile = async function loadActiveClientProfile() {
    try {
      const data = await api("/api/clients");
      client = data.clients.find((c) => c.isActive) || data.clients[0] || null;
      render();
      handleGscRedirectParams();
    } catch (err) {
      console.error("[profile] failed to load", err);
    }
  };

  // GSC's OAuth callback redirects back here with ?gscConnected=<clientId> or
  // ?gscConnectError=<message> — same pattern as clients.js's Kit/Mailchimp
  // handling, but landing on the Profile page (where the GSC tile lives)
  // instead of the Clients list.
  function handleGscRedirectParams() {
    const params = new URLSearchParams(window.location.search);
    const connectedClientId = params.get("gscConnected") || params.get("ga4Connected");
    const connectError = params.get("gscConnectError") || params.get("ga4ConnectError");
    const which = params.get("ga4ConnectError") || params.get("ga4Connected") ? "Google Analytics" : "Google Search Console";
    if (!connectedClientId && !connectError) return;

    window.history.replaceState({}, "", window.location.pathname);

    if (connectError) {
      window.alert(`${which} connection failed: ${connectError}`);
      return;
    }
    if (client && client.id !== connectedClientId) return; // a different client than the one shown — nothing to refresh
    render();
  }

  if (/[?&](gscConnected|gscConnectError|ga4Connected|ga4ConnectError)=/.test(window.location.search) && typeof switchView === "function") {
    switchView("profile");
    if (window.loadActiveClientProfile) window.loadActiveClientProfile();
  }
})();
