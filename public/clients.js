// --- Clients page: list-only left panel, edit/add form only when a client is being edited or added ---
(function () {
  let loadedOnce = false;
  let clients = [];

  // formState is null when nothing is being edited/added. Otherwise:
  // { mode: "edit"|"add", clientId: string|null, name, platform, guidelinesContent, guidelinesHistory }
  let formState = null;

  const TOOLTIP_COPY = {
    name: "The client's name as it will appear throughout the app. Required.",
    website: "The client's own site. Used right now to show their favicon as an avatar in the sidebar and client list, so it's obvious at a glance which client is active. Optional — later, this is also what a future AI pass could read directly to understand the client's brand and business.",
    platform: "The email platform this client sends through. Pick one — Kit and Mailchimp both log in for real; \"Other\" is coming soon.",
    guidelines: "Free-text, no required structure. This is the raw material future AI tooling will read to build this client's voice profile and content-generation prompts, so the more real detail (voice, compliance limits, past do's/don'ts, audience notes) the better. Optional to fill in beyond a name, but the more it holds, the better the generated drafts. Each save keeps the previous version rather than overwriting it.",
  };

  // Platforms with a real, working OAuth login flow — clicking these on an
  // already-saved client leaves the SPA for the real authorize URL instead
  // of just toggling a local selection. Add a platform here once its
  // /api/<platform>/authorize + /api/<platform>/callback routes exist.
  const LIVE_OAUTH_PLATFORMS = {
    Kit: "/api/kit/authorize",
    Mailchimp: "/api/mailchimp/authorize",
  };

  const els = {
    addBtn: document.getElementById("clients-add-btn"),
    list: document.getElementById("clients-list"),
    detailCard: document.getElementById("clients-detail-card"),
    detailTitle: document.getElementById("clients-detail-title"),
    nameInput: document.getElementById("clients-name-input"),
    websiteInput: document.getElementById("clients-website-input"),
    platformButtons: document.getElementById("clients-platform-buttons"),
    platformStatus: document.getElementById("clients-platform-status"),
    guidelinesInput: document.getElementById("clients-guidelines-input"),
    guidelinesHistory: document.getElementById("clients-guidelines-history"),
    saveBtn: document.getElementById("clients-save-btn"),
    cancelBtn: document.getElementById("clients-cancel-btn"),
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

  // --- list rendering (pure list, no data leaking in) ---
  function renderList() {
    els.list.innerHTML = "";
    clients.forEach((client) => {
      const row = document.createElement("div");
      row.className = "clients-list-row";

      const name = document.createElement("span");
      name.className = "clients-list-row-name";

      const avatarWrap = document.createElement("span");
      avatarWrap.className = "clients-list-row-avatar-wrap";
      const avatarImg = document.createElement("img");
      avatarImg.className = "clients-list-row-avatar";
      avatarImg.alt = "";
      avatarImg.hidden = true;
      const avatarFallback = document.createElement("span");
      avatarFallback.className = "clients-list-row-avatar clients-list-row-avatar-fallback";
      avatarWrap.append(avatarImg, avatarFallback);
      if (window.renderClientAvatar) window.renderClientAvatar(avatarImg, avatarFallback, client);
      name.appendChild(avatarWrap);
      name.appendChild(document.createTextNode(client.name));
      if (client.isActive) {
        const badge = document.createElement("span");
        badge.className = "clients-active-badge";
        badge.textContent = "Active";
        name.appendChild(badge);
      }
      row.appendChild(name);

      const actions = document.createElement("span");
      actions.className = "clients-list-row-actions";

      if (!client.isActive) {
        const activateBtn = document.createElement("button");
        activateBtn.type = "button";
        activateBtn.className = "dash-pill-btn clients-activate-btn";
        activateBtn.textContent = "Make active";
        activateBtn.addEventListener("click", async () => {
          await api(`/api/clients/${client.id}/activate`, "POST");
          // Every screen caches the active client when it loads, so reload the app (back on this tab) instead of patching each one.
          try { sessionStorage.setItem("cat-view", "clients"); } catch {}
          window.location.reload();
        });
        actions.appendChild(activateBtn);
      }

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "clients-icon-btn";
      editBtn.setAttribute("aria-label", "Edit client");
      editBtn.innerHTML = pencilIcon();
      editBtn.addEventListener("click", () => openEditForm(client));
      actions.appendChild(editBtn);

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "clients-icon-btn";
      deleteBtn.setAttribute("aria-label", "Delete client");
      deleteBtn.innerHTML = trashIcon();
      deleteBtn.addEventListener("click", () => handleDelete(client));
      actions.appendChild(deleteBtn);

      row.appendChild(actions);
      els.list.appendChild(row);
    });
  }

  function pencilIcon() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 21 L3 17 L14 6 L18 10 L7 21 Z" stroke-width="1.8" stroke-linejoin="round"/><path d="M13 7 L17 11" stroke-width="1.8"/></svg>';
  }

  function trashIcon() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 7 H20" stroke-width="1.8" stroke-linecap="round"/><path d="M9 7 V4 H15 V7" stroke-width="1.8"/><path d="M6 7 L7 20 H17 L18 7" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  }

  async function handleDelete(client) {
    if (!window.confirm(`Delete ${client.name}? This cannot be undone.`)) return;
    await api(`/api/clients/${client.id}`, "DELETE");
    if (formState && formState.clientId === client.id) closeForm();
    await reload();
  }

  // --- detail form ---
  function openEditForm(client) {
    formState = {
      mode: "edit",
      clientId: client.id,
      name: client.name,
      website: client.website || "",
      platform: client.platformConnection?.platform || "",
      connectedAccountName: client.platformConnection?.status === "connected" ? client.platformConnection.accountName : "",
      guidelinesContent: client.guidelines[client.guidelines.length - 1]?.content || "",
      guidelinesHistory: client.guidelines,
    };
    renderForm();
  }

  function openAddForm() {
    formState = {
      mode: "add",
      clientId: null,
      name: "",
      website: "",
      platform: "",
      connectedAccountName: "",
      guidelinesContent: "",
      guidelinesHistory: [],
    };
    renderForm();
  }

  function closeForm() {
    formState = null;
    els.detailCard.hidden = true;
  }

  function renderForm() {
    if (!formState) {
      els.detailCard.hidden = true;
      return;
    }
    els.detailCard.hidden = false;
    els.detailTitle.textContent = formState.mode === "add" ? "Add client" : formState.name || "Edit client";
    els.nameInput.value = formState.name;
    els.websiteInput.value = formState.website;
    els.guidelinesInput.value = formState.guidelinesContent;

    els.platformButtons.querySelectorAll(".clients-platform-btn").forEach((btn) => {
      if (btn.disabled) return;
      btn.classList.toggle("is-selected", btn.dataset.platform === formState.platform);
    });
    els.platformStatus.textContent = describeConnectionStatus(formState);

    els.guidelinesHistory.innerHTML = "";
    if (formState.guidelinesHistory.length > 0) {
      const label = document.createElement("p");
      label.className = "dash-card-subtitle";
      label.textContent = `${formState.guidelinesHistory.length} version${formState.guidelinesHistory.length === 1 ? "" : "s"} saved`;
      els.guidelinesHistory.appendChild(label);
      [...formState.guidelinesHistory].reverse().forEach((snap) => {
        const item = document.createElement("div");
        item.className = "clients-guidelines-history-item";
        item.textContent = new Date(snap.createdAt).toLocaleString();
        els.guidelinesHistory.appendChild(item);
      });
    }
  }

  function describeConnectionStatus(state) {
    if (!state.platform) return "not connected";
    if (state.connectedAccountName) {
      return `${state.platform} — connected as ${state.connectedAccountName}`;
    }
    if (LIVE_OAUTH_PLATFORMS[state.platform] && state.mode === "edit") {
      return `${state.platform} — not connected yet, selected above`;
    }
    return `${state.platform} — connects once ${state.platform} login is wired in next`;
  }

  els.platformButtons.addEventListener("click", async (e) => {
    const btn = e.target.closest(".clients-platform-btn");
    if (!btn || btn.disabled || !formState) return;

    // Kit and Mailchimp are real: on an existing (already-saved) client,
    // clicking either leaves the SPA entirely for that platform's actual
    // OAuth login rather than just toggling a local selection. "Other", and
    // any platform clicked on a not-yet-saved Add-client form (no id to
    // attach the login to), stay as a plain selection for now.
    const authorizeUrl = LIVE_OAUTH_PLATFORMS[btn.dataset.platform];
    if (authorizeUrl && formState.mode === "edit" && formState.clientId) {
      if (btn.dataset.platform === "Kit" && !(await window.promptKitApiKey(formState.clientId))) return;
      window.location.href = `${authorizeUrl}?clientId=${encodeURIComponent(formState.clientId)}`;
      return;
    }

    formState.platform = formState.platform === btn.dataset.platform ? "" : btn.dataset.platform;
    renderForm();
  });

  els.cancelBtn.addEventListener("click", () => closeForm());

  els.saveBtn.addEventListener("click", async () => {
    if (!formState) return;
    const name = els.nameInput.value.trim();
    if (!name) {
      window.alert("Client name is required.");
      return;
    }
    const payload = {
      name,
      website: els.websiteInput.value.trim(),
      guidelinesContent: els.guidelinesInput.value,
      platform: formState.platform,
    };
    if (formState.mode === "add") {
      await api("/api/clients", "POST", payload);
    } else {
      await api(`/api/clients/${formState.clientId}`, "PUT", payload);
    }
    closeForm();
    await reload();
  });

  els.addBtn.addEventListener("click", () => openAddForm());

  // --- info tooltips, reusing the .dash-info-btn / .dash-tooltip pattern from the dashboard page ---
  let openTooltip = null;
  document.querySelectorAll("[data-clients-tooltip]").forEach((btn) => {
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
      tip.textContent = TOOLTIP_COPY[btn.dataset.clientsTooltip] || "";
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

  async function reload() {
    const data = await api("/api/clients");
    clients = data.clients;
    renderList();
    if (window.refreshActiveClientBadge) window.refreshActiveClientBadge(clients);
    if (formState && formState.mode === "edit") {
      const fresh = clients.find((c) => c.id === formState.clientId);
      if (!fresh) closeForm();
    }
  }

  async function handleOAuthRedirectParams() {
    const params = new URLSearchParams(window.location.search);
    const connectedClientId = params.get("kitConnected") || params.get("mailchimpConnected");
    const connectError = params.get("kitConnectError") || params.get("mailchimpConnectError");
    const platform = params.has("mailchimpConnected") || params.has("mailchimpConnectError") ? "Mailchimp" : "Kit";
    if (!connectedClientId && !connectError) return;

    // Clear the redirect params from the URL without leaving them clickable/refreshable.
    window.history.replaceState({}, "", window.location.pathname);

    if (connectError) {
      window.alert(`${platform} connection failed: ${connectError}`);
      return;
    }
    const client = clients.find((c) => c.id === connectedClientId);
    if (client) openEditForm(client);
  }

  window.initClientsPage = function initClientsPage() {
    if (loadedOnce) return;
    loadedOnce = true;
    closeForm();
    reload()
      .then(() => handleOAuthRedirectParams())
      .catch((err) => console.error("[clients] load failed", err));
  };

  // Kit's/Mailchimp's OAuth callbacks redirect back here with
  // ?kitConnected=<clientId> / ?mailchimpConnected=<clientId> or their
  // *ConnectError variants, so land straight on the Clients tab to show the
  // result instead of the default Compose view. switchView is a global
  // defined in dashboard.js, loaded before this script.
  if (
    /[?&](kitConnected|kitConnectError|mailchimpConnected|mailchimpConnectError)=/.test(window.location.search) &&
    typeof switchView === "function"
  ) {
    switchView("clients");
  }
})();
