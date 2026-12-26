import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";

const EXTENSION_DIR = fileURLToPath(new URL("../../apps/extension", import.meta.url));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const cacheRoot = join(process.env.HOME || "", ".cache", "ms-playwright");
  if (!existsSync(cacheRoot)) return null;
  const dirs = readdirSync(cacheRoot)
    .filter((d) => d.startsWith("chromium-") || d.startsWith("chromium_headless_shell-"))
    .sort((a, b) => {
      const aPrimary = a.startsWith("chromium-") ? 0 : 1;
      const bPrimary = b.startsWith("chromium-") ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.localeCompare(a);
    });
  for (const dir of dirs) {
    for (const candidate of [
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
      "chrome-headless-shell-linux64/chrome-headless-shell",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ]) {
      const exe = join(cacheRoot, dir, candidate);
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

function startExtensionServer() {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const relPath = reqUrl.pathname.replace(/^\/+/, "") || "popup/popup.html";
    const safePath = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
    const absPath = resolve(EXTENSION_DIR, safePath);

    if (!absPath.startsWith(resolve(EXTENSION_DIR)) || !existsSync(absPath)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }

    const ext = extname(absPath);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(readFileSync(absPath));
  });

  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

let browser;
let extServer;
let baseUrl;

test.before(async () => {
  const executablePath = findChromium();
  assert.ok(executablePath, "Chromium binary not found in ~/.cache/ms-playwright");
  browser = await chromium.launch({ executablePath, headless: true });
  const started = await startExtensionServer();
  extServer = started.server;
  baseUrl = started.baseUrl;
});

test.after(async () => {
  await browser?.close();
  if (extServer) {
    await new Promise((resolveClose) => extServer.close(resolveClose));
  }
});

async function installChromeMock(page, config = {}) {
  await page.addInitScript((init) => {
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const store = clone(init.storage || {});
    const collections = clone(init.collections || []);
    const tags = clone(init.tags || []);
    const activeTab = clone(
      init.activeTab || {
        id: 1,
        title: "Why quiet software wins",
        url: "https://example-journal.test/essays/quiet",
        favIconUrl: "",
      }
    );
    const tabSelection = clone(init.tabSelection || null);
    let connected = init.connected !== undefined ? init.connected : true;
    let captureBehavior = init.captureBehavior || "online";
    const metadataDelayMs = Number(init.metadataDelayMs || 0);
    const bundleServerUrl = init.bundleServerUrl || "";
    let nextCollectionId = 200;

    const sentRuntimeMessages = [];
    const sentTabMessages = [];
    const createdTabs = [];
    let optionsPageOpened = 0;
    const storageListeners = [];

    function notifyStorageChanged(changes) {
      for (const listener of storageListeners) {
        try {
          listener(clone(changes), "local");
        } catch {
          // ignore listener errors in mock
        }
      }
    }

    window.__extMock = {
      getStore: () => clone(store),
      getSentRuntimeMessages: () => clone(sentRuntimeMessages),
      getSentTabMessages: () => clone(sentTabMessages),
      getCreatedTabs: () => clone(createdTabs),
      getOptionsPageOpened: () => optionsPageOpened,
      setConnected: (val) => {
        connected = Boolean(val);
      },
      setCaptureBehavior: (val) => {
        captureBehavior = val;
      },
    };

    window.chrome = {
      runtime: {
        lastError: null,
        getURL(path) {
          return `${init.baseUrl}/${String(path || "").replace(/^\/+/, "")}`;
        },
        openOptionsPage() {
          optionsPageOpened += 1;
        },
        sendMessage(message, callback) {
          sentRuntimeMessages.push(clone(message));
          let response = { ok: true };

          if (message?.action === "check-connection") {
            response = {
              connected,
              serverUrl: store.serverUrl || "http://127.0.0.1:8000",
              appUrl: store.appUrl || store.serverUrl || "http://127.0.0.1:8000",
            };
          } else if (message?.action === "get-metadata-bundle") {
            response = {
              connected,
              collections: clone(collections),
              tags: clone(tags),
              serverUrl: bundleServerUrl || store.serverUrl || "http://127.0.0.1:8000",
              appUrl: store.appUrl || "http://127.0.0.1:8000",
            };
          } else if (message?.action === "create-collection") {
            if (!connected) {
              response = { success: false, collection: null, error: "Offline" };
            } else {
              const col = { id: nextCollectionId++, title: String(message.title || "").trim() };
              collections.push(col);
              store.cachedCollections = clone(collections);
              response = { success: true, collection: clone(col) };
            }
          } else if (message?.action === "capture") {
            if (captureBehavior === "queued") {
              const q = Array.isArray(store.offlineQueue) ? store.offlineQueue.slice() : [];
              const queuedKey = `q-${Date.now()}-${q.length + 1}`;
              q.push({
                queuedKey,
                payload: clone(message.payload),
                queuedAt: Date.now(),
                pageUrl: message.payload?.url || message.payload?.extra_data?.source_url || "",
                title: message.payload?.title || "Untitled",
                collectionTitle: message.payload?.collection || "",
              });
              store.offlineQueue = q;
              notifyStorageChanged({ offlineQueue: { newValue: clone(q) } });
              response = {
                success: false,
                queued: true,
                queuedKey,
                item: null,
                itemId: null,
              };
            } else if (captureBehavior === "error") {
              response = {
                success: false,
                queued: false,
                error: "Server returned 500",
              };
            } else {
              response = {
                success: true,
                queued: false,
                itemId: 901,
                item: { id: 901, title: message.payload?.title || "Saved" },
              };
            }
          } else if (message?.action === "open-in-amethyst") {
            const appUrl = store.appUrl || store.serverUrl || "http://127.0.0.1:8000";
            const url = message.itemId
              ? `${appUrl}/library?item=${encodeURIComponent(String(message.itemId))}`
              : `${appUrl}/library`;
            createdTabs.push({ url });
            response = { ok: true, url };
          } else if (message?.action === "open-ask-agent") {
            const appUrl = store.appUrl || store.serverUrl || "http://127.0.0.1:8000";
            const url = message.prompt
              ? `${appUrl}/chat?prompt=${encodeURIComponent(message.prompt)}`
              : `${appUrl}/chat`;
            createdTabs.push({ url });
            response = { ok: true, url };
          } else if (message?.action === "open-options") {
            optionsPageOpened += 1;
            response = { ok: true };
          } else if (message?.action === "flush-queue") {
            if (!connected) {
              const q = Array.isArray(store.offlineQueue) ? store.offlineQueue : [];
              response = { flushed: 0, remaining: q.length };
            } else {
              const q = Array.isArray(store.offlineQueue) ? store.offlineQueue : [];
              const count = q.length;
              store.offlineQueue = [];
              notifyStorageChanged({ offlineQueue: { newValue: [] } });
              response = { flushed: count, remaining: 0 };
            }
          } else if (message?.action === "retry-queue-item") {
            if (!connected) {
              const q = Array.isArray(store.offlineQueue) ? store.offlineQueue : [];
              response = { success: false, error: "Still offline", remaining: q.length };
            } else {
              const q = Array.isArray(store.offlineQueue) ? store.offlineQueue : [];
              const nextQ = q.filter((item) => item.queuedKey !== message.queuedKey);
              store.offlineQueue = nextQ;
              notifyStorageChanged({ offlineQueue: { newValue: clone(nextQ) } });
              response = { success: true, itemId: 902, remaining: nextQ.length };
            }
          } else if (message?.action === "remove-queue-item") {
            const q = Array.isArray(store.offlineQueue) ? store.offlineQueue : [];
            const nextQ = q.filter((item) => item.queuedKey !== message.queuedKey);
            store.offlineQueue = nextQ;
            notifyStorageChanged({ offlineQueue: { newValue: clone(nextQ) } });
            response = { success: true, remaining: nextQ.length };
          }

          const delay = message?.action === "get-metadata-bundle" ? metadataDelayMs : 0;
          if (typeof callback === "function") {
            setTimeout(() => callback(clone(response)), delay);
            return undefined;
          }
          if (delay > 0) {
            return new Promise((resolve) => setTimeout(() => resolve(clone(response)), delay));
          }
          return Promise.resolve(clone(response));
        },
      },
      tabs: {
        query(_queryInfo, callback) {
          const tabs = activeTab ? [clone(activeTab)] : [];
          if (typeof callback === "function") {
            setTimeout(() => callback(tabs), 0);
            return undefined;
          }
          return Promise.resolve(tabs);
        },
        sendMessage(tabId, msg, callback) {
          sentTabMessages.push({ tabId, msg: clone(msg) });
          const resp = msg?.action === "get-selection" ? clone(tabSelection) : null;
          if (typeof callback === "function") {
            setTimeout(() => callback(resp), 0);
            return undefined;
          }
          return Promise.resolve(resp);
        },
        create(props, callback) {
          createdTabs.push(clone(props));
          const created = { id: 99, url: props?.url || "" };
          if (typeof callback === "function") {
            setTimeout(() => callback(created), 0);
            return undefined;
          }
          return Promise.resolve(created);
        },
      },
      storage: {
        local: {
          get(keys, callback) {
            let out = {};
            if (keys === null || keys === undefined) {
              out = clone(store);
            } else if (Array.isArray(keys)) {
              for (const k of keys) {
                if (k in store) out[k] = clone(store[k]);
              }
            } else if (typeof keys === "string") {
              if (keys in store) out[keys] = clone(store[keys]);
            } else if (typeof keys === "object") {
              for (const [k, defVal] of Object.entries(keys)) {
                out[k] = k in store ? clone(store[k]) : clone(defVal);
              }
            }
            if (typeof callback === "function") {
              setTimeout(() => callback(out), 0);
              return undefined;
            }
            return Promise.resolve(out);
          },
          set(items, callback) {
            const changes = {};
            for (const [k, v] of Object.entries(items || {})) {
              changes[k] = { oldValue: clone(store[k]), newValue: clone(v) };
              store[k] = clone(v);
            }
            notifyStorageChanged(changes);
            if (typeof callback === "function") {
              setTimeout(() => callback(), 0);
              return undefined;
            }
            return Promise.resolve();
          },
        },
        onChanged: {
          addListener(fn) {
            storageListeners.push(fn);
          },
        },
      },
    };
  }, { ...config, baseUrl });
}

test("popup.html renders redesigned layout within 360px, captures selection/collection/tags, and wires footer", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 580 } });
  await installChromeMock(page, {
    storage: {
      serverUrl: "http://127.0.0.1:8000",
      appUrl: "http://127.0.0.1:5173",
      defaultCollectionId: 1,
      offlineQueue: [
        {
          queuedKey: "q-1",
          title: "Queued article",
          pageUrl: "https://example.com/queued",
          queuedAt: Date.now() - 60000,
          payload: { url: "https://example.com/queued", title: "Queued article" },
        },
      ],
    },
    collections: [
      { id: 1, title: "Reading" },
      { id: 2, title: "Ideas" },
    ],
    tags: ["design", "essays"],
    activeTab: {
      id: 42,
      title: "Why quiet software wins — A very long article title that must clamp cleanly without horizontal scroll",
      url: "https://example-journal.test/essays/why-quiet-software-wins?ref=long_query_param_for_truncation_test",
      favIconUrl: "javascript:alert(1)",
    },
    tabSelection: {
      text: "Software that respects you saves what matters and then gets out of the way.",
      title: "Why quiet software wins",
      url: "https://example-journal.test/essays/why-quiet-software-wins",
      siteName: "Example Journal",
      favicon: "javascript:alert(1)",
    },
    connected: true,
  });

  await page.goto(`${baseUrl}/popup/popup.html`, { waitUntil: "networkidle" });

  // Verify popup fits within 360px with zero horizontal overflow
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(scrollWidth <= 360, `Expected scrollWidth <= 360, got ${scrollWidth}`);

  // Verify unsafe javascript: favicon was NOT rendered as an <img src="javascript:...">
  const unsafeImgCount = await page.locator('img[src^="javascript:"]').count();
  assert.equal(unsafeImgCount, 0);

  // Verify Connection pill
  await page.locator("#connection-status").waitFor({ state: "visible" });
  const connText = await page.locator("#connection-status").textContent();
  assert.match(connText || "", /Connected/i);

  // Verify From card
  const pageTitle = await page.locator("#page-title").textContent();
  assert.match(pageTitle || "", /Why quiet software wins/);
  const pageUrl = await page.locator("#page-url").textContent();
  assert.match(pageUrl || "", /example-journal\.test/);

  // Verify active selection excerpt
  const selExcerpt = page.locator("#selection-excerpt");
  await selExcerpt.waitFor({ state: "visible" });
  assert.match((await selExcerpt.textContent()) || "", /Software that respects you saves what matters/);

  // Verify kind pills: Auto, Article, Video, Paper, Note & ArrowLeft/ArrowRight navigation
  for (const label of ["Auto", "Article", "Video", "Paper", "Note"]) {
    const pill = page.locator('[data-role="kind-pill"]', { hasText: label });
    assert.equal(await pill.count(), 1, `Missing kind pill: ${label}`);
  }
  const autoPill = page.locator('[data-role="kind-pill"]', { hasText: "Auto" });
  await autoPill.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await page.locator('[data-role="kind-pill"]', { hasText: "Article" }).getAttribute("aria-checked"),
    "true"
  );
  await page.keyboard.press("ArrowLeft");
  assert.equal(await autoPill.getAttribute("aria-checked"), "true");

  // Verify collection chips + "+ New" and tag chips + "+ Tag"
  await page.locator('[data-collection-id="1"]').waitFor({ state: "visible" });
  await page.locator('[data-collection-id="2"]').waitFor({ state: "visible" });
  await page.locator('[data-action="add-collection-toggle"]').waitFor({ state: "visible" });
  await page.locator('[data-tag="design"]').waitFor({ state: "visible" });
  await page.locator('[data-action="add-tag-toggle"]').waitFor({ state: "visible" });

  // Verify quick note input, Save to Library, Ask Agent, and footer controls
  await page.locator("#capture-note").waitFor({ state: "visible" });
  await page.locator("#save-btn", { hasText: "Save to Library" }).waitFor({ state: "visible" });
  await page.locator("#ask-agent-btn", { hasText: "Ask Agent" }).waitFor({ state: "visible" });
  await page.locator("#open-library-link", { hasText: "Open Library" }).waitFor({ state: "visible" });
  const queueBadgeText = await page.locator("#queue-badge").textContent();
  assert.match(queueBadgeText || "", /1/);
  await page.locator("#open-options-link", { hasText: "Settings" }).waitFor({ state: "visible" });

  // Select collection 2 ("Ideas")
  await page.locator('[data-collection-id="2"]').click();

  // Add #research tag via + Tag
  await page.locator('[data-action="add-tag-toggle"]').click();
  const tagInput = page.locator('[data-role="new-tag-input"]');
  await tagInput.fill("#research");
  await tagInput.press("Enter");
  await page.locator('[data-tag="research"]').waitFor({ state: "visible" });

  // Enter quick note and click Save to Library
  await page.locator("#capture-note").fill("Important calm software principle");
  await page.locator("#save-btn").click();

  // Wait for feedback banner
  await page.locator("#feedback-msg").waitFor({ state: "visible" });
  assert.match((await page.locator("#feedback-msg").textContent()) || "", /Saved/i);

  const runtimeMessages = await page.evaluate(() => window.__extMock.getSentRuntimeMessages());
  const captureMsg = runtimeMessages.find((m) => m.action === "capture");
  assert.ok(captureMsg, "Expected capture message to be sent");
  assert.equal(captureMsg.payload.collection_id, 2);
  assert.deepEqual(captureMsg.payload.tags, ["research"]);
  assert.match(captureMsg.payload.notes || "", /Important calm software principle/);

  // Test + New collection creation
  await page.locator('[data-action="add-collection-toggle"]').click();
  const colInput = page.locator('[data-role="new-collection-input"]');
  await colInput.fill("Systems");
  await colInput.press("Enter");
  await page.locator("#collection-chips", { hasText: "Systems" }).waitFor({ state: "visible" });

  // Test Ask Agent, Open Library, Queue Badge, Settings
  await page.locator("#ask-agent-btn").click();
  await page.locator("#open-library-link").click();
  await page.locator("#queue-badge").click();
  await page.locator("#open-options-link").click();

  const postMessages = await page.evaluate(() => window.__extMock.getSentRuntimeMessages());
  assert.ok(postMessages.some((m) => m.action === "create-collection" && m.title === "Systems"));
  assert.ok(postMessages.some((m) => m.action === "open-ask-agent"));
  assert.ok(postMessages.some((m) => m.action === "open-in-amethyst"));

  const createdTabs = await page.evaluate(() => window.__extMock.getCreatedTabs());
  assert.ok(
    createdTabs.some((t) => String(t.url).includes("options/options.html#queue")),
    "Expected queue badge to open options/options.html#queue"
  );
  assert.equal(
    await page.evaluate(() => window.__extMock.getOptionsPageOpened()),
    1,
    "Expected Settings click to invoke openOptionsPage()"
  );

  // Confirm scrollWidth remains <= 360 after interactions
  const finalScrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(finalScrollWidth <= 360, `Expected final scrollWidth <= 360, got ${finalScrollWidth}`);

  await page.close();
});

test("popup.html handles offline queued capture and hides selection section when no text is selected", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 580 } });
  await installChromeMock(page, {
    storage: {
      serverUrl: "http://127.0.0.1:8000",
      offlineQueue: [],
    },
    collections: [{ id: 1, title: "Reading" }],
    tags: [],
    tabSelection: { text: "" },
    connected: false,
    captureBehavior: "queued",
  });

  await page.goto(`${baseUrl}/popup/popup.html`, { waitUntil: "networkidle" });

  const connText = await page.locator("#connection-status").textContent();
  assert.match(connText || "", /Offline/i);

  const selectionHidden = await page.locator("#selection-section").isHidden();
  assert.equal(selectionHidden, true);

  await page.locator('[data-role="kind-pill"]', { hasText: "Paper" }).click();
  await page.locator("#save-btn").click();

  await page.locator("#feedback-msg").waitFor({ state: "visible" });
  assert.match((await page.locator("#feedback-msg").textContent()) || "", /queued/i);

  const queueBadgeText = await page.locator("#queue-badge").textContent();
  assert.match(queueBadgeText || "", /1/);

  const messages = await page.evaluate(() => window.__extMock.getSentRuntimeMessages());
  const captureMsg = messages.find((m) => m.action === "capture");
  assert.equal(captureMsg.payload.kind, "paper");

  await page.close();
});

test("options.html renders all settings, blocked sites removal, test connection, and queue retry/remove", async () => {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await installChromeMock(page, {
    storage: {
      serverUrl: "http://127.0.0.1:8000",
      appUrl: "http://127.0.0.1:5173",
      deviceToken: "tok-1234",
      enableFloatingButton: true,
      enableInlineHighlights: true,
      defaultCollectionId: 1,
      blockedDomains: ["example.com", "news.ycombinator.com"],
      offlineQueue: [
        {
          queuedKey: "q-101",
          title: "First queued item",
          pageUrl: "https://example.com/first",
          collectionTitle: "Reading",
          queuedAt: Date.now() - 120000,
          payload: { url: "https://example.com/first", title: "First queued item" },
        },
        {
          queuedKey: "q-102",
          title: '<img src=x onerror="window.__xss=1"> Second queued item',
          pageUrl: "https://example.com/second",
          collectionTitle: "Ideas",
          queuedAt: Date.now() - 60000,
          payload: { url: "https://example.com/second", title: "Second queued item" },
        },
        {
          queuedKey: "q-103",
          title: "Third queued item",
          pageUrl: "https://example.com/third",
          collectionTitle: "Reading",
          queuedAt: Date.now() - 30000,
          payload: { url: "https://example.com/third", title: "Third queued item" },
        },
      ],
    },
    collections: [
      { id: 1, title: "Reading" },
      { id: 2, title: "Ideas" },
    ],
    tags: ["design"],
    connected: true,
  });

  await page.goto(`${baseUrl}/options/options.html`, { waitUntil: "networkidle" });

  // Verify Connection fields
  assert.equal(await page.locator("#server-url").inputValue(), "http://127.0.0.1:8000");
  assert.equal(await page.locator("#app-url").inputValue(), "http://127.0.0.1:5173");
  assert.equal(await page.locator("#device-token").inputValue(), "tok-1234");

  await page.locator("#test-btn", { hasText: "Test Connection" }).click();
  await page.locator("#test-result.status-ok").waitFor({ state: "visible" });
  assert.match((await page.locator("#test-result").textContent()) || "", /Connected/i);

  // Verify offline Test Connection state
  await page.evaluate(() => window.__extMock.setConnected(false));
  await page.locator("#test-btn").click();
  await page.locator("#test-result.status-err").waitFor({ state: "visible" });
  assert.match((await page.locator("#test-result").textContent()) || "", /Could not reach/i);
  await page.evaluate(() => window.__extMock.setConnected(true));

  // Verify Capture Preferences toggles & Default Collection select
  assert.equal(await page.locator("#floating-btn-toggle").isChecked(), true);
  assert.equal(await page.locator("#inline-highlights-toggle").isChecked(), true);
  assert.equal(await page.locator("#default-collection-select").inputValue(), "1");

  await page.locator("#inline-highlights-toggle").setChecked(false);
  await page.locator("#default-collection-select").selectOption("2");

  // Verify blocked domains chips & remove button updates storage
  await page.locator('[data-blocked-domain="example.com"]').waitFor({ state: "visible" });
  await page.locator('[data-blocked-domain="news.ycombinator.com"]').waitFor({ state: "visible" });
  await page.locator('[data-remove-domain="example.com"]').click();
  assert.equal(await page.locator('[data-blocked-domain="example.com"]').count(), 0);

  let store = await page.evaluate(() => window.__extMock.getStore());
  assert.deepEqual(store.blockedDomains, ["news.ycombinator.com"]);

  // Adding a domain with :port strips the port to match window.location.hostname
  await page.locator("#add-blocked-domain").fill("https://example.org:8080/article");
  await page.locator("#add-blocked-btn").click();
  await page.locator('[data-blocked-domain="example.org"]').waitFor({ state: "visible" });
  store = await page.evaluate(() => window.__extMock.getStore());
  assert.deepEqual(store.blockedDomains, ["news.ycombinator.com", "example.org"]);

  // Verify offline queue items with individual Retry and Remove buttons & XSS safety
  assert.equal(await page.evaluate(() => Boolean(window.__xss)), false);
  assert.match((await page.locator("#queue-count").textContent()) || "", /3/);
  const retryQ101 = page.locator('[data-action="retry-queue-item"][data-queued-key="q-101"]');
  const removeQ102 = page.locator('[data-action="remove-queue-item"][data-queued-key="q-102"]');
  await retryQ101.waitFor({ state: "visible" });
  await removeQ102.waitFor({ state: "visible" });

  // Retry q-101
  await retryQ101.click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-queued-key="q-101"]').length === 0
  );
  assert.match((await page.locator("#queue-count").textContent()) || "", /2/);

  // Remove q-102
  await removeQ102.click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-queued-key="q-102"]').length === 0
  );
  assert.match((await page.locator("#queue-count").textContent()) || "", /1/);

  // Sync Now flushes remaining q-103
  await page.locator("#sync-now-btn").click();
  await page.locator("#sync-result.status-ok").waitFor({ state: "visible" });
  assert.match((await page.locator("#sync-result").textContent()) || "", /Synced 1 item/);
  assert.match((await page.locator("#queue-count").textContent()) || "", /0/);

  // Save settings and verify storage
  await page.locator("#app-url").fill("http://localhost:5173/");
  await page.locator("#save-settings-btn").click();
  await page.locator("#save-status").waitFor({ state: "visible" });

  store = await page.evaluate(() => window.__extMock.getStore());
  assert.equal(store.appUrl, "http://localhost:5173");
  assert.equal(store.enableInlineHighlights, false);
  assert.equal(store.defaultCollectionId, 2);

  const msgs = await page.evaluate(() => window.__extMock.getSentRuntimeMessages());
  assert.ok(msgs.some((m) => m.action === "retry-queue-item" && m.queuedKey === "q-101"));
  assert.ok(msgs.some((m) => m.action === "remove-queue-item" && m.queuedKey === "q-102"));

  await page.close();
});

test("popup.html and options.html render cached UI immediately before a delayed get-metadata-bundle resolves", async () => {
  // 1. Popup non-blocking render check
  const popupPage = await browser.newPage({ viewport: { width: 360, height: 580 } });
  await installChromeMock(popupPage, {
    storage: {
      defaultCollectionId: 10,
      cachedCollections: [{ id: 10, title: "Cached Col" }],
      cachedTags: ["cachedtag"],
      offlineQueue: [
        {
          queuedKey: "q-delay-1",
          title: "Queued before probe",
          pageUrl: "https://example.com/q",
          queuedAt: Date.now(),
          payload: { url: "https://example.com/q", title: "Queued before probe" },
        },
      ],
    },
    collections: [
      { id: 10, title: "Cached Col" },
      { id: 11, title: "Live Col" },
    ],
    tags: ["cachedtag", "livetag"],
    tabSelection: {
      text: "Immediate selection excerpt",
      title: "Instant cached render test",
      url: "https://example.test/instant",
      siteName: "Example",
    },
    connected: true,
    metadataDelayMs: 1200,
  });

  await popupPage.goto(`${baseUrl}/popup/popup.html`, { waitUntil: "domcontentloaded" });

  // Must render cached collections, tags, selection, and queue BEFORE 1200ms metadata delay completes
  await popupPage.locator('[data-collection-id="10"]').waitFor({ state: "visible", timeout: 450 });
  await popupPage.locator('[data-tag="cachedtag"]').waitFor({ state: "visible", timeout: 450 });
  await popupPage.locator("#selection-excerpt").waitFor({ state: "visible", timeout: 450 });
  assert.match((await popupPage.locator("#queue-badge").textContent()) || "", /1/);
  // Status pill is still checking while delayed bundle is in flight
  assert.match((await popupPage.locator("#connection-status").textContent()) || "", /Checking/i);

  // Then hydrates live collections, tags, and Connected status once bundle resolves
  await popupPage.locator('[data-collection-id="11"]').waitFor({ state: "visible", timeout: 3000 });
  await popupPage.locator('[data-tag="livetag"]').waitFor({ state: "visible", timeout: 3000 });
  await popupPage.locator("#connection-status.status-online").waitFor({ state: "visible", timeout: 3000 });
  await popupPage.close();

  // 2. Options non-blocking render check + auto-discovered serverUrl hydration
  const optionsPage = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await installChromeMock(optionsPage, {
    storage: {
      cachedCollections: [{ id: 10, title: "Cached Col" }],
      defaultCollectionId: 10,
      blockedDomains: ["slow.example.com:8443"],
      offlineQueue: [
        {
          queuedKey: "q-opt-1",
          title: "Immediate queue item",
          pageUrl: "https://example.com/immediate",
          queuedAt: Date.now(),
          payload: { url: "https://example.com/immediate", title: "Immediate queue item" },
        },
      ],
    },
    collections: [
      { id: 10, title: "Cached Col" },
      { id: 12, title: "Discovered Col" },
    ],
    bundleServerUrl: "http://127.0.0.1:4141",
    connected: true,
    metadataDelayMs: 1200,
  });

  await optionsPage.goto(`${baseUrl}/options/options.html`, { waitUntil: "domcontentloaded" });

  // Immediate render from local storage before 1200ms bundle completes
  await optionsPage.locator('li.queue-item[data-queued-key="q-opt-1"]').waitFor({ state: "visible", timeout: 450 });
  await optionsPage.locator('[data-blocked-domain="slow.example.com"]').waitFor({ state: "visible", timeout: 450 });
  assert.equal(await optionsPage.locator("#default-collection-select").inputValue(), "10");

  // Once bundle resolves, auto-discovered serverUrl and newly discovered collection populate
  await optionsPage.waitForFunction(
    () => document.getElementById("server-url")?.value === "http://127.0.0.1:4141",
    undefined,
    { timeout: 3000 }
  );
  await optionsPage.waitForFunction(
    () => Boolean(document.querySelector('#default-collection-select option[value="12"]')),
    undefined,
    { timeout: 3000 }
  );
  assert.equal(await optionsPage.locator("#default-collection-select").inputValue(), "10");
  await optionsPage.close();
});
