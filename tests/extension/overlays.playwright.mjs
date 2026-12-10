import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";

const SHARED_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/lib/shared.js", import.meta.url)
);
const HIGHLIGHTS_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/content/highlights.js", import.meta.url)
);
const OVERLAYS_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/content/overlays.js", import.meta.url)
);
const CONTENT_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/content.js", import.meta.url)
);
const CONTENT_CSS_PATH = fileURLToPath(
  new URL("../../apps/extension/content.css", import.meta.url)
);
const TOKENS_CSS_PATH = fileURLToPath(
  new URL("../../apps/extension/styles/tokens.css", import.meta.url)
);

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

const sharedJs = readFileSync(SHARED_JS_PATH, "utf8");
const highlightsJs = readFileSync(HIGHLIGHTS_JS_PATH, "utf8");
const contentCss = readFileSync(CONTENT_CSS_PATH, "utf8");
const tokensCss = readFileSync(TOKENS_CSS_PATH, "utf8");

let browser;

test.before(async () => {
  const executablePath = findChromium();
  assert.ok(executablePath, "Chromium binary not found in ~/.cache/ms-playwright");
  browser = await chromium.launch({ executablePath, headless: true });
});

test.after(async () => {
  await browser?.close();
});

async function setupOverlayPage(options = {}) {
  const overlaysJs = readFileSync(OVERLAYS_JS_PATH, "utf8");
  const contentJs = readFileSync(CONTENT_JS_PATH, "utf8");

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const initialStorage = options.storage || {
    enableFloatingButton: true,
    enableInlineHighlights: true,
    blockedDomains: [],
    defaultCollectionId: 1,
    savedHighlightsByUrl: {},
  };
  const initialCollections = options.collections || [
    { id: 1, title: "Reading" },
    { id: 2, title: "Ideas" },
  ];
  const initialTags = options.tags || ["design", "essays"];
  const captureMode = options.captureMode || "online";

  await page.route("https://example-journal.test/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Why quiet software wins</title>
  <meta property="og:site_name" content="Example Journal">
  <style>
    * { font-family: Georgia, serif !important; color: red !important; }
    body { margin: 40px; background: #f6f5f1; }
    p { font-size: 20px; line-height: 32px; }
    ${contentCss}
  </style>
</head>
<body>
  <article>
    <p id="essay-p">When a tool is built around your attention, it asks for more of it. <span id="target-span">Software that respects you saves what matters and then gets out of the way.</span></p>
    <div style="margin-top: 24px;">
      <input id="text-input" type="text" value="Selectable input text value" style="width: 320px; padding: 8px;" />
      <textarea id="text-area" style="width: 320px; height: 60px;">Selectable textarea content</textarea>
      <div id="editable-box" contenteditable="true" style="padding: 8px; border: 1px solid #999;">Selectable editable div text</div>
    </div>
  </article>
</body>
</html>`,
    });
  });

  await page.goto("https://example-journal.test/essays/quiet");

  await page.evaluate(
    ({ storageInit, collectionsInit, tagsInit, captureModeInit, tokensCssText }) => {
      const store = JSON.parse(JSON.stringify(storageInit));
      const storageListeners = [];
      const messageListeners = [];
      const sentMessages = [];
      let nextCollectionId = 100;
      const collections = JSON.parse(JSON.stringify(collectionsInit));
      const tags = JSON.parse(JSON.stringify(tagsInit));

      window.__extTest = {
        store,
        sentMessages,
        emitMessage(msg) {
          const results = [];
          for (const listener of messageListeners) {
            listener(msg, { tab: { id: 1 } }, (resp) => results.push(resp));
          }
          return results;
        },
      };

      const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

      window.chrome = {
        runtime: {
          lastError: null,
          getURL(path) {
            if (path === "styles/tokens.css") {
              return `data:text/css;charset=utf-8,${encodeURIComponent(tokensCssText)}`;
            }
            return `chrome-extension://test/${path}`;
          },
          sendMessage(message, callback) {
            sentMessages.push(clone(message));
            let response = { ok: true };

            if (message.action === "get-metadata-bundle") {
              response = {
                connected: true,
                collections: clone(collections),
                tags: clone(tags),
                serverUrl: "http://127.0.0.1:8000",
                appUrl: "http://127.0.0.1:8000",
              };
            } else if (message.action === "create-collection") {
              const title = String(message.title || "").trim();
              if (!title) {
                response = { success: false, error: "Name required" };
              } else {
                const col = { id: nextCollectionId++, title };
                collections.push(col);
                response = { success: true, collection: col };
              }
            } else if (message.action === "capture") {
              if (captureModeInit === "offline") {
                response = {
                  success: false,
                  queued: true,
                  queuedKey: "q-101",
                  collectionTitle: message.payload?.collection || "Reading",
                };
              } else {
                response = {
                  success: true,
                  item: { id: 105, title: message.payload?.title || "Saved item" },
                  itemId: 105,
                  collectionTitle: message.payload?.collection || "Reading",
                };
              }
            } else if (message.action === "undo-capture") {
              response = { success: true };
            }

            if (typeof callback === "function") {
              setTimeout(() => callback(response), 0);
            }
            return Promise.resolve(response);
          },
          onMessage: {
            addListener(fn) {
              messageListeners.push(fn);
            },
          },
        },
        storage: {
          local: {
            get(keys, callback) {
              const out = {};
              const keyList = Array.isArray(keys)
                ? keys
                : keys && typeof keys === "object"
                  ? Object.keys(keys)
                  : typeof keys === "string"
                    ? [keys]
                    : Object.keys(store);
              for (const k of keyList) {
                if (k in store) out[k] = clone(store[k]);
              }
              if (typeof callback === "function") callback(out);
              return Promise.resolve(out);
            },
            set(items, callback) {
              const changes = {};
              for (const [k, v] of Object.entries(items || {})) {
                changes[k] = { oldValue: clone(store[k]), newValue: clone(v) };
                store[k] = clone(v);
              }
              for (const fn of storageListeners) {
                fn(changes, "local");
              }
              if (typeof callback === "function") callback();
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
    },
    {
      storageInit: initialStorage,
      collectionsInit: initialCollections,
      tagsInit: initialTags,
      captureModeInit: captureMode,
      tokensCssText: tokensCss,
    }
  );

  await page.addScriptTag({ content: sharedJs });
  await page.addScriptTag({ content: highlightsJs });
  await page.addScriptTag({ content: overlaysJs });
  await page.addScriptTag({ content: contentJs });
  await page.waitForTimeout(40);
  return page;
}

async function selectElementText(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `Expected bounding box for ${selector}`);
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, selector);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.up();
  await page.waitForTimeout(50);
}

test("suppresses toolbar in editable elements and isolates Shadow DOM from hostile CSS", async () => {
  const page = await setupOverlayPage();
  try {
    // 1. Selecting text inside <input> must NOT mount the toolbar
    await page.locator("#text-input").focus();
    await page.evaluate(() => {
      const input = document.getElementById("text-input");
      input.focus();
      input.setSelectionRange(0, 15);
    });
    await page.locator("#text-input").dispatchEvent("mouseup");
    await page.waitForTimeout(60);

    const inputToolbarCount = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root")?.shadowRoot;
      return root ? root.querySelectorAll(".toolbar").length : 0;
    });
    assert.equal(inputToolbarCount, 0);

    // 2. Selecting inside <textarea> and [contenteditable] must NOT mount the toolbar
    await page.evaluate(() => {
      const ta = document.getElementById("text-area");
      ta.focus();
      ta.setSelectionRange(0, 15);
    });
    await page.locator("#text-area").dispatchEvent("mouseup");
    await page.waitForTimeout(60);
    const taToolbarCount = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root")?.shadowRoot;
      return root ? root.querySelectorAll(".toolbar").length : 0;
    });
    assert.equal(taToolbarCount, 0);

    await page.evaluate(() => {
      const ed = document.getElementById("editable-box");
      ed.focus();
      const range = document.createRange();
      range.selectNodeContents(ed);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    await page.locator("#editable-box").dispatchEvent("mouseup");
    await page.waitForTimeout(60);
    const edToolbarCount = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root")?.shadowRoot;
      return root ? root.querySelectorAll(".toolbar").length : 0;
    });
    assert.equal(edToolbarCount, 0);

    // 3. Selecting text inside <p> mounts toolbar with host CSS isolation
    await selectElementText(page, "#target-span");

    const toolbarInfo = await page.evaluate(() => {
      const host = document.getElementById("amethyst-ext-root");
      const root = host?.shadowRoot;
      const toolbar = root?.querySelector(".toolbar");
      if (!toolbar) return null;
      const buttons = Array.from(toolbar.querySelectorAll("button")).map((b) =>
        b.textContent.trim()
      );
      const askBtn = Array.from(toolbar.querySelectorAll("button")).find((b) =>
        b.textContent.includes("Ask Agent")
      );
      const computed = getComputedStyle(askBtn);
      const styles = Array.from(root.querySelectorAll("style"))
        .map((s) => s.textContent)
        .join("\n");
      return {
        hasHost: Boolean(host),
        hasShadowRoot: Boolean(root),
        buttons,
        askColor: computed.color,
        askFontFamily: computed.fontFamily,
        styles,
      };
    });

    assert.ok(toolbarInfo, "Expected .toolbar inside #amethyst-ext-root shadowRoot");
    assert.ok(toolbarInfo.buttons.some((t) => t.includes("Save")));
    assert.ok(toolbarInfo.buttons.some((t) => t.includes("Ask Agent")));
    assert.ok(toolbarInfo.buttons.some((t) => t.includes("Note")));
    assert.equal(toolbarInfo.askColor, "rgb(242, 242, 243)");
    assert.doesNotMatch(toolbarInfo.askFontFamily, /Georgia/i);

    // Static CSS checks inside Shadow DOM
    assert.doesNotMatch(toolbarInfo.styles, /transition\s*:\s*all\b/i);
    assert.doesNotMatch(
      toolbarInfo.styles,
      /transition[^;]*\b(width|height|top|left|background-color|background)\b/i
    );
    assert.match(toolbarInfo.styles, /:focus-visible/);
    assert.match(toolbarInfo.styles, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  } finally {
    await page.close();
  }
});

test("overflow menu, SaveSelectionPopover flow, highlight wrap, SavedToast, and Undo", async () => {
  const page = await setupOverlayPage();
  try {
    await selectElementText(page, "#target-span");

    // Open overflow menu via ••• button
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const moreBtn = root.querySelector('[data-action="overflow"]');
      moreBtn.click();
    });
    await page.waitForTimeout(30);

    const overflowLabels = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return Array.from(root.querySelectorAll(".overflow-menu button")).map((b) =>
        b.textContent.trim()
      );
    });
    assert.deepEqual(overflowLabels, [
      "Save selection with link",
      "Save page",
      "Copy quote",
      "Disable toolbar on this site",
      "Extension options",
    ]);

    // Click Note to open SaveSelectionPopover
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="note"]').click();
    });
    await page.waitForTimeout(50);

    const popoverInitial = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const popover = root.querySelector(".popover");
      if (!popover) return null;
      const text = popover.textContent;
      const submitText = popover.querySelector('[data-action="submit-popover"]')?.textContent.trim();
      return {
        text,
        submitText,
        hasSelectedText: text.includes("Selected text"),
        hasFrom: text.includes("From"),
        hasSaveAs: text.includes("Save as"),
        hasCollection: text.includes("Collection"),
        hasTags: text.includes("Tags"),
        hasNewCol: text.includes("+ New"),
        hasNewTag: text.includes("+ Tag"),
      };
    });
    assert.ok(popoverInitial);
    assert.equal(popoverInitial.hasSelectedText, true);
    assert.equal(popoverInitial.hasFrom, true);
    assert.equal(popoverInitial.hasSaveAs, true);
    assert.equal(popoverInitial.hasCollection, true);
    assert.equal(popoverInitial.hasTags, true);
    assert.equal(popoverInitial.hasNewCol, true);
    assert.equal(popoverInitial.hasNewTag, true);
    assert.equal(popoverInitial.submitText, "Save note");

    // Click Highlight segment -> CTA changes to Save highlight
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-mode="highlight"]').click();
    });
    await page.waitForTimeout(20);
    const submitLabelAfterMode = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelector('[data-action="submit-popover"]').textContent.trim();
    });
    assert.equal(submitLabelAfterMode, "Save highlight");

    // Add #calm tag via + Tag inline input
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="add-tag-toggle"]').click();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const input = root.querySelector('[data-role="new-tag-input"]');
      input.value = "#calm";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await page.waitForTimeout(20);

    // Submit Save highlight
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="submit-popover"]').click();
    });
    await page.waitForTimeout(80);

    const afterSave = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const toast = root.querySelector(".toast");
      const marks = document.querySelectorAll("mark.amethyst-saved-mark");
      const pills = document.querySelectorAll("sup.amethyst-saved-pill");
      const captureMsg = window.__extTest.sentMessages.find((m) => m.action === "capture");
      return {
        captureMsg,
        markText: Array.from(marks).map((m) => m.textContent).join(""),
        pillCount: pills.length,
        pillText: pills[0]?.textContent || null,
        toastVisible: Boolean(toast),
        toastText: toast?.textContent || "",
        hasUndo: Boolean(toast?.querySelector('[data-action="toast-undo"]')),
        hasOpen: Boolean(toast?.querySelector('[data-action="toast-open"]')),
        hasAskAgent: Boolean(toast?.querySelector('[data-action="toast-ask-agent"]')),
      };
    });

    assert.ok(afterSave.captureMsg, "Expected capture message to be sent");
    assert.equal(afterSave.captureMsg.payload.extra_data.capture_mode, "highlight");
    assert.ok(afterSave.captureMsg.payload.tags.includes("calm"));
    assert.ok(afterSave.captureMsg.payload.tags.includes("highlight"));
    assert.equal(
      afterSave.markText,
      "Software that respects you saves what matters and then gets out of the way."
    );
    assert.equal(afterSave.pillCount, 1);
    assert.equal(afterSave.pillText, "saved");
    assert.equal(afterSave.toastVisible, true);
    assert.match(afterSave.toastText, /Saved to Reading/);
    assert.equal(afterSave.hasUndo, true);
    assert.equal(afterSave.hasOpen, true);
    assert.equal(afterSave.hasAskAgent, true);

    // Clicking Undo sends undo-capture and unwraps <mark> + <sup>saved</sup>
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="toast-undo"]').click();
    });
    await page.waitForTimeout(60);

    const afterUndo = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const undoMsg = window.__extTest.sentMessages.find((m) => m.action === "undo-capture");
      return {
        undoMsg,
        markCount: document.querySelectorAll("mark.amethyst-saved-mark").length,
        pillCount: document.querySelectorAll("sup.amethyst-saved-pill").length,
        toastCount: root.querySelectorAll(".toast").length,
        spanText: document.getElementById("target-span").textContent,
      };
    });

    assert.ok(afterUndo.undoMsg);
    assert.equal(afterUndo.undoMsg.itemId, 105);
    assert.equal(afterUndo.markCount, 0);
    assert.equal(afterUndo.pillCount, 0);
    assert.equal(afterUndo.toastCount, 0);
    assert.equal(
      afterUndo.spanText,
      "Software that respects you saves what matters and then gets out of the way."
    );
  } finally {
    await page.close();
  }
});

test("Escape closes active overlays without preventing default on normal page keys", async () => {
  const page = await setupOverlayPage();
  try {
    await selectElementText(page, "#target-span");
    const openCount = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".toolbar").length;
    });
    assert.equal(openCount, 1);

    // Normal key 'a' must NOT have default prevented
    const normalKeyPrevented = await page.evaluate(() => {
      let prevented = null;
      const handler = (e) => {
        prevented = e.defaultPrevented;
      };
      document.addEventListener("keydown", handler, { once: true });
      const ev = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return prevented;
    });
    assert.equal(normalKeyPrevented, false);

    // Escape closes active toolbar
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    const afterEscCount = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".toolbar, .popover").length;
    });
    assert.equal(afterEscCount, 0);

    // Open popover via Note, then close with Escape
    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="note"]').click();
    });
    await page.waitForTimeout(40);
    const popoverOpen = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".popover").length;
    });
    assert.equal(popoverOpen, 1);

    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
    const popoverAfterEsc = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".popover").length;
    });
    assert.equal(popoverAfterEsc, 0);
  } finally {
    await page.close();
  }
});

test("blockedDomains & Disable toolbar on this site, saved pill click, and offline queued Undo", async () => {
  const page = await setupOverlayPage({ captureMode: "offline" });
  try {
    // Quick Save while offline -> wraps highlight & shows queued toast
    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="quick-save"]').click();
    });
    await page.waitForTimeout(70);

    const queuedState = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const toast = root.querySelector(".toast");
      return {
        toastText: toast?.textContent || "",
        pillCount: document.querySelectorAll("sup.amethyst-saved-pill").length,
        hasQueuedIcon: Boolean(toast?.querySelector('[data-status="queued"]')),
      };
    });
    assert.equal(queuedState.hasQueuedIcon, true);
    assert.match(queuedState.toastText, /Queued/i);
    assert.equal(queuedState.pillCount, 1);

    // Hide toast, then click the saved pill to reopen SavedToast
    await page.evaluate(() => {
      globalThis.AmethystOverlays.hideToast();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      document.querySelector("sup.amethyst-saved-pill").click();
    });
    await page.waitForTimeout(30);
    const reopened = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return Boolean(root.querySelector(".toast"));
    });
    assert.equal(reopened, true);

    // Undo while queued offline sends queuedKey and removes highlight
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="toast-undo"]').click();
    });
    await page.waitForTimeout(50);
    const undoQueued = await page.evaluate(() => {
      const msg = window.__extTest.sentMessages.find((m) => m.action === "undo-capture");
      return {
        queuedKey: msg?.queuedKey || null,
        pillCount: document.querySelectorAll("sup.amethyst-saved-pill").length,
      };
    });
    assert.equal(undoQueued.queuedKey, "q-101");
    assert.equal(undoQueued.pillCount, 0);

    // Disable toolbar on this site blocks future selections
    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="overflow"]').click();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-overflow="disable-site"]').click();
    });
    await page.waitForTimeout(40);

    await selectElementText(page, "#target-span");
    const blockedState = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return {
        blockedDomains: window.__extTest.store.blockedDomains,
        toolbarCount: root.querySelectorAll(".toolbar").length,
      };
    });
    assert.ok(blockedState.blockedDomains.includes("example-journal.test"));
    assert.equal(blockedState.toolbarCount, 0);
  } finally {
    await page.close();
  }
});

test("click-outside dismissal, Ctrl+Enter submit, + New collection, toast actions, and XSS safety", async () => {
  const page = await setupOverlayPage({
    collections: [{ id: 1, title: '<img src=x onerror="window.__xss=1">Reading' }],
    tags: ["design"],
  });
  try {
    // 1. Click outside dismisses toolbar
    await selectElementText(page, "#target-span");
    const mounted = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".toolbar").length;
    });
    assert.equal(mounted, 1);

    await page.mouse.click(10, 10);
    await page.waitForTimeout(30);
    const dismissed = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.querySelectorAll(".toolbar").length;
    });
    assert.equal(dismissed, 0);

    // 2. Open popover, create collection via + New, submit via Ctrl+Enter, verify XSS safety
    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="note"]').click();
    });
    await page.waitForTimeout(40);

    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="add-collection-toggle"]').click();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const input = root.querySelector('[data-role="new-collection-input"]');
      input.value = "Calm Tech";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await page.waitForTimeout(40);

    const xssAndColCheck = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const popover = root.querySelector(".popover");
      const injectedImg = popover.querySelectorAll("img").length;
      const newChip = popover.querySelector('[data-collection-id="100"]');
      return {
        xssGlobal: window.__xss || false,
        injectedImg,
        newChipSelected: Boolean(newChip && newChip.classList.contains("selected")),
        newChipText: newChip?.textContent || "",
      };
    });
    assert.equal(xssAndColCheck.xssGlobal, false);
    assert.equal(xssAndColCheck.injectedImg, 0);
    assert.equal(xssAndColCheck.newChipSelected, true);
    assert.equal(xssAndColCheck.newChipText, "Calm Tech");

    // Ctrl+Enter submits popover
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const popover = root.querySelector(".popover");
      popover.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })
      );
    });
    await page.waitForTimeout(60);

    // Click Open in Amethyst and Ask Agent on SavedToast
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="toast-open"]').click();
      root.querySelector('[data-action="toast-ask-agent"]').click();
    });
    await page.waitForTimeout(30);

    const msgActions = await page.evaluate(() => {
      return window.__extTest.sentMessages.map((m) => m.action);
    });
    assert.ok(msgActions.includes("create-collection"));
    assert.ok(msgActions.includes("capture"));
    assert.ok(msgActions.includes("open-in-amethyst"));
    assert.ok(msgActions.includes("open-ask-agent"));
  } finally {
    await page.close();
  }
});

test("restores persisted highlights on load and handles background messages", async () => {
  const page = await setupOverlayPage({
    storage: {
      enableFloatingButton: true,
      enableInlineHighlights: true,
      blockedDomains: [],
      defaultCollectionId: 1,
      savedHighlightsByUrl: {
        "https://example-journal.test/essays/quiet": [
          {
            highlightId: "hl-persisted-1",
            itemId: null,
            queuedKey: "q-persisted",
            url: "https://example-journal.test/essays/quiet",
            exact: "Software that respects you",
            prefix: "it asks for more of it. ",
            suffix: " saves what matters",
            collectionTitle: "Reading",
            title: "Why quiet software wins",
            preview: "Software that respects you",
          },
        ],
      },
    },
  });

  try {
    const initialRestored = await page.evaluate(() => {
      return {
        markText:
          document.querySelector('mark[data-amethyst-id="hl-persisted-1"]')?.textContent || null,
        pillCount: document.querySelectorAll('sup[data-amethyst-pill="hl-persisted-1"]').length,
      };
    });
    assert.equal(initialRestored.markText, "Software that respects you");
    assert.equal(initialRestored.pillCount, 1);

    // Hydrate queued highlight -> updates itemId in storage
    await page.evaluate(() => {
      window.__extTest.emitMessage({
        action: "hydrate-highlight",
        queuedKey: "q-persisted",
        itemId: 303,
        collectionTitle: "Reading",
      });
    });
    await page.waitForTimeout(40);

    const hydrated = await page.evaluate(() => {
      const list =
        window.__extTest.store.savedHighlightsByUrl["https://example-journal.test/essays/quiet"];
      return list && list[0] ? { itemId: list[0].itemId, queuedKey: list[0].queuedKey } : null;
    });
    assert.deepEqual(hydrated, { itemId: 303, queuedKey: null });

    // remove-highlight message unwraps DOM and removes storage record
    await page.evaluate(() => {
      window.__extTest.emitMessage({
        action: "remove-highlight",
        highlightId: "hl-persisted-1",
      });
    });
    await page.waitForTimeout(40);

    const afterRemove = await page.evaluate(() => {
      return {
        marks: document.querySelectorAll("mark.amethyst-saved-mark").length,
        pills: document.querySelectorAll("sup.amethyst-saved-pill").length,
        stored:
          window.__extTest.store.savedHighlightsByUrl["https://example-journal.test/essays/quiet"] ||
          null,
      };
    });
    assert.equal(afterRemove.marks, 0);
    assert.equal(afterRemove.pills, 0);
    assert.equal(afterRemove.stored, null);
  } finally {
    await page.close();
  }
});

test("open-save-popover clears stale activeRange, save-page shows error toast on failure, and rejected collection creation re-enables input", async () => {
  const page = await setupOverlayPage();
  try {
    // 1. First create an earlier selection so activeRange is populated, then collapse selection
    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      window.getSelection().removeAllRanges();
      window.__extTest.emitMessage({
        action: "open-save-popover",
        selectionText: "Custom prompt snippet",
      });
    });
    await page.waitForTimeout(50);

    // Submit the popover -> must NOT wrap #target-span from stale activeRange
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="submit-popover"]').click();
    });
    await page.waitForTimeout(60);

    const staleWrapCheck = await page.evaluate(() => {
      const captureMsg = window.__extTest.sentMessages.find((m) => m.action === "capture");
      return {
        marks: document.querySelectorAll("mark.amethyst-saved-mark").length,
        pills: document.querySelectorAll("sup.amethyst-saved-pill").length,
        selectionText: captureMsg?.payload?.extra_data?.selection_text || null,
      };
    });
    assert.equal(staleWrapCheck.marks, 0);
    assert.equal(staleWrapCheck.pills, 0);
    assert.equal(staleWrapCheck.selectionText, "Custom prompt snippet");

    // 2. Rejected onCreateCollection re-enables the inline collection input and shows error
    await page.evaluate(() => {
      globalThis.AmethystOverlays.showSavePopover(
        null,
        { text: "Test", title: "Test", url: "https://example-journal.test/essays/quiet" },
        { collections: [], tags: [], defaultCollectionId: null }
      );
    });
    await page.evaluate(async () => {
      // Override init callback for rejected create-collection test
      await globalThis.AmethystOverlays.init({
        onCreateCollection() {
          return Promise.reject(new Error("Network down"));
        },
      });
      globalThis.AmethystOverlays.showSavePopover(
        null,
        { text: "Test", title: "Test", url: "https://example-journal.test/essays/quiet" },
        { collections: [], tags: [], defaultCollectionId: null }
      );
    });
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="add-collection-toggle"]').click();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const input = root.querySelector('[data-role="new-collection-input"]');
      input.value = "Broken Col";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await page.waitForTimeout(40);

    const inputRecovery = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const input = root.querySelector('[data-role="new-collection-input"]');
      const err = root.querySelector(".inline-error");
      return {
        disabled: input ? input.disabled : null,
        errorVisible: err ? err.style.display !== "none" : false,
        errorText: err ? err.textContent : "",
      };
    });
    assert.equal(inputRecovery.disabled, false);
    assert.equal(inputRecovery.errorVisible, true);
    assert.match(inputRecovery.errorText, /Network down|Could not create collection/);
  } finally {
    await page.close();
  }
});

test("save-page overflow action shows error toast when capture fails", async () => {
  const page = await setupOverlayPage();
  try {
    await page.evaluate(() => {
      const origSend = window.chrome.runtime.sendMessage;
      window.chrome.runtime.sendMessage = (message, callback) => {
        if (message.action === "capture") {
          const response = { success: false, error: "Server unreachable" };
          if (typeof callback === "function") setTimeout(() => callback(response), 0);
          return Promise.resolve(response);
        }
        return origSend(message, callback);
      };
    });

    await selectElementText(page, "#target-span");
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="overflow"]').click();
    });
    await page.waitForTimeout(20);
    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-overflow="save-page"]').click();
    });
    await page.waitForTimeout(50);

    const errorToast = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const toast = root.querySelector(".toast");
      return {
        exists: Boolean(toast),
        status: toast?.querySelector("[data-status]")?.dataset?.status || null,
        text: toast?.textContent || "",
      };
    });
    assert.equal(errorToast.exists, true);
    assert.equal(errorToast.status, "error");
    assert.match(errorToast.text, /Could not save page/);
    assert.match(errorToast.text, /Server unreachable/);
  } finally {
    await page.close();
  }
});

test("apply-highlight prefers live keyboard selection over cleared stale selection, failed undo keeps highlight, radiogroup supports arrow keys, and quick-save resolves collectionTitle", async () => {
  const page = await setupOverlayPage({
    storage: {
      enableFloatingButton: true,
      enableInlineHighlights: true,
      blockedDomains: [],
      defaultCollectionId: 2,
      cachedCollections: [
        { id: 1, title: "Reading" },
        { id: 2, title: "Ideas" },
      ],
      savedHighlightsByUrl: {},
    },
  });

  try {
    // 1a. Select passage A ("When a tool"), clear selection via mouseup -> activeRange is cleared
    await page.evaluate(() => {
      const p = document.getElementById("essay-p");
      const textNode = p.firstChild;
      const r = document.createRange();
      r.setStart(textNode, 0);
      r.setEnd(textNode, 11); // "When a tool"
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await page.mouse.up();
    await page.waitForTimeout(40);

    await page.evaluate(() => {
      window.getSelection().removeAllRanges();
    });
    await page.mouse.up();
    await page.waitForTimeout(40);

    await page.evaluate(() => {
      window.__extTest.emitMessage({
        action: "apply-highlight",
        highlightId: "hl-cleared-noop",
        itemId: 554,
        collectionTitle: "Ideas",
      });
    });
    await page.waitForTimeout(30);
    const clearedMarks = await page.evaluate(() => document.querySelectorAll("mark.amethyst-saved-mark").length);
    assert.equal(clearedMarks, 0);

    // 1b. Select passage A ("When a tool"), clear selection, then select passage B via keyboard without mouseup
    await page.evaluate(() => {
      const p = document.getElementById("essay-p");
      const textNode = p.firstChild;
      const r = document.createRange();
      r.setStart(textNode, 0);
      r.setEnd(textNode, 11); // "When a tool"
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await page.mouse.up();
    await page.waitForTimeout(40);

    // Clear selection, then extend selection in passage B ("Software") via keyboard Shift+ArrowRight (no mouseup)
    await page.evaluate(() => {
      const span = document.getElementById("target-span");
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.collapse(span.firstChild, 0);
      for (let i = 0; i < 8; i += 1) {
        sel.modify("extend", "forward", "character");
      }
    });
    await page.waitForTimeout(20);

    const applyRes = await page.evaluate(async () => {
      const p = new Promise((resolve) => {
        // Use runtime.onMessage listener directly to await async response
        const msg = {
          action: "apply-highlight",
          highlightId: "hl-kbd-1",
          itemId: 555,
          collectionTitle: "Ideas",
        };
        const out = window.__extTest.emitMessage(msg);
        setTimeout(() => resolve(out), 40);
      });
      return p;
    });
    await page.waitForTimeout(30);

    const kbdMark = await page.evaluate(() => {
      const mark = document.querySelector('mark[data-amethyst-id="hl-kbd-1"]');
      return mark ? mark.textContent : null;
    });
    assert.equal(kbdMark, "Software");
    assert.ok(applyRes);

    // 2. Quick-save resolves collectionTitle from prefs.cachedCollections when defaultCollectionId=2 ("Ideas")
    await page.evaluate(() => {
      const span = document.getElementById("target-span");
      const textNode = span.lastChild;
      const r = document.createRange();
      r.setStart(textNode, 1); // "that respects you"
      r.setEnd(textNode, 18);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await page.mouse.up();
    await page.waitForTimeout(40);

    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="quick-save"]').click();
    });
    await page.waitForTimeout(50);

    const quickSaveInfo = await page.evaluate(() => {
      const cap = [...window.__extTest.sentMessages].reverse().find((m) => m.action === "capture");
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const toastText = root.querySelector(".toast")?.textContent || "";
      return {
        collectionId: cap?.payload?.collection_id ?? null,
        collection: cap?.payload?.collection ?? null,
        toastText,
      };
    });
    assert.equal(quickSaveInfo.collectionId, 2);
    assert.equal(quickSaveInfo.collection, "Ideas");
    assert.match(quickSaveInfo.toastText, /Saved to Ideas/);

    // 3. Failed undo-capture preserves <mark> and <sup>saved</sup> and shows error toast
    await page.evaluate(() => {
      const origSend = window.chrome.runtime.sendMessage;
      window.chrome.runtime.sendMessage = (message, callback) => {
        if (message.action === "undo-capture") {
          const response = { success: false, error: "Backend down" };
          if (typeof callback === "function") setTimeout(() => callback(response), 0);
          return Promise.resolve(response);
        }
        return origSend(message, callback);
      };
    });

    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('[data-action="toast-undo"]').click();
    });
    await page.waitForTimeout(50);

    const afterFailedUndo = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      const toast = root.querySelector(".toast");
      return {
        marksCount: document.querySelectorAll("mark.amethyst-saved-mark").length,
        pillsCount: document.querySelectorAll("sup.amethyst-saved-pill").length,
        toastStatus: toast?.querySelector("[data-status]")?.dataset?.status || null,
        toastText: toast?.textContent || "",
      };
    });
    assert.equal(afterFailedUndo.marksCount, 2);
    assert.equal(afterFailedUndo.pillsCount, 2);
    assert.equal(afterFailedUndo.toastStatus, "error");
    assert.match(afterFailedUndo.toastText, /Could not undo save/);
    assert.match(afterFailedUndo.toastText, /Backend down/);

    // 4. Roving tabIndex and ArrowRight / End / Home on Save as radiogroup
    await page.evaluate(() => {
      globalThis.AmethystOverlays.showSavePopover(
        null,
        { text: "Keyboard nav", title: "Essay", url: "https://example-journal.test/essays/quiet" },
        { collections: [{ id: 2, title: "Ideas" }], tags: [], defaultCollectionId: 2 }
      );
    });
    await page.waitForTimeout(30);

    const initialTabs = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return Array.from(root.querySelectorAll('.segmented [role="radio"]')).map((b) => ({
        mode: b.dataset.mode,
        tabIndex: b.tabIndex,
        checked: b.getAttribute("aria-checked"),
      }));
    });
    assert.deepEqual(initialTabs, [
      { mode: "note", tabIndex: 0, checked: "true" },
      { mode: "highlight", tabIndex: -1, checked: "false" },
      { mode: "quote", tabIndex: -1, checked: "false" },
    ]);

    await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      root.querySelector('.segmented [data-mode="note"]').focus();
    });
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(20);
    const afterArrowRight = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return {
        activeMode: root.activeElement?.dataset?.mode || null,
        submitText: root.querySelector('[data-action="submit-popover"]').textContent.trim(),
        highlightTabIndex: root.querySelector('[data-mode="highlight"]').tabIndex,
      };
    });
    assert.equal(afterArrowRight.activeMode, "highlight");
    assert.equal(afterArrowRight.submitText, "Save highlight");
    assert.equal(afterArrowRight.highlightTabIndex, 0);

    await page.keyboard.press("End");
    await page.waitForTimeout(20);
    const afterEnd = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.activeElement?.dataset?.mode || null;
    });
    assert.equal(afterEnd, "quote");

    await page.keyboard.press("Home");
    await page.waitForTimeout(20);
    const afterHome = await page.evaluate(() => {
      const root = document.getElementById("amethyst-ext-root").shadowRoot;
      return root.activeElement?.dataset?.mode || null;
    });
    assert.equal(afterHome, "note");
  } finally {
    await page.close();
  }
});
