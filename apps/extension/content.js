// Amethyst Browser Extension - Content Coordinator

(() => {
  "use strict";

  const Shared = globalThis.AmethystExtShared || {};
  const Highlights = globalThis.AmethystHighlights || {};
  const Overlays = globalThis.AmethystOverlays || {};

  const prefs = {
    enableFloatingButton: true,
    enableInlineHighlights: true,
    blockedDomains: [],
    defaultCollectionId: null,
    savedHighlightsByUrl: {},
    cachedCollections: [],
    cachedTags: [],
  };

  let activeRange = null;
  let selectionTimer = null;
  let lastLocalToast = null;

  function escapeSelectorValue(value) {
    const str = String(value);
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(str);
    }
    return str.replace(/["\\]/g, "\\$&");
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
        resolve(res || {});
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

  function currentUrlKey(rawUrl) {
    const target = rawUrl || window.location.href;
    return typeof Shared.normalizeUrlKey === "function"
      ? Shared.normalizeUrlKey(target)
      : String(target).split("#")[0];
  }

  function normalizeBlockedList(list) {
    if (!Array.isArray(list)) return [];
    return list
      .map((d) => String(d || "").trim().toLowerCase())
      .filter(Boolean);
  }

  function isDomainBlocked() {
    const host = (window.location.hostname || "").toLowerCase();
    if (!host) return false;
    return prefs.blockedDomains.includes(host);
  }

  function isEditableNode(node) {
    if (!node) return false;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return false;
    if (el.id === "amethyst-ext-root" || (el.closest && el.closest("#amethyst-ext-root"))) {
      return true;
    }
    if (el.isContentEditable) return true;
    if (!el.closest) {
      return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
    }
    if (el.closest("input, textarea, select")) return true;
    const ceHost = el.closest("[contenteditable]");
    return Boolean(ceHost && ceHost.getAttribute("contenteditable") !== "false");
  }

  function extractPageMetadata() {
    const getMeta = (prop) => {
      const el = document.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
      return el ? el.getAttribute("content") : null;
    };

    let favicon = "";
    const iconEl = document.querySelector(
      'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
    );
    if (iconEl) {
      const href = iconEl.getAttribute("href");
      if (href) {
        try {
          favicon = new URL(href, window.location.href).toString();
        } catch {
          favicon = "";
        }
      }
    }

    return {
      title: getMeta("og:title") || getMeta("twitter:title") || document.title || window.location.href,
      description: getMeta("og:description") || getMeta("description") || "",
      image: getMeta("og:image") || getMeta("twitter:image") || "",
      siteName: getMeta("og:site_name") || window.location.hostname || "",
      author: getMeta("author") || getMeta("article:author") || "",
      url: window.location.href,
      favicon,
    };
  }

  function buildSelectionContext(text) {
    const meta = extractPageMetadata();
    return {
      text: String(text || "").trim(),
      title: meta.title,
      url: meta.url,
      siteName: meta.siteName,
      favicon: meta.favicon,
    };
  }

  function applyStorageSnapshot(res) {
    if (!res || typeof res !== "object") return;
    if ("enableFloatingButton" in res) {
      prefs.enableFloatingButton = res.enableFloatingButton !== false;
    }
    if ("enableInlineHighlights" in res) {
      prefs.enableInlineHighlights = res.enableInlineHighlights !== false;
    }
    if ("blockedDomains" in res) {
      prefs.blockedDomains = normalizeBlockedList(res.blockedDomains);
    }
    if ("defaultCollectionId" in res) {
      prefs.defaultCollectionId =
        res.defaultCollectionId !== undefined ? res.defaultCollectionId : null;
    }
    if ("savedHighlightsByUrl" in res && res.savedHighlightsByUrl) {
      prefs.savedHighlightsByUrl = res.savedHighlightsByUrl;
    }
    if ("cachedCollections" in res && Array.isArray(res.cachedCollections)) {
      prefs.cachedCollections = res.cachedCollections;
    }
    if ("cachedTags" in res && Array.isArray(res.cachedTags)) {
      prefs.cachedTags = res.cachedTags;
    }
  }

  async function persistHighlightRecord(record) {
    if (!record || !record.highlightId) return;
    const key = currentUrlKey(record.url);
    const data = await storageGet(["savedHighlightsByUrl"]);
    const map =
      data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
        ? { ...data.savedHighlightsByUrl }
        : { ...prefs.savedHighlightsByUrl };
    const list = Array.isArray(map[key]) ? map[key].slice() : [];
    const existingIdx = list.findIndex((item) => item && item.highlightId === record.highlightId);
    if (existingIdx >= 0) {
      list[existingIdx] = { ...list[existingIdx], ...record };
    } else {
      list.push(record);
    }
    map[key] = list;
    prefs.savedHighlightsByUrl = map;
    await storageSet({ savedHighlightsByUrl: map });
  }

  async function removeHighlightAndPersist(highlightId, pageUrl) {
    if (highlightId && typeof Highlights.removeHighlight === "function") {
      Highlights.removeHighlight(highlightId);
    }
    if (!highlightId) return;
    const key = currentUrlKey(pageUrl);
    const data = await storageGet(["savedHighlightsByUrl"]);
    const map =
      data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
        ? { ...data.savedHighlightsByUrl }
        : { ...prefs.savedHighlightsByUrl };
    if (!Array.isArray(map[key])) return;
    const nextList = map[key].filter((item) => item && item.highlightId !== highlightId);
    if (nextList.length === 0) {
      delete map[key];
    } else {
      map[key] = nextList;
    }
    prefs.savedHighlightsByUrl = map;
    await storageSet({ savedHighlightsByUrl: map });
  }

  async function hydrateStoredHighlight({ queuedKey, highlightId, itemId, collectionTitle, pageUrl }) {
    if (!itemId && !collectionTitle) return false;
    const data = await storageGet(["savedHighlightsByUrl"]);
    const map =
      data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
        ? { ...data.savedHighlightsByUrl }
        : null;
    if (!map) return false;

    let changed = false;
    const targetKeys = pageUrl ? [currentUrlKey(pageUrl)] : Object.keys(map);
    for (const key of targetKeys) {
      const list = map[key];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i += 1) {
        const rec = list[i];
        if (!rec) continue;
        const matchesQueue = queuedKey && rec.queuedKey === queuedKey;
        const matchesId = highlightId && rec.highlightId === highlightId;
        if (matchesQueue || matchesId) {
          list[i] = {
            ...rec,
            ...(itemId ? { itemId, queuedKey: null } : {}),
            ...(collectionTitle ? { collectionTitle } : {}),
          };
          changed = true;
        }
      }
    }

    if (changed) {
      prefs.savedHighlightsByUrl = map;
      await storageSet({ savedHighlightsByUrl: map });
    }
    return changed;
  }

  function restorePageHighlights() {
    if (!prefs.enableInlineHighlights || typeof Highlights.restoreHighlights !== "function") {
      return 0;
    }
    const key = currentUrlKey(window.location.href);
    const records = prefs.savedHighlightsByUrl && prefs.savedHighlightsByUrl[key];
    if (!Array.isArray(records) || records.length === 0) return 0;
    return Highlights.restoreHighlights(records, {
      matchUrl: true,
      currentUrl: window.location.href,
    });
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function resolveCollectionTitle(collectionId) {
    if (
      collectionId === undefined ||
      collectionId === null ||
      String(collectionId).trim() === ""
    ) {
      return "";
    }
    const list = Array.isArray(prefs.cachedCollections) ? prefs.cachedCollections : [];
    const match = list.find((c) => c && String(c.id) === String(collectionId));
    return match && match.title ? String(match.title) : "";
  }

  async function performCapture({ mode, collectionId, collectionTitle, tags, context, range }) {
    const ctx = context || buildSelectionContext("");
    const captureRange = range || activeRange;
    activeRange = null;

    let descriptor = null;
    if (
      captureRange &&
      ctx.text &&
      typeof Highlights.captureDescriptorFromRange === "function"
    ) {
      descriptor = Highlights.captureDescriptorFromRange(captureRange);
    }

    const highlightId = descriptor
      ? `hl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      : null;

    const payload =
      typeof Shared.buildCapturePayload === "function"
        ? Shared.buildCapturePayload({
            mode: mode || "note",
            selectionText: ctx.text,
            pageUrl: ctx.url,
            pageTitle: ctx.title,
            siteName: ctx.siteName,
            tags: tags || [],
            collectionId,
            collectionTitle,
          })
        : {
            kind: "note",
            title: ctx.title,
            text: ctx.text,
            tags: tags || [],
          };

    const res = await sendRuntimeMessage({
      action: "capture",
      payload,
      highlight: descriptor
        ? {
            highlightId,
            ...descriptor,
            url: ctx.url,
            collectionTitle: collectionTitle || "",
          }
        : null,
    });

    if (!res || (!res.success && !res.queued)) {
      if (typeof Overlays.showSavedToast === "function") {
        Overlays.showSavedToast({
          status: "error",
          title: "Could not save",
          preview: (res && res.error) || "Amethyst desktop is unreachable",
        });
      }
      return res;
    }

    const itemId =
      (typeof Shared.extractItemId === "function" ? Shared.extractItemId(res) : null) ||
      res.itemId ||
      null;
    const resolvedCollectionTitle = res.collectionTitle || collectionTitle || "";
    const status = res.queued ? "queued" : "success";

    if (
      prefs.enableInlineHighlights &&
      captureRange &&
      descriptor &&
      highlightId &&
      typeof Highlights.wrapRange === "function"
    ) {
      const wrapped = Highlights.wrapRange(captureRange, {
        highlightId,
        collectionTitle: resolvedCollectionTitle,
      });
      if (wrapped) {
        await persistHighlightRecord({
          highlightId,
          itemId,
          queuedKey: res.queuedKey || null,
          url: ctx.url,
          exact: descriptor.exact,
          prefix: descriptor.prefix,
          suffix: descriptor.suffix,
          collectionTitle: resolvedCollectionTitle,
          title: payload.title,
          preview: ctx.text,
          selectionText: ctx.text,
          createdAt: Date.now(),
        });
      }
    }

    if (typeof Overlays.showSavedToast === "function") {
      const toastPayload = {
        status,
        collectionTitle: resolvedCollectionTitle,
        title: payload.title,
        preview: ctx.text || payload.title,
        itemId,
        queuedKey: res.queuedKey || null,
        highlightId,
        pageUrl: ctx.url,
        selectionText: ctx.text,
      };
      lastLocalToast = { at: Date.now(), payload: toastPayload };
      Overlays.showSavedToast(toastPayload);
    }

    return res;
  }

  async function openPopoverForContext(rect, context) {
    const bundle = await sendRuntimeMessage({ action: "get-metadata-bundle" });
    const collections =
      bundle && Array.isArray(bundle.collections)
        ? bundle.collections
        : prefs.cachedCollections;
    const tags =
      bundle && Array.isArray(bundle.tags) ? bundle.tags : prefs.cachedTags;

    if (typeof Overlays.showSavePopover === "function") {
      Overlays.showSavePopover(rect, context, {
        collections,
        tags,
        defaultCollectionId: prefs.defaultCollectionId,
      });
    }
  }

  function isEditableSelection(selection, range) {
    if (
      isEditableNode(selection.anchorNode) ||
      isEditableNode(selection.focusNode) ||
      isEditableNode(range.commonAncestorContainer)
    ) {
      return true;
    }

    const active = document.activeElement;
    if (!active || !isEditableNode(active)) {
      return false;
    }

    if (active.tagName === "INPUT" || active.tagName === "TEXTAREA") {
      if (
        typeof active.selectionStart === "number" &&
        typeof active.selectionEnd === "number" &&
        active.selectionStart !== active.selectionEnd &&
        range.startContainer.nodeType === Node.ELEMENT_NODE &&
        range.commonAncestorContainer === active.parentNode
      ) {
        return true;
      }
    }

    if (typeof range.intersectsNode === "function") {
      try {
        if (range.intersectsNode(active)) return true;
      } catch {
        return true;
      }
    }

    return false;
  }

  function handleSelectionChange() {
    if (!prefs.enableFloatingButton || isDomainBlocked()) {
      activeRange = null;
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      activeRange = null;
      return;
    }

    const text = selection.toString().trim();
    if (text.length < 3) {
      activeRange = null;
      return;
    }

    const range = selection.getRangeAt(0);
    if (isEditableSelection(selection, range)) {
      activeRange = null;
      return;
    }

    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      activeRange = null;
      return;
    }

    activeRange = range.cloneRange();
    const context = buildSelectionContext(text);
    if (typeof Overlays.showToolbar === "function") {
      Overlays.showToolbar(rect, context);
    }
  }

  async function blockCurrentSite() {
    const host = (window.location.hostname || "").toLowerCase();
    if (!host) return;
    const data = await storageGet(["blockedDomains"]);
    const current = normalizeBlockedList(
      data && data.blockedDomains ? data.blockedDomains : prefs.blockedDomains
    );
    if (!current.includes(host)) {
      current.push(host);
      prefs.blockedDomains = current;
      await storageSet({ blockedDomains: current });
    }
    if (typeof Overlays.hideSelectionUI === "function") {
      Overlays.hideSelectionUI();
    }
  }

  function findStoredHighlightRecord(highlightId) {
    const key = currentUrlKey(window.location.href);
    const records = prefs.savedHighlightsByUrl && prefs.savedHighlightsByUrl[key];
    if (Array.isArray(records)) {
      const match = records.find((r) => r && r.highlightId === highlightId);
      if (match) return match;
    }
    return null;
  }

  function openToastForPill(pill) {
    const highlightId = pill && pill.dataset ? pill.dataset.amethystPill : "";
    if (!highlightId || typeof Overlays.showSavedToast !== "function") return;
    const record = findStoredHighlightRecord(highlightId);
    const escapedId = escapeSelectorValue(highlightId);
    const marks = Array.from(
      document.querySelectorAll(`mark.amethyst-saved-mark[data-amethyst-id="${escapedId}"]`)
    );
    const markText = marks.map((m) => m.textContent).join("") || (record && record.exact) || "";
    const collectionTitle =
      (record && record.collectionTitle) ||
      (pill.dataset && pill.dataset.amethystCollection) ||
      "";
    const status = record && record.queuedKey && !record.itemId ? "queued" : "success";

    Overlays.showSavedToast({
      status,
      collectionTitle,
      title: (record && record.title) || document.title,
      preview: (record && (record.preview || record.exact)) || markText,
      itemId: record ? record.itemId || null : null,
      queuedKey: record ? record.queuedKey || null : null,
      highlightId,
      pageUrl: (record && record.url) || window.location.href,
      selectionText: (record && record.selectionText) || markText,
    });
  }

  async function initialize() {
    const loaded = await storageGet([
      "enableFloatingButton",
      "enableInlineHighlights",
      "blockedDomains",
      "defaultCollectionId",
      "savedHighlightsByUrl",
      "cachedCollections",
      "cachedTags",
    ]);
    applyStorageSnapshot(loaded);

    if (typeof Overlays.init === "function") {
      await Overlays.init({
        onDismissSelection() {
          activeRange = null;
        },
        onQuickSave(context) {
          return performCapture({
            mode: "highlight",
            collectionId: prefs.defaultCollectionId,
            collectionTitle: resolveCollectionTitle(prefs.defaultCollectionId),
            tags: [],
            context,
            range: activeRange,
          });
        },
        onAskAgent(context) {
          const prompt =
            typeof Shared.buildAskAgentPrompt === "function"
              ? Shared.buildAskAgentPrompt({
                  selectionText: context.text,
                  pageTitle: context.title,
                  pageUrl: context.url,
                })
              : context.text;
          sendRuntimeMessage({
            action: "open-ask-agent",
            prompt,
            selectionText: context.text,
            pageTitle: context.title,
            pageUrl: context.url,
          });
        },
        onOpenPopover(rect, context) {
          return openPopoverForContext(rect, context);
        },
        async onOverflowAction(action, context) {
          if (action === "save-with-link") {
            await performCapture({
              mode: "quote",
              collectionId: prefs.defaultCollectionId,
              collectionTitle: resolveCollectionTitle(prefs.defaultCollectionId),
              tags: [],
              context,
              range: activeRange,
            });
          } else if (action === "save-page") {
            activeRange = null;
            const meta = extractPageMetadata();
            const defaultColTitle = resolveCollectionTitle(prefs.defaultCollectionId);
            const res = await sendRuntimeMessage({
              action: "capture",
              collectionTitle: defaultColTitle,
              payload: {
                url: meta.url,
                title: meta.title,
                kind: "article",
                ...(prefs.defaultCollectionId
                  ? {
                      collection_id: prefs.defaultCollectionId,
                      ...(defaultColTitle ? { collection: defaultColTitle } : {}),
                    }
                  : {}),
              },
            });
            if (typeof Overlays.showSavedToast === "function") {
              if (res && (res.success || res.queued)) {
                Overlays.showSavedToast({
                  status: res.queued ? "queued" : "success",
                  collectionTitle: res.collectionTitle || defaultColTitle || "",
                  title: meta.title,
                  preview: meta.title,
                  itemId:
                    (typeof Shared.extractItemId === "function"
                      ? Shared.extractItemId(res)
                      : null) || res.itemId || null,
                  queuedKey: res.queuedKey || null,
                  pageUrl: meta.url,
                });
              } else {
                Overlays.showSavedToast({
                  status: "error",
                  title: "Could not save page",
                  preview: (res && res.error) || "Connection error",
                });
              }
            }
          } else if (action === "copy-quote") {
            activeRange = null;
            const quoteStr = `> "${context.text}" — ${context.title} (${context.url})`;
            await copyTextToClipboard(quoteStr);
          } else if (action === "disable-site") {
            activeRange = null;
            await blockCurrentSite();
          } else if (action === "open-options") {
            activeRange = null;
            sendRuntimeMessage({ action: "open-options" });
          }
        },
        onSubmitPopover({ mode, collectionId, collectionTitle, tags, context }) {
          return performCapture({
            mode,
            collectionId,
            collectionTitle,
            tags,
            context,
            range: activeRange,
          });
        },
        onCreateCollection(title) {
          return sendRuntimeMessage({ action: "create-collection", title });
        },
        async onToastUndo(toastData) {
          const res = await sendRuntimeMessage({
            action: "undo-capture",
            itemId: toastData && toastData.itemId ? toastData.itemId : null,
            queuedKey: toastData && toastData.queuedKey ? toastData.queuedKey : null,
            highlightId: toastData && toastData.highlightId ? toastData.highlightId : null,
            pageUrl: (toastData && toastData.pageUrl) || window.location.href,
          });
          if (!res || !res.success) {
            if (typeof Overlays.showSavedToast === "function") {
              Overlays.showSavedToast({
                status: "error",
                title: "Could not undo save",
                preview: (res && res.error) || "Server unreachable",
              });
            }
            return;
          }
          await removeHighlightAndPersist(
            toastData && toastData.highlightId,
            toastData && toastData.pageUrl
          );
        },
        onToastOpen(toastData) {
          sendRuntimeMessage({
            action: "open-in-amethyst",
            itemId: toastData && toastData.itemId ? toastData.itemId : null,
          });
        },
        onToastAskAgent(toastData) {
          const prompt =
            typeof Shared.buildAskAgentPrompt === "function"
              ? Shared.buildAskAgentPrompt({
                  selectionText:
                    (toastData && (toastData.selectionText || toastData.preview)) || "",
                  pageTitle: (toastData && toastData.title) || document.title,
                  pageUrl: (toastData && toastData.pageUrl) || window.location.href,
                })
              : (toastData && toastData.preview) || "";
          sendRuntimeMessage({
            action: "open-ask-agent",
            prompt,
          });
        },
      });
    }

    restorePageHighlights();
    setTimeout(restorePageHighlights, 600);
  }

  document.addEventListener("mouseup", (e) => {
    if (e.target && e.target.id === "amethyst-ext-root") return;
    const el = e.target && e.target.nodeType === 1 ? e.target : null;
    if (el && el.closest && el.closest(".amethyst-saved-pill")) return;

    if (selectionTimer) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(handleSelectionChange, 20);
  });

  document.addEventListener("click", (e) => {
    const el = e.target && e.target.nodeType === 1 ? e.target : null;
    const pill = el && el.closest ? el.closest(".amethyst-saved-pill") : null;
    if (pill) {
      e.preventDefault();
      e.stopPropagation();
      openToastForPill(pill);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target && e.target.nodeType === 1 ? e.target : null;
    const pill = el && el.closest ? el.closest(".amethyst-saved-pill") : null;
    if (pill) {
      e.preventDefault();
      openToastForPill(pill);
    }
  });

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.enableFloatingButton) {
        prefs.enableFloatingButton = changes.enableFloatingButton.newValue !== false;
        if (!prefs.enableFloatingButton && typeof Overlays.hideSelectionUI === "function") {
          Overlays.hideSelectionUI();
        }
      }
      if (changes.enableInlineHighlights) {
        prefs.enableInlineHighlights = changes.enableInlineHighlights.newValue !== false;
        if (prefs.enableInlineHighlights) restorePageHighlights();
      }
      if (changes.blockedDomains) {
        prefs.blockedDomains = normalizeBlockedList(changes.blockedDomains.newValue);
        if (isDomainBlocked() && typeof Overlays.hideSelectionUI === "function") {
          Overlays.hideSelectionUI();
        }
      }
      if (changes.defaultCollectionId) {
        prefs.defaultCollectionId =
          changes.defaultCollectionId.newValue !== undefined
            ? changes.defaultCollectionId.newValue
            : null;
      }
      if (changes.cachedCollections) {
        prefs.cachedCollections = Array.isArray(changes.cachedCollections.newValue)
          ? changes.cachedCollections.newValue
          : [];
      }
      if (changes.savedHighlightsByUrl) {
        prefs.savedHighlightsByUrl = changes.savedHighlightsByUrl.newValue || {};
      }
    });
  }

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !msg.action) return false;

      if (msg.action === "show-toast") {
        if (typeof Overlays.showSavedToast === "function") {
          const incoming = msg.data || msg;
          if (
            lastLocalToast &&
            Date.now() - lastLocalToast.at < 800 &&
            !incoming.highlightId &&
            lastLocalToast.payload.highlightId &&
            ((incoming.itemId && String(incoming.itemId) === String(lastLocalToast.payload.itemId)) ||
              (incoming.queuedKey && incoming.queuedKey === lastLocalToast.payload.queuedKey))
          ) {
            Overlays.showSavedToast({
              ...lastLocalToast.payload,
              ...incoming,
              highlightId: lastLocalToast.payload.highlightId,
              selectionText: incoming.selectionText || lastLocalToast.payload.selectionText,
            });
          } else {
            Overlays.showSavedToast(incoming);
          }
        }
        sendResponse({ received: true });
        return false;
      }

      if (msg.action === "apply-highlight") {
        const handleApply = async () => {
          if (!prefs.enableInlineHighlights) return { applied: false };
          if (msg.record && typeof Highlights.restoreHighlights === "function") {
            const count = Highlights.restoreHighlights([msg.record], { matchUrl: false });
            if (count > 0 && msg.persist !== false) {
              await persistHighlightRecord(msg.record);
            }
            return { applied: count > 0 };
          }
          if (msg.highlightId && typeof Highlights.wrapRange === "function") {
            const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
            let targetRange = null;
            if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
              const liveRange = sel.getRangeAt(0);
              if (!isEditableSelection(sel, liveRange) && sel.toString().trim().length > 0) {
                targetRange = liveRange;
              }
            }
            if (!targetRange) {
              targetRange = activeRange;
            }
            if (!targetRange) {
              return { applied: false };
            }
            const desc =
              typeof Highlights.captureDescriptorFromRange === "function"
                ? Highlights.captureDescriptorFromRange(targetRange)
                : null;
            const wrapped = Highlights.wrapRange(targetRange, {
              highlightId: msg.highlightId,
              collectionTitle: msg.collectionTitle || "",
            });
            activeRange = null;
            if (wrapped && desc && msg.persist !== false) {
              await persistHighlightRecord({
                highlightId: msg.highlightId,
                itemId: msg.itemId || null,
                queuedKey: msg.queuedKey || null,
                url: window.location.href,
                ...desc,
                collectionTitle: msg.collectionTitle || "",
                title: msg.title || document.title,
                preview: desc.exact,
                selectionText: desc.exact,
                createdAt: Date.now(),
              });
            }
            return { applied: Boolean(wrapped) };
          }
          return { applied: false };
        };
        handleApply().then(sendResponse);
        return true;
      }

      if (msg.action === "remove-highlight") {
        removeHighlightAndPersist(msg.highlightId, msg.pageUrl).then(() => {
          sendResponse({ removed: true });
        });
        return true;
      }

      if (msg.action === "hydrate-highlight") {
        hydrateStoredHighlight(msg).then((hydrated) => {
          sendResponse({ hydrated });
        });
        return true;
      }

      if (msg.action === "open-save-popover") {
        const sel = window.getSelection();
        const text =
          (msg.selectionText && String(msg.selectionText).trim()) ||
          (sel && !sel.isCollapsed ? sel.toString().trim() : "");
        let rect = null;
        if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
          const r = sel.getRangeAt(0);
          activeRange = r.cloneRange();
          rect = r.getBoundingClientRect();
        } else {
          activeRange = null;
        }
        openPopoverForContext(rect, buildSelectionContext(text)).then(() => {
          sendResponse({ opened: true });
        });
        return true;
      }

      if (msg.action === "get-metadata") {
        sendResponse(extractPageMetadata());
        return false;
      }

      if (msg.action === "get-selection") {
        const sel = window.getSelection();
        const text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
        const meta = extractPageMetadata();
        sendResponse({
          text,
          title: meta.title,
          url: meta.url,
          siteName: meta.siteName,
          favicon: meta.favicon,
        });
        return false;
      }

      return false;
    });
  }

  initialize();
})();
