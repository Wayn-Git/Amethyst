// Amethyst Browser Extension - Background Service Worker

if (typeof importScripts === "function" && !globalThis.AmethystExtShared) {
  importScripts("lib/shared.js");
}

const Shared =
  globalThis.AmethystExtShared ||
  (typeof require === "function" ? require("./lib/shared.js") : {});

const DEFAULT_SERVERS = [
  "http://127.0.0.1:8000",
  "http://localhost:8000",
  "http://127.0.0.1:4141",
  "http://localhost:4141",
];

const MENU_IDS = {
  ROOT: "amethyst-root",
  SAVE_PAGE: "amethyst-save-page",
  SAVE_SELECTION_NOTE: "amethyst-save-selection-note",
  SAVE_SELECTION_LINK: "amethyst-save-selection-link",
  SEP_PRIMARY: "amethyst-sep-primary",
  ASK_AGENT: "amethyst-ask-agent",
  ADD_TO_COLLECTION: "amethyst-add-to-collection",
  NO_COLLECTIONS: "amethyst-collection-empty",
  SEP_MEDIA: "amethyst-sep-media",
  SAVE_LINK: "amethyst-save-link",
  SAVE_IMAGE: "amethyst-save-image",
  SAVE_VIDEO: "amethyst-save-video",
  SEP_OPTIONS: "amethyst-sep-options",
  EXTENSION_OPTIONS: "amethyst-extension-options",
};

const COLLECTION_MENU_PREFIX = "amethyst-collection-";
const METADATA_TIMEOUT_MS = 1800;
const PROBE_TIMEOUT_MS = 1200;
const WRITE_TIMEOUT_MS = 10000;

let menuSetupQueue = Promise.resolve();
let queueWorkMutex = Promise.resolve();
let queueStorageMutex = Promise.resolve();
let badgeTimer = null;
let lastMenuCollections = [];

function withQueueStorageLock(fn) {
  const next = queueStorageMutex.then(fn, fn);
  queueStorageMutex = next.catch(() => {});
  return next;
}

function withQueueWorkLock(fn) {
  const next = queueWorkMutex.then(fn, fn);
  queueWorkMutex = next.catch(() => {});
  return next;
}

function getChrome() {
  return typeof globalThis !== "undefined" && globalThis.chrome ? globalThis.chrome : undefined;
}

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeBaseUrl(rawUrl) {
  return String(rawUrl || "").trim().replace(/\/+$/, "");
}

function extractItemIdSafe(data) {
  if (typeof Shared.extractItemId === "function") {
    return Shared.extractItemId(data);
  }
  if (!data || typeof data !== "object") return null;
  if (data.id !== undefined && data.id !== null && data.id !== "") return data.id;
  if (data.item && data.item.id !== undefined && data.item.id !== null && data.item.id !== "") {
    return data.item.id;
  }
  return null;
}

function normalizeUrlKeySafe(rawUrl) {
  if (typeof Shared.normalizeUrlKey === "function") {
    return Shared.normalizeUrlKey(rawUrl);
  }
  return String(rawUrl || "").split("#")[0].replace(/\/+$/, "");
}

function storageGet(keys) {
  const c = getChrome();
  return new Promise((resolve) => {
    if (!c || !c.storage || !c.storage.local || typeof c.storage.local.get !== "function") {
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
      const maybePromise = c.storage.local.get(keys, (res) => finish(res));
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, () => finish({}));
      }
    } catch {
      finish({});
    }
  });
}

function storageSet(items) {
  const c = getChrome();
  return new Promise((resolve) => {
    if (!c || !c.storage || !c.storage.local || typeof c.storage.local.set !== "function") {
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
      const maybePromise = c.storage.local.set(items, () => finish());
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, finish);
      }
    } catch {
      finish();
    }
  });
}

function tabsSendMessage(tabId, message) {
  const c = getChrome();
  if (tabId === undefined || tabId === null || !c || !c.tabs || typeof c.tabs.sendMessage !== "function") {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const maybePromise = c.tabs.sendMessage(tabId, message, () => {
        if (c.runtime && c.runtime.lastError) {
          finish(false);
          return;
        }
        finish(true);
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(() => finish(true), () => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

function tabsQuery(queryInfo = {}) {
  const c = getChrome();
  return new Promise((resolve) => {
    if (!c || !c.tabs || typeof c.tabs.query !== "function") {
      resolve([]);
      return;
    }
    let settled = false;
    const finish = (tabs) => {
      if (settled) return;
      settled = true;
      resolve(Array.isArray(tabs) ? tabs : []);
    };
    try {
      const maybePromise = c.tabs.query(queryInfo, (tabs) => finish(tabs));
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, () => finish([]));
      }
    } catch {
      finish([]);
    }
  });
}

function tabsCreate(props) {
  const c = getChrome();
  return new Promise((resolve) => {
    if (!c || !c.tabs || typeof c.tabs.create !== "function") {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (tab) => {
      if (settled) return;
      settled = true;
      resolve(tab || null);
    };
    try {
      const maybePromise = c.tabs.create(props, (tab) => finish(tab));
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, () => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

function contextMenusRemoveAll() {
  const c = getChrome();
  return new Promise((resolve) => {
    if (!c || !c.contextMenus || typeof c.contextMenus.removeAll !== "function") {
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
      const maybePromise = c.contextMenus.removeAll(() => finish());
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish, finish);
      }
    } catch {
      finish();
    }
  });
}

function contextMenusCreate(props) {
  const c = getChrome();
  return new Promise((resolve, reject) => {
    if (!c || !c.contextMenus || typeof c.contextMenus.create !== "function") {
      resolve();
      return;
    }
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    try {
      const maybePromise = c.contextMenus.create(props, () => {
        if (c.runtime && c.runtime.lastError) {
          finish(new Error(c.runtime.lastError.message || String(c.runtime.lastError)));
          return;
        }
        finish(null);
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(() => finish(null), (err) => finish(err));
      }
    } catch (err) {
      finish(err);
    }
  });
}

function buildHeaders(deviceToken, includeJsonContentType = true) {
  const headers = {};
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (deviceToken) {
    headers["Authorization"] = `Bearer ${deviceToken}`;
    headers["x-amethyst-device-token"] = deviceToken;
  }
  return headers;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = WRITE_TIMEOUT_MS) {
  const fetchFn = globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("fetch is not available");
  }
  const shouldTimeout = !options.signal && timeoutMs > 0 && typeof AbortController !== "undefined";
  const controller = shouldTimeout ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
    if (timer && typeof timer.unref === "function") {
      timer.unref();
    }
  }
  try {
    return await fetchFn(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function readErrorMessage(response, fallback = "Server error") {
  try {
    const errText = await response.text();
    if (!errText) return `${fallback} (${response.status})`;
    try {
      const parsed = JSON.parse(errText);
      return parsed.detail || parsed.message || parsed.error || errText;
    } catch {
      return errText;
    }
  } catch {
    return `${fallback} (${response.status})`;
  }
}

/**
 * Resolve web app base URL, preferring explicit appUrl (e.g. Vite :5173) over serverUrl.
 */
function resolveAppUrl(config, serverUrl) {
  const explicit = normalizeBaseUrl(config && config.appUrl);
  if (explicit) return explicit;
  const fallback = normalizeBaseUrl(serverUrl);
  return fallback || DEFAULT_SERVERS[0];
}

/**
 * Get extension configuration from local storage.
 */
async function getConfig() {
  const data = await storageGet([
    "serverUrl",
    "appUrl",
    "deviceToken",
    "enableFloatingButton",
    "enableInlineHighlights",
    "defaultCollectionId",
  ]);
  return {
    serverUrl: normalizeBaseUrl(data.serverUrl),
    appUrl: normalizeBaseUrl(data.appUrl),
    deviceToken: String(data.deviceToken || "").trim(),
    enableFloatingButton: data.enableFloatingButton !== false,
    enableInlineHighlights: data.enableInlineHighlights !== false,
    defaultCollectionId:
      data.defaultCollectionId !== undefined ? data.defaultCollectionId : null,
  };
}

/**
 * Probe a candidate server URL with /api/ping.
 */
async function probeServer(url, token) {
  const baseUrl = normalizeBaseUrl(url);
  if (!baseUrl) return false;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/api/ping`,
      {
        method: "GET",
        headers: buildHeaders(token, false),
      },
      PROBE_TIMEOUT_MS
    );
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}

/**
 * Resolve a reachable server URL, auto-probing default local ports if needed.
 */
async function resolveServerWithStatus(preferredUrl, token) {
  const preferred = normalizeBaseUrl(preferredUrl);
  const candidates = [preferred, ...DEFAULT_SERVERS].filter(Boolean);
  const seen = new Set();
  for (const raw of candidates) {
    const url = normalizeBaseUrl(raw);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    if (await probeServer(url, token)) {
      if (url !== preferred) {
        await storageSet({ serverUrl: url });
      }
      return { serverUrl: url, connected: true };
    }
  }
  return { serverUrl: preferred || DEFAULT_SERVERS[0], connected: false };
}

/**
 * Resolve a reachable server URL, auto-probing default local ports if needed.
 */
async function resolveServerUrl(preferredUrl, token) {
  const { serverUrl } = await resolveServerWithStatus(preferredUrl, token);
  return serverUrl;
}

/**
 * Check backend connectivity and return resolved serverUrl + appUrl.
 */
async function checkConnection() {
  const config = await getConfig();
  const { serverUrl, connected } = await resolveServerWithStatus(
    config.serverUrl,
    config.deviceToken
  );
  return {
    connected,
    serverUrl,
    appUrl: resolveAppUrl(config, serverUrl),
  };
}

function updateQueueBadge(count) {
  const c = getChrome();
  if (!c || !c.action || typeof c.action.setBadgeText !== "function") return;
  if (count > 0) {
    c.action.setBadgeText({ text: String(count) });
    if (typeof c.action.setBadgeBackgroundColor === "function") {
      c.action.setBadgeBackgroundColor({ color: "#F59E0B" });
    }
  } else {
    c.action.setBadgeText({ text: "" });
  }
}

function flashBadge(text, color) {
  const c = getChrome();
  if (!c || !c.action || typeof c.action.setBadgeText !== "function") return;
  if (badgeTimer !== null) {
    clearTimeout(badgeTimer);
    badgeTimer = null;
  }
  c.action.setBadgeText({ text });
  if (typeof c.action.setBadgeBackgroundColor === "function") {
    c.action.setBadgeBackgroundColor({ color });
  }
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    storageGet(["offlineQueue"]).then((res) => {
      const q = Array.isArray(res.offlineQueue) ? res.offlineQueue : [];
      updateQueueBadge(q.length);
    });
  }, 2200);
  if (badgeTimer && typeof badgeTimer.unref === "function") {
    badgeTimer.unref();
  }
}

function notifyTabToast(tabId, data) {
  const c = getChrome();
  const fallbackNotify = () => {
    if (c && c.notifications && typeof c.notifications.create === "function") {
      c.notifications.create({
        type: "basic",
        iconUrl: "icons/icon-128.png",
        title:
          data.status === "success"
            ? "Saved to Amethyst"
            : data.status === "error"
              ? "Could not save"
              : "Queued in Amethyst",
        message: data.title || data.message || "",
      });
    }
  };

  if (tabId === undefined || tabId === null) {
    fallbackNotify();
    return Promise.resolve(false);
  }

  return tabsSendMessage(tabId, { action: "show-toast", data }).then((sent) => {
    if (!sent) fallbackNotify();
    return sent;
  });
}

function resolveCaptureMeta(payload, options = {}) {
  const extra = payload && typeof payload.extra_data === "object" ? payload.extra_data : {};
  const highlight = options && options.highlight ? options.highlight : null;
  const selectionText = String(
    options.selectionText || extra.selection_text || ""
  ).trim();
  const collectionTitle = String(
    options.collectionTitle ||
      (highlight && highlight.collectionTitle) ||
      payload.collection ||
      extra.collection_title ||
      ""
  ).trim();
  const pageUrl = String(
    options.pageUrl || (highlight && highlight.url) || extra.source_url || payload.url || ""
  ).trim();

  const shouldHighlight = Boolean(
    highlight || selectionText || (payload.kind === "note" && payload.text)
  );
  const highlightId = shouldHighlight
    ? (highlight && highlight.highlightId) || createId("hl")
    : null;

  return { highlight, highlightId, selectionText, collectionTitle, pageUrl };
}

function buildApplyHighlightMessage(meta, payload, data, { itemId = null, queuedKey = null } = {}) {
  if (!meta.highlightId) return null;
  const title = (data && data.title) || payload.title || payload.url || "";
  const msg = {
    action: "apply-highlight",
    highlightId: meta.highlightId,
    itemId,
    queuedKey,
    collectionTitle: meta.collectionTitle,
    title,
    pageUrl: meta.pageUrl,
    selectionText: meta.selectionText,
  };
  if (meta.highlight && meta.highlight.exact) {
    msg.record = {
      highlightId: meta.highlightId,
      itemId,
      queuedKey,
      url: meta.highlight.url || meta.pageUrl,
      exact: meta.highlight.exact,
      prefix: meta.highlight.prefix || "",
      suffix: meta.highlight.suffix || "",
      collectionTitle: meta.collectionTitle,
      title,
      preview: meta.selectionText || meta.highlight.exact,
      selectionText: meta.selectionText || meta.highlight.exact,
      createdAt: Date.now(),
    };
  }
  return msg;
}

/**
 * Send capture payload to Amethyst Library API, falling back to offline queue on network failure.
 */
async function captureContent(payload = {}, tabId, options = {}) {
  const config = await getConfig();
  const serverUrl = await resolveServerUrl(config.serverUrl, config.deviceToken);
  const endpoint = `${serverUrl}/api/library`;
  const headers = buildHeaders(config.deviceToken, true);
  const meta = resolveCaptureMeta(payload, options);
  const suppressTabNotify = Boolean(options && options.suppressTabNotify);

  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
      WRITE_TIMEOUT_MS
    );

    if (response.ok) {
      let data = {};
      try {
        const parsed = await response.json();
        if (parsed && typeof parsed === "object") {
          data = parsed;
        }
      } catch {
        data = {};
      }
      const itemId = extractItemIdSafe(data);
      const item = data && data.item && typeof data.item === "object" ? data.item : data;
      flashBadge("OK", "#10B981");

      if (!suppressTabNotify) {
        if (tabId !== undefined && tabId !== null) {
          const applyMsg = buildApplyHighlightMessage(meta, payload, data, {
            itemId,
            queuedKey: null,
          });
          if (applyMsg) {
            await tabsSendMessage(tabId, applyMsg);
          }
        }

        await notifyTabToast(tabId, {
          status: "success",
          message: "Saved to Amethyst Library",
          title: (data && data.title) || payload.title || payload.url || "Saved",
          preview: meta.selectionText || payload.notes || payload.title || payload.url || "",
          kind: payload.kind || "note",
          collectionTitle: meta.collectionTitle,
          item,
          itemId,
          queuedKey: null,
          highlightId: meta.highlightId,
          pageUrl: meta.pageUrl,
          selectionText: meta.selectionText,
        });
      }

      const qRes = await storageGet(["offlineQueue"]);
      if (Array.isArray(qRes.offlineQueue) && qRes.offlineQueue.length > 0) {
        flushOfflineQueue().catch(() => {});
      }

      return {
        success: true,
        item,
        itemId,
        queued: false,
        queuedKey: null,
        collectionTitle: meta.collectionTitle,
      };
    }

    const msg = await readErrorMessage(response, "Could not save to Amethyst");
    flashBadge("ERR", "#EF4444");
    if (!suppressTabNotify) {
      await notifyTabToast(tabId, {
        status: "error",
        message: msg,
        title: "Could not save to Amethyst",
        preview: msg,
      });
    }
    return {
      success: false,
      item: null,
      itemId: null,
      queued: false,
      queuedKey: null,
      collectionTitle: meta.collectionTitle,
      error: msg,
    };
  } catch (error) {
    const queuedEntry = await enqueueOffline(payload, {
      highlightId: meta.highlightId,
      pageUrl: meta.pageUrl,
      collectionTitle: meta.collectionTitle,
    });
    flashBadge("Q", "#F59E0B");

    if (!suppressTabNotify) {
      if (tabId !== undefined && tabId !== null) {
        const applyMsg = buildApplyHighlightMessage(meta, payload, null, {
          itemId: null,
          queuedKey: queuedEntry.queuedKey,
        });
        if (applyMsg) {
          await tabsSendMessage(tabId, applyMsg);
        }
      }

      await notifyTabToast(tabId, {
        status: "queued",
        message: "Amethyst is offline. Item queued to save later.",
        title: payload.title || payload.url || "Queued",
        preview: meta.selectionText || payload.notes || payload.title || payload.url || "",
        kind: payload.kind || "note",
        collectionTitle: meta.collectionTitle,
        itemId: null,
        queuedKey: queuedEntry.queuedKey,
        highlightId: meta.highlightId,
        pageUrl: meta.pageUrl,
        selectionText: meta.selectionText,
      });
    }

    return {
      success: false,
      item: null,
      itemId: null,
      queued: true,
      queuedKey: queuedEntry.queuedKey,
      collectionTitle: meta.collectionTitle,
      error: String(error && error.message ? error.message : error),
    };
  }
}

async function removeHighlightRecordFromStorage({
  highlightId = null,
  queuedKey = null,
  itemId = null,
  pageUrl = "",
}) {
  const hasItemId = itemId !== null && itemId !== undefined && itemId !== "";
  if (!highlightId && !queuedKey && !hasItemId) return false;
  const data = await storageGet(["savedHighlightsByUrl"]);
  const map =
    data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
      ? { ...data.savedHighlightsByUrl }
      : null;
  if (!map) return false;

  const targetKeys = pageUrl ? [normalizeUrlKeySafe(pageUrl), ...Object.keys(map)] : Object.keys(map);
  const visited = new Set();
  let changed = false;

  for (const key of targetKeys) {
    if (!key || visited.has(key)) continue;
    visited.add(key);
    const list = map[key];
    if (!Array.isArray(list)) continue;
    const filtered = list.filter((rec) => {
      if (!rec) return false;
      if (highlightId && rec.highlightId === highlightId) return false;
      if (queuedKey && rec.queuedKey === queuedKey) return false;
      if (
        hasItemId &&
        rec.itemId !== null &&
        rec.itemId !== undefined &&
        rec.itemId !== "" &&
        String(rec.itemId) === String(itemId)
      ) {
        return false;
      }
      return true;
    });
    if (filtered.length !== list.length) {
      changed = true;
      if (filtered.length === 0) {
        delete map[key];
      } else {
        map[key] = filtered;
      }
    }
  }

  if (changed) {
    await storageSet({ savedHighlightsByUrl: map });
  }
  return changed;
}

async function findHydratedItemIdInStorage({ highlightId, queuedKey, pageUrl }) {
  if (!highlightId && !queuedKey) return null;
  const data = await storageGet(["savedHighlightsByUrl"]);
  const map =
    data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
      ? data.savedHighlightsByUrl
      : null;
  if (!map) return null;

  const keys = pageUrl ? [normalizeUrlKeySafe(pageUrl), ...Object.keys(map)] : Object.keys(map);
  for (const key of keys) {
    const list = map[key];
    if (!Array.isArray(list)) continue;
    for (const rec of list) {
      if (!rec) continue;
      if ((highlightId && rec.highlightId === highlightId) || (queuedKey && rec.queuedKey === queuedKey)) {
        if (rec.itemId !== undefined && rec.itemId !== null && rec.itemId !== "") {
          return rec.itemId;
        }
      }
    }
  }
  return null;
}

function legacyQueueFingerprint(entry) {
  if (!entry || typeof entry !== "object") return "";
  try {
    return `${entry.queuedAt ?? ""}::${entry.pageUrl || ""}::${JSON.stringify(entry.payload || {})}`;
  } catch {
    return `${entry.queuedAt ?? ""}::${String(entry.title || "")}`;
  }
}

function recordLegacyFingerprint(map, entry) {
  const fp = legacyQueueFingerprint(entry);
  if (!fp) return;
  map.set(fp, (map.get(fp) || 0) + 1);
}

async function removeQueuedKeysFromStorage(keysSet, legacyFingerprints = null) {
  return withQueueStorageLock(async () => {
    const data = await storageGet(["offlineQueue"]);
    const queue = Array.isArray(data.offlineQueue) ? data.offlineQueue : [];
    const remainingLegacyCounts =
      legacyFingerprints instanceof Map ? new Map(legacyFingerprints) : null;
    const nextQueue = queue.filter((entry) => {
      if (!entry || typeof entry !== "object") return false;
      if (entry.queuedKey && keysSet && keysSet.has(entry.queuedKey)) {
        return false;
      }
      if (!entry.queuedKey && legacyFingerprints) {
        const fp = legacyQueueFingerprint(entry);
        if (remainingLegacyCounts) {
          const count = remainingLegacyCounts.get(fp) || 0;
          if (count > 0) {
            remainingLegacyCounts.set(fp, count - 1);
            return false;
          }
        } else if (typeof legacyFingerprints.has === "function" && legacyFingerprints.has(fp)) {
          return false;
        }
      }
      return true;
    });
    if (nextQueue.length !== queue.length) {
      await storageSet({ offlineQueue: nextQueue });
    }
    updateQueueBadge(nextQueue.length);
    return {
      removedCount: queue.length - nextQueue.length,
      remaining: nextQueue.length,
    };
  });
}

/**
 * Undo a capture either by deleting the server item or removing a queued offline entry.
 */
async function undoCapture({ itemId = null, queuedKey = null, highlightId = null, pageUrl = "" } = {}, tabId) {
  let resolvedItemId = itemId;

  if (queuedKey) {
    const removal = await removeQueuedKeysFromStorage(new Set([queuedKey]));
    if (removal.removedCount > 0) {
      await removeHighlightRecordFromStorage({ highlightId, queuedKey, pageUrl });
      if (tabId !== undefined && tabId !== null) {
        await tabsSendMessage(tabId, {
          action: "remove-highlight",
          highlightId,
          queuedKey,
          pageUrl,
        });
      }
      return { success: true };
    }
  }

  if (resolvedItemId === null || resolvedItemId === undefined || resolvedItemId === "") {
    resolvedItemId = await findHydratedItemIdInStorage({ highlightId, queuedKey, pageUrl });
  }

  if (resolvedItemId === null || resolvedItemId === undefined || resolvedItemId === "") {
    return { success: false, error: "Nothing to undo" };
  }

  const config = await getConfig();
  const serverUrl = await resolveServerUrl(config.serverUrl, config.deviceToken);
  try {
    const response = await fetchWithTimeout(
      `${serverUrl}/api/library/${encodeURIComponent(String(resolvedItemId))}`,
      {
        method: "DELETE",
        headers: buildHeaders(config.deviceToken, false),
      },
      WRITE_TIMEOUT_MS
    );

    if (!response.ok) {
      const msg = await readErrorMessage(response, "Could not undo capture");
      return { success: false, error: msg };
    }

    await removeHighlightRecordFromStorage({
      highlightId,
      queuedKey,
      itemId: resolvedItemId,
      pageUrl,
    });
    if (tabId !== undefined && tabId !== null) {
      await tabsSendMessage(tabId, {
        action: "remove-highlight",
        highlightId,
        itemId: resolvedItemId,
        pageUrl,
      });
    }
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: String(error && error.message ? error.message : error),
    };
  }
}

/**
 * Queue capture payload offline with a unique queuedKey.
 */
function enqueueOffline(payload, meta = {}) {
  return withQueueStorageLock(async () => {
    const data = await storageGet(["offlineQueue"]);
    const offlineQueue = Array.isArray(data.offlineQueue) ? data.offlineQueue.slice() : [];
    const queuedKey = meta.queuedKey || createId("q");
    const entry = {
      queuedKey,
      payload,
      queuedAt: Date.now(),
      highlightId: meta.highlightId || null,
      pageUrl:
        meta.pageUrl ||
        (payload && payload.extra_data && payload.extra_data.source_url) ||
        (payload && payload.url) ||
        "",
      title: (payload && (payload.title || payload.url)) || "Untitled",
      collectionTitle:
        meta.collectionTitle ||
        (payload &&
          (payload.collection || (payload.extra_data && payload.extra_data.collection_title))) ||
        "",
    };
    offlineQueue.push(entry);
    await storageSet({ offlineQueue });
    updateQueueBadge(offlineQueue.length);
    return entry;
  });
}

function normalizeQueuedPayload(rawPayload) {
  const p = rawPayload && typeof rawPayload === "object" ? { ...rawPayload } : {};
  if (p.kind === "quote") {
    p.kind = "note";
    if (!p.text && p.url) p.text = `Captured quote from ${p.url}`;
  }
  if (p.kind === "image") p.kind = "other";
  if (p.kind === "link") p.kind = "article";
  return p;
}

async function hydrateHighlightInStorageAndTabs({
  queuedKey = null,
  highlightId = null,
  itemId = null,
  collectionTitle = "",
  pageUrl = "",
}) {
  if (itemId === null && !collectionTitle) return false;

  const data = await storageGet(["savedHighlightsByUrl"]);
  const map =
    data && data.savedHighlightsByUrl && typeof data.savedHighlightsByUrl === "object"
      ? { ...data.savedHighlightsByUrl }
      : null;

  let changed = false;
  if (map) {
    const keys = pageUrl ? [normalizeUrlKeySafe(pageUrl), ...Object.keys(map)] : Object.keys(map);
    const seen = new Set();
    for (const key of keys) {
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const list = map[key];
      if (!Array.isArray(list)) continue;
      const nextList = list.slice();
      let listChanged = false;
      for (let i = 0; i < nextList.length; i += 1) {
        const rec = nextList[i];
        if (!rec) continue;
        const matchQueue = queuedKey && rec.queuedKey === queuedKey;
        const matchId = highlightId && rec.highlightId === highlightId;
        if (matchQueue || matchId) {
          nextList[i] = {
            ...rec,
            ...(itemId !== null && itemId !== undefined ? { itemId, queuedKey: null } : {}),
            ...(collectionTitle ? { collectionTitle } : {}),
          };
          listChanged = true;
          changed = true;
        }
      }
      if (listChanged) {
        map[key] = nextList;
      }
    }
    if (changed) {
      await storageSet({ savedHighlightsByUrl: map });
    }
  }

  if (pageUrl) {
    const targetKey = normalizeUrlKeySafe(pageUrl);
    const tabs = await tabsQuery({});
    for (const tab of tabs) {
      if (!tab || tab.id === undefined || tab.id === null || !tab.url) continue;
      if (normalizeUrlKeySafe(tab.url) === targetKey) {
        await tabsSendMessage(tab.id, {
          action: "hydrate-highlight",
          queuedKey,
          highlightId,
          itemId,
          collectionTitle,
          pageUrl,
        });
      }
    }
  }

  return changed;
}

/**
 * Flush offline queued items serially when the server is reachable.
 */
function flushOfflineQueue() {
  return withQueueWorkLock(async () => {
    const snapshot = await withQueueStorageLock(async () => {
      const data = await storageGet(["offlineQueue"]);
      return Array.isArray(data.offlineQueue) ? data.offlineQueue.slice() : [];
    });
    if (snapshot.length === 0) {
      updateQueueBadge(0);
      return { flushed: 0, remaining: 0 };
    }

    const conn = await checkConnection();
    if (!conn.connected) {
      updateQueueBadge(snapshot.length);
      return { flushed: 0, remaining: snapshot.length, pending: snapshot.length };
    }

    const config = await getConfig();
    const endpoint = `${conn.serverUrl}/api/library`;
    const headers = buildHeaders(config.deviceToken, true);

    const processedKeys = new Set();
    const processedLegacyFingerprints = new Map();
    let flushedCount = 0;

    for (let i = 0; i < snapshot.length; i += 1) {
      const entry = snapshot[i];
      if (!entry || typeof entry !== "object") continue;
      const p = normalizeQueuedPayload(entry.payload);

      try {
        const res = await fetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers,
            body: JSON.stringify(p),
          },
          WRITE_TIMEOUT_MS
        );
        if (res.ok) {
          flushedCount += 1;
          if (entry.queuedKey) processedKeys.add(entry.queuedKey);
          else recordLegacyFingerprint(processedLegacyFingerprints, entry);

          let resData = null;
          try {
            resData = await res.json();
          } catch {
            resData = null;
          }
          const itemId = extractItemIdSafe(resData);
          await hydrateHighlightInStorageAndTabs({
            queuedKey: entry.queuedKey || null,
            highlightId: entry.highlightId || null,
            itemId,
            collectionTitle: entry.collectionTitle || "",
            pageUrl: entry.pageUrl || p.url || (p.extra_data && p.extra_data.source_url) || "",
          });
        } else if (
          res.status >= 400 &&
          res.status < 500 &&
          res.status !== 401 &&
          res.status !== 403 &&
          res.status !== 408 &&
          res.status !== 429
        ) {
          console.warn("Dropping invalid item returning 4xx from queue:", res.status);
          if (entry.queuedKey) processedKeys.add(entry.queuedKey);
          else recordLegacyFingerprint(processedLegacyFingerprints, entry);
        }
      } catch {
        break;
      }
    }

    const commit = await removeQueuedKeysFromStorage(processedKeys, processedLegacyFingerprints);
    return { flushed: flushedCount, remaining: commit.remaining };
  });
}

/**
 * Retry a single queued item by queuedKey (used by Options UI).
 */
function retryQueueItem(queuedKey) {
  if (!queuedKey) return Promise.resolve({ success: false, error: "Missing queuedKey" });
  return withQueueWorkLock(async () => {
    const queue = await withQueueStorageLock(async () => {
      const data = await storageGet(["offlineQueue"]);
      return Array.isArray(data.offlineQueue) ? data.offlineQueue.slice() : [];
    });
    const entry = queue.find((item) => item && item.queuedKey === queuedKey);
    if (!entry) {
      return { success: false, error: "Queue item not found", remaining: queue.length };
    }

    const config = await getConfig();
    const serverUrl = await resolveServerUrl(config.serverUrl, config.deviceToken);
    const headers = buildHeaders(config.deviceToken, true);
    const p = normalizeQueuedPayload(entry.payload);

    try {
      const res = await fetchWithTimeout(
        `${serverUrl}/api/library`,
        {
          method: "POST",
          headers,
          body: JSON.stringify(p),
        },
        WRITE_TIMEOUT_MS
      );

      if (!res.ok) {
        const msg = await readErrorMessage(res, "Failed to sync queued item");
        const latest = await storageGet(["offlineQueue"]);
        const latestLen = Array.isArray(latest.offlineQueue) ? latest.offlineQueue.length : 0;
        return { success: false, error: msg, remaining: latestLen };
      }

      let resData = {};
      try {
        const parsed = await res.json();
        if (parsed && typeof parsed === "object") resData = parsed;
      } catch {
        resData = {};
      }
      const itemId = extractItemIdSafe(resData);
      const item =
        resData && resData.item && typeof resData.item === "object" ? resData.item : resData;

      const commit = await removeQueuedKeysFromStorage(new Set([queuedKey]));

      await hydrateHighlightInStorageAndTabs({
        queuedKey: entry.queuedKey || null,
        highlightId: entry.highlightId || null,
        itemId,
        collectionTitle: entry.collectionTitle || "",
        pageUrl: entry.pageUrl || p.url || (p.extra_data && p.extra_data.source_url) || "",
      });

      return {
        success: true,
        item,
        itemId,
        remaining: commit.remaining,
      };
    } catch (error) {
      const latest = await storageGet(["offlineQueue"]);
      const latestLen = Array.isArray(latest.offlineQueue) ? latest.offlineQueue.length : 0;
      return {
        success: false,
        error: String(error && error.message ? error.message : error),
        remaining: latestLen,
      };
    }
  });
}

/**
 * Remove a single queued item by queuedKey (used by Options UI).
 */
async function removeQueueItem(queuedKey) {
  if (!queuedKey) return { success: false, error: "Missing queuedKey" };
  const commit = await removeQueuedKeysFromStorage(new Set([queuedKey]));
  if (commit.removedCount === 0) {
    return { success: false, error: "Queue item not found", remaining: commit.remaining };
  }
  await removeHighlightRecordFromStorage({ queuedKey });
  return { success: true, remaining: commit.remaining };
}

function normalizeCollections(raw) {
  const list = Array.isArray(raw)
    ? raw
    : raw && Array.isArray(raw.lists)
      ? raw.lists
      : raw && Array.isArray(raw.items)
        ? raw.items
        : [];
  const seen = new Set();
  const out = [];
  for (const col of list) {
    if (!col || col.id === undefined || col.id === null || !col.title) continue;
    const key = String(col.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: col.id,
      title: String(col.title),
      ...(col.icon ? { icon: col.icon } : {}),
    });
  }
  return out;
}

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.tags) ? raw.tags : [];
  return list.filter((t) => typeof t === "string" || (t && typeof t.name === "string"));
}

/**
 * Fetch collections and tags with a 1800ms timeout and fallback to cached storage values.
 */
async function getMetadataBundle() {
  const [config, cached] = await Promise.all([
    getConfig(),
    storageGet(["cachedCollections", "cachedTags"]),
  ]);

  let collections = Array.isArray(cached.cachedCollections) ? cached.cachedCollections : [];
  let tags = Array.isArray(cached.cachedTags) ? cached.cachedTags : [];

  const serverUrl = await resolveServerUrl(config.serverUrl, config.deviceToken);
  const appUrl = resolveAppUrl(config, serverUrl);
  const headers = buildHeaders(config.deviceToken, false);

  const [listsResult, tagsResult] = await Promise.allSettled([
    fetchWithTimeout(`${serverUrl}/api/library/lists`, { method: "GET", headers }, METADATA_TIMEOUT_MS),
    fetchWithTimeout(`${serverUrl}/api/library/tags`, { method: "GET", headers }, METADATA_TIMEOUT_MS),
  ]);

  let connected = false;
  let collectionsUpdated = false;
  const storagePatch = {};

  if (listsResult.status === "fulfilled" && listsResult.value && listsResult.value.ok) {
    try {
      const listsJson = await listsResult.value.json();
      collections = normalizeCollections(listsJson);
      storagePatch.cachedCollections = collections;
      collectionsUpdated = true;
      connected = true;
    } catch {
      // Keep cached collections
    }
  }

  if (tagsResult.status === "fulfilled" && tagsResult.value && tagsResult.value.ok) {
    try {
      const tagsJson = await tagsResult.value.json();
      tags = normalizeTags(tagsJson);
      storagePatch.cachedTags = tags;
      connected = true;
    } catch {
      // Keep cached tags
    }
  }

  if (Object.keys(storagePatch).length > 0) {
    await storageSet(storagePatch);
  }
  if (collectionsUpdated) {
    await setupContextMenus(collections).catch(() => {});
  }

  return {
    connected,
    collections,
    tags,
    serverUrl,
    appUrl,
  };
}

/**
 * Create a new Library collection, update local cache, and refresh context menus.
 */
async function createCollection(title) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) {
    return { success: false, collection: null, error: "Collection name is required" };
  }

  const config = await getConfig();
  const serverUrl = await resolveServerUrl(config.serverUrl, config.deviceToken);

  try {
    const res = await fetchWithTimeout(
      `${serverUrl}/api/library/lists`,
      {
        method: "POST",
        headers: buildHeaders(config.deviceToken, true),
        body: JSON.stringify({ title: cleanTitle }),
      },
      WRITE_TIMEOUT_MS
    );

    if (!res.ok) {
      const msg = await readErrorMessage(res, "Could not create collection");
      return { success: false, collection: null, error: msg };
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const collection = {
      id: data && data.id !== undefined ? data.id : cleanTitle,
      title: (data && data.title) || cleanTitle,
    };

    const cached = await storageGet(["cachedCollections"]);
    const current = Array.isArray(cached.cachedCollections) ? cached.cachedCollections.slice() : [];
    const idx = current.findIndex((c) => c && String(c.id) === String(collection.id));
    if (idx >= 0) {
      current[idx] = { ...current[idx], ...collection };
    } else {
      current.push(collection);
    }

    await storageSet({ cachedCollections: current });
    await setupContextMenus(current);

    return { success: true, collection };
  } catch (error) {
    return {
      success: false,
      collection: null,
      error: String(error && error.message ? error.message : error),
    };
  }
}

async function resolveNavigationAppUrl() {
  const config = await getConfig();
  if (config.appUrl) {
    return config.appUrl;
  }
  const serverUrl = config.serverUrl || (await resolveServerUrl("", config.deviceToken));
  return resolveAppUrl(config, serverUrl);
}

/**
 * Open Amethyst Library at an item deep-link (or library root).
 */
async function openLibraryItem(itemId = null) {
  const appUrl = await resolveNavigationAppUrl();
  const hasId = itemId !== null && itemId !== undefined && itemId !== "";
  const url = hasId
    ? `${appUrl}/library?item=${encodeURIComponent(String(itemId))}`
    : `${appUrl}/library`;
  await tabsCreate({ url });
  return { ok: true, url };
}

/**
 * Open Amethyst Chat with a pre-filled Ask Agent prompt.
 */
async function openAskAgent(params = {}) {
  const appUrl = await resolveNavigationAppUrl();
  let prompt = "";
  if (typeof params === "string") {
    prompt = params.trim();
  } else if (params && typeof params === "object") {
    if (params.prompt && String(params.prompt).trim()) {
      prompt = String(params.prompt).trim();
    } else if (typeof Shared.buildAskAgentPrompt === "function") {
      prompt = Shared.buildAskAgentPrompt({
        selectionText: params.selectionText || "",
        pageTitle: params.pageTitle || "",
        pageUrl: params.pageUrl || "",
      });
    } else {
      prompt = String(params.selectionText || "").trim();
    }
  }

  const url = prompt ? `${appUrl}/chat?prompt=${encodeURIComponent(prompt)}` : `${appUrl}/chat`;
  await tabsCreate({ url });
  return { ok: true, url };
}

/**
 * Open the extension options page.
 */
async function openOptions() {
  const c = getChrome();
  if (c && c.runtime && typeof c.runtime.openOptionsPage === "function") {
    c.runtime.openOptionsPage();
    return { ok: true };
  }
  if (c && c.runtime && typeof c.runtime.getURL === "function") {
    await tabsCreate({ url: c.runtime.getURL("options/options.html") });
    return { ok: true };
  }
  return { ok: false };
}

/**
 * Serialize dynamic context menu setup so concurrent calls never throw duplicate-ID errors.
 */
function setupContextMenus(collectionsOverride) {
  const run = async () => {
    const c = getChrome();
    if (!c || !c.contextMenus) return [];

    let collections = Array.isArray(collectionsOverride) ? collectionsOverride : null;
    if (!collections) {
      const stored = await storageGet(["cachedCollections"]);
      collections = Array.isArray(stored.cachedCollections) ? stored.cachedCollections : [];
    }
    const normalizedCols = normalizeCollections(collections);
    lastMenuCollections = normalizedCols;

    await contextMenusRemoveAll();

    const created = [];
    const seenIds = new Set();
    const addMenu = async (props) => {
      if (!props || !props.id || seenIds.has(props.id)) return;
      seenIds.add(props.id);
      await contextMenusCreate(props);
      created.push(props);
    };

    await addMenu({
      id: MENU_IDS.ROOT,
      title: "Save to Amethyst",
      contexts: ["all"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_PAGE,
      parentId: MENU_IDS.ROOT,
      title: "Save page",
      contexts: ["page", "selection", "link", "image", "video", "audio"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_SELECTION_NOTE,
      parentId: MENU_IDS.ROOT,
      title: "Save selection as note",
      contexts: ["selection"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_SELECTION_LINK,
      parentId: MENU_IDS.ROOT,
      title: "Save selection with link",
      contexts: ["selection"],
    });

    await addMenu({
      id: MENU_IDS.SEP_PRIMARY,
      parentId: MENU_IDS.ROOT,
      type: "separator",
      contexts: ["page", "selection", "link", "image", "video", "audio"],
    });

    await addMenu({
      id: MENU_IDS.ASK_AGENT,
      parentId: MENU_IDS.ROOT,
      title: "Ask Agent about selection",
      contexts: ["selection"],
    });

    await addMenu({
      id: MENU_IDS.ADD_TO_COLLECTION,
      parentId: MENU_IDS.ROOT,
      title: "Add to collection…",
      contexts: ["page", "selection", "link", "image", "video", "audio"],
    });

    if (normalizedCols.length === 0) {
      await addMenu({
        id: MENU_IDS.NO_COLLECTIONS,
        parentId: MENU_IDS.ADD_TO_COLLECTION,
        title: "No collections yet",
        enabled: false,
        contexts: ["page", "selection", "link", "image", "video", "audio"],
      });
    } else {
      for (const col of normalizedCols) {
        await addMenu({
          id: `${COLLECTION_MENU_PREFIX}${col.id}`,
          parentId: MENU_IDS.ADD_TO_COLLECTION,
          title: col.title,
          contexts: ["page", "selection", "link", "image", "video", "audio"],
        });
      }
    }

    await addMenu({
      id: MENU_IDS.SEP_MEDIA,
      parentId: MENU_IDS.ROOT,
      type: "separator",
      contexts: ["link", "image", "video", "audio"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_LINK,
      parentId: MENU_IDS.ROOT,
      title: "Save link",
      contexts: ["link"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_IMAGE,
      parentId: MENU_IDS.ROOT,
      title: "Save image",
      contexts: ["image"],
    });

    await addMenu({
      id: MENU_IDS.SAVE_VIDEO,
      parentId: MENU_IDS.ROOT,
      title: "Save video",
      contexts: ["video", "audio"],
    });

    await addMenu({
      id: MENU_IDS.SEP_OPTIONS,
      parentId: MENU_IDS.ROOT,
      type: "separator",
      contexts: ["all"],
    });

    await addMenu({
      id: MENU_IDS.EXTENSION_OPTIONS,
      parentId: MENU_IDS.ROOT,
      title: "Extension options",
      contexts: ["all"],
    });

    return created;
  };

  const next = menuSetupQueue.then(run, run);
  menuSetupQueue = next.catch(() => []);
  return next;
}

function buildSelectionNotePayload(mode, info, tab, extra = {}) {
  const pageUrl = info.pageUrl || (tab && tab.url) || "";
  const pageTitle = (tab && tab.title) || pageUrl;
  const selectionText = String(info.selectionText || "").trim();

  if (typeof Shared.buildCapturePayload === "function") {
    return Shared.buildCapturePayload({
      mode,
      selectionText,
      pageUrl,
      pageTitle,
      ...extra,
    });
  }
  return {
    kind: "note",
    title: pageTitle || "Note",
    text: selectionText,
    extra_data: {
      capture_mode: mode,
      source_url: pageUrl,
      source_title: pageTitle,
      selection_text: selectionText,
    },
  };
}

/**
 * Handle Context Menu click actions.
 */
async function handleContextMenuClick(info, tab) {
  if (!info || !info.menuItemId) return null;
  const menuId = String(info.menuItemId);
  const tabId = tab && tab.id !== undefined ? tab.id : undefined;
  const pageUrl = info.pageUrl || (tab && tab.url) || "";
  const pageTitle = (tab && tab.title) || pageUrl;

  if (menuId === MENU_IDS.EXTENSION_OPTIONS) {
    return openOptions();
  }

  if (menuId === MENU_IDS.ASK_AGENT) {
    return openAskAgent({
      selectionText: info.selectionText || "",
      pageTitle,
      pageUrl,
    });
  }

  if (menuId === MENU_IDS.SAVE_PAGE) {
    return captureContent(
      {
        url: pageUrl,
        title: pageTitle,
        kind: "article",
      },
      tabId,
      { pageUrl }
    );
  }

  if (menuId === MENU_IDS.SAVE_SELECTION_NOTE) {
    const payload = buildSelectionNotePayload("note", info, tab);
    return captureContent(payload, tabId, {
      selectionText: info.selectionText || "",
      pageUrl,
    });
  }

  if (menuId === MENU_IDS.SAVE_SELECTION_LINK) {
    const payload = buildSelectionNotePayload("quote", info, tab);
    return captureContent(payload, tabId, {
      selectionText: info.selectionText || "",
      pageUrl,
    });
  }

  if (menuId === MENU_IDS.SAVE_LINK) {
    return captureContent(
      {
        url: info.linkUrl,
        title: info.selectionText || info.linkUrl,
        kind: "article",
        notes: pageUrl ? `Referenced from ${pageUrl}` : undefined,
      },
      tabId,
      { pageUrl: info.linkUrl || pageUrl }
    );
  }

  if (menuId === MENU_IDS.SAVE_IMAGE) {
    return captureContent(
      {
        url: info.srcUrl,
        title: tab && tab.title ? `Image: ${tab.title}` : info.srcUrl,
        kind: "other",
        notes: pageUrl ? `Image source: ${pageUrl}` : undefined,
      },
      tabId,
      { pageUrl: info.srcUrl || pageUrl }
    );
  }

  if (menuId === MENU_IDS.SAVE_VIDEO) {
    return captureContent(
      {
        url: info.srcUrl || pageUrl,
        title: (tab && tab.title) || "Video capture",
        kind: "video",
        notes: pageUrl ? `Media source: ${pageUrl}` : undefined,
      },
      tabId,
      { pageUrl: info.srcUrl || pageUrl }
    );
  }

  if (menuId.startsWith(COLLECTION_MENU_PREFIX)) {
    const rawColId = menuId.slice(COLLECTION_MENU_PREFIX.length);
    if (!rawColId) return null;
    let cols = lastMenuCollections;
    if (!cols || cols.length === 0) {
      const stored = await storageGet(["cachedCollections"]);
      cols = Array.isArray(stored.cachedCollections) ? stored.cachedCollections : [];
    }
    const matched = cols.find((col) => col && String(col.id) === rawColId);
    const numericId = Number(rawColId);
    const collectionId = matched ? matched.id : Number.isFinite(numericId) ? numericId : rawColId;
    const collectionTitle = matched ? matched.title : "";

    if (info.selectionText && String(info.selectionText).trim()) {
      const payload = buildSelectionNotePayload("highlight", info, tab, {
        collectionId,
        collectionTitle,
      });
      return captureContent(payload, tabId, {
        selectionText: info.selectionText,
        collectionTitle,
        pageUrl,
      });
    }

    if (info.linkUrl) {
      return captureContent(
        {
          url: info.linkUrl,
          title: info.linkUrl,
          kind: "article",
          collection_id: collectionId,
          ...(collectionTitle ? { collection: collectionTitle } : {}),
          notes: pageUrl ? `Referenced from ${pageUrl}` : undefined,
        },
        tabId,
        { collectionTitle, pageUrl: info.linkUrl }
      );
    }

    if (info.srcUrl) {
      const isVideoOrAudio = info.mediaType === "video" || info.mediaType === "audio";
      return captureContent(
        {
          url: info.srcUrl,
          title: (tab && tab.title) || info.srcUrl,
          kind: isVideoOrAudio ? "video" : "other",
          collection_id: collectionId,
          ...(collectionTitle ? { collection: collectionTitle } : {}),
          notes: pageUrl ? `Media source: ${pageUrl}` : undefined,
        },
        tabId,
        { collectionTitle, pageUrl: info.srcUrl }
      );
    }

    return captureContent(
      {
        url: pageUrl,
        title: pageTitle,
        kind: "article",
        collection_id: collectionId,
        ...(collectionTitle ? { collection: collectionTitle } : {}),
      },
      tabId,
      { collectionTitle, pageUrl }
    );
  }

  return null;
}

/**
 * Handle Keyboard Commands.
 */
async function handleCommand(command) {
  if (command !== "save-current-page") return null;
  const [tab] = await tabsQuery({ active: true, currentWindow: true });
  if (tab && tab.url) {
    return captureContent(
      { url: tab.url, title: tab.title || tab.url, kind: "article" },
      tab.id,
      { pageUrl: tab.url }
    );
  }
  return null;
}

/**
 * Handle runtime messages from Content Script, Popup, and Options pages.
 */
async function handleRuntimeMessage(message, sender) {
  if (!message || typeof message !== "object" || !message.action) {
    return null;
  }

  const tabId = sender && sender.tab ? sender.tab.id : undefined;

  switch (message.action) {
    case "capture":
      return captureContent(message.payload || {}, tabId, {
        highlight: message.highlight || null,
        suppressTabNotify:
          message.notifyTab === false
            ? true
            : message.notifyTab === true
              ? false
              : Boolean(sender && sender.tab),
        selectionText:
          message.selectionText ||
          (message.payload &&
            message.payload.extra_data &&
            message.payload.extra_data.selection_text) ||
          "",
        collectionTitle:
          message.collectionTitle ||
          (message.highlight && message.highlight.collectionTitle) ||
          (message.payload && message.payload.collection) ||
          (message.payload &&
            message.payload.extra_data &&
            message.payload.extra_data.collection_title) ||
          "",
        pageUrl:
          message.pageUrl ||
          (message.highlight && message.highlight.url) ||
          (message.payload &&
            message.payload.extra_data &&
            message.payload.extra_data.source_url) ||
          (message.payload && message.payload.url) ||
          "",
      });

    case "undo-capture":
      return undoCapture(
        {
          itemId: message.itemId ?? null,
          queuedKey: message.queuedKey ?? null,
          highlightId: message.highlightId ?? null,
          pageUrl: message.pageUrl || "",
        },
        tabId
      );

    case "get-metadata-bundle":
      return getMetadataBundle();

    case "create-collection":
      return createCollection(message.title);

    case "open-in-amethyst":
      return openLibraryItem(message.itemId ?? null);

    case "open-ask-agent":
      return openAskAgent(message);

    case "open-options":
      return openOptions();

    case "check-connection":
      return checkConnection();

    case "flush-queue":
      return flushOfflineQueue();

    case "retry-queue-item":
      return retryQueueItem(message.queuedKey);

    case "remove-queue-item":
      return removeQueueItem(message.queuedKey);

    default:
      return null;
  }
}

async function initializeWorker() {
  await setupContextMenus();
  getMetadataBundle().catch(() => {});
  flushOfflineQueue().catch(() => {});
}

function registerListeners() {
  const c = getChrome();
  if (!c) return;

  if (c.runtime && c.runtime.onInstalled && typeof c.runtime.onInstalled.addListener === "function") {
    c.runtime.onInstalled.addListener(() => {
      initializeWorker().catch(() => {});
    });
  }

  if (c.runtime && c.runtime.onStartup && typeof c.runtime.onStartup.addListener === "function") {
    c.runtime.onStartup.addListener(() => {
      initializeWorker().catch(() => {});
    });
  }

  if (c.contextMenus && c.contextMenus.onClicked && typeof c.contextMenus.onClicked.addListener === "function") {
    c.contextMenus.onClicked.addListener((info, tab) => {
      handleContextMenuClick(info, tab).catch(() => {});
    });
  }

  if (c.commands && c.commands.onCommand && typeof c.commands.onCommand.addListener === "function") {
    c.commands.onCommand.addListener((command) => {
      handleCommand(command).catch(() => {});
    });
  }

  if (c.runtime && c.runtime.onMessage && typeof c.runtime.onMessage.addListener === "function") {
    const asyncActions = new Set([
      "capture",
      "undo-capture",
      "get-metadata-bundle",
      "create-collection",
      "open-in-amethyst",
      "open-ask-agent",
      "open-options",
      "check-connection",
      "flush-queue",
      "retry-queue-item",
      "remove-queue-item",
    ]);

    c.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || typeof message !== "object" || !asyncActions.has(message.action)) {
        return false;
      }
      handleRuntimeMessage(message, sender)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            success: false,
            error: String(err && err.message ? err.message : err),
          })
        );
      return true;
    });
  }
}

registerListeners();

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DEFAULT_SERVERS,
    MENU_IDS,
    getConfig,
    resolveAppUrl,
    probeServer,
    resolveServerUrl,
    checkConnection,
    captureContent,
    undoCapture,
    enqueueOffline,
    flushOfflineQueue,
    retryQueueItem,
    removeQueueItem,
    getMetadataBundle,
    createCollection,
    openLibraryItem,
    openAskAgent,
    openOptions,
    setupContextMenus,
    handleContextMenuClick,
    handleCommand,
    handleRuntimeMessage,
  };
}
