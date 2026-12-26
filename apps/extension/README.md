# Amethyst Browser Extension: Library Integration

Capture pages, passages, links, images, and videos from the web directly into your Amethyst Library — or hand a selection straight to the Amethyst Agent.

## Features

- **Floating Selection Toolbar**: Highlight text on any page to reveal a Shadow-DOM floating toolbar with **Save** (quick save), **Ask Agent** (opens Amethyst Chat with the passage pre-filled), and **Note** (opens the Save Selection popover).
- **Save Selection Popover (`Note | Highlight | Quote`)**:
  - Switch between **Note**, **Highlight**, and **Quote** save modes.
  - Pick an existing collection or create/type a collection, add comma- or chip-based **tags**, and include an optional note before saving.
- **Persistent Inline `saved` Highlights**:
  - Saved passages are wrapped in subtle inline highlights using TextQuote matching (`exact`, `prefix`, `suffix`) and restored automatically when you revisit the page.
  - Clicking an inline highlight re-opens the confirmation toast/actions for that saved item.
- **Bottom-Right Saved Toast**:
  - Confirms each capture (or offline queue entry) with one-click **Undo** (deletes the created item via `DELETE /api/library/{id}` or removes the queued entry and clears the inline highlight), **Open in Amethyst** (`/library?item=<id>`), and **Ask Agent** (`/chat?prompt=...`).
- **Right-Click `Save to Amethyst` Context Menu**:
  - **Save page**, **Save selection as note**, **Save selection with link**, **Ask Agent about selection**, and **Add to collection…** (live submenu populated from `/api/library/lists`).
  - Media/link actions: **Save link**, **Save image**, **Save video**, plus **Extension options**.
- **Toolbar Popup (`Alt+Shift+S` / icon click)**:
  - Displays the active tab (`From` card) and any current text selection excerpt.
  - Supports **Kind** pills (`Auto`, `Article`, `Video`, `Paper`, `Note`), **Collection** and **Tags** chips, **Quick note**, **Save to Library**, **Ask Agent**, live connection status, **Open Library**, offline queue badge, and **Settings**.
- **Options Page**:
  - Configure **Server URL** (auto-probes `127.0.0.1:8000`, `localhost:8000`, `127.0.0.1:4141`, `localhost:4141`), optional **Web App URL** (for deep links when the frontend runs on a separate port such as `:5173`), and optional **Device Token**, with **Test Connection**.
  - Toggle **Show floating toolbar on text selection**, **Show inline highlights on saved pages**, choose a **Default Collection**, manage **Blocked Sites**, and inspect or **Sync Now** on the **Offline Queue**.
- **Offline Queue & Cross-Browser MV3**:
  - Captures made while Amethyst is unreachable are stored in `chrome.storage.local` and synced automatically when the server reconnects.
  - Manifest V3 support for Chrome, Brave, Edge, and Firefox.

---

## Installation & Setup

### Google Chrome, Brave, and Microsoft Edge

1. Open the extension manager:
   - Chrome / Brave: navigate to `chrome://extensions`
   - Edge: navigate to `edge://extensions`
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `apps/extension/` folder in this repository.

### Mozilla Firefox

1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `apps/extension/manifest.json`.

---

## Configuration

Click the Amethyst icon in the browser toolbar, then click **Settings** (or right-click `Save to Amethyst` -> **Extension options**):

- **Server URL**: Defaults to auto-probing `http://127.0.0.1:8000` (and `4141`).
- **Web App URL (optional)**: Override for **Open in Amethyst**, **Open Library**, and **Ask Agent** deep links when the web UI runs on another origin/port (e.g. `http://127.0.0.1:5173`).
- **Device Token (optional)**: Leave empty for local loopback trust, or provide a paired token for token-protected instances.
- **Capture Preferences**: Toggle floating toolbar and inline highlights, pick a default collection, and manage blocked domains.
- **Offline Queue**: Inspect queued captures and trigger **Sync Now**.

---

## Integration Details

- **API Endpoints**: `POST /api/library`, `GET /api/library/lists`, `GET /api/library/tags`, `DELETE /api/library/{id}` (Undo), and `GET /api/ping` on the Amethyst backend.
- **Deep Links**:
  - `/library?item=<id>` opens the saved item's detail modal in Library and strips `item` from the URL.
  - `/chat?prompt=...` opens a fresh Chat view pre-filled with the Ask Agent prompt and strips `prompt` from the URL.
- **Automatic Enrichment**: Captured items are saved under `~/.amethyst/library/` and indexed in SQLite for full-text and vector retrieval.
