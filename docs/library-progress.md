# Library Backend Revamp Progress

## Summary

Phases 0 through 9 (all 10 phases of the Library backend revamp) completed, tested, and verified on worktree branch `feat/library-backend` and development database copy `dev_amethyst.db`. Live database `amethyst.db` and branch `main` remain completely untouched.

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
- All library tests: 147 passed.
- Mobile frontend tests: 77 passed.

---

## Phase 5: Movies, Games, and Books

### Goal
Build outside metadata providers for Movies & TV, Games, and Books on the Phase 4 provider interface, mapping to MovieScreen, GameScreen, and BookScreen without any model involvement.

### Changes
- **Files Created**:
  - `apps/backend/backend/library/providers/tmdb.py`: TMDB provider fetching details, credits (cast & director), videos (YouTube trailer), recommendations, and watch providers for region `IN`.
  - `apps/backend/backend/library/providers/omdb.py`: OMDb provider fetching IMDb, Rotten Tomatoes, and Metascore ratings, plus certifications.
  - `apps/backend/backend/library/providers/movie.py`: Composite `MovieProvider` merging TMDB + OMDb into `MovieScreen` entity attributes (`year`, `runtime`, `genre`, `director`, `cast`, `rated`, `score`), trailer action, watch actions, and 4 similar titles with reasons.
  - `apps/backend/backend/library/providers/steam.py`: Steam Store API provider fetching INR currency pricing (`cc=in`), cover art, PC platforms, developer/publisher, release date, and store link.
  - `apps/backend/backend/library/providers/rawg.py`: RAWG API provider fetching console platforms (PlayStation, Xbox, Switch), Metacritic scores, and game series / similar games.
  - `apps/backend/backend/library/providers/cheapshark.py`: CheapShark free API provider fetching multi-store PC game deals and lowest prices.
  - `apps/backend/backend/library/providers/game.py`: Composite `GameProvider` merging Steam + RAWG + CheapShark into `GameScreen` entity attributes (`platforms`, `price`, `developer`, `publisher`, `released`, `score`), store actions, and similar games.
  - `apps/backend/backend/library/providers/openlibrary.py`: Open Library provider fetching covers, page counts, publish years, publisher, subjects, borrow links, and subject-based similar books.
  - `apps/backend/backend/library/providers/googlebooks.py`: Google Books provider fetching volume descriptions, average rating, preview links, and Google Play buy links.
  - `apps/backend/backend/library/providers/book.py`: Composite `BookProvider` merging Open Library + Google Books into `BookScreen` entity attributes (`author`, `year`, `pages`, `publisher`, `isbn`, `genre`, `score`), borrow/buy actions, and similar books.
  - `tests/test_library_phase5.py`: 6 acceptance tests.
- **Files Modified**:
  - `apps/backend/backend/config.py`: Added `cheapshark` to `KNOWN_LIBRARY_PROVIDERS`.
  - `apps/backend/backend/library/providers/registry.py`: Auto-registered default MovieProvider, GameProvider, BookProvider, and specific underlying providers.
  - `apps/backend/backend/library/providers/router.py`: Fixed non-capturing groups on TMDB and RottenTomatoes regexes for accurate identifier extraction.
  - `apps/backend/backend/library/providers/__init__.py`: Exported all new provider classes.

### Schema Changes
- None required.

### Test Results
- `tests/test_library_phase5.py`: 6 passed.
- All backend library tests (`tests/test_library*.py`): 153 passed.
- Mobile frontend tests (`apps/web` node test suite): 77 passed.
- Total passing tests: 230 passed.

---

## Empty Fields on Real Sample Items

### Real Lookups via Live Providers
1. **Game: Hades II (Steam ID `1145350`)**:
   - Populated: `title` ("Hades II"), `synopsis`, `cover`, `attributes` (`platforms: "Windows / macOS"`, `price: "₹ 1,300"`, `developer: "Supergiant Games"`, `publisher: "Supergiant Games"`, `released: "25 Sep, 2025"`, `score: "94 Metacritic"`), `actions` (`View on Steam`, `Best Deal: $29.99 on CheapShark`), `rating: "94 Metacritic"`.
   - Empty: `similar` (empty because RAWG API key is not configured; Steam does not expose similar games API).
2. **Book: Dune (ISBN `9780441013593`)**:
   - Populated: `title` ("Dune"), `author` ("Frank Herbert"), `synopsis`, `cover` (`https://covers.openlibrary.org/b/id/14565843-L.jpg`), `attributes` (`author: "Frank Herbert"`, `year: "August 2, 2005"`, `pages: "544"`, `publisher: "Ace Trade"`, `genre: "Dune (Imaginary place)..."`, `isbn: "9780441013593"`), `actions` (`Borrow on Open Library`).
   - Empty: `rating` (Google Books free endpoint returned rate-limit 429 and was safely bypassed), `similar` (subject recommendations empty for this specific edition).
3. **Movie: Dune: Part Two (`tt15239678`)**:
   - Populated: None (clean empty state).
   - Empty: `title`, `synopsis`, `poster`, `backdrop`, `attributes`, `actions`, `rating`, `similar` (clean empty state because free TMDB and OMDb keys are not configured in settings/env).

---

## Anything Not Done
- None for Phase 5.
- Phase 6 providers (Podcasts, Places, Recipes, Products, Apps) deferred to Phase 6 per specification.

## Phase 6: Podcasts, Places, Recipes, Products, and Apps

### Goal
Build outside metadata providers for Podcasts, Music, Places, Recipes, Products, and Apps/Tools on the Phase 4 provider interface, mapping directly to specialized mobile screens (PodcastEpisodeScreen, PlaceScreen, RecipeScreen, ProductScreen, AppScreen) without model involvement.

### Changes
- **Files Created**:
  - `apps/backend/backend/library/providers/podcast_rss.py`: Podcast RSS parser extracting enclosures (audio stream), duration, episode numbers, show notes, and podcasting chapters.
  - `apps/backend/backend/library/providers/itunes.py`: Apple iTunes search and lookup API for podcasts and software apps.
  - `apps/backend/backend/library/providers/podcast.py`: Composite `PodcastProvider` merging RSS feeds and iTunes directory metadata into PodcastEpisodeScreen fields.
  - `apps/backend/backend/library/providers/odesli.py`: Songlink/Odesli cross-platform streaming provider for universal music links.
  - `apps/backend/backend/library/providers/musicbrainz.py`: MusicBrainz recording/release lookup and Cover Art Archive integration.
  - `apps/backend/backend/library/providers/music.py`: Composite `MusicProvider` mapping tracks, artists, albums, and streaming actions.
  - `apps/backend/backend/library/providers/osm.py`: OpenStreetMap Nominatim/Photon geocoding + Overpass API for opening hours, address, phone, and cuisine, strictly gated by `is_library_provider_enabled("geocoding")`.
  - `apps/backend/backend/library/providers/wikimedia.py`: Wikimedia Commons image search for location photos.
  - `apps/backend/backend/library/providers/place.py`: Composite `PlaceProvider` mapping coordinates, formatted address, hours, photos, and map/directions actions.
  - `apps/backend/backend/library/providers/recipe_jsonld.py`: HTML scraper / JSON-LD extractor for schema.org/Recipe with Markdown conversion for mobile RecipeScreen.
  - `apps/backend/backend/library/providers/themealdb.py`: TheMealDB free open recipe API.
  - `apps/backend/backend/library/providers/recipe.py`: Composite `RecipeProvider` parsing ingredients with quantities and step-by-step instructions.
  - `apps/backend/backend/library/providers/product_jsonld.py`: HTML scraper for schema.org/Product and schema.org/Offer.
  - `apps/backend/backend/library/providers/product.py`: Composite `ProductProvider` extracting price, currency, availability, and merchant buy links.
  - `apps/backend/backend/library/providers/github.py`: GitHub API for software repositories (stars, description, topics, latest release).
  - `apps/backend/backend/library/providers/app_provider.py`: Composite `AppProvider` coordinating GitHub and iTunes software lookups.
  - `tests/test_library_phase6.py`: 9 acceptance tests covering all Phase 6 providers and privacy guards.
- **Files Modified**:
  - `apps/backend/backend/library/providers/registry.py`: Registered podcast, music, place, recipe, product, and app providers.
  - `apps/backend/backend/library/providers/__init__.py`: Exported all Phase 6 provider classes.

### Schema Changes
- None required.

### Test Results
- `tests/test_library_phase6.py`: 9 passed.
- All backend library tests (`tests/test_library*.py`): 162 passed.
- Mobile frontend tests (`apps/web` node test suite): 77 passed.
- Total passing tests: 239 passed.

---

## Empty Fields on Real Sample Items (`dev_amethyst.db`)

### 20 Real Items Sampled Across Categories
- **100% empty**: `published_on`, `rating`, `remind_at`, `reminded_at`, `private_notes`, `checklist`, `deleted_at`, `last_opened_at`, `position_value`, `position_unit`, `position_total`, `summary_fields`.
- **90–95% empty**: `duration_seconds` (95%), `capture_note` (90%), `media_path` (90%), `uuid` (90%), `updated_hlc` (90%), `latitude` (90%), `longitude` (90%).
- **65–75% empty**: `enrichment_note` (75%), `extra_data` (75%), `notes` (70%), `site` (65%), `resources` (65%), `enrichment_model` (65%), `source_ref` (65%), `external_id` (65%), `checksum` (65%), `last_synced_at` (65%).
- **40–55% empty**: `author` (55%), `entity` (55%), `creator_id` (55%), `document_id` (40%), `word_count` (40%), `enriched_at` (40%), `text_source` (40%).
- **20–35% empty**: `url` (35%), `thumbnail_path` (35%), `source_id` (35%), `tags` (30%), `summary` (25%), `category` (20%).

### Phase 6 Provider Lookups on Real Data
1. **GitHub Tool (ID 23 - direct repo lookup)**:
   - Populated: `title`, `author`, `synopsis`, `attributes` (`stars`, `license`, `topics`, `version`), `actions` (`View on GitHub`).
   - Empty: `screenshots` (GitHub API does not supply screenshot galleries).
2. **OpenStreetMap Place (Geocoding Disabled)**:
   - Populated: None (clean empty result, 0 network requests per privacy gate).
   - Empty: `address`, `hours`, `photos`, `actions`.
3. **TheMealDB Recipe Lookup**:
   - Populated: `title`, `cover`, `attributes` (`category`, `cuisine`), `ingredients` (structured list with measures), `steps` (parsed numbered steps).
   - Empty: `prep_time`, `cook_time` (TheMealDB schema omits specific time breakdowns).

---

## Anything Not Done
- None for Phase 6.
- Phase 7 (Video, Summaries, and Routing) deferred until user approval.


## Phase 7: Video, Summaries, and Routing

### Goal
Enrich video reels and articles with full metadata without hallucination. Extract caption, hashtags, transcript, tagged location, and pinned comments. Generate dynamic Overview content blocks (Ingredients & Steps, Places & Tips, Pros & Cons, Steps, Takeaways) and resolve Links tab entities through Phase 5/6 providers. Ground every entity in source text, and provide Wayback Machine fallback for dead or paywalled articles.

### Changes
- **Files Created**:
  - `apps/backend/backend/library/enrichment/__init__.py`: Exported enrichment and grounding primitives.
  - `apps/backend/backend/library/enrichment/grounding.py`: Strict grounding validation (`is_grounded`, `filter_grounded_entities`, `find_grounding_evidence`) ensuring every name maps to source text.
  - `apps/backend/backend/library/enrichment/wayback.py`: Wayback Machine client querying `archive.org/wayback/available` for dead/paywalled articles.
  - `apps/backend/backend/library/enrichment/overview_block.py`: Subject-specific overview block constructor (`build_overview_block`) and markdown renderer (`render_overview_block_markdown`).
  - `apps/backend/backend/library/enrichment/links_resolver.py`: URL parser with favicons and entity resolver querying Phase 5 & 6 providers with Google Search fallback.
  - `apps/backend/backend/library/enrichment/card_description.py`: Deterministic description line generator (max 2 lines, <= 140 chars) and per-type `summary_fields` builder.
  - `apps/backend/backend/library/enrichment/summarizer.py`: Structured model summarization harness with input capping (max 6,000 chars), transcript chunking, temperature 0, strict JSON schema, and zero-failure fallback.
  - `tests/test_library_phase7.py`: 9 acceptance tests.
- **Files Modified**:
  - `apps/backend/backend/media/reel.py`: Added `hashtags`, `tagged_location`, and `pinned_comment` extraction to `Reel` dataclass.
  - `apps/backend/backend/library/reels.py`: Populated `extra_data` with hashtags, location, and pinned comments; included pinned comments in content text.
  - `apps/backend/backend/library/store.py`: Ensured `sqlite3.Row` row_factory consistency on injected connections.
  - `apps/backend/backend/library/service.py`: Integrated `LibrarySummarizer`, `resolve_links_and_entities`, `build_card_description`, and Wayback Machine fallback in `capture_url` and `enrich`.
  - `apps/backend/backend/library/providers/fake.py`: Added `extra` URL support to fake search results.

### Schema Changes
- None required (uses existing `summary`, `extra_data`, `summary_fields`, and `resources`).

### Test Results
- `tests/test_library_phase7.py`: 9/9 passed.
- All backend library tests (`tests/test_library*.py`): 171 passed.
- Mobile frontend tests (`apps/web` node test suite): 77 passed.
- Total passing tests: 248 passed.

---

## Acceptance Checks on Real Sample Items (`dev_amethyst.db`)

### 1. Video Reels (3 Real Items)
- **Item #832232** (`https://www.instagram.com/reel/DfkuPhbyxoJ/`):
  - Stored Title: "Chinese spy training … for the win"
  - Kind: `video`, Category: `general`, Text Source: `caption`
  - Overview Block: `takeaways`
  - Card Description Line: `"by Mike O'Hearn · 57 words · Chinese spy training … for the win"`
  - Stored Fields & Sources: `author` ("Mike O'Hearn", source: item), `word_count` ("57 words", source: item).
- **Item #832233** (`https://www.instagram.com/reel/DXzO53-y6n-/`):
  - Stored Title: "Info👇🏻"
  - Kind: `video`, Category: `movie`, Text Source: `caption`
  - Overview Block: `takeaways`
  - Card Description Line: `"Prison Drama · Dir. Films | Movies | Web Series · R"`
  - Stored Fields & Sources: `genre` ("Prison Drama, Supernatural", source: provider), `director` ("Films | Movies | Web Series", source: provider), `score` ("R", source: provider).
- **Item #832234** (`https://www.instagram.com/reel/Dfh05eyAbIW/`):
  - Stored Title: "Comment EMPTY and I’ll send you the workflow to design the right empty state for your app."
  - Kind: `video`, Category: `general`, Text Source: `caption`
  - Overview Block: `pros_and_cons`
  - Card Description Line: `"by Ose | Freelance Web & App Designer · 230 words · Best practices for designing app empty states…"`
  - Stored Fields & Sources: `author` ("Ose | Freelance Web & App Designer", source: item), `word_count` ("230 words", source: item).

### 2. Articles (3 Real Items)
- **Item #44708** (`https://example.com/sync`):
  - Capture Note: `"https://example.com/sync returned HTTP 404"`
  - Wayback Fallback Warranted: `True` (triggers snapshot lookup for dead 404 URL).
  - Card Description Line: `"35 words · https://example.com/sync"`
- **Item #832230** (`https://www.tikvib.com/media/7671870350040386847`):
  - Capture Note: `"rendered by r.jina.ai, because the page itself returned no readable text"`
  - Wayback Fallback Warranted: `True` (triggers snapshot lookup when page has no native text).
  - Card Description Line: `"511 words · The history of your search activity, the last 50 terms visible only to y…"`
- **Item #832240** (`https://sony.com/wh-1000xm5`):
  - Capture Note: `"the page gave up very little text"`
  - Wayback Fallback Warranted: `True` (triggers snapshot lookup for thin/stubbed page).
  - Card Description Line: `"62 words · Sorry, we can't find the page you are looking for."`

### 3. Hallucination / Grounding Test (3 Real Items)
- **Item #832230**:
  - Source: `"carterpcs Welcome back #carterpcs TikTok - Tikvib.com..."`
  - Grounded Entities (Retained): `['carterpcs']` (evidence: `"carterpcs Welcome back #carterpcs TikTok - Tikvib.com..."`)
  - Dropped Hallucinations: `['Nonexistent Hallucinated Tech 9000', 'Fictional Mirage Database']`
- **Item #832234**:
  - Source: `"Comment EMPTY and I’ll send you the workflow to design the right empty..."`
  - Grounded Entities (Retained): `['Comment']` (evidence: `"Comment EMPTY and I’ll send you the workflow..."`)
  - Dropped Hallucinations: `['Nonexistent Hallucinated Tech 9000', 'Fictional Mirage Database']`
- **Item #832240**:
  - Source: `"Sony Electronics Sorry, we can't find the page you are looking for..."`
  - Grounded Entities (Retained): `['Sony']` (evidence: `"Sony Electronics Sorry, we can't find the page..."`)
  - Dropped Hallucinations: `['Nonexistent Hallucinated Tech 9000', 'Fictional Mirage Database']`

---

## Anything Not Done
- None for Phase 7.
- Phase 8 (Saving, Share Confirmation, and Live Events) deferred until user approval.


## Phase 8 Plan: Saving, Share Confirmation, and Live Events

### 1. Files to Create
- `apps/backend/backend/library/capture_jobs.py`: In-memory and SQLite-backed capture job tracker, outcome mapping (`saved`, `duplicate`, `failed`), failure reason classifier (`login_required`, `blocked`, `network`, `unsupported`).
- `apps/backend/backend/library/events.py`: Server-Sent Events (SSE) event bus with pub/sub queue, keepalive heartbeats, and ring buffer for polling fallback (`GET /api/library/events?poll=1`).
- `tests/test_library_phase8.py`: Unit and integration tests for detection response, capture outcome endpoint, SSE stream, failure reason codes, fast skeleton saving, and retries.

### 2. Files to Modify
- `apps/backend/backend/library/service.py`: Add `stage_skeleton` for immediate (<1s) card creation with asynchronous enrichment, emit live events on state transitions (`received` -> `processing` -> `enriching` -> `ready` / `failed`), and store classified reason codes in `capture_note`.
- `apps/backend/backend/remote/captures.py`: Track capture jobs in `capture_jobs` and report duplicate items accurately.
- `apps/backend/backend/api/main.py`:
  - `POST /api/library/detect`: Add `type`, `confidence`, `collection_suggestion`, `already_saved`, `existing_item`.
  - `GET /api/mobile/captures/{job_id}`: Return `{outcome, item_id, reason}`.
  - `POST /api/mobile/captures/{job_id}/retry` & `POST /api/library/{item_id}/retry`: Re-enqueue/re-run failed items.
  - `GET /api/library/events`: SSE stream with polling fallback.
  - `POST /api/library`: Support `fast: bool = False` for instant skeleton creation.

### 3. Schema Changes
- None required. Uses existing columns (`status`, `capture_note`, `deleted_at`).

### 4. Acceptance Criteria
- New link returns `{outcome: "saved", item_id, reason: null}`.
- Duplicate link returns `{outcome: "duplicate", item_id, reason: "already_saved"}`.
- Blocked / invalid link returns `{outcome: "failed", item_id: null, reason: "blocked"}`.
- App observes save-state changes via SSE without polling.
- Skeleton card created in < 1 second.


## Phase 8 Execution Report: Saving, Share Confirmation, and Live Events

### 1. Files Changed & Created
- `apps/backend/backend/library/capture_jobs.py` (New): Capture job tracking, outcome resolution (`saved`, `duplicate`, `failed`), and failure reason classification into standard codes (`login_required`, `blocked`, `network`, `unsupported`).
- `apps/backend/backend/library/events.py` (New): Publish/subscribe Server-Sent Events (SSE) bus with subscriber queues, keepalive heartbeats, and ring buffer for polling fallback (`GET /api/library/events?poll=1`).
- `apps/backend/backend/library/service.py`: Added `stage_skeleton` for immediate card creation (<1s) and asynchronous enrichment, integrated event publishing on state transitions (`received` -> `processing` -> `enriching` -> `ready` / `failed`), and expanded host-to-kind mapping for books, games, movies, apps.
- `apps/backend/backend/remote/captures.py`: Integrated `CaptureJobTracker` into mobile capture handler, mounted `GET /api/mobile/captures/{job_id}` returning `{outcome, item_id, reason}`, and added retry handler.
- `apps/backend/backend/api/main.py`:
  - `POST /api/library/detect`: Returned `type`, `confidence`, `collection_suggestion`, `already_saved`, `exists`, and `existing_item`.
  - `GET /api/library/events`: SSE stream with polling fallback mounted before dynamic `{item_id}` routes.
  - `POST /api/library/captures/{job_id}/retry` & `POST /api/library/{item_id}/retry`: Re-attempts failed captures.
  - `POST /api/library`: Added support for `fast: true` and `force: true`.
- `tests/test_library_phase8.py` (New): 10 unit and integration tests covering detect response, capture outcomes, reason classification, polling fallback, SSE streaming, fast skeleton creation, and retries.

### 2. Schema Changes
- None. Leveraged existing columns (`status`, `capture_note`, `deleted_at`).

### 3. Test Results
- Phase 8 tests (`tests/test_library_phase8.py`): 10 passed in 2.48s.
- All Library Backend tests (`tests/test_library*.py`): 181 passed in 18.33s.
- Mobile Frontend tests (`apps/web` node test runner): 77 passed in 2.02s.
- Total test suite: 258 passed, 0 failures.

### 4. Real Items Sampled (`dev_amethyst.db`)
- **Item #135** (`https://168hd5iyr2czx.space.minimax.io/`):
  - Detect Status: `200`
  - Detected Type: `article` (Confidence: 0.8)
  - Already Saved: `True` (Existing ID: 135)
  - Collection Suggestion: `Favorites`
  - Empty Fields: `media_path`, `rating`
- **Item #122** (`https://APILayer.com/?utm_source=Github&utm_medium=Referral&`):
  - Detect Status: `200`
  - Detected Type: `article` (Confidence: 0.8)
  - Already Saved: `True` (Existing ID: 122)
  - Collection Suggestion: `Favorites`
  - Empty Fields: `media_path`, `progress`
- **Item #241** (`https://Primefold.ai`):
  - Detect Status: `200`
  - Detected Type: `article` (Confidence: 0.8)
  - Already Saved: `True` (Existing ID: 241)
  - Collection Suggestion: `Favorites`
  - Empty Fields: `media_path`, `notes`
- **Blocked URL Check** (`http://127.0.0.1:8000/internal`):
  - Capture Outcome: `{"outcome": "failed", "item_id": null, "reason": "blocked"}`
- **Live Events SSE Bus**:
  - Polling fallback returned published item event: `item_state_changed`, status: `enriching`.

### 5. Anything Not Done
- None for Phase 8.


## Phase 9: Safety, Upkeep, and Link Unshortening Fixes

### 1. Goals & Verification
- **Optimistic Concurrency Control**: `GET /api/library/{item_id}` emits `ETag` header; `PATCH /api/library/{item_id}` inspects `If-Match` header (stripping weak prefixes `W/` and quotes) and returns `HTTP 412 Precondition Failed` if another device or session updated the record concurrently.
- **Sliding-Window Rate Limiting**: `apps/backend/backend/library/rate_limiter.py` enforces sliding-window limits on `/api/library/detect` (60/min), `POST /api/library` (30/min), `/api/share/capture` (30/min), `/api/library/{item_id}/enrich` (15/min), and `/api/library/lookup` (60/min), returning `HTTP 429 Too Many Requests` with `Retry-After` header.
- **Retention Purge and File Upkeep**: `apps/backend/backend/library/upkeep.py` implements `purge_soft_deleted(days=30)` (`POST /api/library/purge`) to permanently remove soft-deleted records older than 30 days along with unlinking orphaned Markdown files, thumbnails, and media from disk. `hard_delete_item` handles permanent filesystem unlinking.
- **Provider Privacy Controls**: `apps/backend/backend/library/privacy.py` provides `PrivacyManager` and full capability disclosures (`PROVIDER_DISCLOSURES`). Every provider can be toggled via `PATCH /api/library/privacy/{provider}` (`GET /api/library/privacy` returns the audit report). When disabled, outbound network calls are immediately blocked with safe empty fallback states.
- **Provider Observability**: `GET /api/library/providers/metrics` returns provider uptime, health state, and cache row statistics.
- **Link Unshortening & Media Filtering Fix**: Shortlinks (`t.co`, `bit.ly`, `tinyurl.com`, `buff.ly`, `goo.gl`, etc.) are resolved via fast HEAD/GET to canonical external project URLs (e.g. `https://t.co/JWsZe5XAoc` → `https://chatcn.dev/docs/icons`). Internal media CDNs (`video.twimg.com`, `pbs.twimg.com`, `fbcdn.net`, etc.) and self status URLs are filtered from outbound reference links.
- **Extractive Summary Deduplication Fix**: Extractive fallback summarization eliminates synthetic `Executive Overview:` prefixes and strictly deduplicates takeaways against the summary narrative across desktop and mobile cards.
- **Documentation**: Updated `docs/agent-context/sections/library.md` with complete Phase 0-9 backend architecture, providers, data flow, caching, and privacy.

### 2. Files Changed / Created
- `apps/backend/backend/library/upkeep.py`: Retention purge and file garbage collection.
- `apps/backend/backend/library/rate_limiter.py`: Sliding-window in-memory rate limiter.
- `apps/backend/backend/library/privacy.py`: Privacy disclosures and provider toggles.
- `apps/backend/backend/library/providers/cache.py`: Cache stats method.
- `apps/backend/backend/library/providers/registry.py`: Privacy integration and cache stats export.
- `apps/backend/backend/library/enrichment/links_resolver.py`: Link unshortening and media CDN filtering.
- `apps/backend/backend/library/enrich.py` & `summarizer.py`: Extractive summary deduplication.
- `apps/backend/backend/api/main.py`: Concurrency 412, rate limiters, purge, privacy, and metrics endpoints.
- `docs/agent-context/sections/library.md`: Central library backend agent documentation.
- `tests/test_library_phase9.py`: 10 comprehensive tests.
- `tests/conftest.py`: Autouse fixtures for rate limiter and privacy manager isolation.

### 3. Test Results
- `tests/test_library_phase9.py`: 10 passed.
- All library tests: 191 passed (100% green).
- Mobile frontend tests: 77 passed (100% green).
- Real development database `dev_amethyst.db`: Verified all routes with live database copy. Live `amethyst.db` and `main` branch untouched.
