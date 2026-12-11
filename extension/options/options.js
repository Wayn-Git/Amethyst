// Amethyst Browser Extension — Options Page

document.addEventListener("DOMContentLoaded", async () => {
  const serverUrlInput = document.getElementById("server-url");
  const appUrlInput = document.getElementById("app-url");
  const deviceTokenInput = document.getElementById("device-token");
  const testBtn = document.getElementById("test-btn");
  const testResultEl = document.getElementById("test-result");

  const floatingBtnToggle = document.getElementById("floating-btn-toggle");
  const inlineHighlightsToggle = document.getElementById("inline-highlights-toggle");
  const defaultCollectionSelect = document.getElementById("default-collection-select");

  const blockedDomainsListEl = document.getElementById("blocked-domains-list");
  const addBlockedDomainInput = document.getElementById("add-blocked-domain");
  const addBlockedBtn = document.getElementById("add-blocked-btn");

  const queueCountEl = document.getElementById("queue-count");
  const syncNowBtn = document.getElementById("sync-now-btn");
  const syncResultEl = document.getElementById("sync-result");
  const queueListEl = document.getElementById("queue-list");

  const saveBtn = document.getElementById("save-settings-btn");
  const saveStatusEl = document.getElementById("save-status");

  let blockedDomains = [];
  let offlineQueue = [];
  let collections = [];
  let saveTimer = null;
  let serverUrlDirty = false;
  let defaultCollectionDirty = false;

  function storageGet(keys) {
    return new Promise((resolve) => {
      if (
        typeof chrome === "undefined" ||
        !chrome.storage ||
        !chrome.storage.local ||
        typeof chrome.storage.local.get !== "function"
      ) {
        resolve({});
        return;
      }
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        resolve(res && typeof res === "object" ? res : {});
      };
      try {
        const maybePromise = chrome.storage.local.get(keys, (res) => finish(res));
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish, () => finish({}));
        }
      } catch {
        finish({});
      }
    });
  }

  function storageSet(items) {
    return new Promise((resolve) => {
      if (
        typeof chrome === "undefined" ||
        !chrome.storage ||
        !chrome.storage.local ||
        typeof chrome.storage.local.set !== "function"
      ) {
        resolve();
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        const maybePromise = chrome.storage.local.set(items, () => finish());
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish, finish);
        }
      } catch {
        finish();
      }
    });
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      if (
        typeof chrome === "undefined" ||
        !chrome.runtime ||
        typeof chrome.runtime.sendMessage !== "function"
      ) {
        resolve(null);
        return;
      }
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        resolve(res === undefined ? null : res);
      };
      try {
        const maybePromise = chrome.runtime.sendMessage(message, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            finish(null);
            return;
          }
          finish(res);
        });
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish, () => finish(null));
        }
      } catch {
        finish(null);
      }
    });
  }

  function normalizeBaseUrl(rawUrl) {
    return String(rawUrl || "").trim().replace(/\/+$/, "");
  }

  function normalizeDomainList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      let host = String(raw || "").trim().toLowerCase();
      if (!host) continue;
      if (host.includes("://")) {
        try {
          host = new URL(host).hostname.toLowerCase();
        } catch {
          // keep stripped string
        }
      }
      host = host.split("/")[0];
      if (host.startsWith("[")) {
        const bracketEnd = host.indexOf("]");
        if (bracketEnd > 0) {
          host = host.slice(1, bracketEnd);
        }
      } else {
        host = host.replace(/:\d+$/, "");
      }
      if (!host || seen.has(host)) continue;
      seen.add(host);
      out.push(host);
    }
    return out;
  }

  function parseCollectionId(rawValue) {
    if (rawValue === undefined || rawValue === null || rawValue === "") return null;
    const num = Number(rawValue);
    return Number.isFinite(num) ? num : rawValue;
  }

  function showStatus(el, type, message) {
    el.textContent = message;
    el.className = type ? `status-text status-${type}` : "status-text";
    el.hidden = false;
  }

  function showSavedBanner(message = "Settings saved") {
    saveStatusEl.textContent = message;
    saveStatusEl.hidden = false;
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
    }
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveStatusEl.hidden = true;
    }, 2200);
  }

  function renderDefaultCollectionOptions(selectedId) {
    const currentValue =
      selectedId !== undefined && selectedId !== null ? String(selectedId) : "";
    defaultCollectionSelect.textContent = "";

    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "None (ask each time)";
    defaultCollectionSelect.appendChild(noneOpt);

    for (const col of collections) {
      const opt = document.createElement("option");
      opt.value = String(col.id);
      opt.textContent = col.title;
      defaultCollectionSelect.appendChild(opt);
    }

    if (
      currentValue &&
      collections.some((c) => String(c.id) === currentValue)
    ) {
      defaultCollectionSelect.value = currentValue;
    } else {
      defaultCollectionSelect.value = "";
    }
  }

  function renderBlockedDomains() {
    blockedDomainsListEl.textContent = "";
    if (blockedDomains.length === 0) {
      const empty = document.createElement("span");
      empty.className = "empty-hint";
      empty.textContent = "No blocked sites.";
      blockedDomainsListEl.appendChild(empty);
      return;
    }

    for (const domain of blockedDomains) {
      const chip = document.createElement("span");
      chip.className = "domain-chip";
      chip.dataset.blockedDomain = domain;

      const label = document.createElement("span");
      label.textContent = domain;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "domain-remove-btn";
      removeBtn.dataset.removeDomain = domain;
      removeBtn.setAttribute("aria-label", `Remove ${domain}`);
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", async () => {
        blockedDomains = blockedDomains.filter((d) => d !== domain);
        await storageSet({ blockedDomains });
        renderBlockedDomains();
        showSavedBanner("Blocked sites updated");
      });

      chip.appendChild(label);
      chip.appendChild(removeBtn);
      blockedDomainsListEl.appendChild(chip);
    }
  }

  function formatTimestamp(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return "";
    try {
      return new Date(Number(ts)).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "";
    }
  }

  function renderQueue() {
    const list = Array.isArray(offlineQueue) ? offlineQueue : [];
    queueCountEl.textContent = String(list.length);
    queueListEl.textContent = "";

    if (list.length === 0) {
      const empty = document.createElement("li");
      empty.className = "queue-empty";
      empty.textContent = "No queued items.";
      queueListEl.appendChild(empty);
      return;
    }

    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const queuedKey = entry.queuedKey || "";

      const li = document.createElement("li");
      li.className = "queue-item";
      if (queuedKey) {
        li.dataset.queuedKey = queuedKey;
      }

      const meta = document.createElement("div");
      meta.className = "queue-item-meta";

      const titleEl = document.createElement("div");
      titleEl.className = "queue-item-title";
      titleEl.textContent =
        entry.title ||
        (entry.payload && (entry.payload.title || entry.payload.url)) ||
        entry.pageUrl ||
        "Untitled capture";

      const subEl = document.createElement("div");
      subEl.className = "queue-item-sub";

      const urlText =
        entry.pageUrl ||
        (entry.payload &&
          (entry.payload.url ||
            (entry.payload.extra_data && entry.payload.extra_data.source_url))) ||
        "";
      if (urlText) {
        const urlSpan = document.createElement("span");
        urlSpan.className = "queue-item-url mono";
        urlSpan.textContent = urlText;
        subEl.appendChild(urlSpan);
      }

      const colTitle =
        entry.collectionTitle ||
        (entry.payload && entry.payload.collection) ||
        "";
      if (colTitle) {
        const colSpan = document.createElement("span");
        colSpan.className = "queue-item-col";
        colSpan.textContent = colTitle;
        subEl.appendChild(colSpan);
      }

      const timeLabel = formatTimestamp(entry.queuedAt);
      if (timeLabel) {
        const timeSpan = document.createElement("span");
        timeSpan.textContent = timeLabel;
        subEl.appendChild(timeSpan);
      }

      meta.appendChild(titleEl);
      meta.appendChild(subEl);

      const actions = document.createElement("div");
      actions.className = "queue-item-actions";

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn t queue-btn";
      retryBtn.dataset.action = "retry-queue-item";
      retryBtn.dataset.queuedKey = queuedKey;
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", async () => {
        if (!queuedKey) return;
        retryBtn.disabled = true;
        retryBtn.textContent = "Retrying…";
        syncResultEl.hidden = true;
        const res = await sendRuntimeMessage({
          action: "retry-queue-item",
          queuedKey,
        });
        if (res && res.success) {
          offlineQueue = offlineQueue.filter((item) => item && item.queuedKey !== queuedKey);
          renderQueue();
          showStatus(syncResultEl, "ok", "Queued item synced.");
        } else {
          retryBtn.disabled = false;
          retryBtn.textContent = "Retry";
          showStatus(
            syncResultEl,
            "err",
            (res && res.error) || "Failed to sync queued item."
          );
        }
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn d queue-btn";
      removeBtn.dataset.action = "remove-queue-item";
      removeBtn.dataset.queuedKey = queuedKey;
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", async () => {
        if (!queuedKey) return;
        removeBtn.disabled = true;
        const res = await sendRuntimeMessage({
          action: "remove-queue-item",
          queuedKey,
        });
        if (res && res.success) {
          offlineQueue = offlineQueue.filter((item) => item && item.queuedKey !== queuedKey);
          renderQueue();
          showStatus(syncResultEl, "ok", "Queued item removed.");
        } else {
          removeBtn.disabled = false;
          showStatus(
            syncResultEl,
            "err",
            (res && res.error) || "Failed to remove queued item."
          );
        }
      });

      actions.appendChild(retryBtn);
      actions.appendChild(removeBtn);

      li.appendChild(meta);
      li.appendChild(actions);
      queueListEl.appendChild(li);
    }
  }

  async function saveAllSettings(bannerText = "Settings saved") {
    const serverUrl = normalizeBaseUrl(serverUrlInput.value);
    const appUrl = normalizeBaseUrl(appUrlInput.value);
    const deviceToken = deviceTokenInput.value.trim();
    const enableFloatingButton = floatingBtnToggle.checked;
    const enableInlineHighlights = inlineHighlightsToggle.checked;
    const defaultCollectionId = parseCollectionId(defaultCollectionSelect.value);

    await storageSet({
      serverUrl,
      appUrl,
      deviceToken,
      enableFloatingButton,
      enableInlineHighlights,
      defaultCollectionId,
      blockedDomains,
    });

    if (bannerText) {
      showSavedBanner(bannerText);
    }
  }

  // Test Connection
  testBtn.addEventListener("click", async () => {
    testBtn.disabled = true;
    showStatus(testResultEl, "", "Pinging…");

    await storageSet({
      serverUrl: normalizeBaseUrl(serverUrlInput.value),
      appUrl: normalizeBaseUrl(appUrlInput.value),
      deviceToken: deviceTokenInput.value.trim(),
    });

    const res = await sendRuntimeMessage({ action: "check-connection" });
    testBtn.disabled = false;

    if (res && res.connected) {
      if (res.serverUrl) {
        serverUrlInput.value = res.serverUrl;
      }
      showStatus(testResultEl, "ok", `Connected (${res.serverUrl || "ready"})`);
    } else {
      showStatus(testResultEl, "err", "Could not reach Amethyst. Is the app running?");
    }
  });

  // Add blocked domain
  async function handleAddBlockedDomain() {
    const next = normalizeDomainList([...blockedDomains, addBlockedDomainInput.value]);
    if (next.length !== blockedDomains.length) {
      blockedDomains = next;
      await storageSet({ blockedDomains });
      renderBlockedDomains();
      showSavedBanner("Blocked sites updated");
    }
    addBlockedDomainInput.value = "";
  }

  addBlockedBtn.addEventListener("click", handleAddBlockedDomain);
  addBlockedDomainInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddBlockedDomain();
    }
  });

  serverUrlInput.addEventListener("input", () => {
    serverUrlDirty = true;
  });

  // Auto-save preference toggles & default collection
  floatingBtnToggle.addEventListener("change", () => saveAllSettings("Preferences updated"));
  inlineHighlightsToggle.addEventListener("change", () => saveAllSettings("Preferences updated"));
  defaultCollectionSelect.addEventListener("change", () => {
    defaultCollectionDirty = true;
    saveAllSettings("Preferences updated");
  });

  // Sync Now
  syncNowBtn.addEventListener("click", async () => {
    syncNowBtn.disabled = true;
    showStatus(syncResultEl, "", "Syncing queued items…");

    const res = await sendRuntimeMessage({ action: "flush-queue" });
    syncNowBtn.disabled = false;

    const latest = await storageGet(["offlineQueue"]);
    offlineQueue = Array.isArray(latest.offlineQueue) ? latest.offlineQueue : [];
    renderQueue();

    if (res && res.flushed !== undefined) {
      const remaining = res.remaining !== undefined ? res.remaining : offlineQueue.length;
      showStatus(
        syncResultEl,
        remaining === 0 ? "ok" : "warn",
        `Synced ${res.flushed} item${res.flushed === 1 ? "" : "s"}. ${remaining} remaining.`
      );
    } else {
      showStatus(syncResultEl, "err", "Failed to sync. Ensure Amethyst is running.");
    }
  });

  // Explicit Save Settings
  saveBtn.addEventListener("click", () => saveAllSettings("Settings saved"));

  // Live storage updates
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.offlineQueue) {
        offlineQueue = Array.isArray(changes.offlineQueue.newValue)
          ? changes.offlineQueue.newValue
          : [];
        renderQueue();
      }
      if (changes.blockedDomains) {
        blockedDomains = normalizeDomainList(changes.blockedDomains.newValue);
        renderBlockedDomains();
      }
      if (changes.cachedCollections && Array.isArray(changes.cachedCollections.newValue)) {
        collections = changes.cachedCollections.newValue.filter((c) => c && c.id !== undefined && c.title);
        renderDefaultCollectionOptions(defaultCollectionSelect.value);
      }
    });
  }

  // Initial load: render local storage state immediately, then hydrate live bundle
  const bundlePromise = sendRuntimeMessage({ action: "get-metadata-bundle" });

  const data = await storageGet([
    "serverUrl",
    "appUrl",
    "deviceToken",
    "enableFloatingButton",
    "enableInlineHighlights",
    "defaultCollectionId",
    "blockedDomains",
    "offlineQueue",
    "cachedCollections",
  ]);

  serverUrlInput.value = data.serverUrl || "http://127.0.0.1:8000";
  appUrlInput.value = data.appUrl || "";
  deviceTokenInput.value = data.deviceToken || "";
  floatingBtnToggle.checked = data.enableFloatingButton !== false;
  inlineHighlightsToggle.checked = data.enableInlineHighlights !== false;

  collections = Array.isArray(data.cachedCollections)
    ? data.cachedCollections.filter((c) => c && c.id !== undefined && c.title)
    : [];
  renderDefaultCollectionOptions(data.defaultCollectionId);

  blockedDomains = normalizeDomainList(data.blockedDomains);
  renderBlockedDomains();

  offlineQueue = Array.isArray(data.offlineQueue) ? data.offlineQueue : [];
  renderQueue();

  bundlePromise.then((bundle) => {
    if (!bundle) return;
    if (!data.serverUrl && !serverUrlDirty && bundle.serverUrl) {
      serverUrlInput.value = bundle.serverUrl;
    }
    if (Array.isArray(bundle.collections)) {
      collections = bundle.collections.filter((c) => c && c.id !== undefined && c.title);
      const selectedCol = defaultCollectionDirty
        ? defaultCollectionSelect.value
        : defaultCollectionSelect.value || data.defaultCollectionId;
      renderDefaultCollectionOptions(selectedCol);
    }
  });
});
