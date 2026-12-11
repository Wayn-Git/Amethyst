// Amethyst Browser Extension — Toolbar Popup

document.addEventListener("DOMContentLoaded", async () => {
  const Shared = globalThis.AmethystExtShared || {};

  const connStatusEl = document.getElementById("connection-status");
  const statusTextEl = document.getElementById("status-text");
  const faviconBoxEl = document.getElementById("page-favicon-box");
  const pageTitleEl = document.getElementById("page-title");
  const pageUrlEl = document.getElementById("page-url");
  const selectionSectionEl = document.getElementById("selection-section");
  const selectionExcerptEl = document.getElementById("selection-excerpt");
  const kindRowEl = document.getElementById("kind-pills");
  const collectionChipsEl = document.getElementById("collection-chips");
  const collectionErrorEl = document.getElementById("collection-error");
  const tagChipsEl = document.getElementById("tag-chips");
  const noteInputEl = document.getElementById("capture-note");
  const saveBtnEl = document.getElementById("save-btn");
  const saveBtnTextEl = document.getElementById("save-btn-text");
  const askAgentBtnEl = document.getElementById("ask-agent-btn");
  const feedbackEl = document.getElementById("feedback-msg");
  const openLibBtnEl = document.getElementById("open-library-link");
  const queueBadgeEl = document.getElementById("queue-badge");
  const queueBadgeTextEl = document.getElementById("queue-badge-text");
  const openOptionsBtnEl = document.getElementById("open-options-link");

  const GLOBE_SVG =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"></path></svg>';

  const state = {
    tab: null,
    selectionText: "",
    siteName: "",
    favicon: "",
    selectedKind: "",
    collections: [],
    selectedCollectionId: null,
    availableTags: [],
    selectedTags: new Set(),
    showNewColInput: false,
    showNewTagInput: false,
    pendingTagInputEl: null,
  };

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

  function queryActiveTab() {
    return new Promise((resolve) => {
      if (
        typeof chrome === "undefined" ||
        !chrome.tabs ||
        typeof chrome.tabs.query !== "function"
      ) {
        resolve(null);
        return;
      }
      let settled = false;
      const finish = (tabs) => {
        if (settled) return;
        settled = true;
        resolve(Array.isArray(tabs) && tabs.length > 0 ? tabs[0] : null);
      };
      try {
        const maybePromise = chrome.tabs.query({ active: true, currentWindow: true }, (tabs) =>
          finish(tabs)
        );
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish, () => finish(null));
        }
      } catch {
        finish(null);
      }
    });
  }

  function queryTabSelection(tabId) {
    if (
      tabId === undefined ||
      tabId === null ||
      typeof chrome === "undefined" ||
      !chrome.tabs ||
      typeof chrome.tabs.sendMessage !== "function"
    ) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        resolve(res && typeof res === "object" ? res : null);
      };
      try {
        const maybePromise = chrome.tabs.sendMessage(tabId, { action: "get-selection" }, (res) => {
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

  function sanitizeHttpUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
    } catch {
      return "";
    }
    return "";
  }

  function formatHost(rawUrl) {
    if (!rawUrl) return "";
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname) {
        return parsed.hostname.replace(/^www\./, "");
      }
      return rawUrl;
    } catch {
      return String(rawUrl);
    }
  }

  function renderFavicon(rawUrl) {
    faviconBoxEl.textContent = "";
    const safeUrl = sanitizeHttpUrl(rawUrl);
    if (!safeUrl) {
      faviconBoxEl.innerHTML = GLOBE_SVG;
      return;
    }
    const img = document.createElement("img");
    img.className = "favicon-img";
    img.src = safeUrl;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => {
      faviconBoxEl.textContent = "";
      faviconBoxEl.innerHTML = GLOBE_SVG;
    });
    faviconBoxEl.appendChild(img);
  }

  function renderFromCard() {
    const tab = state.tab;
    const title = (tab && tab.title) || (tab && tab.url) || "No active tab";
    const url = (tab && tab.url) || "";
    pageTitleEl.textContent = title;
    pageUrlEl.textContent = formatHost(url) || state.siteName || "--";
    renderFavicon(state.favicon || (tab && tab.favIconUrl) || "");
  }

  function renderSelection() {
    const text = String(state.selectionText || "").trim();
    if (!text) {
      selectionSectionEl.hidden = true;
      selectionExcerptEl.textContent = "";
      return;
    }
    selectionExcerptEl.textContent = `“${text}”`;
    selectionSectionEl.hidden = false;
  }

  function setConnectionStatus(connected, serverUrl) {
    if (connected) {
      connStatusEl.className = "status-pill status-online";
      let label = "Connected";
      try {
        const port = serverUrl ? new URL(serverUrl).port : "";
        if (port) label = `Connected (:${port})`;
      } catch {
        // keep default Connected label
      }
      statusTextEl.textContent = label;
    } else {
      connStatusEl.className = "status-pill status-offline";
      statusTextEl.textContent = "Offline";
    }
  }

  function updateQueueBadge(queue) {
    const count = Array.isArray(queue) ? queue.length : 0;
    queueBadgeTextEl.textContent = `${count} queued`;
    queueBadgeEl.classList.toggle("has-items", count > 0);
  }

  function showFeedback(type, message) {
    feedbackEl.textContent = message;
    feedbackEl.className = `feedback-banner feedback-${type}`;
    feedbackEl.hidden = false;
  }

  function hideFeedback() {
    feedbackEl.hidden = true;
    feedbackEl.textContent = "";
  }

  function renderKindPills() {
    const pills = kindRowEl.querySelectorAll('[data-role="kind-pill"]');
    for (const pill of pills) {
      const isSelected = (pill.dataset.kind || "") === state.selectedKind;
      pill.classList.toggle("selected", isSelected);
      pill.setAttribute("aria-checked", isSelected ? "true" : "false");
      pill.tabIndex = isSelected ? 0 : -1;
    }
  }

  function renderCollections() {
    collectionChipsEl.textContent = "";
    for (const col of state.collections) {
      const chip = document.createElement("button");
      chip.type = "button";
      const isSelected =
        state.selectedCollectionId !== null &&
        String(state.selectedCollectionId) === String(col.id);
      chip.className = isSelected ? "chip selected" : "chip";
      chip.dataset.collectionId = String(col.id);
      chip.setAttribute("aria-pressed", isSelected ? "true" : "false");
      chip.textContent = col.title;
      chip.addEventListener("click", () => {
        userChangedCollection = true;
        state.selectedCollectionId = isSelected ? null : col.id;
        renderCollections();
      });
      collectionChipsEl.appendChild(chip);
    }

    if (state.showNewColInput) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "inline-input";
      input.dataset.role = "new-collection-input";
      input.placeholder = "Collection name";
      input.setAttribute("aria-label", "New collection name");

      const commit = async () => {
        const title = input.value.trim();
        if (!title) {
          state.showNewColInput = false;
          collectionErrorEl.hidden = true;
          renderCollections();
          return;
        }
        collectionErrorEl.hidden = true;
        input.disabled = true;
        const res = await sendRuntimeMessage({ action: "create-collection", title });
        input.disabled = false;
        if (res && res.success && res.collection) {
          const exists = state.collections.some(
            (c) => String(c.id) === String(res.collection.id)
          );
          if (!exists) {
            state.collections.push(res.collection);
          }
          userChangedCollection = true;
          state.selectedCollectionId = res.collection.id;
          state.showNewColInput = false;
          renderCollections();
        } else {
          collectionErrorEl.textContent = (res && res.error) || "Could not create collection";
          collectionErrorEl.hidden = false;
          input.focus();
        }
      };

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          state.showNewColInput = false;
          collectionErrorEl.hidden = true;
          renderCollections();
        }
      });

      collectionChipsEl.appendChild(input);
      setTimeout(() => input.focus(), 0);
    } else {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "chip";
      addBtn.dataset.action = "add-collection-toggle";
      addBtn.textContent = "+ New";
      addBtn.addEventListener("click", () => {
        state.showNewColInput = true;
        collectionErrorEl.hidden = true;
        renderCollections();
      });
      collectionChipsEl.appendChild(addBtn);
    }
  }

  function parseTags(rawValue) {
    if (typeof Shared.parseTagInput === "function") {
      return Shared.parseTagInput(rawValue);
    }
    return String(rawValue || "")
      .split(/[\s,]+/)
      .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
      .filter(Boolean);
  }

  function addTagsFromInput(rawValue) {
    const parsed = parseTags(rawValue);
    for (const tag of parsed) {
      if (!state.availableTags.includes(tag)) {
        state.availableTags.push(tag);
      }
      state.selectedTags.add(tag);
    }
  }

  function renderTags() {
    tagChipsEl.textContent = "";
    state.pendingTagInputEl = null;

    for (const tagName of state.availableTags) {
      const chip = document.createElement("button");
      chip.type = "button";
      const isSelected = state.selectedTags.has(tagName);
      chip.className = isSelected ? "chip chip-tag-selected" : "chip";
      chip.dataset.tag = tagName;
      chip.setAttribute("aria-pressed", isSelected ? "true" : "false");

      const hashSpan = document.createElement("span");
      hashSpan.className = "chip-hash";
      hashSpan.textContent = "#";
      chip.appendChild(hashSpan);
      chip.appendChild(document.createTextNode(tagName));

      chip.addEventListener("click", () => {
        if (state.selectedTags.has(tagName)) {
          state.selectedTags.delete(tagName);
        } else {
          state.selectedTags.add(tagName);
        }
        renderTags();
      });
      tagChipsEl.appendChild(chip);
    }

    if (state.showNewTagInput) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "inline-input";
      input.dataset.role = "new-tag-input";
      input.placeholder = "#tag";
      input.setAttribute("aria-label", "Add tag");
      state.pendingTagInputEl = input;

      const commit = () => {
        if (input.value.trim()) {
          addTagsFromInput(input.value);
        }
        state.showNewTagInput = false;
        renderTags();
      };

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === ",") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          state.showNewTagInput = false;
          renderTags();
        }
      });

      tagChipsEl.appendChild(input);
      setTimeout(() => input.focus(), 0);
    } else {
      const addTagBtn = document.createElement("button");
      addTagBtn.type = "button";
      addTagBtn.className = "chip chip-action-blue";
      addTagBtn.dataset.action = "add-tag-toggle";
      addTagBtn.textContent = "+ Tag";
      addTagBtn.addEventListener("click", () => {
        state.showNewTagInput = true;
        renderTags();
      });
      tagChipsEl.appendChild(addTagBtn);
    }
  }

  function normalizeCollectionId(colId) {
    if (colId === undefined || colId === null || colId === "") return null;
    const num = Number(colId);
    return Number.isFinite(num) ? num : colId;
  }

  function buildPopupCapturePayload() {
    const pageUrl = (state.tab && state.tab.url) || "";
    const pageTitle = (state.tab && state.tab.title) || pageUrl;
    const noteText = noteInputEl.value.trim();
    const tags = Array.from(state.selectedTags);
    const chosenCol =
      state.selectedCollectionId !== null
        ? state.collections.find((c) => String(c.id) === String(state.selectedCollectionId)) || null
        : null;
    const collectionId = chosenCol ? normalizeCollectionId(chosenCol.id) : null;
    const collectionTitle = chosenCol ? chosenCol.title : "";

    if (state.selectionText) {
      const mode = state.selectedKind && state.selectedKind !== "note" ? state.selectedKind : "note";
      const payload =
        typeof Shared.buildCapturePayload === "function"
          ? Shared.buildCapturePayload({
              mode: "note",
              selectionText: state.selectionText,
              pageUrl,
              pageTitle,
              siteName: state.siteName,
              tags,
              collectionId,
              collectionTitle,
              quickNote: noteText,
            })
          : {
              kind: "note",
              title: pageTitle || "Note",
              text: state.selectionText,
              tags,
            };

      if (mode !== "note") {
        payload.kind = mode;
        payload.url = pageUrl;
      }
      if (collectionId !== null && payload.collection_id === undefined) {
        payload.collection_id = collectionId;
      }
      if (collectionTitle && !payload.collection) {
        payload.collection = collectionTitle;
      }
      if (noteText && !payload.notes) {
        payload.notes = noteText;
      }
      return { payload, collectionTitle, pageUrl };
    }

    const payload = {
      url: pageUrl,
      title: pageTitle || pageUrl,
    };
    if (state.selectedKind) {
      payload.kind = state.selectedKind;
    }
    if (noteText) {
      payload.notes = noteText;
    }
    if (tags.length > 0) {
      payload.tags = tags;
    }
    if (collectionId !== null) {
      payload.collection_id = collectionId;
      if (collectionTitle) {
        payload.collection = collectionTitle;
      }
    }
    return { payload, collectionTitle, pageUrl };
  }

  async function refreshConnection() {
    connStatusEl.className = "status-pill status-checking";
    statusTextEl.textContent = "Checking…";
    const res = await sendRuntimeMessage({ action: "check-connection" });
    setConnectionStatus(Boolean(res && res.connected), res && res.serverUrl);
  }

  let userChangedCollection = false;

  function normalizeCollectionsList(rawCollections) {
    return Array.isArray(rawCollections)
      ? rawCollections.filter((c) => c && c.id !== undefined && c.title)
      : [];
  }

  function normalizeTagNames(rawTags) {
    const out = [];
    if (!Array.isArray(rawTags)) return out;
    for (const item of rawTags) {
      const name = typeof item === "string" ? item : item && item.name;
      const normalized = String(name || "").trim().replace(/^#+/, "").toLowerCase();
      if (normalized && !out.includes(normalized)) {
        out.push(normalized);
      }
    }
    return out;
  }

  function mergeAvailableTags(incomingTags) {
    for (const tag of normalizeTagNames(incomingTags)) {
      if (!state.availableTags.includes(tag)) {
        state.availableTags.push(tag);
      }
    }
  }

  // Bind kind pills (click + ArrowLeft/ArrowRight radiogroup navigation)
  kindRowEl.addEventListener("click", (e) => {
    const pill = e.target.closest('[data-role="kind-pill"]');
    if (!pill) return;
    state.selectedKind = pill.dataset.kind || "";
    renderKindPills();
  });

  kindRowEl.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    const pills = Array.from(kindRowEl.querySelectorAll('[data-role="kind-pill"]'));
    if (pills.length === 0) return;
    e.preventDefault();
    const currentIdx = Math.max(
      0,
      pills.findIndex((p) => (p.dataset.kind || "") === state.selectedKind)
    );
    let nextIdx = currentIdx;
    if (e.key === "ArrowRight") {
      nextIdx = (currentIdx + 1) % pills.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (currentIdx - 1 + pills.length) % pills.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = pills.length - 1;
    }
    const nextPill = pills[nextIdx];
    state.selectedKind = nextPill.dataset.kind || "";
    renderKindPills();
    nextPill.focus();
  });

  // Bind connection pill re-check
  connStatusEl.addEventListener("click", () => {
    refreshConnection();
  });

  // Bind Save to Library
  saveBtnEl.addEventListener("click", async () => {
    if (!state.tab || !state.tab.url) {
      showFeedback("err", "No active web page to save.");
      return;
    }

    if (state.pendingTagInputEl && state.pendingTagInputEl.value.trim()) {
      addTagsFromInput(state.pendingTagInputEl.value);
      state.showNewTagInput = false;
      renderTags();
    }

    saveBtnEl.disabled = true;
    saveBtnTextEl.textContent = "Saving…";
    hideFeedback();

    const { payload, collectionTitle, pageUrl } = buildPopupCapturePayload();
    const res = await sendRuntimeMessage({
      action: "capture",
      payload,
      notifyTab: false,
      selectionText: state.selectionText,
      collectionTitle,
      pageUrl,
    });

    saveBtnEl.disabled = false;
    saveBtnTextEl.textContent = "Save to Library";

    if (res && res.success) {
      showFeedback("ok", "Saved to Amethyst Library.");
    } else if (res && res.queued) {
      showFeedback("warn", "App offline — item queued to save later.");
      const qData = await storageGet(["offlineQueue"]);
      updateQueueBadge(qData.offlineQueue);
    } else {
      showFeedback("err", `Could not save: ${(res && res.error) || "Unknown error"}`);
    }
  });

  // Bind Ask Agent
  askAgentBtnEl.addEventListener("click", async () => {
    const pageTitle = (state.tab && state.tab.title) || "";
    const pageUrl = (state.tab && state.tab.url) || "";
    const prompt =
      typeof Shared.buildAskAgentPrompt === "function"
        ? Shared.buildAskAgentPrompt({
            selectionText: state.selectionText,
            pageTitle,
            pageUrl,
          })
        : state.selectionText || pageTitle || pageUrl;

    await sendRuntimeMessage({
      action: "open-ask-agent",
      prompt,
      selectionText: state.selectionText,
      pageTitle,
      pageUrl,
    });
  });

  // Footer: Open Library
  openLibBtnEl.addEventListener("click", async () => {
    await sendRuntimeMessage({ action: "open-in-amethyst" });
  });

  // Footer: Queue Badge -> Options #queue
  queueBadgeEl.addEventListener("click", async () => {
    if (
      typeof chrome !== "undefined" &&
      chrome.tabs &&
      typeof chrome.tabs.create === "function" &&
      chrome.runtime &&
      typeof chrome.runtime.getURL === "function"
    ) {
      chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html#queue") });
      return;
    }
    await sendRuntimeMessage({ action: "open-options" });
  });

  // Footer: Settings
  openOptionsBtnEl.addEventListener("click", async () => {
    if (
      typeof chrome !== "undefined" &&
      chrome.runtime &&
      typeof chrome.runtime.openOptionsPage === "function"
    ) {
      chrome.runtime.openOptionsPage();
      return;
    }
    await sendRuntimeMessage({ action: "open-options" });
  });

  // Live queue badge updates
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.offlineQueue) {
        updateQueueBadge(changes.offlineQueue.newValue);
      }
    });
  }

  // Initialize popup data: render cached state and active tab immediately,
  // then hydrate live metadata bundle in the background without blocking paint.
  const bundlePromise = sendRuntimeMessage({ action: "get-metadata-bundle" });

  const [tab, stored] = await Promise.all([
    queryActiveTab(),
    storageGet(["defaultCollectionId", "offlineQueue", "cachedCollections", "cachedTags"]),
  ]);

  state.tab = tab;
  updateQueueBadge(stored.offlineQueue);
  renderFromCard();

  state.collections = normalizeCollectionsList(stored.cachedCollections);
  if (
    stored.defaultCollectionId !== undefined &&
    stored.defaultCollectionId !== null &&
    state.collections.some((c) => String(c.id) === String(stored.defaultCollectionId))
  ) {
    state.selectedCollectionId = stored.defaultCollectionId;
  }

  state.availableTags = [];
  mergeAvailableTags(stored.cachedTags);

  renderKindPills();
  renderCollections();
  renderTags();

  if (tab && tab.id !== undefined && tab.id !== null) {
    const selData = await queryTabSelection(tab.id);
    if (selData) {
      state.selectionText = String(selData.text || "").trim();
      state.siteName = String(selData.siteName || "");
      state.favicon = String(selData.favicon || "");
      if (selData.title && (!state.tab.title || state.tab.title === state.tab.url)) {
        state.tab.title = selData.title;
      }
      renderFromCard();
    }
  }
  renderSelection();

  bundlePromise.then(async (bundle) => {
    if (bundle) {
      setConnectionStatus(Boolean(bundle.connected), bundle.serverUrl);
    } else {
      await refreshConnection();
      return;
    }

    if (Array.isArray(bundle.collections)) {
      const merged = normalizeCollectionsList(bundle.collections);
      for (const existing of state.collections) {
        if (!merged.some((c) => String(c.id) === String(existing.id))) {
          merged.push(existing);
        }
      }
      state.collections = merged;
      if (
        !userChangedCollection &&
        state.selectedCollectionId === null &&
        stored.defaultCollectionId !== undefined &&
        stored.defaultCollectionId !== null &&
        state.collections.some((c) => String(c.id) === String(stored.defaultCollectionId))
      ) {
        state.selectedCollectionId = stored.defaultCollectionId;
      }
      if (!state.showNewColInput) {
        renderCollections();
      }
    }

    if (Array.isArray(bundle.tags)) {
      mergeAvailableTags(bundle.tags);
      if (!state.showNewTagInput) {
        renderTags();
      }
    }
  });
});
