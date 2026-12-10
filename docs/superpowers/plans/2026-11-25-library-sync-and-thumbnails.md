# Amethyst Library Sync & Website Link Thumbnails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Synchronize Amethyst Library items, enrichments, edits, and deletions reliably across PC Desktop and Mobile (via LAN/Tunnel, Encrypted Relay, and Google Drive) while replacing default globe link icons with a 3-tier cached image + Domain Monogram Card pipeline.

**Architecture:** Unify backend writes through a single idempotent `reconcile_library_item()` helper shared by `POST /api/library/reconcile`, Relay control-device library intents (`backend/sync/intents.py`), and Google Drive `.json` ingestion (`sync_engine.py`), paired with scheduled background Drive sync in `LibraryRunner`. Replace ad-hoc favicon/globe fallbacks with a SSRF-safe 3-tier thumbnail pipeline (ranked OG/JSON-LD/`apple-touch-icon` -> privacy-gated rendered preview snapshot -> deterministic theme-tokenized `DomainThumbnailCard`).

**Tech Stack:** Python 3.12 (FastAPI, SQLite, httpx, Pillow, pytest), React + Vite (Desktop + Capacitor Mobile, node:test, oxlint), Composio Google Drive SDK, Amethyst E2EE Relay.

**Spec:** [`docs/superpowers/specs/2026-11-25-library-sync-and-thumbnails-design.md`](../specs/2026-11-25-library-sync-and-thumbnails-design.md)

## Global Constraints

- Zero mock data in production UI or responses; all synced records and link thumbnails come from real user captures, live metadata/snapshots, or `DomainThumbnailCard` hostname presentation.
- Every external URL and relative `og:image`/`apple-touch-icon` href resolved via `urljoin` must pass `check_url_async` (SSRF guard) before backend HTTP fetch.
- Tier 2 external rendered-snapshot lookups (`r.jina.ai` / `api.microlink.io`) execute only for public HTTP(S) URLs when `social.reader_fallback` permits external fetching.
- Relay control-device intents (`library_upsert`, `library_patch`, `library_delete`) must stay bounded inside Relay's 64KB envelope (`MAX_LIBRARY_INTENT_BYTES = 32_768`) and enforce `"library"` device permission.
- Downloaded thumbnails must pass Pillow validation (`width >= 64 and height >= 64`), reject HTML error bodies/1x1 pixels and Google S2 default grey/blue globe PNGs; never persist `google.com/s2/favicons` URLs or render `<svg>globe</svg>`.
- Scheduled Drive sync must verify `.amethyst-library.json` / verified `gdrive_root_id` before reading/writing and back off exponentially on auth/`401` or offline errors.
- `DomainThumbnailCard` must use theme CSS tokens (light + dark), fit flush inside card slots (no double borders, no content clipping).

## Review Focus

1. Soft-deleted PC item vs older offline Drive `<hash>.json`: re-ingesting an older Drive item must NOT resurrect a deleted row unless `saved_at > deleted_at` (Task 4).
2. Companion device holding `{"library": true, "agent": false}` sending `library_upsert`/`library_patch`/`library_delete` or calling `POST /api/library/reconcile`: permitted cleanly while `agent` intents/arbitrary kinds remain refused (Tasks 2 & 3).
3. Relative `og:image="/hero.png"` redirecting to `http://127.0.0.1/secret.png`: resolved with `urljoin(url, ...)` then blocked by `check_url_async` before download (Task 5).
4. Thin mobile offline capture (`title` + `url`, `summary=None`, `resources=None`) reconciling against an already AI-enriched PC row: PC `summary`, `resources`, `summary_fields`, and `thumbnail_path` remain intact (Task 2).
5. Server returning HTTP 200 HTML error page or 1x1 tracking pixel as image URL: Pillow validator rejects image, falls through to Tier 2/3 cleanly instead of saving corrupt bytes or showing broken `<img>` (Tasks 5 & 7).

---

## File Structure Map

### Create
- `apps/backend/backend/db/migrations/0008_library_sync_and_thumbnails.py` — Add `client_uid`, `thumbnail_url` columns + `idx_library_client_uid`, backfill `uuid`.
- `apps/backend/backend/library/reconcile.py` — Shared canonical URL/UID computation and field-level LWW `reconcile_library_item()` engine.
- `apps/backend/backend/library/thumbnails.py` — SSRF-safe 3-tier thumbnail downloader, Pillow validator, Google S2 default globe filter, and Tier 2 snapshot resolver.
- `apps/web/src/lib/domainCard.js` — Shared deterministic hostname normalization, domain monogram, and tonal tint selector.
- `apps/web/src/views/library/DomainThumbnailCard.jsx` — Desktop theme-tokenized fallback card (list + grid sizes).
- `apps/web/src/mobile/components/library/DomainThumbnailCard.jsx` — Mobile iOS liquid-glass theme-tokenized fallback card.
- `tests/test_library_reconcile.py` — Unit/API tests for reconcile dedup, LWW merge, tombstones, and permissions.
- `tests/test_library_thumbnails.py` — Tests for `/api/library/detect`, metadata icon ranking, `base_url`, SSRF, Pillow guard, and snapshot gating.
- `apps/web/tests/domain-card.test.mjs` — Tests for `domainCard.js` and no-globe rendering across Desktop/Mobile components.

### Modify
- `apps/backend/backend/db/schema.sql:553-633` — Mirror `client_uid` and `thumbnail_url` columns & index for fresh/in-memory schemas.
- `apps/backend/backend/library/store.py` — Allowlist `client_uid`, `thumbnail_url`; ensure `uuid` on `create()`; add lookup by `client_uid` and soft-delete tombstone queries.
- `apps/backend/backend/library/enrich.py` — Align `normalize_url` tracking params identically with `shareJob.js`.
- `apps/backend/backend/api/main.py` — Add `POST /api/library/reconcile`; accept `client_uid`/`thumbnail_url`/`thumbnail_b64` in library mutations; fix `page.image` in `/api/library/detect` (`8832`).
- `apps/backend/backend/security/remote_access.py:43-50` — Explicitly allow `reconcile`, `detect`, and `sync/detect-path` under `"library"` capability.
- `apps/backend/backend/sync/registry.py:270-280` — Sync full display/enrichment/tombstone `library` columns.
- `apps/backend/backend/sync/intents.py` — Per-kind permission gating (`"library"` vs `"agent"`), add bounded `library_upsert`, `library_patch`, `library_delete`.
- `apps/backend/backend/library/storage/sync_engine.py` — Ingest Drive `.json` captures via `reconcile_library_item()`, upload missing local thumbnails to `media/`, export `thumbnail_url` + 30-day `tombstones` in `library-catalog.json`.
- `apps/backend/backend/library/runner.py` — Schedule background `LibrarySyncEngine` two-way sync on 120s cooldown with verified-root guard and auth/offline exponential backoff.
- `apps/backend/backend/web/reader.py:143-188` — Extract JSON-LD images and rank `apple-touch-icon`/`icon` candidates by declared pixel sizes.
- `apps/backend/backend/library/service.py` — Route `_save_thumb(..., base_url=...)` and `fetch_thumbnail_for_item()` through `thumbnails.py`; drop S2 fallback; soft-delete emits Relay/tombstone updates.
- `apps/backend/backend/library/enrichment/links_resolver.py:71` — Remove S2 favicon fallback URL generation.
- `apps/web/src/mobile/shareJob.js`, `shareQueue.js`, `capturePipeline.js` — Full-payload LAN flush on boot/reconnect/refresh, canonical URL match, off-LAN Relay intent queue fallback, mobile metadata thumb pre-fetch & IDB/Drive `media/` cache.
- `apps/web/src/mobile/collectionsSync.js`, `libraryMerge.js`, `deleteLibraryItem.js`, `MobileLibrary.jsx`, `Companion.jsx` — Hydrate off-LAN from Relay `replica` + newer Drive `library-catalog.json` (with tombstones), promote `local_only` stubs, and flush queue on reconnect.
- `apps/web/src/views/Library.jsx`, `apps/web/src/views/library/LibraryCard.jsx`, `LibraryRow.jsx`, `LibraryDetailModal.jsx` — Render `thumbnail_url` + `DomainThumbnailCard`, replace `'globe'` icons, auto-refresh on sync events.
- `apps/web/src/mobile/linkPlatform.js`, `linkIcons.jsx`, `thumbnailLoader.jsx` — Remove Google S2 & `<svg>globe</svg>` fallbacks; render `DomainThumbnailCard`.
- `docs/agent-context/sections/library.md`, `docs/agent-context/systems/sync.md`, `docs/agent-context/DATABASE.md` — Document added columns, `/api/library/reconcile`, Relay library intents, and 3-tier thumbnail pipeline.

---

### Task 1: Schema Migration, URL Normalization & `LibraryStore` Foundations

**Files:**
- Create: `apps/backend/backend/db/migrations/0008_library_sync_and_thumbnails.py`
- Modify: `apps/backend/backend/db/schema.sql:553-633`
- Modify: `apps/backend/backend/library/enrich.py` (`normalize_url`)
- Modify: `apps/backend/backend/library/store.py` (`UPDATABLE`, `_ensure_schema`, `create`, `by_client_uid`, `soft_delete`)
- Test: `tests/test_library_reconcile.py`

**Interfaces:**
- Produces:
  - Migration `0008_library_sync_and_thumbnails` adding `client_uid TEXT`, `thumbnail_url TEXT`, `idx_library_client_uid`, and backfilling `library_items.uuid`.
  - `normalize_url(url: str) -> str` in `backend/library/enrich.py` matching mobile `shareJob.js` tracking-param stripping (`utm_*`, `igsh`, `fbclid`, `gclid`, `si`, `ref`, `source`, `feature`, trailing non-root slash removal).
  - `LibraryStore.by_client_uid(client_uid: str) -> sqlite3.Row | None` and `LibraryStore.recent_tombstones(days: int = 30) -> list[sqlite3.Row]`.

- [ ] **Step 1: Write the failing test**

Create `tests/test_library_reconcile.py` with initial foundation tests:
```python
import sqlite3
from backend.db.connection import reset_connection
from backend.db.migrations import runner
from backend.library.enrich import normalize_url
from backend.library.store import LibraryStore


def test_migration_0008_adds_sync_columns_and_backfills_uuid(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_DB_PATH", str(tmp_path / "lib.db"))
    reset_connection()
    store = LibraryStore()
    store.conn.execute(
        "INSERT INTO library_items (kind, title, url, consumed_on) VALUES ('article', 'NoUUID', 'https://example.com/a', '2026-11-25')"
    )
    store.conn.commit()
    runner.migrate(store.conn)
    cols = {r[1] for r in store.conn.execute("PRAGMA table_info(library_items)").fetchall()}
    assert {"client_uid", "thumbnail_url"} <= cols
    row = store.conn.execute("SELECT uuid FROM library_items WHERE title = 'NoUUID'").fetchone()
    assert row["uuid"] is not None and len(row["uuid"]) >= 32


def test_normalize_url_matches_mobile_tracking_params():
    assert normalize_url("https://example.com/post/?utm_source=ig&igsh=abc#") == "https://example.com/post"


def test_store_create_assigns_uuid_and_queries_client_uid(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_DB_PATH", str(tmp_path / "lib2.db"))
    reset_connection()
    store = LibraryStore()
    item_id = store.create(kind="article", title="Test", url="https://example.com/x", client_uid="0123456789abcdef")
    row = store.by_client_uid("0123456789abcdef")
    assert row is not None and row["id"] == item_id and row["uuid"] is not None
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_reconcile.py -v`  
Expected: FAIL (`client_uid` column missing / `by_client_uid` missing / `igsh` param not stripped).

- [ ] **Step 3: Implement migration `0008_library_sync_and_thumbnails.py`, update `schema.sql`, `enrich.py`, and `store.py`**

- In `0008_library_sync_and_thumbnails.py`: implement `up(conn)` & `down(conn)` adding `client_uid TEXT`, `thumbnail_url TEXT`, unique partial index `idx_library_client_uid ON library_items(client_uid) WHERE client_uid IS NOT NULL`, and `UPDATE library_items SET uuid = lower(...)` for null UUIDs (matching `backend/sync/project.py` UUID format).
- Update `schema.sql:553-633` to declare `client_uid TEXT`, `thumbnail_url TEXT`, and `idx_library_client_uid`.
- Update `normalize_url` in `enrich.py` to strip `utm_*`, `igsh`, `fbclid`, `gclid`, `si`, `ref`, `source`, `feature`, strip empty `#`, and strip trailing `/` on non-root paths.
- Update `LibraryStore` in `store.py`: add `client_uid` & `thumbnail_url` to `_ensure_schema` and `UPDATABLE`, accept optional `client_uid`/`thumbnail_url`/`uuid` (auto-generating `uuid4().hex` or dashed UUID if omitted) on `create()`, add `by_client_uid(client_uid: str)` and `recent_tombstones(days: int = 30)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_reconcile.py -v`  
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/db/migrations/0008_library_sync_and_thumbnails.py apps/backend/backend/db/schema.sql apps/backend/backend/library/enrich.py apps/backend/backend/library/store.py tests/test_library_reconcile.py
git commit -m "feat(library): add client_uid/thumbnail_url migration and canonical URL matching"
```

---

### Task 2: Shared Reconciliation Engine & `POST /api/library/reconcile`

**Files:**
- Create: `apps/backend/backend/library/reconcile.py`
- Modify: `apps/backend/backend/api/main.py` (`add_library_item`, new `reconcile_library_items` route)
- Modify: `apps/backend/backend/security/remote_access.py:43-50`
- Test: `tests/test_library_reconcile.py`

**Interfaces:**
- Consumes: `LibraryStore` (`by_client_uid`, `by_source_ref`, `by_url`, `create`, `update`), `normalize_url`.
- Produces:
  - `compute_client_uid(url: str | None, text: str | None = None) -> str` (16-hex SHA-256 of `'url:' + normalize_url(url)` or `'text:' + normalized_text`).
  - `reconcile_library_item(store: LibraryStore, payload: dict[str, Any], *, source: str = "api") -> dict[str, Any]` returning `{"action": "created"|"updated"|"skipped"|"deleted"|"restored", "item": dict}`.
  - Endpoint `POST /api/library/reconcile` accepting `{"item": ...}` or `{"items": [...]}`.

- [ ] **Step 1: Write failing tests for LWW reconcile, enrichment protection, tombstones, and remote permission**

Append tests to `tests/test_library_reconcile.py`:
```python
from fastapi.testclient import TestClient
from backend.api.main import app
from backend.library.reconcile import compute_client_uid, reconcile_library_item
from backend.security.remote_access import capability


def test_reconcile_preserves_pc_enrichments_against_thin_mobile_stub(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_DB_PATH", str(tmp_path / "rec1.db"))
    reset_connection()
    store = LibraryStore()
    uid = compute_client_uid("https://example.com/post")
    item_id = store.create(
        kind="article", title="Rich Title", url="https://example.com/post",
        client_uid=uid, summary="Detailed PC Summary", tags='["design"]',
        updated_at="2026-11-25 10:00:00",
    )
    res = reconcile_library_item(store, {
        "client_uid": uid,
        "url": "https://example.com/post?utm_source=ig",
        "title": "Rich Title",
        "notes": "Read on phone",
        "summary": None,
        "tags": [],
        "updated_at": "2026-11-25T11:00:00Z",
    }, source="mobile")
    assert res["action"] == "updated"
    row = store.get(item_id)
    assert row["summary"] == "Detailed PC Summary"
    assert row["notes"] == "Read on phone"


def test_reconcile_endpoint_and_remote_capability_for_paired_phone(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_DB_PATH", str(tmp_path / "rec2.db"))
    reset_connection()
    assert capability("/api/library/reconcile", "POST") == "library"
    assert capability("/api/library/detect", "POST") == "library"
    client = TestClient(app)
    res = client.post("/api/library/reconcile", json={"items": [{
        "client_uid": "abcdef0123456789",
        "url": "https://example.com/synced",
        "kind": "article",
        "title": "Mobile Captured",
        "summary": "Captured offline on phone",
        "thumbnail_url": "https://cdn.example.com/og.jpg",
    }]})
    assert res.status_code == 200
    body = res.json()
    assert len(body["results"]) == 1
    assert body["results"][0]["item"]["summary"] == "Captured offline on phone"
```

- [ ] **Step 2: Run tests to verify failure**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_reconcile.py -k "reconcile" -v`  
Expected: FAIL (`No module named 'backend.library.reconcile'` / `404`).

- [ ] **Step 3: Implement `reconcile.py`, wire `POST /api/library/reconcile`, and update `remote_access.py`**

- Implement `compute_client_uid` and `reconcile_library_item(store, payload, *, source)` in `backend/library/reconcile.py`:
  - Match existing row in order: `uuid` -> `client_uid` -> `source_ref` -> `external_id` -> canonical `url` (checking even `deleted_at IS NOT NULL` rows for URL/UID/UUID so tombstones aren't accidentally forked).
  - If existing row is soft-deleted (`deleted_at`): skip unless incoming has explicit `saved_at > deleted_at` (which clears `deleted_at = None` -> `action="restored"`), or handle incoming `deleted_at` via soft-delete.
  - Field-level merge: compare timestamps (`updated_at` / `enriched_at`), preserve non-empty PC `summary`/`resources`/`summary_fields`/`thumbnail_path` over blank/null incoming values, upgrade blank PC fields immediately, and accept validated base64 `thumbnail_b64` or HTTPS `thumbnail_url` into local cache via background helper when `thumbnail_path` is empty.
- Add `POST /api/library/reconcile` in `backend/api/main.py` and accept optional `client_uid` / `thumbnail_url` in `add_library_item`.
- Update `apps/backend/backend/security/remote_access.py:43-48` to permit `/api/library/reconcile`, `/api/library/detect`, and `/api/library/sync/(?:start|detect|detect-path)` under `"library"`.

- [ ] **Step 4: Run tests to verify pass**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_reconcile.py tests/test_remote_access_library.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/reconcile.py apps/backend/backend/api/main.py apps/backend/backend/security/remote_access.py tests/test_library_reconcile.py
git commit -m "feat(library): add idempotent reconciliation engine and API endpoint"
```

---

### Task 3: Relay Sync Completeness & Permission-Scoped Library Intents

**Files:**
- Modify: `apps/backend/backend/sync/registry.py:270-280`
- Modify: `apps/backend/backend/sync/intents.py:69-120, 250-254`
- Test: `tests/test_sync_remote_control.py`, `tests/test_library_reconcile.py`

**Interfaces:**
- Consumes: `reconcile_library_item(store, payload, source="relay")` from Task 2; `LibraryStore`; `backend.sync.ops`.
- Produces:
  - Complete `library` synced column set in `backend/sync/registry.py`.
  - Bounded `library_upsert`, `library_patch`, `library_delete` intent handlers in `backend/sync/intents.py` checking `allowed(device, INTENT_PERMISSIONS[kind])` (`"library"` for library intents, `"agent"` for chat intents), refusing payloads > `MAX_LIBRARY_INTENT_BYTES` (32,768).

- [ ] **Step 1: Write failing tests for expanded library Relay projection & control-device library intents**

Add tests to `tests/test_sync_remote_control.py` (using existing `conn`, `clock`, `arrive`, `state_of` fixtures):
```python
def test_library_upsert_patch_and_delete_intents_work_with_library_permission(conn, clock):
    from backend.sync import devices
    dev, _ = devices.register(conn, "lib phone", role="control", permissions={"agent": False, "library": True})
    up_id = arrive(conn, clock, "library_upsert", {
        "client_uid": "1111222233334444",
        "url": "https://example.com/relay-item",
        "kind": "article",
        "title": "Relay Item",
        "tags": ["ai"],
        "category": "tech",
        "status": "ready",
        "thumbnail_url": "https://example.com/thumb.jpg",
    }, device=dev.id)
    turn_denied = arrive(conn, clock, "turn", {"conversation_id": "conv-1", "text": "hi"}, device=dev.id)
    assert intents.dispatch(conn, clock) >= 1
    assert state_of(conn, up_id)[0] == "done"
    assert state_of(conn, turn_denied)[0] == "refused"
    row = conn.execute("SELECT uuid, category, thumbnail_url FROM library_items WHERE client_uid = '1111222233334444'").fetchone()
    assert row is not None and row[1] == "tech" and row[2] == "https://example.com/thumb.jpg"

    del_id = arrive(conn, clock, "library_delete", {"client_uid": "1111222233334444", "deleted_at": "2026-11-25 12:00:00"}, device=dev.id)
    intents.dispatch(conn, clock)
    assert state_of(conn, del_id)[0] == "done"
    deleted = conn.execute("SELECT deleted_at FROM library_items WHERE uuid = ?", (row[0],)).fetchone()
    assert deleted[0] is not None
```

Also assert `registry.by_name("library").columns` includes `client_uid`, `category`, `status`, `progress`, `is_favorite`, `entity`, `extra_data`, `resources`, `checklist`, `summary_fields`, `thumbnail_url`, `deleted_at`.

- [ ] **Step 2: Run tests to verify failure**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_sync_remote_control.py -v`  
Expected: FAIL (`library_upsert` refused as unknown handler / missing columns in `registry`).

- [ ] **Step 3: Implement `registry.py` column expansion and `intents.py` permission-aware library handlers**

- In `backend/sync/registry.py:270-280`: add `client_uid`, `category`, `status`, `progress`, `is_favorite`, `is_pinned`, `position`, `entity`, `extra_data`, `resources`, `checklist`, `summary_fields`, `thumbnail_url`, `deleted_at`, `saved_at`, `created_at`, `updated_at`, `enriched_at` to the `library` `TableSpec`.
- In `backend/sync/intents.py`:
  - Map `INTENT_PERMISSIONS = {"turn": "agent", "new_conversation": "agent", "stop": "agent", "library_upsert": "library", "library_patch": "library", "library_delete": "library"}` and update `_is_live(conn, device_id, kind)` to verify `allowed(get_device(conn, device_id), INTENT_PERMISSIONS.get(kind))`.
  - Enforce `len(intent["payload"] or "") <= MAX_LIBRARY_INTENT_BYTES` (32,768) for library intents.
  - Implement `_library_upsert`, `_library_patch`, `_library_delete` delegating to `LibraryStore(conn)` + `reconcile_library_item()`, settling once via `settle()`, and calling `ops.emit(conn, clock, "library", row_uuid, projected_fields)` so PC -> Phone replica reflects the resolved row immediately.

- [ ] **Step 4: Run tests to verify pass**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_sync_remote_control.py tests/test_sync_convergence.py tests/test_library_reconcile.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/sync/registry.py apps/backend/backend/sync/intents.py tests/test_sync_remote_control.py
git commit -m "feat(sync): project full library columns and handle bounded library intents"
```

---

### Task 4: Google Drive `.json` Ingestion, Catalog Export, Tombstones & `LibraryRunner` Auto-Sync

**Files:**
- Modify: `apps/backend/backend/library/storage/sync_engine.py`
- Modify: `apps/backend/backend/library/runner.py`
- Modify: `apps/backend/backend/library/service.py` (delete tombstone persistence)
- Test: `tests/test_library_sync_engine.py`, `tests/test_storage_autosync.py`

**Interfaces:**
- Consumes: `reconcile_library_item`, `LibraryStore.recent_tombstones`, `GoogleDriveBridge` (`is_connected`, `detect_library_root`), `StorageConfigStore`.
- Produces:
  - `LibrarySyncEngine.ingest_inbound_item` handling `.json` mobile captures (`<hash16>.json`, `inbox/*.json`) + ignoring `.amethyst-library.json`/catalogs + tombstone checks.
  - `LibrarySyncEngine.export_catalog_to_drive` uploading missing local thumbs to `media/` and publishing `thumbnail_url` + 30-day `tombstones` list inside `library-catalog.json`.
  - `LibraryRunner` 120s scheduled Drive sync with verified-root guard and exponential auth/offline backoff.

- [ ] **Step 1: Write failing tests for Drive `.json` ingest, tombstone protection, catalog media export, and `LibraryRunner` Drive schedule**

Add tests to `tests/test_library_sync_engine.py` and `tests/test_storage_autosync.py`:
1. `test_inbound_json_capture_ingests_via_reconcile_and_respects_tombstone`: mock `.json` file download `{"id": "1111222233334444", "url": "https://example.com/mob", "title": "From Mobile", "summary": "AI Notes", "tags": ["video"], "saved_at": "2026-11-25T10:00:00Z"}` -> assert `status == "imported"` and item has `summary == "AI Notes"` + `tags == '["video"]'`. Then soft-delete item (`deleted_at = "2026-11-25 11:00:00"`) and re-ingest same older JSON -> assert `status == "skipped"`. Then re-ingest with `"saved_at": "2026-11-25T12:00:00Z"` -> assert item restored!
2. `test_export_catalog_to_drive_strips_local_path_and_includes_tombstones`: create item with local `thumbnail_path` + another soft-deleted item -> mock `upload_file` -> assert uploaded catalog JSON has zero `thumbnail_path` strings, populates cloud thumb reference, and contains `tombstones`.
3. `test_runner_schedules_drive_sync_only_when_verified_and_backs_off`: mock `GoogleDriveBridge.is_connected` and `StorageConfigStore` (`gdrive_root_id="root_verified"`) -> assert `LibraryRunner.tick()` runs sync once per 120s cooldown and backs off on exception without tight looping.

- [ ] **Step 2: Run tests to verify failure**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_sync_engine.py tests/test_storage_autosync.py -v`  
Expected: FAIL (`.json` payload falls through as article named `<hash>.json`, runner skips Drive sync).

- [ ] **Step 3: Implement Drive JSON ingest, media export, tombstone emission, and `LibraryRunner` sync scheduling**

- In `sync_engine.py`:
  - Handle `.json` files (excluding `.amethyst-library.json`, `library-catalog.json`, `.amethyst-catalog.json`) in `ingest_inbound_item`: parse JSON dict, validate presence of `url`/`title`/`id`/`client_uid`, delegate to `reconcile_library_item(store, payload, source="google_drive")`, set `storage_provider='google_drive'`, `external_id=drive_id`, schedule thumbnail cache download if needed.
  - In `export_catalog_to_drive()`: strip `thumbnail_path`, upload cached local thumbnails missing HTTPS URL/Drive ID into Drive `media/` subfolder and embed cloud `thumbnail_url` / `thumbnail_drive_id`, and append `tombstones: store.recent_tombstones(30)`.
- In `runner.py`: add `_drive_sync_interval = 120.0` + backoff tracking (`_drive_backoff_until`, `_drive_failures`) inside `LibraryRunner.tick()`; only trigger `LibrarySyncEngine().run_two_way_sync(root_folder_id=cfg["gdrive_root_id"])` when connected and `gdrive_root_id` (or verified `.amethyst-library.json` root via `detect_library_root`) exists.

- [ ] **Step 4: Run tests to verify pass**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_sync_engine.py tests/test_storage_autosync.py tests/test_library_gdrive_integration.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/storage/sync_engine.py apps/backend/backend/library/runner.py apps/backend/backend/library/service.py tests/test_library_sync_engine.py tests/test_storage_autosync.py
git commit -m "feat(sync): support Drive JSON ingest, media catalog export, tombstones, and auto-sync runner"
```

---

### Task 5: Tiered Website Link Thumbnail Pipeline, Metadata Ranking & `/detect` Fix

**Files:**
- Create: `apps/backend/backend/library/thumbnails.py`
- Modify: `apps/backend/backend/web/reader.py:143-188`
- Modify: `apps/backend/backend/library/service.py:963-1088, 1357-1587`
- Modify: `apps/backend/backend/library/enrichment/links_resolver.py:60-78`
- Modify: `apps/backend/backend/api/main.py:8825-8840`
- Test: `tests/test_library_thumbnails.py`

**Interfaces:**
- Consumes: `check_url_async` (`backend/mcp/ssrf.py`), `fetch_readable`, `fetch_rendered` (`backend/web/jina.py`), `PIL.Image`.
- Produces:
  - `extract_metadata(page: str)` ranking `og:image`/`twitter:image`/JSON-LD > size-sorted `apple-touch-icon` / SVG/large `<link rel="icon">`.
  - `is_valid_thumbnail_bytes(raw: bytes, min_dim: int = 64) -> bool` & `is_google_default_globe_url(url: str) -> bool`.
  - `resolve_and_cache_thumbnail(item_id: int, url: str, candidate_url: str | None = None, *, base_url: str | None = None) -> tuple[Path | None, str | None]`.

- [ ] **Step 1: Write failing tests for `/detect`, HTML icon ranking, SSRF relative redirect guard, Pillow validation, and Tier 2 snapshot gating**

Create `tests/test_library_thumbnails.py`:
```python
import io
import pytest
from PIL import Image
from unittest.mock import AsyncMock, patch
from fastapi.testclient import TestClient
from backend.api.main import app
from backend.web.reader import FetchedPage, extract_metadata
from backend.library.thumbnails import is_valid_thumbnail_bytes, resolve_and_cache_thumbnail


def _png_bytes(w=128, h=128):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (30, 80, 160)).save(buf, format="PNG")
    return buf.getvalue()


def test_extract_metadata_prefers_apple_touch_icon_over_16px_favicon():
    html = """
    <html><head>
      <link rel="icon" sizes="16x16" href="/favicon-16.png">
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-180.png">
      <script type="application/ld+json">{"@type":"Article","image":"https://cdn.example.com/hero.jpg"}</script>
    </head></html>
    """
    meta = extract_metadata(html)
    assert meta["image"] == "https://cdn.example.com/hero.jpg"
    html_no_og = """<html><head><link rel="icon" sizes="16x16" href="/favicon.ico"><link rel="apple-touch-icon" sizes="180x180" href="/touch.png"></head></html>"""
    assert extract_metadata(html_no_og)["image"] == "/touch.png"


def test_pillow_validator_rejects_1x1_and_html_bodies():
    assert is_valid_thumbnail_bytes(_png_bytes(128, 128)) is True
    assert is_valid_thumbnail_bytes(_png_bytes(1, 1)) is False
    assert is_valid_thumbnail_bytes(b"<html><body>403</body></html>") is False


def test_detect_returns_fetched_page_image():
    client = TestClient(app)
    fake_page = FetchedPage(url="https://example.com", final_url="https://example.com", title="Title", text="Body", image="https://example.com/og.png")
    with patch("backend.web.reader.fetch_readable", new=AsyncMock(return_value=fake_page)):
        res = client.post("/api/library/detect", json={"url": "https://example.com"})
    assert res.status_code == 200
    assert res.json()["thumbnail"] == "https://example.com/og.png"
```

Also add tests checking: (a) relative candidate `/img/og.png` resolved against `base_url` AND blocked if SSRF returns private IP (`UnsafeURL`), (b) zero calls store `google.com/s2/favicons` URLs, and (c) Tier 2 snapshot via Microlink runs only when `social.reader_fallback` is true.

- [ ] **Step 2: Run tests to verify failure**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_thumbnails.py -v`  
Expected: FAIL (`thumbnails` module missing, `/detect` returns empty `thumbnail`, `extract_metadata` returns `/favicon-16.png`).

- [ ] **Step 3: Implement `thumbnails.py`, update `reader.py`, `main.py`, `links_resolver.py`, and `service.py`**

- Update `extract_metadata` in `apps/backend/backend/web/reader.py`: extract JSON-LD `image`/`thumbnailUrl`, score `<link rel="apple-touch-icon"|icon>` by explicit size / `apple-touch-icon` / `.svg` priority rather than first DOM match.
- Implement `apps/backend/backend/library/thumbnails.py`:
  - `is_valid_thumbnail_bytes(raw, min_dim=64)`: verify magic bytes/MIME, decode via `PIL.Image`, enforce `min(width, height) >= 64` (allowing SVG bytes when clean XML `<svg` < 512KB), reject Google S2 default globe PNG hash / generic 16x16 favicons.
  - `fetch_tier2_snapshot_url(url)`: when `social.reader_fallback` allows and URL is public HTTPS, query Microlink (`https://api.microlink.io/?url=...&screenshot=true&meta=true`, timeout 8s) returning `image.url` -> `screenshot.url` -> `logo.url`, or fallback `<origin>/apple-touch-icon.png`.
  - `resolve_and_cache_thumbnail(...)`: resolve relative URL via `urljoin(base_url, candidate)`, validate via `check_url_async` per hop, validate bytes with Pillow, write to `thumbnail_path(item_id)`.
- Update `service.py`: pass `base_url=url` to `_save_thumb`, route `_save_thumb` + `fetch_thumbnail_for_item` through `thumbnails.py`, remove both `google.com/s2/favicons` assignments (`983`, `1493`) so `thumbnail_path`/`thumbnail_url` remain cleanly `None` for Tier 3 `DomainThumbnailCard`.
- Update `links_resolver.py:71` (`icon_url_for` returns `None` instead of Google S2 URL) and `main.py:8832` (`getattr(page, "image", None) or getattr(page, "thumbnail", None)`).

- [ ] **Step 4: Run tests to verify pass**

Run: `PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_thumbnails.py tests/test_library_fixes.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/thumbnails.py apps/backend/backend/web/reader.py apps/backend/backend/library/service.py apps/backend/backend/library/enrichment/links_resolver.py apps/backend/backend/api/main.py tests/test_library_thumbnails.py
git commit -m "feat(library): add 3-tier verified thumbnail resolver and fix detect/icon extraction"
```

---

### Task 6: Mobile Sync Bridge — Full-Payload Flush, Relay Hydration, Drive Pull & Tombstones

**Files:**
- Modify: `apps/web/src/mobile/shareQueue.js`
- Modify: `apps/web/src/mobile/capturePipeline.js`
- Modify: `apps/web/src/mobile/collectionsSync.js`
- Modify: `apps/web/src/mobile/libraryMerge.js`
- Modify: `apps/web/src/mobile/deleteLibraryItem.js`
- Modify: `apps/web/src/mobile/Companion.jsx`
- Modify: `apps/web/src/mobile/views/MobileLibrary.jsx`
- Test: `apps/web/tests/mobile-library-merge.test.mjs`, `apps/web/tests/mobile-delete-library-item.test.mjs`, `apps/web/tests/mobile-sync-bridge.test.mjs`

**Interfaces:**
- Consumes: `POST /api/library/reconcile` (Task 2), Relay `replica.js` (`readAll('library')`) & intent queue, Drive `library-catalog.json` `tombstones`.
- Produces:
  - `buildReconcilePayload(item)` and `flushLocalCaptures()` exported from `shareQueue.js`.
  - `hydrateMobileLibrary({ fetchApi, readReplica, fetchDriveCatalog, readIdb, isTombstoned })` helper (pure testable merge chain) used by `MobileLibrary.jsx`.

- [ ] **Step 1: Write failing unit tests for full-payload flush, Relay+Drive off-LAN hydration, stub promotion, and tombstone filtering**

Create `apps/web/tests/mobile-sync-bridge.test.mjs` and expand `mobile-library-merge.test.mjs`:
```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReconcilePayload, hydrateLibrarySources } from '../src/mobile/libraryMerge.js'

test('buildReconcilePayload includes enriched fields and client_uid instead of thin subset', () => {
  const payload = buildReconcilePayload({
    id: '1111222233334444',
    url: 'https://example.com/a?utm_source=x',
    title: 'Saved Title',
    notes: 'My note',
    summary: 'Key takeaways',
    tags: ['design'],
    resources: [{ type: 'link', url: 'https://ref.com' }],
    thumbnail_url: 'https://cdn.example.com/thumb.jpg',
  })
  assert.equal(payload.client_uid, '1111222233334444')
  assert.equal(payload.summary, 'Key takeaways')
  assert.deepEqual(payload.tags, ['design'])
  assert.equal(payload.thumbnail_url, 'https://cdn.example.com/thumb.jpg')
})

test('hydrateLibrarySources merges Relay replica + Drive catalog off-LAN and filters tombstones', () => {
  const merged = hydrateLibrarySources({
    apiItems: null, // PC offline
    replicaItems: [{ id: 10, uuid: 'u-10', url: 'https://pc.example/1', title: 'From Relay', category: 'ai', updated_at: '2026-11-25T10:00:00Z' }],
    driveCatalog: {
      items: [
        { id: 10, uuid: 'u-10', url: 'https://pc.example/1', title: 'Older Drive', updated_at: '2026-11-24T10:00:00Z' },
        { id: 11, uuid: 'u-11', url: 'https://del.example/2', title: 'Deleted On PC' },
      ],
      tombstones: [{ id: 11, uuid: 'u-11', url: 'https://del.example/2', deleted_at: '2026-11-25T09:00:00Z' }],
    },
    localItems: [{ id: 'aaaa1111bbbb2222', local_only: true, url: 'https://mob.example/3', title: 'Offline Phone', updated_at: '2026-11-25T11:00:00Z' }],
  })
  assert.equal(merged.length, 2)
  assert.equal(merged.find((i) => i.uuid === 'u-10').title, 'From Relay')
  assert.equal(merged.some((i) => i.uuid === 'u-11'), false)
})
```

- [ ] **Step 2: Run tests to verify failure**

Run: `cd apps/web && node --test tests/mobile-sync-bridge.test.mjs tests/mobile-library-merge.test.mjs`  
Expected: FAIL (`buildReconcilePayload` / `hydrateLibrarySources` not exported).

- [ ] **Step 3: Implement mobile full-payload reconcile flush, Relay+Drive off-LAN hydration, `collectionsSync.js` checkpoint fix, and delete propagation**

- In `libraryMerge.js`: implement `buildReconcilePayload(item)` and pure `hydrateLibrarySources(...)` (deduping by `uuid` -> `client_uid` -> canonical URL, preferring newer `updated_at`, honoring tombstones unless `saved_at > deleted_at`, promoting `local_only` stubs once canonical PC ID/UUID exists).
- In `shareQueue.js`: replace `{ url, title, notes }` PC creation with `POST /api/library/reconcile` (`buildReconcilePayload`), emit Relay `library_upsert` intent when off-LAN & Relay paired, and implement `flushLocalCaptures()` triggered in `Companion.jsx` on boot/reconnect and in `MobileLibrary.jsx` on refresh.
- In `collectionsSync.js`: pull Drive `library-catalog.json` (items + lists + tombstones) whenever PC API fails OR Drive `modifiedTime` beats local checkpoint (remove `pulledLists.length === 0` block).
- In `MobileLibrary.jsx` (`loadData`) and `deleteLibraryItem.js`: call `hydrateLibrarySources(...)` and emit Relay `library_delete` + Drive tombstone cleanup when deleting off-LAN.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd apps/web && node --test tests/mobile-sync-bridge.test.mjs tests/mobile-library-merge.test.mjs tests/mobile-delete-library-item.test.mjs tests/mobile-tombstones.test.mjs`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/mobile/shareJob.js apps/web/src/mobile/shareQueue.js apps/web/src/mobile/capturePipeline.js apps/web/src/mobile/collectionsSync.js apps/web/src/mobile/libraryMerge.js apps/web/src/mobile/deleteLibraryItem.js apps/web/src/mobile/Companion.jsx apps/web/src/mobile/views/MobileLibrary.jsx apps/web/tests/mobile-sync-bridge.test.mjs
git commit -m "feat(mobile): add full-payload library reconcile flush and Relay/Drive off-LAN hydration"
```

---

### Task 7: Cross-Platform `DomainThumbnailCard`, Desktop/Mobile Link Rendering Parity & Agent-Context Docs

**Files:**
- Create: `apps/web/src/lib/domainCard.js`
- Create: `apps/web/src/views/library/DomainThumbnailCard.jsx`
- Create: `apps/web/src/mobile/components/library/DomainThumbnailCard.jsx`
- Modify: `apps/web/src/views/library/LibraryCard.jsx`, `LibraryRow.jsx`, `LibraryDetailModal.jsx`
- Modify: `apps/web/src/views/Library.jsx`
- Modify: `apps/web/src/mobile/linkPlatform.js`, `linkIcons.jsx`, `thumbnailLoader.jsx`, `shareQueue.js` (link metadata thumb pre-fetch via `/detect` or Microlink before Drive JSON save)
- Modify: `docs/agent-context/sections/library.md`, `docs/agent-context/systems/sync.md`, `docs/agent-context/DATABASE.md`
- Test: `apps/web/tests/domain-card.test.mjs`, `apps/web/tests/library_card.mjs`, `apps/web/tests/library_detail_modal.mjs`

**Interfaces:**
- Consumes: `item.thumbnail_url`, `/api/library/{id}/thumbnail`, `/api/library/detect`.
- Produces:
  - `buildDomainCardData(urlOrHost: string) -> { host: string, monogram: string, toneIndex: number, hueToken: string }`.
  - Desktop & Mobile `<DomainThumbnailCard item={item} compact={bool} />` rendering clean tokenized surface + monogram + domain pill with zero `<svg>globe</svg>` and zero `google.com/s2/favicons`.

- [ ] **Step 1: Write failing tests for `domainCard.js`, Desktop `LibraryCard` `thumbnail_url` + Domain card, and Mobile `RealLinkIcon`/`LibraryThumbnail` no-globe behavior**

Create `apps/web/tests/domain-card.test.mjs` and add assertions in `apps/web/tests/library_card.mjs`:
```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDomainCardData } from '../src/lib/domainCard.js'

test('buildDomainCardData extracts clean host, monogram, and deterministic tone without google s2 URL', () => {
  const a = buildDomainCardData('https://www.arxiv.org/abs/2501.0001')
  assert.equal(a.host, 'arxiv.org')
  assert.equal(a.monogram, 'AR')
  assert.equal(typeof a.toneIndex, 'number')
})
```
And update `library_card.mjs` / `domain-card.test.mjs` to assert:
- Desktop `LibraryCard` with `thumbnail_url: "https://cdn.example.com/preview.jpg"` (and no `thumbnail_path`) renders an `<img>` pointing to `https://cdn.example.com/preview.jpg`.
- Desktop `LibraryCard` and Mobile `DomainThumbnailCard` / `RealLinkIcon` for `https://obscure-blog.example/post` (with no `thumbnail_path` / `thumbnail_url`) render the domain label `obscure-blog.example` + monogram and do NOT contain `google.com/s2/favicons` or a globe icon.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd apps/web && node --test tests/domain-card.test.mjs && node tests/library_card.mjs`  
Expected: FAIL (`domainCard.js` missing, `LibraryCard` skips `thumbnail_url`, `linkIcons.jsx` emits globe / `s2/favicons`).

- [ ] **Step 3: Implement `domainCard.js`, Desktop & Mobile `DomainThumbnailCard`, update Desktop/Mobile card/modal/sync-refresh views, and update `docs/agent-context/`**

- Implement `apps/web/src/lib/domainCard.js`: strip `www.`, build clean 1-2 character typographic monogram (handling multi-segment domains like `news.ycombinator.com` -> `NY`), deterministic tone token index (`0..5`).
- Implement `DomainThumbnailCard.jsx` for Desktop (`.library-card-thumb` flush layout, CSS custom properties mapped to global theme tokens) and Mobile (`.am-thumb` liquid-glass tokens from `tokens.js`), showing monogram + subtle accent gradient + clean domain pill; zero `border` overlap or text clipping.
- Update Desktop `LibraryCard.jsx`, `LibraryRow.jsx`, and `LibraryDetailModal.jsx`: render `/api/library/{id}/thumbnail` when `thumbnail_path` present -> valid non-S2 `item.thumbnail_url` -> `DomainThumbnailCard` on missing or `onError`; replace `getResourceIcon` `'globe'` fallback with host initial badge / crisp link badge. Update `Library.jsx` to refresh on library sync/reconcile events and show subtle sync state indicator.
- Update Mobile `linkPlatform.js`, `linkIcons.jsx`, `thumbnailLoader.jsx`, and `shareQueue.js`: remove Google S2 URLs and `<svg>globe</svg>`; pre-fetch preview image from `/api/library/detect` (online) or Microlink (off-LAN) before Drive `.json` upload and cache thumbnail in IndexedDB + Drive `media/`.
- Update `docs/agent-context/sections/library.md`, `docs/agent-context/systems/sync.md`, and `docs/agent-context/DATABASE.md` to document migration `0008`, `POST /api/library/reconcile`, Relay library intents, and the 3-tier thumbnail pipeline.

- [ ] **Step 4: Run full Sub-project 1 verification suite**

Run backend + frontend tests, linter, and production build:
```bash
PYTHONPATH=apps/backend .venv/bin/pytest tests/test_library_reconcile.py tests/test_library_thumbnails.py tests/test_library_sync_engine.py tests/test_library_sync_endpoints.py tests/test_sync_remote_control.py tests/test_sync_convergence.py tests/test_storage_autosync.py tests/test_remote_access_library.py -q
cd apps/web && npm run lint && npm run test:sync && npm run test:library && npm run test:mobile && node --test tests/domain-card.test.mjs && npm run build
```
Also start/check served desktop Library build to confirm real thumbnails, remote `thumbnail_url` cards, and `DomainThumbnailCard` render cleanly in Light & Dark themes without clipping or double frames.  
Expected: All backend tests, frontend tests, `oxlint`, and `vite build` PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/domainCard.js apps/web/src/views/library/ apps/web/src/views/Library.jsx apps/web/src/mobile/ apps/web/tests/ docs/agent-context/
git commit -m "feat(library): render real/snapshot link thumbnails and DomainThumbnailCard across desktop and mobile"
```

---

## Plan Self-Review Check
- Covers all 3 sections of [`2026-11-25-library-sync-and-thumbnails-design.md`](../specs/2026-11-25-library-sync-and-thumbnails-design.md): Identity + LWW Reconcile (`Tasks 1-2`), Relay Allowlist + Intents (`Task 3`), Drive JSON Ingest + Export + Tombstones + Auto-Runner (`Task 4`), 3-Tier Thumbnail Extractor + Snapshot + Detect (`Task 5`), Mobile Flush + Off-LAN Hydration (`Task 6`), Cross-Platform Domain Card + Desktop Parity + Docs (`Task 7`).
- All 5 Review Focus failure modes have explicit failing tests and implementations assigned.
- Interface names (`compute_client_uid`, `reconcile_library_item`, `resolve_and_cache_thumbnail`, `buildReconcilePayload`, `hydrateLibrarySources`, `buildDomainCardData`, `DomainThumbnailCard`) match across all tasks.
