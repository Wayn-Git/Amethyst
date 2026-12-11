# Amethyst Browser Extension Redesign — Design Specification

**Date:** 2026-12-06  
**Scope:** `apps/extension/` (symlinked at `extension/`), `frontend/src/App.jsx`, `frontend/src/views/Library.jsx`, and extension contract tests.  
**Reference Mockups:** `/home/wayne/Downloads/Extention/Extracted/` (`PcExtSelection.dc.html`, `PcExtContextMenu.dc.html`, `PcExtSaveSelection.dc.html`, `PcExtSaved.dc.html`).

---

## 1. Overview & Goals

Replace the legacy purple prototype UI in `apps/extension/` with the dark glassmorphic `#3B82F6` design system from the extracted reference mockups, and wire every enlisted feature end-to-end against the Amethyst backend and web app:

1. **Floating Selection Toolbar** (`Save`, `Ask Agent`, `Note`, `•••` overflow menu).
2. **Right-Click Context Menu** (`Save to Amethyst` parent menu with `Save page`, `Save selection as note`, `Save selection with link`, `Ask Agent about selection`, live `Add to collection…` submenu, context-aware media items, and `Extension options`).
3. **Save Selection Popover** (`Selected text`, `From` source site, `Save as: Note | Highlight | Quote`, live `Collection` chips + `+ New`, live `Tags` chips + `+ Tag`, dynamic primary save button, and `Cancel`).
4. **Saved State — Inline Highlight & Glass Toast** (persistent per-URL TextQuote `<mark>` + `<sup>saved</sup>` pill, bottom-right glass toast with `Saved to <Collection>`, `Undo`, `Open in Amethyst`, and `Ask Agent`).
5. **Cohesive Toolbar Popup & Extension Options** matching the same dark glass token system, supporting collection/tag picking, `Ask Agent`, per-site blocklist management, and offline queue inspection/retry.
6. **App Deep-Links** for `Open in Amethyst` (`/library?item=<id>`) and `Ask Agent` (`/chat?prompt=...`).

---

## 2. Architecture & Module Layout

Keep `apps/extension/` zero-build (loadable directly via "Load unpacked" in Chrome/Brave/Edge and "Load Temporary Add-on" in Firefox MV3).

### 2.1 File Layout (`apps/extension/`)

- `manifest.json` — MV3 manifest; lists `["content/highlights.js", "content/overlays.js", "content.js"]` in `content_scripts.js` (classic ordered scripts for reliable Chrome + Firefox MV3 compatibility) and exposes `styles/tokens.css` via `web_accessible_resources` for Shadow DOM `<link>`/fetch loading; keeps `contextMenus`, `activeTab`, `storage`, `notifications`, and `http://127.0.0.1/*` / `http://localhost/*` host permissions.
- `styles/tokens.css` — Canonical visual tokens (`--win`, `--panel`, `--surf`, `--surf2`, `--surf3`, `--line`, `--line2`, `--ink`, `--mute`, `--mute2`, `--blue`, `--blue-ink`, `--soft`, `--ok`, `--okbg`, `--err`, `--errbg`, `--warn`, `--warnbg`), `.glass`, `.btn` variants (`.p`, `.s`, `.t`, `.g`, `.d`), `.mono`, `.clamp1/.clamp2/.clamp3`, `:focus-visible`, and `prefers-reduced-motion` rules.
- `content/highlights.js` — TextQuote anchoring (`{ exact, prefix, suffix }`), range resolution across DOM text nodes, wrapping matches in `<mark class="amethyst-saved-mark">` + `<sup class="amethyst-saved-pill">saved</sup>`, per-URL persistence in `chrome.storage.local` (`savedHighlightsByUrl`), restoration on page load/revisit, and removal on `Undo`.
- `content/overlays.js` — Single Shadow DOM host (`#amethyst-ext-root`, `attachShadow({ mode: 'open' })`, `z-index: 2147483647`) rendering:
  - `SelectionToolbar` + `OverflowMenu`
  - `SaveSelectionPopover`
  - `SavedToast`
- `content.js` — Selection listener (suppressed in inputs/textareas/`contenteditable` and blocked hostnames), metadata extraction, highlight click handling, and message routing with `background.js`.
- `content.css` — Light-DOM scoped styles strictly for `.amethyst-saved-mark` and `.amethyst-saved-pill` (and Shadow host reset `all: initial`).
- `background.js` — Service worker managing:
  - Server discovery (`preferredUrl`, `http://127.0.0.1:8000`, `http://localhost:8000`, `http://127.0.0.1:4141`, `http://localhost:4141`).
  - Dynamic `Save to Amethyst` context menu tree + `Add to collection…` submenu synced from `GET /api/library/lists`.
  - Capture API calls (`POST /api/library`), item deletion for `Undo` (`DELETE /api/library/{id}`), collection fetching/creation (`GET/POST /api/library/lists`), tag fetching (`GET /api/library/tags`).
  - Offline queue (`offlineQueue` in `chrome.storage.local`) with automatic flush on connectivity and badge count updates.
  - Tab opening for `Open in Amethyst` and `Ask Agent`.
- `popup/popup.html`, `popup/popup.css`, `popup/popup.js` — Redesigned 360px popup using `styles/tokens.css`.
- `options/options.html`, `options/options.css`, `options/options.js` — Redesigned settings page using `styles/tokens.css`.

### 2.2 Visual & Craft Floor

- **Colors:** `--win: #0A0A0F`, `--panel: #111112`, `--surf: #171718`, `--surf2: #1D1D1F`, `--surf3: #262628`, `--line: #262628`, `--ink: #F2F2F3`, `--mute: #9A9AA0`, `--mute2: #6C6C72`, `--blue: #3B82F6`, `--blue-ink: #7AA9FA`, `--soft: rgba(59,130,246,.16)`, `--ok: #3DD16F`, `--okbg: rgba(61,209,111,.14)`, `--err: #FF6B61`, `--errbg: rgba(255,69,58,.14)`, `--warn: #F5A623`, `--warnbg: rgba(245,166,35,.14)`.
- **Glass:** `background: rgba(32,32,35,.86); backdrop-filter: blur(28px) saturate(180%); box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 0 0 1px rgba(255,255,255,.07), 0 18px 48px rgba(0,0,0,.55);`
- **Typography:** `'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`; mono `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`.
- **Motion & A11y:** Only animate `transform` and `opacity` (never `transition: all`, never layout dimensions). Include instant `:focus-visible` outlines on every interactive element and `@media (prefers-reduced-motion: reduce)` fallbacks.

---

## 3. Feature Specifications

### 3.1 Floating Selection Toolbar (`PcExtSelection`)

- **Trigger:** Non-collapsed text selection `>= 3` characters outside `input`, `textarea`, `select`, and `[contenteditable]`, when floating toolbar is enabled and current hostname is not in `blockedDomains`.
- **Positioning:** Clamped within viewport horizontally, positioned above the selection `Range.getBoundingClientRect()` (flips below if near top edge) with bottom/top pointer caret.
- **Buttons:**
  - **Save** (primary `.btn.p` pill with Amethyst diamond icon): Immediately captures the selection as a highlight/note with source URL (`collection_id` set if `defaultCollectionId` is configured), creates persistent inline highlight, and shows `SavedToast`.
  - **Ask Agent**: Builds prompt containing the selected text and source title/URL, sends `open-ask-agent` to `background.js` to open Amethyst `/chat?prompt=...`.
  - **Note**: Transitions toolbar into `SaveSelectionPopover` anchored to the same selection coordinates.
  - **`•••` Overflow**: Toggles compact glass menu:
    - `Save selection with link`
    - `Save page`
    - `Copy quote` (copies `> "..." — Title (URL)` to clipboard)
    - `Disable toolbar on this site` (adds `window.location.hostname` to `blockedDomains`)
    - `Extension options` (asks `background.js` to open `options.html`)

### 3.2 Save Selection Popover (`PcExtSaveSelection`)

- **Header:** Amethyst icon + `Save selection` + `×` close button (`Esc` also closes).
- **`SELECTED TEXT`:** Quoted preview (`“...”`) in `--surf2` bordered box.
- **`FROM`:** Site favicon (with globe SVG fallback) + page title + hostname.
- **`SAVE AS`:** 3-segment toggle (`Note` | `Highlight` | `Quote`):
  - Updates primary submit label dynamically: `Save note` / `Save highlight` / `Save quote`.
  - Maps to `POST /api/library` payload:
    - `Note`: `kind: "note"`, `title: "Note: <pageTitle>"`, `text: "> <selection>\n\nSource: [<pageTitle>](<url>)"`, `extra_data: { capture_mode: "note", source_url, selection }`.
    - `Highlight`: `kind: "note"`, `title: "Highlight: <pageTitle>"`, `text: "> <selection>\n\nSource: [<pageTitle>](<url>)"`, `tags: [...selectedTags, "highlight"]` (deduped), `extra_data: { capture_mode: "highlight", source_url, selection }`.
    - `Quote`: `kind: "note"`, `title: "Quote: <pageTitle>"`, `text: "> <selection>\n\nSource: [<pageTitle>](<url>)"`, `tags: [...selectedTags, "quote"]` (deduped), `extra_data: { capture_mode: "quote", source_url, selection }`.
- **`COLLECTION`:** Live chips from `GET /api/library/lists` (cached + refreshed in background), single-select toggleable + `+ New` chip that reveals an inline input; pressing `Enter` calls `POST /api/library/lists` with `{ title }`, appends the new chip, selects it, and refreshes context menus.
- **`TAGS`:** Top/recent tags from `GET /api/library/tags` as toggleable `#tag` chips + `+ Tag` chip revealing inline input (`Enter` or `,` adds normalized lowercase tag chip).
- **Actions:** Primary submit button (`Ctrl/Cmd+Enter`) + `Cancel`.

### 3.3 Inline Highlight & Bottom-Right Saved Toast (`PcExtSaved`)

- **Inline Highlight (`content/highlights.js`):**
  - Captures TextQuote descriptor (`exact`, 32-char `prefix`, 32-char `suffix`) before mutating DOM.
  - Wraps single-node or multi-node text ranges safely in `<mark class="amethyst-saved-mark" data-amethyst-id="...">` followed by `<sup class="amethyst-saved-pill">saved</sup>`.
  - Persists `{ highlightId, itemId, queuedKey, url, exact, prefix, suffix, collectionTitle, createdAt }` under `savedHighlightsByUrl[normalizedUrl]` in `chrome.storage.local`.
  - On page load (`document_idle` + short delayed retry for SPA hydration), restores stored highlights for `normalizedUrl` and sets `itemId` when offline queue items flush.
  - Clicking `<sup class="amethyst-saved-pill">` reopens the `SavedToast` for that highlight (allowing `Open in Amethyst`, `Ask Agent`, or `Undo`).
- **Saved Toast:**
  - Fixed bottom-right (`right: 28px; bottom: 28px; width: min(400px, calc(100vw - 32px))`), auto-dismisses after 6s (pauses on hover/focus).
  - Status header: Green checkmark (`--okbg`/`--ok`) when saved, or amber clock/queue badge (`--warnbg`/`--warn`) when queued offline.
  - Title: `Saved to <CollectionName>` (falls back to `Saved to Library` or `Queued offline`).
  - Subtitle: 1-line truncated selection/page title.
  - **`Undo` button:**
    - If saved online with `itemId`: calls `DELETE /api/library/{itemId}`.
    - If queued offline: removes matching entry from `offlineQueue`.
    - Removes the DOM `<mark>`/`<sup>` highlight and its `savedHighlightsByUrl` record, then dismisses the toast.
  - **Action buttons:**
    - **`Open in Amethyst`**: Opens `${appUrl}/library?item=${itemId}` (or `${appUrl}/library` if queued/no ID).
    - **`Ask Agent`**: Opens `${appUrl}/chat?prompt=...` with the captured text + source URL.

### 3.4 Right-Click Context Menu (`PcExtContextMenu`)

Created on `chrome.runtime.onInstalled`, `chrome.runtime.onStartup`, and refreshed whenever collections change (`POST /api/library/lists` or popup/options open):

- Root parent: `Save to Amethyst` (`contexts: ["page", "frame", "selection", "image", "link", "video", "audio"]`)
  - `Save page` (`contexts: ["page", "frame"]`)
  - `Save selection as note` (`contexts: ["selection"]`)
  - `Save selection with link` (`contexts: ["selection"]`)
  - `Ask Agent about selection` (`contexts: ["selection"]`)
  - `Add to collection…` (`contexts: ["selection", "page", "frame"]`) — dynamically populated child items for each collection from `GET /api/library/lists` (saves selection if `info.selectionText` exists, else saves page, directly into that `collection_id`, and triggers highlight + toast).
  - Context-aware media items:
    - `Save image` (`contexts: ["image"]`)
    - `Save link` (`contexts: ["link"]`)
    - `Save video / audio` (`contexts: ["video", "audio"]`)
  - `Extension options` (`contexts: ["all"]`)

### 3.5 Toolbar Popup & Extension Options

- **Toolbar Popup (`apps/extension/popup/`):**
  - 360px dark glass layout (`--panel`/`--surf2`/`--line`/`--blue`), connection status pill (`Connected (:port)` / `App Offline`), active tab `From` preview, optional detected active selection snippet (via `chrome.tabs.sendMessage(tab.id, { action: "get-selection" })`), kind pills (`Auto`, `Article`, `Video`, `Paper`, `Note`), live `Collection` chips + `+ New`, live `Tags` chips + `+ Tag`, `Quick Note` input, primary `Save to Library` button, secondary `Ask Agent` button, and footer (`Open Library`, pending queue pill, `Settings`).
- **Extension Options (`apps/extension/options/`):**
  - Centered max-width 680px settings layout on `--win` canvas with `--panel` cards:
    - **Connection:** Amethyst Server URL (auto-probe `:8000` / `:4141` + `Test Connection`), Optional Web App URL (defaults to Server URL; useful when running Vite dev at `:5173`), Device Token.
    - **Capture Preferences:** Toggle floating selection toolbar (`enableFloatingButton`), toggle persistent inline `saved` highlights (`enableInlineHighlights`), Default Collection dropdown, and Blocked Sites chip list with remove buttons (`blockedDomains`).
    - **Offline Queue:** Live count, `Sync Now`, and per-item list with individual `Retry` and `Remove` controls.

---

## 4. Backend & App Wiring Details

1. **Bug Fix in `apps/extension/background.js`:**
   - `POST /api/library` (`backend/api/main.py:9688`) returns `{**captured.item, "already_logged": captured.already_logged}` directly at top level. Update `background.js` to read `const item = data?.item || data;` so `item.id` is reliably captured for `Undo` and `Open in Amethyst`.
2. **Open in Amethyst (`frontend/src/views/Library.jsx`):**
   - Read `params.get('item')`. When present (numeric ID), check loaded `items` or fetch `api.libraryItem(itemId)` and set `detailStack` (`setActiveModalItem(item)`), then delete `item` from URL search params (`replace: true`) so closing the modal does not reopen on reload.
3. **Ask Agent (`frontend/src/App.jsx`):**
   - In `useDaemonSummon` (or root mount `useEffect`), read `params.get('prompt')`. When non-empty, call `openChatWithPrompt(prompt)` from `useApp()` (which clears `activeId`, sets `pendingPrompt`, and navigates to `/chat`), then strip `prompt` from `window.location.search` via `window.history.replaceState`.

---

## 5. Error Handling & Edge Cases

- **Backend Offline:** Saving still works locally via `offlineQueue`; `SavedToast` shows amber queued status and supports `Undo` (removes from queue). Online-only collection creation (`+ New`) shows a concise inline error in `--err` if backend is unreachable.
- **Restricted Pages (`chrome://`, `about:`, PDFs):** Context menu & popup gracefully fall back to `chrome.notifications` when content script cannot run.
- **Unmatched Highlight Anchor on Revisited Page:** If page text changed since saving, `content/highlights.js` silently skips unmatched anchors without throwing or corrupting the DOM.
- **Duplicate Highlights:** Guard against re-wrapping an already-highlighted `<mark class="amethyst-saved-mark">` range.

---

## 6. Verification Plan

1. **Backend & CORS Contract Tests:** Run `pytest tests/test_extension_cors.py` plus new tests verifying `POST /api/library` (returning top-level `id`, `tags`, `collection_id`), `DELETE /api/library/{id}` (Undo), and `GET/POST /api/library/lists`.
2. **Extension Logic & DOM Verification:** Run a Node test suite (using Node test runner / JSDOM) testing `content/highlights.js` (TextQuote capture, multi-node wrap, restore, undo), payload formatting for `Note | Highlight | Quote`, and `offlineQueue` enqueue/flush/undo.
3. **Frontend Deep-Link & Build Check:** Run `npm run build` in `frontend/` and verify `/library?item=` and `/chat?prompt=` behavior.
4. **Browser Visual Inspection:** Serve a local test article page and verify all 4 extension overlay states, popup, and options page match the reference mockups cleanly without clipping or contrast regressions.
