# Library Backend Revamp Progress

## Summary

Phase 3 (Query Layer and Smart Collections) and Phase 4 (Provider Layer) completed, tested, and verified on worktree branch `feat/library-backend` and development database copy `dev_amethyst.db`. Live database `amethyst.db` and branch `main` remain completely untouched.

---

## Phase 3: Query Layer and Smart Collections

### Goal
Replace `limit=500` with deterministic cursor pagination, canonical state filters, server-side smart collections, browse endpoints, and `save_state` lifecycle status.

### Changes
- **Files Changed / Created**:
  - `apps/backend/backend/db/migrations/0007_library_smart_collections.py`: Added `rule` and `is_system` columns to `library_lists`; initialized tracking date in `app_settings`; seeded system collections.
  - `apps/backend/backend/library/query.py`: Deterministic cursor encoder/decoder, canonical state mapper (`wishlist`, `in_progress`, `done`), whitelisted rule compiler, and list/count query builder.
  - `apps/backend/backend/library/service.py`: Mapped `status` to `save_state` lifecycle and `state` canonical progress; added `browse_tags`, `browse_creators`, `browse_sources`, and `browse_dates`.
  - `apps/backend/backend/library/store.py`: Added `query()` and `count_query()`; computed smart collection member counts and sample thumbnails live; protected system collections from deletion (PermissionError / HTTP 403).
  - `apps/backend/backend/api/main.py`: Added `/api/library/count`, browse endpoints (`/browse/tags`, `/browse/creators`, `/browse/sources`, `/browse/dates`), and wired cursor pagination into `/api/library`.
  - `apps/backend/backend/security/remote_access.py`: Scoped remote capabilities for browse and count routes.
  - `tests/test_library_phase3.py`: 10 acceptance tests.
  - `tests/test_library_phase1.py`: Updated total collection count to reflect seeded system collections.

### Schema Changes
- `library_lists`: added `rule TEXT DEFAULT NULL`, `is_system INTEGER NOT NULL DEFAULT 0`.
- `app_settings`: created table if absent; recorded `library.opened_tracking_started_at`.
- Seeded system collections in `library_lists`:
  1. "Favorites" (`{"favorite": true}`)
  2. "Wishlist and watchlist" (`{"state": "wishlist"}`)
  3. "Not opened yet" (`{"unopened": true}`)

### Test Results
- `tests/test_library_phase3.py`: 10 passed.
- All library tests: 140 passed.
- Mobile tests: 77 passed.
- Dev database parity:
  - Favorites: 1 item (matches client rule).
  - Wishlist and watchlist: 382 items (matches client rule).
  - Not opened yet: 0 items for pre-existing items saved before opened-tracking date.

---

## Phase 4: Provider Layer

### Goal
Establish a single testable provider architecture for outside metadata sources with zero model involvement: common interface, shared HTTP client with rate limits and retries, SQLite-backed cache, health tracking, lookup endpoints, link router, and fake test provider.

### Changes
- **Files Created**:
  - `apps/backend/backend/library/providers/base.py`: Abstract Base Class `BaseProvider`, `FieldResult`, `SearchResult`, `ProviderResult`.
  - `apps/backend/backend/library/providers/http.py`: `ProviderHttpClient` with default User-Agent (`Amethyst/1.0 (+https://github.com/amethyst/amethyst; contact@amethyst.local)`), 10s timeout, exponential backoff retries on transient errors, and token-bucket `RateLimiter`.
  - `apps/backend/backend/library/providers/cache.py`: `ProviderCache` backed by `provider_cache` table with TTL enforcement (availability/prices 24h, ratings 7d, default 24h).
  - `apps/backend/backend/library/providers/health.py`: `ProviderHealthTracker` recording `last_success`, `last_error`, `call_count`, `error_count`, and rate-limiting status; persisted to `app_settings`.
  - `apps/backend/backend/library/providers/router.py`: `detect_link_type` and `route_link` mapping URLs and typed titles to provider types (`movie`, `tv`, `game`, `book`, `podcast`, `music`, `place`, `recipe`, `product`, `app`, `video`, `article`).
  - `apps/backend/backend/library/providers/fake.py`: `FakeProvider` for testing without network requests.
  - `apps/backend/backend/library/providers/registry.py`: `ProviderRegistry` managing lookup dispatch, cache checks, and graceful empty-state handling.
  - `apps/backend/backend/library/providers/__init__.py`: Package exports.
  - `tests/test_library_phase4.py`: 7 acceptance tests.
- **Files Modified**:
  - `apps/backend/backend/api/main.py`: Mounted lookup routes:
    - `GET /api/library/lookup/search` (search candidates capped at 5)
    - `GET /api/library/lookup/{type}` (item details by id)
    - `GET /api/library/providers/health` (operational health)
  - `apps/backend/backend/security/remote_access.py`: Scoped lookup and health routes.

### Schema Changes
- None required (`provider_cache` table exists from Migration 0006).

### Test Results
- `tests/test_library_phase4.py`: 7 passed.
- All library tests (`tests/test_library*.py`): 147 passed in 16.79s.
- Mobile frontend tests (`apps/web` node test suite): 77 passed in 1.81s.
- Total passing tests: 224 passed.

---

## Empty Fields on Real Sample Items (`dev_amethyst.db`)

Inspected across 10 sample items:
- **10/10 empty**: `published_on`, `rating`, `tags`, `media_path`, `duration_seconds`, `uuid`, `updated_hlc`, `remind_at`, `reminded_at`, `private_notes`, `external_id`, `checksum`, `last_synced_at`, `checklist`, `deleted_at`, `last_opened_at`, `position_value`, `position_unit`, `position_total`, `summary_fields`, `app`, `collections`, `collection_details`.
- **9/10 empty**: `site`, `capture_note`, `resources`, `enrichment_model`.
- **8/10 empty**: `latitude`, `longitude`.
- **7/10 empty**: `source_ref`.
- **6/10 empty**: `author`, `creator_id`.
- **5/10 empty**: `url`, `summary`, `enrichment_note`, `thumbnail_path`, `entity`, `extra_data`, `source_id`.
- **4/10 empty**: `notes`, `document_id`, `word_count`, `enriched_at`, `text_source`.

---

## Anything Not Done
- None for Phases 3 and 4.
- Real providers (TMDB, OMDb, Steam, RAWG, OpenLibrary, Google Books, Spotify, etc.) are intentionally deferred to Phase 5 and Phase 6 per the specification.
