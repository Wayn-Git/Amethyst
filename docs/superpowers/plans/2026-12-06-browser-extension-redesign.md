# Browser Extension Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `apps/extension/` to match the four extracted dark-glass reference mockups (`PcExtSelection`, `PcExtContextMenu`, `PcExtSaveSelection`, `PcExtSaved`), upgrade `popup/` and `options/` cohesively, and wire every feature end-to-end against Amethyst's Library and Chat systems.

**Architecture:** Zero-build MV3 extension (`apps/extension/`, symlinked at `extension/`) using a shared CSS token sheet (`styles/tokens.css`), an isolated Shadow DOM host (`content/overlays.js`) for in-page floating/toast UI, a TextQuote light-DOM highlight engine (`content/highlights.js`), an upgraded MV3 service worker (`background.js`) with dynamic collection context menus and Undo/queue hydration, plus two surgical deep-link hooks in `frontend/src/views/Library.jsx` (`?item=`) and `frontend/src/App.jsx` (`?prompt=`).

**Tech Stack:** Manifest V3 (Chrome/Brave/Edge/Firefox), Vanilla ES5/ES6 classic scripts + Shadow DOM + CSS custom properties, FastAPI (`/api/library*`), React 19 (`frontend/src/`), `node --test`, `playwright-core` (Chromium), `pytest`.

**Spec:** `docs/superpowers/specs/2026-12-06-browser-extension-redesign-design.md`

## Global Constraints

- Zero build step required to load `apps/extension/` unpacked in Chrome/Brave/Edge/Firefox MV3.
- Exact visual tokens from the mockups: `--win: #0A0A0F`, `--panel: #111112`, `--surf: #171718`, `--surf2: #1D1D1F`, `--surf3: #262628`, `--line: #262628`, `--ink: #F2F2F3`, `--mute: #9A9AA0`, `--mute2: #6C6C72`, `--blue: #3B82F6`, `--blue-ink: #7AA9FA`, `--soft: rgba(59,130,246,.16)`, `--ok: #3DD16F`, `--okbg: rgba(61,209,111,.14)`, `--err: #FF6B61`, `--errbg: rgba(255,69,58,.14)`, `--warn: #F5A623`, `--warnbg: rgba(245,166,35,.14)`.
- Glass surface: `background: rgba(32,32,35,.86); backdrop-filter: blur(28px) saturate(180%); box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 0 0 1px rgba(255,255,255,.07), 0 18px 48px rgba(0,0,0,.55);`.
- Never use `transition: all` or animate `width`, `height`, `top`, `left`; animate `transform` and `opacity` only.
- Every interactive control must define `:focus-visible` and respect `@media (prefers-reduced-motion: reduce)`.
- `POST /api/library` returns top-level `{ id, title, ... }` (do not assume `data.item`).
- All new files and edits stay scoped to `apps/extension/`, `frontend/src/App.jsx`, `frontend/src/views/Library.jsx`, and `tests/`.

## Review Focus

1. **Cross-element text selection anchoring & duplicate restoration** — Selecting across inline tags (`<p>...<em>...</em>...</p>`) must capture `{ exact, prefix, suffix }`, wrap cleanly without corrupting markup, skip already-highlighted marks on re-run, and unwrap cleanly on `Undo`. *(Pinned in Task 2)*
2. **Offline capture -> Undo & Queue Flush -> Highlight ID hydration** — Saving while offline must enqueue locally, show the amber queued toast, allow `Undo` while offline (removing both queue item and highlight), and hydrate `itemId` onto stored highlights when `flushOfflineQueue()` succeeds. *(Pinned in Task 4)*
3. **Dynamic `Add to collection…` context menu sync** — Creating a collection via `POST /api/library/lists` must refresh context menus without duplicate-ID MV3 errors, and clicking a collection menu item must save either active selection or full page directly to that `collection_id`. *(Pinned in Task 4)*
4. **Host-page CSS/keyboard interference & editable suppression** — Selections inside `<input>`, `<textarea>`, `[contenteditable]`, or `blockedDomains` must suppress the toolbar; Shadow DOM must isolate overlay typography/layout from aggressive host CSS; `Esc` must dismiss overlays cleanly. *(Pinned in Task 3)*
5. **Top-level `POST /api/library` ID extraction & URL query param cleanup** — `extractItemId` must read top-level `id` (and fall back to `data.item?.id`); `/library?item=` and `/chat?prompt=` must clear their search params after consuming them so reloads do not re-trigger modals/prompts. *(Pinned in Task 1 & Task 6)*

---

### Task 1: Shared Design Tokens, Shared Pure Helpers, and MV3 Manifest

**Files:**
- Create: `apps/extension/styles/tokens.css`
- Create: `apps/extension/lib/shared.js`
- Modify: `apps/extension/manifest.json`
- Test: `tests/extension/shared.test.mjs`

**Interfaces:**
- Produces in `apps/extension/lib/shared.js` (attached to `globalThis.AmethystExtShared` and exported via `module.exports` when `module` is defined):
  - `normalizeUrlKey(rawUrl: string) -> string`
  - `extractItemId(apiResponse: object | null) -> number | string | null`
  - `parseTagInput(raw: string) -> string[]`
  - `buildCapturePayload({ mode, selectionText, pageUrl, pageTitle, siteName, tags, collectionId, collectionTitle, quickNote }) -> object`
  - `buildAskAgentPrompt({ selectionText, pageTitle, pageUrl }) -> string`
  - `escapeHtml(str: string) -> string`
  - `buildContextDescriptor(fullText: string, startOffset: number, endOffset: number) -> { exact: string, prefix: string, suffix: string }`

- [ ] **Step 1: Write the failing test `tests/extension/shared.test.mjs`**

```javascript
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../../apps/extension/lib/shared.js");

test("extractItemId reads top-level id and legacy wrapped item.id", () => {
  assert.equal(shared.extractItemId({ id: 42, title: "Essay" }), 42);
  assert.equal(shared.extractItemId({ item: { id: 99 } }), 99);
  assert.equal(shared.extractItemId(null), null);
});

test("normalizeUrlKey strips hash fragments and trailing slash", () => {
  assert.equal(
    shared.normalizeUrlKey("https://example.com/essays/quiet/#section-2"),
    "https://example.com/essays/quiet"
  );
  assert.equal(
    shared.normalizeUrlKey("https://example.com/"),
    "https://example.com/"
  );
});

test("parseTagInput normalizes hashes, commas, whitespace, and duplicates", () => {
  assert.deepEqual(
    shared.parseTagInput("#Design, essays , #design  calm-ui"),
    ["design", "essays", "calm-ui"]
  );
});

test("buildCapturePayload shapes Note, Highlight, and Quote modes", () => {
  const base = {
    selectionText: "Software that respects you saves what matters.",
    pageUrl: "https://example.com/quiet",
    pageTitle: "Why quiet software wins",
    siteName: "Example Journal",
    tags: ["design"],
    collectionId: 7,
    collectionTitle: "Reading",
  };
  const note = shared.buildCapturePayload({ ...base, mode: "note" });
  assert.equal(note.kind, "note");
  assert.equal(note.collection_id, 7);
  assert.deepEqual(note.tags, ["design"]);
  assert.equal(note.extra_data.capture_mode, "note");
  assert.match(note.text, /Why quiet software wins/);

  const hl = shared.buildCapturePayload({ ...base, mode: "highlight" });
  assert.equal(hl.kind, "note");
  assert.deepEqual(hl.tags, ["design", "highlight"]);
  assert.equal(hl.extra_data.capture_mode, "highlight");

  const quote = shared.buildCapturePayload({ ...base, mode: "quote" });
  assert.equal(quote.kind, "note");
  assert.deepEqual(quote.tags, ["design", "quote"]);
  assert.equal(quote.extra_data.capture_mode, "quote");
});

test("buildAskAgentPrompt formats selection with source context", () => {
  const prompt = shared.buildAskAgentPrompt({
    selectionText: "Quiet software wins.",
    pageTitle: "Essay",
    pageUrl: "https://example.com/quiet",
  });
  assert.match(prompt, /Quiet software wins\./);
  assert.match(prompt, /https:\/\/example\.com\/quiet/);
});

test("manifest.json lists ordered content scripts and web_accessible_resources", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../apps/extension/manifest.json", import.meta.url), "utf8")
  );
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.content_scripts[0].js, [
    "lib/shared.js",
    "content/highlights.js",
    "content/overlays.js",
    "content.js",
  ]);
  const war = manifest.web_accessible_resources?.[0]?.resources || [];
  assert.ok(war.includes("styles/tokens.css"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/extension/shared.test.mjs`
Expected: FAIL with `Cannot find module '../../apps/extension/lib/shared.js'`

- [ ] **Step 3: Create `apps/extension/styles/tokens.css`**

Define `:root, :host` tokens (`--win`, `--panel`, `--surf`, `--surf2`, `--surf3`, `--line`, `--line2`, `--ink`, `--mute`, `--mute2`, `--blue`, `--blue-ink`, `--soft`, `--ok`, `--okbg`, `--err`, `--errbg`, `--warn`, `--warnbg`, `--font-sans`, `--font-mono`), `.glass`, `.btn` (`.p`, `.s`, `.t`, `.g`, `.d`), `.clamp1`, `.clamp2`, `.clamp3`, `.mono`, instant `:focus-visible` outline (`2px solid var(--blue-ink)`), and `@media (prefers-reduced-motion: reduce)` animation/transition suppression. Never use `transition: all` or animate layout dimensions.

- [ ] **Step 4: Create `apps/extension/lib/shared.js`**

Implement `normalizeUrlKey`, `extractItemId`, `parseTagInput`, `buildCapturePayload`, `buildAskAgentPrompt`, `escapeHtml`, and `buildContextDescriptor` (32-char `prefix`/`suffix`). Expose on `globalThis.AmethystExtShared` and export via `module.exports` when `typeof module !== "undefined" && module.exports`.

- [ ] **Step 5: Update `apps/extension/manifest.json`**

Bump `"version"` to `"2.0.0"`, set `background.scripts` to `["lib/shared.js", "background.js"]`, set `content_scripts[0].js` to `["lib/shared.js", "content/highlights.js", "content/overlays.js", "content.js"]`, and add `"web_accessible_resources": [{ "resources": ["styles/tokens.css", "icons/*"], "matches": ["<all_urls>"] }]`.

- [ ] **Step 6: Run test to verify it passes**

Run: `node --test tests/extension/shared.test.mjs`
Expected: PASS (all 6 tests passing)

- [ ] **Step 7: Commit**

```bash
git add apps/extension/styles/tokens.css apps/extension/lib/shared.js apps/extension/manifest.json tests/extension/shared.test.mjs
git commit -m "feat(extension): add shared design tokens, pure helpers, and MV3 manifest"
```

---

### Task 2: Persistent Inline Highlights Engine (`content/highlights.js` + `content.css`)

**Files:**
- Create: `apps/extension/content/highlights.js`
- Modify: `apps/extension/content.css`
- Test: `tests/extension/highlights.playwright.mjs`

**Interfaces:**
- Consumes: `globalThis.AmethystExtShared` (`normalizeUrlKey`, `buildContextDescriptor`)
- Produces (`globalThis.AmethystHighlights`):
  - `captureDescriptorFromRange(range: Range) -> { exact: string, prefix: string, suffix: string } | null`
  - `wrapRange(range: Range, meta: { highlightId: string, collectionTitle?: string }) -> HTMLElement | null`
  - `restoreHighlights(records: Array<HighlightRecord>) -> number`
  - `removeHighlight(highlightId: string) -> boolean`
  - `findHighlightById(highlightId: string) -> HTMLElement | null`

- [ ] **Step 1: Write the failing Playwright test `tests/extension/highlights.playwright.mjs`**

Test using `playwright-core` headless Chromium on an HTML fixture containing cross-element inline markup (`<p>Before <em>Software that respects</em> you <strong>saves what matters</strong> and gets out.</p>`):
- Capture TextQuote descriptor from a cross-element `Range` spanning `<em>` and `<strong>`.
- `wrapRange` produces `<mark class="amethyst-saved-mark" data-amethyst-id="...">` + `<sup class="amethyst-saved-pill">saved</sup>`.
- Calling `restoreHighlights([record])` when already marked skips duplicate wrapping (`document.querySelectorAll('.amethyst-saved-pill').length === 1`).
- Clearing DOM back to original HTML and calling `restoreHighlights([record])` restores the exact `<mark>` and `<sup>saved</sup>` across `<em>`/`<strong>`.
- Calling `removeHighlight(record.highlightId)` unwraps `<mark>` text back into normal DOM nodes and removes `<sup>saved</sup>`, leaving exact original `textContent`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/extension/highlights.playwright.mjs`
Expected: FAIL (`apps/extension/content/highlights.js` not found)

- [ ] **Step 3: Implement `apps/extension/content/highlights.js` and `apps/extension/content.css`**

In `content/highlights.js`:
- Walk text nodes inside `document.body` (skipping `SCRIPT`, `STYLE`, `NOSCRIPT`, `#amethyst-ext-root`, and `.amethyst-saved-pill`) to build a linear text map (`nodes` + start/end character offsets) for both `captureDescriptorFromRange` and `resolveDescriptor` (matching `exact` scored by `prefix`/`suffix` context).
- Wrap each intersecting text-node slice inside `<mark class="amethyst-saved-mark" data-amethyst-id="${highlightId}">` (using `splitText` / `surroundContents` safely per text node so cross-element ranges never fail with `HierarchyRequestError`) and insert `<sup class="amethyst-saved-pill" data-amethyst-pill="${highlightId}" role="button" tabindex="0">saved</sup>` immediately after the final mark.
- In `removeHighlight(highlightId)`, remove `[data-amethyst-pill="${highlightId}"]` and unwrap every `mark[data-amethyst-id="${highlightId}"]` via `parent.replaceChild` + `parent.normalize()`.
- In `content.css`, keep light-DOM rules strictly scoped to `#amethyst-ext-root { all: initial; }`, `.amethyst-saved-mark` (`background: rgba(250, 204, 21, .45); color: inherit; border-radius: 2px; box-shadow: 0 0 0 2px rgba(250, 204, 21, .18);`), and `.amethyst-saved-pill` (`font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif; font-size: 10px; font-weight: 700; color: #fff; background: #3B82F6; border-radius: 6px; padding: 1px 5px; margin-left: 4px; cursor: pointer; vertical-align: super; line-height: 1; user-select: none;`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/extension/highlights.playwright.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/content/highlights.js apps/extension/content.css tests/extension/highlights.playwright.mjs
git commit -m "feat(extension): add TextQuote inline highlight engine and styles"
```

---

### Task 3: Shadow-DOM Overlays & Content Coordinator (`content/overlays.js` + `content.js`)

**Files:**
- Create: `apps/extension/content/overlays.js`
- Modify: `apps/extension/content.js`
- Test: `tests/extension/overlays.playwright.mjs`

**Interfaces:**
- Consumes: `AmethystExtShared`, `AmethystHighlights`, `styles/tokens.css`
- Produces (`globalThis.AmethystOverlays`):
  - `init(callbacks: { onQuickSave, onAskAgent, onOpenPopover, onOverflowAction, onSubmitPopover, onCreateCollection, onToastUndo, onToastOpen, onToastAskAgent }) -> Promise<void>`
  - `showToolbar(rect: DOMRect, context: { text: string, title: string, url: string, siteName: string, favicon: string }) -> void`
  - `showSavePopover(rect: DOMRect | null, context: object, data: { collections: Array, tags: Array, defaultCollectionId: number | null }) -> void`
  - `showSavedToast(toastData: { status: "success"|"queued"|"error", collectionTitle?: string, title: string, preview: string, itemId?: number|string|null, queuedKey?: string|null, highlightId?: string|null, pageUrl?: string, selectionText?: string }) -> void`
  - `hideSelectionUI() -> void`
  - `hideToast() -> void`

- [ ] **Step 1: Write the failing Playwright test `tests/extension/overlays.playwright.mjs`**

Test inside headless Chromium against a host page with hostile CSS (`* { font-family: Georgia, serif !important; color: red !important; }`) and an `<input>`/`<textarea>`:
- Selecting text inside `<input>` does NOT mount the toolbar inside `#amethyst-ext-root` Shadow DOM.
- Selecting text inside `<p>` mounts the floating toolbar (`Save`, `Ask Agent`, `Note`, `•••`) inside Shadow DOM; computed color of `.toolbar` text stays `#F2F2F3` (host CSS isolated).
- Clicking `•••` reveals `Save selection with link`, `Save page`, `Copy quote`, `Disable toolbar on this site`, `Extension options`.
- Clicking `Note` opens `SaveSelectionPopover` with `Selected text`, `From`, `Save as` (`Note`, `Highlight`, `Quote`), `Collection` (`+ New`), `Tags` (`+ Tag`); clicking `Highlight` changes CTA label to `Save highlight`; adding `#calm` tag and clicking `Save highlight` triggers `capture` message, highlights `<p>` text, and shows bottom-right `SavedToast` with `Undo`, `Open in Amethyst`, `Ask Agent`.
- Clicking `Undo` sends `undo-capture` and unwraps `<mark>` + `<sup>saved</sup>` from `<p>`.
- Pressing `Escape` closes active toolbar/popover without preventing default on normal page keys.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/extension/overlays.playwright.mjs`
Expected: FAIL (`apps/extension/content/overlays.js` not found)

- [ ] **Step 3: Implement `apps/extension/content/overlays.js`**

Build the Shadow DOM host (`#amethyst-ext-root`), load `styles/tokens.css` (via `chrome.runtime.getURL("styles/tokens.css")` fetch with embedded fallback tokens), and render the three mockup-faithful components:
- `SelectionToolbar` + `OverflowMenu` (`PcExtSelection.dc.html` geometry: `padding: 5px; border-radius: 14px`, `Save` primary `#3B82F6` pill, `Ask Agent`, `Note`, hairline divider, `•••`, caret).
- `SaveSelectionPopover` (`PcExtSaveSelection.dc.html` geometry: `width: min(480px, calc(100vw - 24px)); border-radius: 14px; padding: 18px`, `Selected text`, `From`, `Save as` segmented control, `Collection` chips + inline `+ New`, `Tags` chips + inline `+ Tag`, primary save + `Cancel`).
- `SavedToast` (`PcExtSaved.dc.html` geometry: `right: 28px; bottom: 28px; width: min(400px, calc(100vw - 28px)); border-radius: 14px; padding: 14px`, green check / amber queued icon, `Saved to <Collection>`, `Undo`, `Open in Amethyst`, `Ask Agent`, hover/focus pause on auto-dismiss timer).

- [ ] **Step 4: Rewrite `apps/extension/content.js`**

Coordinate:
- Storage preferences (`enableFloatingButton`, `enableInlineHighlights`, `blockedDomains`, `defaultCollectionId`, `savedHighlightsByUrl`).
- Suppressed selection inside `input`, `textarea`, `select`, `[contenteditable]` and `blockedDomains`.
- Restoring stored highlights on `document_idle` (+ 600ms delayed second pass for SPA content).
- Clicking `.amethyst-saved-pill` opens `SavedToast` for that saved record.
- Handling background messages: `show-toast`, `apply-highlight`, `remove-highlight`, `hydrate-highlight`, `open-save-popover`, `get-metadata`, `get-selection`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node tests/extension/overlays.playwright.mjs`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/extension/content/overlays.js apps/extension/content.js tests/extension/overlays.playwright.mjs
git commit -m "feat(extension): implement Shadow DOM overlays and content coordinator"
```

---

### Task 4: Service Worker (`background.js`) — Context Menus, API Client, Undo & Offline Queue

**Files:**
- Modify: `apps/extension/background.js`
- Test: `tests/extension/background.test.mjs`

**Interfaces:**
- Consumes: `AmethystExtShared` (`importScripts("lib/shared.js")` guarded when not already loaded; `module.exports` testability hook in Node)
- Handles runtime messages:
  - `capture` -> `{ success, item, itemId, queued, queuedKey, collectionTitle, error }`
  - `undo-capture` -> `{ success, error }`
  - `get-metadata-bundle` -> `{ connected, collections, tags, serverUrl, appUrl }`
  - `create-collection` -> `{ success, collection, error }`
  - `open-in-amethyst` -> `{ ok }`
  - `open-ask-agent` -> `{ ok }`
  - `open-options` -> `{ ok }`
  - `check-connection`, `flush-queue`, `retry-queue-item`, `remove-queue-item`

- [ ] **Step 1: Write the failing test `tests/extension/background.test.mjs`**

Using `node --test` with mocked `chrome.*` APIs and mocked `fetch`:
- `captureContent` against `POST /api/library` returning top-level `{ id: 105, title: "Quiet software" }` extracts `itemId === 105` and notifies tab with `apply-highlight` + `show-toast`.
- `undoCapture` with `{ itemId: 105 }` sends `DELETE /api/library/105` and notifies tab `remove-highlight`.
- Offline `captureContent` (network error) enqueues with `queuedKey`, notifies tab with `queued` status, and `undoCapture({ queuedKey })` removes that item from `offlineQueue` while offline.
- `flushOfflineQueue()` posts queued item, receives `{ id: 202 }`, removes from `offlineQueue`, and updates matching `savedHighlightsByUrl` record's `itemId = 202`.
- `setupContextMenus()` with collections `[{ id: 1, title: "Reading" }, { id: 2, title: "Ideas" }]` builds `Save to Amethyst` parent, `Save page`, `Save selection as note`, `Save selection with link`, `Ask Agent about selection`, `Add to collection…` + per-collection child items, media items, and `Extension options` without duplicate IDs across repeated refreshes.
- `openAskAgent` and `openLibraryItem` open `${appUrl}/chat?prompt=...` and `${appUrl}/library?item=105`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/extension/background.test.mjs`
Expected: FAIL (new actions/exports not implemented in `background.js`)

- [ ] **Step 3: Implement `apps/extension/background.js`**

- Guard `if (typeof importScripts === "function" && !globalThis.AmethystExtShared) importScripts("lib/shared.js");` at top, and optionally export handler functions when `typeof module !== "undefined" && module.exports` so unit tests run directly without altering Chrome/Firefox runtime behavior.
- Serialize `setupContextMenus()` behind a promise chain so concurrent `onInstalled`, `onStartup`, and `create-collection` refreshes never collide on `chrome.contextMenus.create`.
- Fetch `/api/library/lists` and `/api/library/tags` cleanly with short timeout (`1800ms`) and fallback cache in `chrome.storage.local` (`cachedCollections`, `cachedTags`).
- Implement `resolveAppUrl(config, serverUrl)` preferring `config.appUrl || serverUrl` so Vite dev `:5173` overrides work alongside served desktop builds (`:4141` / `:8000`).

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/extension/background.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/background.js tests/extension/background.test.mjs
git commit -m "feat(extension): upgrade background worker with collection menus, undo, and queue hydration"
```

---

### Task 5: Redesigned Toolbar Popup & Extension Options (`popup/` + `options/`)

**Files:**
- Modify: `apps/extension/popup/popup.html`
- Modify: `apps/extension/popup/popup.css`
- Modify: `apps/extension/popup/popup.js`
- Modify: `apps/extension/options/options.html`
- Modify: `apps/extension/options/options.css`
- Modify: `apps/extension/options/options.js`
- Test: `tests/extension/popup_options.playwright.mjs`

**Interfaces:**
- Consumes: `../styles/tokens.css`, `../lib/shared.js`, `background.js` messages (`get-metadata-bundle`, `capture`, `create-collection`, `open-ask-agent`, `open-in-amethyst`, `flush-queue`, `retry-queue-item`, `remove-queue-item`)

- [ ] **Step 1: Write the failing Playwright test `tests/extension/popup_options.playwright.mjs`**

Serve `apps/extension/` over a temporary `node:http` server inside the test and drive `popup/popup.html` (`360x580` viewport) and `options/options.html` (`1024x768` viewport) with mocked `chrome.*`:
- `popup.html` renders connection pill, active tab `From` card, active selection excerpt if returned by tab, kind pills (`Auto`, `Article`, `Video`, `Paper`, `Note`), collection chips + `+ New`, tag chips + `+ Tag`, quick note input, `Save to Library`, `Ask Agent`, and footer (`Open Library`, queue badge, `Settings`), with `document.documentElement.scrollWidth <= 360`.
- Selecting a collection + adding `#research` tag and clicking `Save to Library` sends `capture` payload with `collection_id` and `tags: ["research"]`.
- `options.html` renders Server URL, Web App URL, Device Token, `Test Connection`, floating toolbar toggle, inline highlights toggle, Default Collection select, blocked sites chips (clicking remove updates storage), and offline queue items with individual `Retry` and `Remove` buttons.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/extension/popup_options.playwright.mjs`
Expected: FAIL (new controls/tokens missing in legacy `popup/` and `options/`)

- [ ] **Step 3: Implement `apps/extension/popup/popup.{html,css,js}`**

Link `../styles/tokens.css` and `../lib/shared.js`. Match the dark glass / `#3B82F6` visual language of `PcExtSaveSelection.dc.html`. Wire `get-metadata-bundle`, `get-selection` from active tab, `+ New` collection creation, `+ Tag` chip input, `Save to Library`, `Ask Agent`, and footer links (`Open Library`, queue badge opening Options queue section, `Settings`).

- [ ] **Step 4: Implement `apps/extension/options/options.{html,css,js}`**

Link `../styles/tokens.css` and `../lib/shared.js`. Include Connection (`serverUrl`, `appUrl`, `deviceToken`, `Test Connection`), Capture Preferences (`enableFloatingButton`, `enableInlineHighlights`, `defaultCollectionId`, `blockedDomains` chips with remove), and Offline Queue (`Sync Now`, live item list with per-item `Retry` and `Remove`), plus auto-save / `Save Settings` confirmation.

- [ ] **Step 5: Run test to verify it passes**

Run: `node tests/extension/popup_options.playwright.mjs`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add apps/extension/popup/ apps/extension/options/ tests/extension/popup_options.playwright.mjs
git commit -m "feat(extension): redesign popup and options with collection/tag pickers and queue controls"
```

---

### Task 6: App Deep-Links (`Library.jsx` & `App.jsx`), Backend Contract Tests & Docs

**Files:**
- Modify: `frontend/src/views/Library.jsx:297-325`
- Modify: `frontend/src/App.jsx:70-87`
- Modify: `tests/test_extension_cors.py`
- Modify: `apps/extension/README.md`

**Interfaces:**
- Consumes: `openChatWithPrompt(prompt)` from `frontend/src/store.jsx`, `api.libraryItem(id)` from `frontend/src/api.js`
- Produces: `/library?item=<id>` modal auto-open + param strip; `/chat?prompt=...` fresh chat handoff + param strip

- [ ] **Step 1: Write the failing backend/contract tests in `tests/test_extension_cors.py`**

Add tests to `tests/test_extension_cors.py` using FastAPI `TestClient`:
- `test_cors_chrome_extension_delete_preflight` (`Access-Control-Request-Method: DELETE` returns 200 and allows origin + `DELETE`).
- `test_extension_capture_collection_tags_and_undo(tmp_path, monkeypatch)` (or isolated test store/service): verifies `POST /api/library` with `kind: "note"`, `tags: ["design"]`, `collection: "Reading"` returns HTTP 201 with top-level `"id"` and `"tags"`, `GET /api/library/lists` includes `"Reading"`, and `DELETE /api/library/{id}` succeeds for Undo.

- [ ] **Step 2: Run pytest to verify new tests fail/verify baseline**

Run: `/home/wayne/Documents/GitHub/amethyst/.venv/bin/pytest tests/test_extension_cors.py -v`
Expected: New tests fail until written/wired (or inspect exact fixture needs for isolated Library DB).

- [ ] **Step 3: Implement deep-link hooks in `frontend/src/views/Library.jsx` and `frontend/src/App.jsx`**

- In `frontend/src/views/Library.jsx`: add `useEffect` watching `params.get('item')`. When a positive integer ID is present, load `api.libraryItem(itemId)` (or reuse matching item from `items`), call `setActiveModalItem(fetchedItem)`, and delete `item` from `URLSearchParams(params)` via `setParams(next, { replace: true })`.
- In `frontend/src/App.jsx` (`useDaemonSummon`): read `params.get('prompt')`. When present, call `openChatWithPrompt(promptText)` from `useApp()`, delete `prompt` from `params`, and replace URL via `window.history.replaceState`.

- [ ] **Step 4: Update `apps/extension/README.md`**

Document the upgraded floating toolbar, right-click `Save to Amethyst` menu + `Add to collection…` submenu, Save Selection popover (`Note | Highlight | Quote`, collections, tags), persistent inline `saved` highlights, bottom-right toast (`Undo`, `Open in Amethyst`, `Ask Agent`), popup, and options.

- [ ] **Step 5: Run full verification suite**

Run:
- `/home/wayne/Documents/GitHub/amethyst/.venv/bin/pytest tests/test_extension_cors.py -v`
- `node --test tests/extension/shared.test.mjs tests/extension/background.test.mjs`
- `node tests/extension/highlights.playwright.mjs && node tests/extension/overlays.playwright.mjs && node tests/extension/popup_options.playwright.mjs`
- `npm --prefix frontend run build && npm --prefix frontend run lint`

Expected: All tests pass, `frontend` builds cleanly with zero new lint errors.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/views/Library.jsx frontend/src/App.jsx tests/test_extension_cors.py apps/extension/README.md
git commit -m "feat(extension): wire Library/Chat deep-links, contract tests, and docs"
```

---

## Self-Review Checklist

- **Spec coverage:** Floating toolbar (Task 3), Save Selection popover (Task 3), Inline highlight + Saved toast with Undo/Open/Ask Agent (Tasks 2–4), Context menu + `Add to collection…` (Task 4), Popup & Options (Task 5), Top-level `id` fix + deep-links (Tasks 4 & 6). No gaps.
- **Step scan:** Every step specifies exact file paths, signatures, test assertions, and runnable commands.
- **Type consistency:** `extractItemId`, `buildCapturePayload`, `buildAskAgentPrompt`, `normalizeUrlKey`, `AmethystHighlights`, `AmethystOverlays`, `openChatWithPrompt`, `setActiveModalItem` match across tasks and verified source files.
- **Review Focus coverage:** All 5 Review Focus items have explicit automated tests in Tasks 1, 2, 3, 4, and 6.

