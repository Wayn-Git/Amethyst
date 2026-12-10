import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../../apps/extension/lib/shared.js");

function createChromeMock() {
  const storage = {};
  const sentMessages = [];
  const createdTabs = [];
  const notifications = [];
  const menuItems = [];
  const badge = { text: "", color: "" };
  const listeners = {
    onInstalled: [],
    onStartup: [],
    onMenuClicked: [],
    onCommand: [],
    onMessage: [],
  };
  let openTabs = [];
  let optionsOpenedCount = 0;

  const chromeMock = {
    runtime: {
      lastError: null,
      getURL(path) {
        return `chrome-extension://test-id/${path}`;
      },
      openOptionsPage() {
        optionsOpenedCount += 1;
      },
      onInstalled: {
        addListener(fn) {
          listeners.onInstalled.push(fn);
        },
      },
      onStartup: {
        addListener(fn) {
          listeners.onStartup.push(fn);
        },
      },
      onMessage: {
        addListener(fn) {
          listeners.onMessage.push(fn);
        },
      },
    },
    storage: {
      local: {
        get(keys, cb) {
          let result = {};
          if (keys === null || keys === undefined) {
            result = { ...storage };
          } else if (typeof keys === "string") {
            if (keys in storage) result[keys] = storage[keys];
          } else if (Array.isArray(keys)) {
            for (const k of keys) {
              if (k in storage) result[k] = storage[k];
            }
          } else if (typeof keys === "object") {
            result = { ...keys };
            for (const k of Object.keys(keys)) {
              if (k in storage) result[k] = storage[k];
            }
          }
          if (typeof cb === "function") cb(result);
          return Promise.resolve(result);
        },
        set(items, cb) {
          Object.assign(storage, items);
          if (typeof cb === "function") cb();
          return Promise.resolve();
        },
      },
    },
    tabs: {
      async sendMessage(tabId, message) {
        sentMessages.push({ tabId, message });
        return { received: true };
      },
      async query(queryInfo = {}) {
        if (queryInfo.active) {
          return openTabs.filter((t) => t.active);
        }
        return openTabs.slice();
      },
      async create(props) {
        const tab = { id: createdTabs.length + 100, ...props };
        createdTabs.push(tab);
        return tab;
      },
    },
    contextMenus: {
      removeAll(cb) {
        // Yield slightly to expose concurrency races if setupContextMenus isn't serialized
        return new Promise((resolve) => {
          setTimeout(() => {
            menuItems.length = 0;
            if (typeof cb === "function") cb();
            resolve();
          }, 5);
        });
      },
      create(props, cb) {
        if (menuItems.some((m) => m.id === props.id)) {
          const err = new Error(`Duplicate menu id: ${props.id}`);
          chromeMock.runtime.lastError = err;
          if (typeof cb === "function") cb();
          chromeMock.runtime.lastError = null;
          throw err;
        }
        menuItems.push(props);
        if (typeof cb === "function") cb();
      },
      onClicked: {
        addListener(fn) {
          listeners.onMenuClicked.push(fn);
        },
      },
    },
    commands: {
      onCommand: {
        addListener(fn) {
          listeners.onCommand.push(fn);
        },
      },
    },
    action: {
      setBadgeText({ text }) {
        badge.text = text;
      },
      setBadgeBackgroundColor({ color }) {
        badge.color = color;
      },
    },
    notifications: {
      create(opts) {
        notifications.push(opts);
      },
    },
    __reset(initialStorage = {}, tabs = []) {
      for (const k of Object.keys(storage)) delete storage[k];
      Object.assign(storage, initialStorage);
      sentMessages.length = 0;
      createdTabs.length = 0;
      notifications.length = 0;
      menuItems.length = 0;
      badge.text = "";
      badge.color = "";
      openTabs = tabs;
      optionsOpenedCount = 0;
    },
    __state() {
      return {
        storage,
        sentMessages,
        createdTabs,
        notifications,
        menuItems,
        badge,
        listeners,
        get optionsOpenedCount() {
          return optionsOpenedCount;
        },
      };
    },
  };

  return chromeMock;
}

const chromeMock = createChromeMock();
globalThis.chrome = chromeMock;
globalThis.AmethystExtShared = shared;

const bg = require("../../apps/extension/background.js");

beforeEach(() => {
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    deviceToken: "tok-secret",
  });
});

test("captureContent extracts top-level id from POST /api/library and notifies tab with apply-highlight and show-toast", async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts });
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 105, title: "Quiet software" }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const payload = shared.buildCapturePayload({
    mode: "highlight",
    selectionText: "Software that respects you saves what matters.",
    pageUrl: "https://example.com/essays/quiet",
    pageTitle: "Quiet software",
    collectionId: 1,
    collectionTitle: "Reading",
  });

  const res = await bg.captureContent(payload, 7);

  assert.equal(res.success, true);
  assert.equal(res.itemId, 105);
  assert.equal(res.item.id, 105);
  assert.equal(res.collectionTitle, "Reading");

  const postCall = fetchCalls.find((c) => c.url.endsWith("/api/library"));
  assert.ok(postCall);
  assert.equal(postCall.opts.headers["Authorization"], "Bearer tok-secret");
  assert.equal(postCall.opts.headers["x-amethyst-device-token"], "tok-secret");

  const state = chromeMock.__state();
  const applyMsg = state.sentMessages.find((m) => m.tabId === 7 && m.message.action === "apply-highlight");
  const toastMsg = state.sentMessages.find((m) => m.tabId === 7 && m.message.action === "show-toast");
  assert.ok(applyMsg, "expected apply-highlight message");
  assert.equal(applyMsg.message.itemId, 105);
  assert.ok(toastMsg, "expected show-toast message");
  assert.equal(toastMsg.message.data.status, "success");
  assert.equal(toastMsg.message.data.itemId, 105);
  assert.equal(toastMsg.message.data.collectionTitle, "Reading");
});

test("undoCapture with itemId sends DELETE /api/library/105 and notifies tab remove-highlight", async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url, opts });
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library/105") && opts.method === "DELETE") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: "deleted", id: 105 }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await bg.undoCapture(
    {
      itemId: 105,
      highlightId: "hl-105",
      pageUrl: "https://example.com/essays/quiet",
    },
    7
  );

  assert.equal(res.success, true);
  const delCall = fetchCalls.find((c) => c.opts.method === "DELETE");
  assert.ok(delCall);
  assert.equal(delCall.url, "http://127.0.0.1:8000/api/library/105");
  assert.equal(delCall.opts.headers["Authorization"], "Bearer tok-secret");

  const removeMsg = chromeMock
    .__state()
    .sentMessages.find((m) => m.tabId === 7 && m.message.action === "remove-highlight");
  assert.ok(removeMsg);
  assert.equal(removeMsg.message.highlightId, "hl-105");
});

test("offline captureContent queues with queuedKey and undoCapture removes it while offline", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };

  const payload = shared.buildCapturePayload({
    mode: "note",
    selectionText: "A saved link is worth more than a bookmark.",
    pageUrl: "https://example.com/essays/quiet",
    pageTitle: "Quiet software",
  });

  const capRes = await bg.captureContent(payload, 9);
  assert.equal(capRes.queued, true);
  assert.equal(capRes.success, false);
  assert.ok(capRes.queuedKey, "expected queuedKey");

  const stateAfterCap = chromeMock.__state();
  assert.equal(stateAfterCap.storage.offlineQueue.length, 1);
  assert.equal(stateAfterCap.storage.offlineQueue[0].queuedKey, capRes.queuedKey);

  const toastMsg = stateAfterCap.sentMessages.find(
    (m) => m.tabId === 9 && m.message.action === "show-toast"
  );
  assert.ok(toastMsg);
  assert.equal(toastMsg.message.data.status, "queued");
  assert.equal(toastMsg.message.data.queuedKey, capRes.queuedKey);

  const undoRes = await bg.undoCapture(
    {
      queuedKey: capRes.queuedKey,
      highlightId: "hl-q1",
      pageUrl: "https://example.com/essays/quiet",
    },
    9
  );
  assert.equal(undoRes.success, true);
  assert.equal(chromeMock.__state().storage.offlineQueue.length, 0);

  const removeMsg = chromeMock
    .__state()
    .sentMessages.find((m) => m.tabId === 9 && m.message.action === "remove-highlight");
  assert.ok(removeMsg);
});

test("flushOfflineQueue posts queued item, hydrates savedHighlightsByUrl itemId=202, and notifies matching open tabs", async () => {
  const url = "https://example.com/essays/quiet";
  const urlKey = shared.normalizeUrlKey(url);
  chromeMock.__reset(
    {
      serverUrl: "http://127.0.0.1:8000",
      deviceToken: "tok-secret",
      offlineQueue: [
        {
          queuedKey: "q-abc",
          highlightId: "hl-abc",
          pageUrl: url,
          collectionTitle: "Reading",
          payload: { kind: "note", title: "Queued note", text: "Hello" },
          queuedAt: 1700000000000,
        },
      ],
      savedHighlightsByUrl: {
        [urlKey]: [
          {
            highlightId: "hl-abc",
            itemId: null,
            queuedKey: "q-abc",
            url,
            exact: "Hello",
            prefix: "",
            suffix: "",
            collectionTitle: "Reading",
          },
        ],
      },
    },
    [{ id: 21, url: `${url}#section-1`, active: true }]
  );

  globalThis.fetch = async (reqUrl, opts = {}) => {
    if (reqUrl.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (reqUrl.endsWith("/api/library") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 202, title: "Queued note" }),
      };
    }
    throw new Error(`Unexpected fetch: ${reqUrl}`);
  };

  const flushRes = await bg.flushOfflineQueue();
  assert.equal(flushRes.flushed, 1);
  assert.equal(flushRes.remaining, 0);

  const state = chromeMock.__state();
  assert.equal(state.storage.offlineQueue.length, 0);
  const hydrated = state.storage.savedHighlightsByUrl[urlKey][0];
  assert.equal(hydrated.itemId, 202);
  assert.equal(hydrated.queuedKey, null);

  const hydrateMsg = state.sentMessages.find(
    (m) => m.tabId === 21 && m.message.action === "hydrate-highlight"
  );
  assert.ok(hydrateMsg, "expected hydrate-highlight on matching open tab");
  assert.equal(hydrateMsg.message.itemId, 202);
  assert.equal(hydrateMsg.message.queuedKey, "q-abc");
});

test("setupContextMenus builds parent, selection/page/collection/media/options items without duplicate IDs under concurrent refreshes", async () => {
  const collections = [
    { id: 1, title: "Reading" },
    { id: 2, title: "Ideas" },
  ];

  await Promise.all([
    bg.setupContextMenus(collections),
    bg.setupContextMenus(collections),
    bg.setupContextMenus(collections),
  ]);

  const items = chromeMock.__state().menuItems;
  const ids = items.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, "menu IDs must be unique");

  const titles = items.map((m) => m.title).filter(Boolean);
  assert.ok(titles.includes("Save to Amethyst"));
  assert.ok(titles.includes("Save page"));
  assert.ok(titles.includes("Save selection as note"));
  assert.ok(titles.includes("Save selection with link"));
  assert.ok(titles.includes("Ask Agent about selection"));
  assert.ok(titles.includes("Add to collection…"));
  assert.ok(titles.includes("Reading"));
  assert.ok(titles.includes("Ideas"));
  assert.ok(titles.includes("Extension options"));

  const colParent = items.find((m) => m.title === "Add to collection…");
  assert.ok(colParent);
  const readingItem = items.find((m) => m.title === "Reading");
  const ideasItem = items.find((m) => m.title === "Ideas");
  assert.equal(readingItem.parentId, colParent.id);
  assert.equal(ideasItem.parentId, colParent.id);

  const mediaContexts = items.flatMap((m) => m.contexts || []);
  assert.ok(mediaContexts.includes("image"));
  assert.ok(mediaContexts.includes("link"));
  assert.ok(mediaContexts.includes("video"));
});

test("resolveAppUrl, openAskAgent, and openLibraryItem route to appUrl /chat?prompt= and /library?item=", async () => {
  assert.equal(
    bg.resolveAppUrl({ appUrl: "http://localhost:5173/" }, "http://127.0.0.1:8000"),
    "http://localhost:5173"
  );
  assert.equal(
    bg.resolveAppUrl({ appUrl: "   " }, "http://127.0.0.1:8000/"),
    "http://127.0.0.1:8000"
  );

  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    appUrl: "http://localhost:5173",
  });

  await bg.openAskAgent({
    selectionText: "Quiet software wins.",
    pageTitle: "Essay",
    pageUrl: "https://example.com/quiet",
  });
  await bg.openLibraryItem(105);

  const tabs = chromeMock.__state().createdTabs;
  assert.equal(tabs.length, 2);
  assert.ok(tabs[0].url.startsWith("http://localhost:5173/chat?prompt="));
  assert.match(decodeURIComponent(tabs[0].url), /Quiet software wins\./);
  assert.equal(tabs[1].url, "http://localhost:5173/library?item=105");
});

test("getMetadataBundle fetches lists and tags, caches them, and falls back to cache offline", async () => {
  globalThis.fetch = async (url) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library/lists")) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 1, title: "Reading" }],
      };
    }
    if (url.endsWith("/api/library/tags")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ tags: [{ name: "design", count: 4 }], total: 1 }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const online = await bg.getMetadataBundle();
  assert.equal(online.connected, true);
  assert.deepEqual(online.collections, [{ id: 1, title: "Reading" }]);
  assert.equal(online.tags.length, 1);
  assert.equal(online.serverUrl, "http://127.0.0.1:8000");

  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  const offline = await bg.getMetadataBundle();
  assert.equal(offline.connected, false);
  assert.deepEqual(offline.collections, [{ id: 1, title: "Reading" }]);
  assert.equal(offline.tags.length, 1);
});

test("createCollection creates list, updates cache and menus, and retry/remove queue item messages work", async () => {
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library/lists") && opts.method === "POST") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 9, title: "Calm Tech" }),
      };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: 303, title: "Retry item" }),
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const colRes = await bg.createCollection("Calm Tech");
  assert.equal(colRes.success, true);
  assert.deepEqual(colRes.collection, { id: 9, title: "Calm Tech" });
  assert.ok(
    chromeMock.__state().menuItems.some((m) => m.title === "Calm Tech"),
    "new collection should appear in context menu"
  );

  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    offlineQueue: [
      { queuedKey: "q-1", payload: { kind: "note", title: "Retry item", text: "A" } },
      { queuedKey: "q-2", payload: { kind: "note", title: "Keep item", text: "B" } },
    ],
  });

  const retryRes = await bg.retryQueueItem("q-1");
  assert.equal(retryRes.success, true);
  assert.equal(retryRes.itemId, 303);
  assert.equal(retryRes.remaining, 1);

  const removeRes = await bg.removeQueueItem("q-2");
  assert.equal(removeRes.success, true);
  assert.equal(removeRes.remaining, 0);
});

test("handleRuntimeMessage and handleContextMenuClick dispatch collection capture, ask-agent, and options cleanly", async () => {
  const postedBodies = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      postedBodies.push(JSON.parse(opts.body));
      return { ok: true, status: 201, json: async () => ({ id: 404, title: "Menu save" }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    appUrl: "http://localhost:5173",
    cachedCollections: [{ id: 1, title: "Reading" }],
  });

  await bg.setupContextMenus([{ id: 1, title: "Reading" }]);

  const menuCapture = await bg.handleContextMenuClick(
    {
      menuItemId: "amethyst-collection-1",
      selectionText: "Quiet tools stay out of the way.",
      pageUrl: "https://example.com/quiet",
    },
    { id: 15, title: "Why quiet software wins", url: "https://example.com/quiet" }
  );
  assert.equal(menuCapture.success, true);
  assert.equal(menuCapture.itemId, 404);
  assert.equal(menuCapture.collectionTitle, "Reading");
  assert.equal(postedBodies[0].collection_id, 1);

  const openRes = await bg.handleRuntimeMessage({ action: "open-in-amethyst", itemId: 404 }, {});
  assert.equal(openRes.ok, true);
  assert.equal(chromeMock.__state().createdTabs[0].url, "http://localhost:5173/library?item=404");

  const optsRes = await bg.handleRuntimeMessage({ action: "open-options" }, {});
  assert.equal(optsRes.ok, true);
  assert.equal(chromeMock.__state().optionsOpenedCount, 1);
});

test("flushOfflineQueue preserves 401/500 items and drops 400 validation errors", async () => {
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    offlineQueue: [
      { queuedKey: "q-400", payload: { kind: "note", title: "Bad" } },
      { queuedKey: "q-401", payload: { kind: "note", title: "Auth expired" } },
      { queuedKey: "q-500", payload: { kind: "note", title: "Server hiccup" } },
    ],
  });

  let postIndex = 0;
  const statuses = [400, 401, 500];
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      const status = statuses[postIndex++];
      return { ok: false, status, text: async () => `Error ${status}` };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await bg.flushOfflineQueue();
  assert.equal(res.flushed, 0);
  assert.equal(res.remaining, 2);
  assert.deepEqual(
    chromeMock.__state().storage.offlineQueue.map((q) => q.queuedKey),
    ["q-401", "q-500"]
  );
});

test("background.js imports cleanly in Node without globalThis.chrome", () => {
  const out = execFileSync(
    process.execPath,
    [
      "-e",
      "const bg = require('./apps/extension/background.js'); console.log(typeof bg.captureContent);",
    ],
    { encoding: "utf8" }
  );
  assert.equal(out.trim(), "function");
});

test("flushOfflineQueue preserves items enqueued concurrently mid-flush and serializes with retryQueueItem", async () => {
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    offlineQueue: [
      { queuedKey: "q-initial", payload: { kind: "note", title: "Initial", text: "1" } },
    ],
  });

  const postedTitles = [];
  let triggeredMidFlushEnqueue = false;

  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      const body = JSON.parse(opts.body);
      postedTitles.push(body.title);
      if (!triggeredMidFlushEnqueue) {
        triggeredMidFlushEnqueue = true;
        // Enqueue a brand new item while flushOfflineQueue is awaiting network I/O
        await bg.enqueueOffline({ kind: "note", title: "Concurrent", text: "2" }, { queuedKey: "q-concurrent" });
      }
      return { ok: true, status: 201, json: async () => ({ id: 501, title: body.title }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const [flushRes, retryRes] = await Promise.all([
    bg.flushOfflineQueue(),
    bg.retryQueueItem("q-initial"),
  ]);

  assert.equal(flushRes.flushed, 1);
  assert.equal(flushRes.remaining, 1);
  assert.equal(retryRes.success, false, "retryQueueItem should see q-initial already flushed, not double-POST");
  assert.deepEqual(postedTitles, ["Initial"]);

  const remainingKeys = chromeMock.__state().storage.offlineQueue.map((q) => q.queuedKey);
  assert.deepEqual(remainingKeys, ["q-concurrent"]);
});

test("runtime capture from sender.tab suppresses duplicate apply-highlight and show-toast while direct/context-menu capture notifies tab", async () => {
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      return { ok: true, status: 201, json: async () => ({ id: 601, title: "From content" }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await bg.handleRuntimeMessage(
    {
      action: "capture",
      payload: shared.buildCapturePayload({
        mode: "highlight",
        selectionText: "Content script owns its own toast",
        pageUrl: "https://example.com/post",
        pageTitle: "From content",
      }),
      highlight: {
        highlightId: "hl-content-1",
        exact: "Content script owns its own toast",
        prefix: "",
        suffix: "",
        url: "https://example.com/post",
      },
    },
    { tab: { id: 33 } }
  );

  assert.equal(res.success, true);
  assert.equal(res.itemId, 601);
  assert.equal(
    chromeMock.__state().sentMessages.length,
    0,
    "runtime capture from sender.tab must not double-send apply-highlight or show-toast"
  );

  const directRes = await bg.captureContent(
    shared.buildCapturePayload({
      mode: "highlight",
      selectionText: "Direct capture notifies tab",
      pageUrl: "https://example.com/post",
      pageTitle: "Direct",
    }),
    33
  );
  assert.equal(directRes.success, true);
  const actions = chromeMock.__state().sentMessages.map((m) => m.message.action);
  assert.deepEqual(actions, ["apply-highlight", "show-toast"]);
});

test("malformed 2xx JSON does not enqueue offline, undoCapture prunes by itemId, and checkConnection avoids redundant probe", async () => {
  let pingCount = 0;
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      pingCount += 1;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => {
          throw new SyntaxError("Unexpected end of JSON input");
        },
      };
    }
    if (url.endsWith("/api/library/777") && opts.method === "DELETE") {
      return { ok: true, status: 200, json: async () => ({ status: "deleted", id: 777 }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const conn = await bg.checkConnection();
  assert.equal(conn.connected, true);
  assert.equal(pingCount, 1, "checkConnection should not probe twice");

  const capRes = await bg.captureContent({ kind: "note", title: "Empty 201" });
  assert.equal(capRes.success, true);
  assert.equal(capRes.queued, false);
  assert.equal((chromeMock.__state().storage.offlineQueue || []).length, 0);

  const pageUrl = "https://example.com/undo-by-id";
  const urlKey = shared.normalizeUrlKey(pageUrl);
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    savedHighlightsByUrl: {
      [urlKey]: [
        { highlightId: "hl-777", itemId: 777, url: pageUrl, exact: "keep" },
        { highlightId: "hl-888", itemId: 888, url: pageUrl, exact: "other" },
      ],
    },
  });

  const undoRes = await bg.undoCapture({ itemId: 777, pageUrl }, 5);
  assert.equal(undoRes.success, true);
  const remaining = chromeMock.__state().storage.savedHighlightsByUrl[urlKey];
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].itemId, 888);
});

test("collection submenu respects mediaType video and ignores empty collection suffix", async () => {
  const posted = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      posted.push(JSON.parse(opts.body));
      return { ok: true, status: 201, json: async () => ({ id: 909, title: "Video" }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    cachedCollections: [{ id: 2, title: "Ideas" }],
  });
  await bg.setupContextMenus([{ id: 2, title: "Ideas" }]);

  const ignored = await bg.handleContextMenuClick({ menuItemId: "amethyst-collection-" }, { id: 1 });
  assert.equal(ignored, null);

  const vidRes = await bg.handleContextMenuClick(
    {
      menuItemId: "amethyst-collection-2",
      srcUrl: "https://example.com/clip.mp4",
      mediaType: "video",
      pageUrl: "https://example.com/watch",
    },
    { id: 1, title: "Watch page", url: "https://example.com/watch" }
  );
  assert.equal(vidRes.success, true);
  assert.equal(posted[0].kind, "video");
  assert.equal(posted[0].collection_id, 2);
});

test("runtime capture with notifyTab: false suppresses OS notification and tabsSendMessage", async () => {
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library") && opts.method === "POST") {
      return { ok: true, status: 201, json: async () => ({ id: 910, title: "Popup save" }) };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await bg.handleRuntimeMessage(
    {
      action: "capture",
      payload: { url: "https://example.com/popup", title: "Popup save", kind: "article" },
      notifyTab: false,
    },
    {}
  );

  assert.equal(res.success, true);
  assert.equal(res.itemId, 910);
  const state = chromeMock.__state();
  assert.equal(state.notifications.length, 0);
  assert.equal(state.sentMessages.length, 0);
});

test("flushOfflineQueue removes legacy queue entries lacking queuedKey across JSON round-trip storage reads", async () => {
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    offlineQueue: [
      {
        payload: { kind: "note", title: "Legacy note", text: "From older version" },
        queuedAt: 1700000001234,
        pageUrl: "https://example.com/legacy",
      },
    ],
  });

  // Simulate real Chrome storage.local.get returning freshly deserialized objects on every call
  const origGet = chromeMock.storage.local.get;
  chromeMock.storage.local.get = (keys, cb) => {
    return origGet(keys, null).then((raw) => {
      const cloned = JSON.parse(JSON.stringify(raw));
      if (typeof cb === "function") cb(cloned);
      return cloned;
    });
  };

  try {
    globalThis.fetch = async (url, opts = {}) => {
      if (url.endsWith("/api/ping")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (url.endsWith("/api/library") && opts.method === "POST") {
        return { ok: true, status: 201, json: async () => ({ id: 911, title: "Legacy note" }) };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const flushRes = await bg.flushOfflineQueue();
    assert.equal(flushRes.flushed, 1);
    assert.equal(flushRes.remaining, 0);
    assert.equal(chromeMock.__state().storage.offlineQueue.length, 0);
  } finally {
    chromeMock.storage.local.get = origGet;
  }
});

test("createCollection tolerates malformed 2xx JSON and removeQueueItem prunes savedHighlightsByUrl", async () => {
  globalThis.fetch = async (url, opts = {}) => {
    if (url.endsWith("/api/ping")) {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (url.endsWith("/api/library/lists") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => {
          throw new SyntaxError("Unexpected end of JSON input");
        },
      };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const pageUrl = "https://example.com/prune-queue";
  const urlKey = shared.normalizeUrlKey(pageUrl);
  chromeMock.__reset({
    serverUrl: "http://127.0.0.1:8000",
    offlineQueue: [
      { queuedKey: "q-prune", payload: { kind: "note", title: "Queued" } },
    ],
    savedHighlightsByUrl: {
      [urlKey]: [
        { highlightId: "hl-prune", queuedKey: "q-prune", itemId: null, url: pageUrl, exact: "x" },
      ],
    },
  });

  const colRes = await bg.createCollection("Fallback Col");
  assert.equal(colRes.success, true);
  assert.equal(colRes.collection.title, "Fallback Col");

  const rmRes = await bg.removeQueueItem("q-prune");
  assert.equal(rmRes.success, true);
  assert.equal(rmRes.remaining, 0);
  assert.equal(chromeMock.__state().storage.savedHighlightsByUrl[urlKey], undefined);
});
