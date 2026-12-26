# Amethyst Library — PC ↔ Mobile Sync & Website Link Thumbnails Design Spec

**Date**: 2026-11-25  
**Status**: Draft — Ready for User Review  
**Scope**: Sub-project 1 of 4 (`Sync & Thumbnails` -> `AI Intent & Movie Extraction` -> `Genre Filtering & Tags` -> `Mobile/PC UI Polish & Skeletons`)  
**Selected Architecture**: Approach A — Unified Reconciliation + Dual-Channel Sync (LAN/Relay + Scheduled Drive) + Tiered Thumbnail Resolver

---

## 1. Problem Statement & Verified Root Causes

Users saving items on Amethyst Mobile and later opening Amethyst on PC observe older, partially synced, or missing items, while saved website links frequently display a generic default globe icon instead of real site artwork.

Root-cause inspection verified the following defects across Mobile, PC Desktop, Relay Sync, and Backend Storage:

1. **Minimal Mobile → PC Uploads**: [`shareQueue.js`](../../../apps/web/src/mobile/shareQueue.js#L844-L849) calls `api.createLibraryItem({ url, title, notes, force: true })`, omitting mobile-generated `summary`, `summary_fields`, `tags`, `resources`, `entity`, `checklist`, and `thumbnail_url`. Captures saved offline (`local_only` / 16-hex SHA-256 IDs) are not flushed back when LAN/Tunnel reconnects.
2. **Broken Drive JSON Bridge & Manual-Only Runner**: Mobile [`driveSync.js`](../../../apps/web/src/mobile/driveSync.js#L299) writes `<sha256[:16]>.json` item payloads to Drive, whereas PC [`sync_engine.py`](../../../apps/backend/backend/library/storage/sync_engine.py#L108-L453) (`ingest_inbound_item`) only parses `library-catalog.json`, thumbnails, `.mp4`/audio, and `.md`/`.txt`/`.html`, falling through `.json` item payloads. Furthermore, [`runner.py`](../../../apps/backend/backend/library/runner.py#L13-L71) only runs `sweep_unsummarized()` and never schedules background two-way Drive sync.
3. **Incomplete Relay Sync & Off-LAN Hydration**:
   - [`registry.py`](../../../apps/backend/backend/sync/registry.py#L270-L280) omits `category`, `status`, `progress`, `is_favorite`, `is_pinned`, `position`, `entity`, `extra_data`, `resources`, `checklist`, `summary_fields`, `deleted_at`, and external thumbnail URLs.
   - [`intents.py`](../../../apps/backend/backend/sync/intents.py#L250-L254) supports only chat intents (`turn`, `new_conversation`, `stop`), providing no off-LAN write path for mobile library captures, edits, or deletions.
   - [`MobileLibrary.jsx`](../../../apps/web/src/mobile/views/MobileLibrary.jsx#L244-L271) only queries `api.library({ limit: 500 })` and never reads Relay `replica` or Drive `library-catalog.json` when PC is offline. [`collectionsSync.js`](../../../apps/web/src/mobile/collectionsSync.js) only executes the Drive catalog branch when `pulledLists.length === 0`.
4. **Website Link Thumbnail Failures & Globe Fallbacks**:
   - `/api/library/detect` in [`main.py`](../../../apps/backend/backend/api/main.py#L8832) reads `getattr(page, "thumbnail", None)` even though [`FetchedPage`](../../../apps/backend/backend/web/reader.py#L67-L80) defines `image`, causing `/detect` to always return `thumbnail: ""`.
   - `extract_metadata()` in [`reader.py`](../../../apps/backend/backend/web/reader.py#L143-L185) returns the first HTML `<link rel="icon"|apple-touch-icon>` match (often a 16×16 favicon) rather than ranking artwork by size/type.
   - `capture_url()` in [`service.py`](../../../apps/backend/backend/library/service.py#L1085) calls `self._save_thumb(item["id"], thumb_url)` without `base_url=url`, breaking relative `og:image` paths.
   - Both backend ([`service.py`](../../../apps/backend/backend/library/service.py#L983), [`links_resolver.py`](../../../apps/backend/backend/library/enrichment/links_resolver.py#L71)) and frontend ([`linkPlatform.js`](../../../apps/web/src/mobile/linkPlatform.js#L323-L443), [`LibraryCard.jsx`](../../../apps/web/src/views/library/LibraryCard.jsx#L138)) fall back to `https://www.google.com/s2/favicons` (which serves Google's default grey/blue globe PNG for unindexed/blocked domains) or `<svg>globe</svg>` ([`linkIcons.jsx`](../../../apps/web/src/mobile/linkIcons.jsx#L87-L113), [`LibraryDetailModal.jsx`](../../../apps/web/src/views/library/LibraryDetailModal.jsx#L1686)).
   - Desktop [`LibraryCard.jsx`](../../../apps/web/src/views/library/LibraryCard.jsx#L287-L290) only renders images when `thumbnail_path` / YouTube / slides are present, ignoring valid remote `thumbnail_url` values.

---

## 2. Target Architecture

```mermaid
flowchart LR
    subgraph Mobile ["Amethyst Mobile (Capacitor / Web)"]
        IDB[("IndexedDB: saved_items + cached_library + thumbnails")]
        SQ["shareQueue + flushLocalCaptures()"]
        REP["Relay replica.js + intents"]
        MUI["MobileLibrary + DomainThumbnailCard"]
    end

    subgraph Cloud ["Off-LAN Transports"]
        RELAY["Encrypted Relay (E2EE ops & intents)"]
        GDRIVE["Google Drive (Amethyst/Library/*.json, media/, library-catalog.json)"]
    end

    subgraph PC ["Amethyst PC Host"]
        API["REST: /api/library + /reconcile + /detect"]
        REC["Shared reconcile_library_item()"]
        SYNC["backend/sync (registry + intents + project)"]
        SE["LibrarySyncEngine + LibraryRunner (120s Drive sync)"]
        TH["Tiered Thumbnail Resolver (OG/Icons -> Snapshot -> DomainCard)"]
        DB[("SQLite library_items")]
        PCUI["Desktop LibraryCard / DetailModal / DomainThumbnailCard"]
    end

    MUI <--> IDB
    SQ -->|"LAN/Tunnel: Full payload"| API
    SQ -->|"Off-LAN"| REP
    SQ -->|"Drive offline queue"| GDRIVE
    API --> REC --> DB
    REP <-->|"Sealed ops"| RELAY <-->|"Sealed ops"| SYNC --> REC
    GDRIVE <-->|"Auto 2-way sync"| SE --> REC
    API --> TH --> DB
    DB --> PCUI
```

---

## 3. Section 1 — Sync Identity, Reconciliation & Relay Transports

### 3.1 Cross-Device Identity & URL Normalization
- **Canonical URL normalization**: Extract/align URL canonicalization between Mobile [`shareJob.js`](../../../apps/web/src/mobile/shareJob.js) and Backend `normalize_url()` so tracking parameters (`utm_*`, `igsh`, `fbclid`, `gclid`, `si`, `ref`, `source`, `feature`, trailing slashes, HTTP/HTTPS scheme normalization) produce identical canonical strings.
- **Persistent Mobile Client UID (`client_uid`)**:
  - Mobile keeps deterministic `sha256[:16]` of the canonical URL as `client_uid`.
  - Backend stores `client_uid` (indexed column via migration, or deterministic `mobile:<hash16>` `source_ref` lookup + dedicated `client_uid` column in `library_items`) alongside `library_items.uuid`.
  - Every SQLite insert via `LibraryStore.add()` ensures a non-null `uuid` is assigned immediately (not left NULL until relay projection runs).
- **Match & Deduplication Order**: On any capture, ingest, or reconcile call, match existing non-purged rows by priority:
  1. `uuid`
  2. `client_uid` / `source_ref`
  3. `external_id` (Drive file ID or provider ID)
  4. Canonical `url` (active items or recently soft-deleted item if `saved_at > deleted_at`)

### 3.2 Full-Payload LAN Flush & `POST /api/library/reconcile`
- **Mobile queue & flush worker**:
  - Update [`shareQueue.js`](../../../apps/web/src/mobile/shareQueue.js) (`processJob`) and add `flushLocalCaptures()` in [`capturePipeline.js`](../../../apps/web/src/mobile/capturePipeline.js) / [`shareQueue.js`](../../../apps/web/src/mobile/shareQueue.js).
  - Trigger `flushLocalCaptures()` automatically on: app launch, LAN/Tunnel reconnect or WebSocket connect in [`Companion.jsx`](../../../apps/web/src/mobile/Companion.jsx), and pull-to-refresh in [`MobileLibrary.jsx`](../../../apps/web/src/mobile/views/MobileLibrary.jsx).
  - Transmit full item payload (`client_uid`, `uuid`, `url`, `kind`, `category`, `title`, `author`, `site`, `published_on`, `notes`, `summary`, `summary_fields`, `tags`, `resources`, `entity`, `checklist`, `extra_data`, `status`, `progress`, `is_favorite`, `thumbnail_url`, `thumbnail_drive_id`, `saved_at`, `updated_at`, `deleted_at`, plus optional compressed local thumb blob/data URL when mobile captured offline without a remote URL).
- **Idempotent Reconcile Endpoint (`POST /api/library/reconcile`)**:
  - Accepts either a single item or a batch (`items: [...]`) from Mobile.
  - Delegates each entry to a shared backend domain helper `reconcile_library_item(payload, *, source)` in `backend/library/`.
  - **Field-level LWW merge rules**:
    - Never overwrite populated PC fields with `null`, empty strings, or empty arrays from a thin mobile stub.
    - User-authored/mutable fields (`notes`, `private_notes`, `tags`, `status`, `progress`, `is_favorite`, `rating`, `checklist`) merge using explicit `updated_at` / HLC stamp comparison.
    - Enriched fields (`summary`, `summary_fields`, `resources`, `entity`, `extra_data`, `title`, `author`, `site`, `thumbnail_url`) populate immediately if PC is missing/skeleton-only, or upgrade when incoming item has higher completeness / newer `enriched_at`.
    - If PC lacks `thumbnail_path`, persist an uploaded offline thumbnail blob cleanly (validated with Pillow), or schedule async download from valid remote HTTPS `thumbnail_url` / Drive `thumbnail_drive_id` into local thumbnail cache (never blocking the reconcile response).
  - Returns reconciled canonical `{ id, uuid, client_uid, updated_at, thumbnail_url, status }` mappings so [`libraryMerge.js`](../../../apps/web/src/mobile/libraryMerge.js) and [`storageDb.js`](../../../apps/web/src/mobile/storageDb.js) promote local `16-hex` stubs into the canonical PC record cleanly without duplicate cards.

### 3.3 SQLite Migration & Encrypted Relay Completeness
- **Schema Migration (`apps/backend/backend/db/migrations/0008_library_sync_and_thumbnails.py`)**:
  - Add `client_uid TEXT` (indexed unique where not null), `thumbnail_url TEXT` (for cloud/external preview artwork independent of PC `thumbnail_path`), and backfill `uuid` for any existing rows with `uuid IS NULL`.
- **Expand [`registry.py`](../../../apps/backend/backend/sync/registry.py#L270-L280) `library` column set**:
  - Add missing columns so PC → Phone Relay replica stays complete: `client_uid`, `category`, `status`, `progress`, `is_favorite`, `is_pinned`, `position`, `entity`, `extra_data`, `resources`, `checklist`, `summary_fields`, `thumbnail_url`, `deleted_at`, `saved_at`, `created_at`, `updated_at`, `enriched_at`.
- **Add Control-Device Intents in [`intents.py`](../../../apps/backend/backend/sync/intents.py#L250-L254)**:
  - Add bounded intent handlers to `HANDLERS`:
    - `library_upsert`: Create or reconcile a mobile item when LAN & Drive are bypassed (envelope payload capped cleanly under Relay's 64KB frame limit, e.g., 32KB max metadata JSON; text/article body truncated safely if present).
    - `library_patch`: Apply user edits (`notes`, `tags`, `status`, `progress`, `is_favorite`, `checklist`, `entity`, `rating`) using HLC/timestamp guards.
    - `library_delete`: Soft-delete by `uuid` / `client_uid` / `url`, setting `deleted_at` and scheduling Drive cleanup.
  - Each intent settles once (`done` or `refused` with note) via `settle()` and triggers `ops.emit` on `library` so replica state converges across devices.
- **Mobile Hydration Priority (`MobileLibrary.jsx`)**:
  - Update `loadData()` in [`MobileLibrary.jsx`](../../../apps/web/src/mobile/views/MobileLibrary.jsx#L244-L271) to assemble live state across transports:
    1. When PC REST `/api/library` succeeds: fetch live items + merge any un-flushed `saved_items` (`local_only`/pending) + trigger `flushLocalCaptures()`.
    2. When PC REST is unreachable off-LAN: hydrate immediately from **both** Relay `replica.js` (`readAll(state, 'library')`) and Google Drive `library-catalog.json` (plus any newer Drive `<hash>.json` items) merged over IndexedDB `cached_library` + `saved_items`.
    3. Filter out tombstoned / `deleted_at` items using timestamp comparison (`saved_at > deleted_at` allows intentional re-save).

---

## 4. Section 2 — Google Drive Bridge, Tombstones & Scheduled Background Runner

### 4.1 Drive JSON Ingestion & Media-Safe Catalog Export (`sync_engine.py`)
- **Ingest Mobile `.json` Payloads (`ingest_inbound_item`)**:
  - Update [`sync_engine.py`](../../../apps/backend/backend/library/storage/sync_engine.py#L108-L453) to recognize `.json` files written by [`driveSync.js`](../../../apps/web/src/mobile/driveSync.js#L299) (`<hash>.json` in root/inbox folders).
  - Ignore system/manifest JSON files (`.amethyst-library.json`, `library-catalog.json`, `.amethyst-catalog.json`).
  - Parse validated item JSON and invoke the shared `reconcile_library_item(payload, source="google_drive")` helper (setting `storage_provider='google_drive'`, `external_id=drive_file_id`).
  - If an inbound item contains a Drive media reference (`thumbnail_drive_id` / `media/<id>`) or HTTPS `thumbnail_url` and PC has no local thumbnail, download and cache `thumbnail_path` in the background. Queue PC enrichment only if `summary` is empty and text/caption is absent or thin.
- **Export Cloud-Ready `library-catalog.json`**:
  - In `export_catalog_to_drive()`:
    - Strip bare PC filesystem paths (`thumbnail_path`).
    - Ensure every item with a valid local `thumbnail_path` and no external HTTPS `thumbnail_url` has its thumbnail uploaded to Drive `media/` (reusing existing `media_drive_id` / `external_id` cache to avoid re-uploading unchanged files), writing the Drive media ref / valid HTTPS `thumbnail_url` into the catalog entry.
    - Include a bounded `tombstones` section containing `{ id, uuid, client_uid, url, deleted_at }` for items soft-deleted within the last 30 days.
- **Fix Mobile Catalog Pull (`collectionsSync.js`)**:
  - Update [`collectionsSync.js`](../../../apps/web/src/mobile/collectionsSync.js) so Drive `library-catalog.json` (both collections and items) is pulled whenever PC API is unreachable OR Drive file `modifiedTime` is newer than Mobile's last recorded Drive catalog checkpoint (removing the `pulledLists.length === 0` gate).

### 4.2 Bidirectional Tombstones & Delete Convergence
- **PC Delete → Mobile**: Soft-delete sets `deleted_at`, emits Relay op via `ops.emit`, queues Drive cleanup via `drive_cleanup.py`, and records tombstone in `library-catalog.json`.
- **Mobile Delete → PC**: [`deleteLibraryItem.js`](../../../apps/web/src/mobile/deleteLibraryItem.js) records tombstone in [`tombstones.js`](../../../apps/web/src/mobile/tombstones.js), removes Drive `<hash>.json`, and dispatches PC `DELETE /api/library/{id}` when online OR Relay `library_delete` intent + `pending_deletes` queue when off-LAN.
- **Resurrection vs Intentional Re-Save**: Neither Drive `ingest_inbound_item` nor Mobile `libraryMerge` resurrects a deleted item unless the incoming capture carries an explicit `saved_at > deleted_at`.

### 4.3 Scheduled Background Runner & PC Auto-Refresh
- **Background Drive Sync (`LibraryRunner`)**:
  - Extend [`runner.py`](../../../apps/backend/backend/library/runner.py#L13-L71) so `tick()` schedules `LibrarySyncEngine.run_two_way_sync()` on an independent cooldown (`120s` default) + immediate run on backend startup/reconnect.
  - Strict gating before running:
    - [`gdrive_bridge.py`](../../../apps/backend/backend/library/storage/gdrive_bridge.py#L40-L74) `is_connected()` is `True`.
    - Verified Drive library root ID exists (`.amethyst-library.json` verified via `detect_library_root` / saved config — never hijacking unverified personal folders named `Amethyst`).
    - `_is_running` lock is free.
  - On `401`/reauth errors or network unavailability, back off exponentially (120s → 300s → 900s) and surface connection health via `get_library_sync_status()` / desktop banner rather than polling endlessly.
- **PC Desktop Auto-Update (`Library.jsx`)**:
  - Connect [`Library.jsx`](../../../apps/web/src/views/Library.jsx#L445-L472) to library event updates (and sync status) so newly imported Drive/mobile/Relay items refresh the desktop grid automatically and show a non-intrusive sync state pill.

---

## 5. Section 3 — Tiered Website Link Thumbnails & Domain Monogram Card

### 5.1 Fix Core Metadata Extraction & Validation
- **Fix `/api/library/detect`**: Update [`main.py`](../../../apps/backend/backend/api/main.py#L8832) from `getattr(page, "thumbnail", None)` to `getattr(page, "image", None) or getattr(page, "thumbnail", None)`.
- **Upgrade `extract_metadata()` in [`reader.py`](../../../apps/backend/backend/web/reader.py#L143-L185)**:
  - Extract candidates across:
    1. `<meta property="og:image">`, `og:image:secure_url`, `og:image:url`
    2. `<meta name="twitter:image">`, `twitter:image:src`
    3. JSON-LD `<script type="application/ld+json">` `"image"` / `"thumbnailUrl"`
    4. `<link rel="image_src">`
    5. All `<link rel="apple-touch-icon"...>` and `<link rel="icon"...>` sorted by declared `sizes` descending (preferring SVG and icons ≥ 64×64; ignoring `16×16`/`32×32` tiny favicons when larger artwork exists).
- **Fix Base URL & Image Integrity Validation (`service.py`)**:
  - Pass `base_url=url` to `self._save_thumb(item["id"], thumb_url, base_url=url)` at [`service.py:1085`](../../../apps/backend/backend/library/service.py#L1085) and every `_save_thumb` call site so relative paths resolve via `urljoin`.
  - Inside `_save_thumb()` / thumbnail validator (reusing `PIL.Image` already present in backend env):
    - Enforce SSRF `check_url_async` before every image HTTP fetch.
    - Verify `content-type` starts with `image/`, verify Pillow parses image cleanly, reject 1×1 tracking pixels or tiny sub-`48×48` favicons when not intentionally scaled SVG/icon, and normalize/save clean WebP/PNG cache (`thumbnail_path`).

### 5.2 Remove Google S2 Globe Poisoning & Add Tiered Resolver
- **Eliminate blind Google S2 fallback**:
  - Remove `https://www.google.com/s2/favicons?domain=...` as a persisted thumbnail fallback in [`service.py`](../../../apps/backend/backend/library/service.py#L983) (lines 983 & 1493), [`links_resolver.py`](../../../apps/backend/backend/library/enrichment/links_resolver.py#L71), [`linkPlatform.js`](../../../apps/web/src/mobile/linkPlatform.js), [`linkIcons.jsx`](../../../apps/web/src/mobile/linkIcons.jsx), and [`LibraryCard.jsx`](../../../apps/web/src/views/library/LibraryCard.jsx#L138).
- **3-Tier Resolution Order** (implemented in shared backend resolver `backend/library/thumbnails.py` and mirrored lightweight client detection on mobile):
  1. **Tier 1 — Explicit Page & Provider Artwork**: Provider APIs (YouTube, Pinterest, Threads, Instagram, GitHub, Steam, TMDb, OpenLibrary) or HTML `og:image` / `twitter:image` / JSON-LD / high-res `apple-touch-icon` (probing `<origin>/apple-touch-icon.png` only if HTML omitted icons).
  2. **Tier 2 — Rendered Metadata & Webpage Preview Snapshot**: If Tier 1 finds no valid image (SPA JS shell, 403 bot block, missing OG tags) **and** external reader fallback (`social.reader_fallback`) is enabled for public HTTP(S) URLs:
     - Fetch rendered preview/metadata via [`jina.py`](../../../apps/backend/backend/web/jina.py) (`r.jina.ai`) or zero-key Microlink (`https://api.microlink.io/?url=<url>&screenshot=true&meta=true`, extracting `data.image.url` -> `data.screenshot.url` -> `data.logo.url`), validating bytes with Pillow, rejecting Google's default grey/blue globe PNG signature, caching locally as `thumbnail_path`, and exposing HTTPS URL / Drive `media/` ref as `thumbnail_url`.
  3. **Tier 3 — Domain Monogram Card (Offline / Unreachable / Blocked Fallback)**: When Tiers 1–2 yield no valid image, store `thumbnail_path = NULL` cleanly (never fake an image URL in data) and render a dedicated visual component instead of any globe icon.

### 5.3 Shared `DomainThumbnailCard` & Desktop/Mobile Rendering Parity
- **Domain Monogram Card (`DomainThumbnailCard`)**:
  - Extract shared deterministic hostname/monogram/tint logic into `apps/web/src/lib/domainCard.js` (zero duplication across platforms), consumed by thin surface components on Desktop (`apps/web/src/views/library/DomainThumbnailCard.jsx`) and Mobile (`apps/web/src/mobile/components/library/DomainThumbnailCard.jsx`), adhering strictly to theme CSS tokens (`tokens.js` + global theme tokens — no hardcoded magic colors breaking light/dark themes).
  - Derives a deterministic subtle tinted surface + muted geometric accent pattern from canonical hostname hash (`arxiv.org`, `paulgraham.com`, `news.ycombinator.com`), rendering a crisp typographic domain monogram (e.g. `AR` / `PG` / `HN`) + compact domain pill.
  - Adapts cleanly across compact thumbnail slots (`52×52` / `64×64` list rows) and full media slots (`LibraryCard` / `LibraryGridView` / detail headers) with **no content clipping** and **no double borders**.
- **Desktop Updates ([`LibraryCard.jsx`](../../../apps/web/src/views/library/LibraryCard.jsx#L287-L290), `LibraryRow.jsx`, [`LibraryDetailModal.jsx`](../../../apps/web/src/views/library/LibraryDetailModal.jsx#L1686))**:
  - Image fallback order: cached `/api/library/{id}/thumbnail` (`thumbnail_path`) -> valid HTTPS `item.thumbnail_url` -> `DomainThumbnailCard` (triggered immediately when URL missing or `onError`).
  - Outbound links inside `LibraryDetailModal.jsx` (`getResourceIcon`) render clean domain initial pills / brand badges instead of falling back to `'globe'`.
- **Mobile Updates ([`shareQueue.js`](../../../apps/web/src/mobile/shareQueue.js), [`thumbnailLoader.jsx`](../../../apps/web/src/mobile/thumbnailLoader.jsx), [`linkPlatform.js`](../../../apps/web/src/mobile/linkPlatform.js), [`linkIcons.jsx`](../../../apps/web/src/mobile/linkIcons.jsx))**:
  - On link save: call PC `/api/library/detect` when connected, or lightweight off-LAN Microlink metadata extraction before writing Drive JSON, caching downloaded image in IndexedDB `thumbnails` + Drive `media/`.
  - `LibraryThumbnail` (`thumbnailLoader.jsx`) and `RealLinkIcon` (`linkIcons.jsx`) replace `<svg>globe</svg>` and generic S2 URLs with `DomainThumbnailCard` whenever no real image exists.

---

## 6. Error Handling, Privacy & Constraints

- **No Mock Data**: All synced records, catalog exports, and link thumbnails originate strictly from real user saves, live HTTP metadata, or `DomainThumbnailCard` pure presentation of real hostnames.
- **Privacy & SSRF**: Every URL and extracted relative `og:image`/`apple-touch-icon` href passes `check_url_async` before backend fetch; Tier 2 external snapshot lookup (`r.jina.ai` / `microlink.io`) executes only for public non-local URLs and obeys the `social.reader_fallback` setting.
- **No Content Clipping / No Double Boundaries**: `DomainThumbnailCard` sits flush inside existing `.library-card-thumb` / mobile `Thumb` / slot containers without extra nested card frames.
- **Drive Safety**: Automatic background Drive sync in `LibraryRunner` never writes to unverified folders (`detect_library_root` / `.amethyst-library.json` guard remains mandatory) and respects rate-limit backoff + token expiry UI banners.

---

## 7. Verification & Documentation Plan

### Backend Pytest Verification
Run existing + new targeted suites in `.venv`:
- `tests/test_library_sync_engine.py`: `.json` mobile payload inbound ingestion, deduplication via `client_uid`/canonical URL, `deleted_at` tombstone non-resurrection, catalog export with `thumbnail_url` / Drive `media/`.
- `tests/test_library_sync_endpoints.py` & new reconcile tests: `POST /api/library/reconcile` idempotency, LWW merge protecting existing PC enrichments while applying newer mobile notes/tags/status.
- `tests/test_sync_remote_control.py` & `tests/test_sync_convergence.py`: expanded `registry.py` `library` column projection + `library_upsert` / `library_patch` / `library_delete` control-device intents convergence.
- `tests/test_storage_autosync.py`: `LibraryRunner` Drive sync scheduling, verified-root guard, and auth error backoff.
- New thumbnail extraction tests: `/api/library/detect` returning `page.image`, `extract_metadata` size ranking (`apple-touch-icon` vs `16×16` favicon), `_save_thumb` relative URL resolution with `base_url`, Pillow small/invalid image rejection, and Tier 2 snapshot fallback gating.

### Frontend Build & Tests (`apps/web/`)
- Run `npm run test:sync`, `npm run test:library`, `npm run test:mobile`, `npm run lint`, and `npm run build`.
- Unit test `libraryMerge.js` promotion of `local_only` items, `collectionsSync.js` offline Drive catalog pull, `deleteLibraryItem.js` tombstones + re-save override, and `DomainThumbnailCard` rendering without `<svg>globe</svg>` or `google.com/s2/favicons`.
- Verify served desktop Library build renders remote `thumbnail_url`, cached thumbnails, and `DomainThumbnailCard` in both Light and Dark themes without clipping or double frames.

### Agent-Context Documentation Updates (During Implementation)
- Update [`docs/agent-context/sections/library.md`](../../agent-context/sections/library.md), [`docs/agent-context/systems/sync.md`](../../agent-context/systems/sync.md), and [`docs/agent-context/DATABASE.md`](../../agent-context/DATABASE.md) after schema/API changes land.
