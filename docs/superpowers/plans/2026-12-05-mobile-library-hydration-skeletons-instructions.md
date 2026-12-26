# Mobile Library Full Hydration, Skeleton Loading, Place Info Card, Product Icons, & Exhaustive Instruction Capture Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a separate Place photo+info card with reliable pin discovery, full-card greyed skeleton loading during enrichment, smart auto-hydration on card open + complete thumbnail/links/entities reload on Re-enrich, real store/resource icons & product covers, and exhaustive 20+ item video/skill/instruction capture with a one-tap `Copy all` button.

**Architecture:** Pair backend provider/enrichment upgrades (`product_jsonld.py` OpenGraph fallback, `summarizer.py` non-truncated `overview_block.steps` + skill extraction, `service.py` `force=True` full re-hydration across all URL types) with mobile cache invalidation (`thumbnailLoader.jsx`, `storageDb.js`), unified all-platform `handleReEnrich` (`MobileLibraryItem.jsx`), exhaustive video prompt updates (`geminiPipeline.js`, `shareQueue.js`), `Copy all` instruction UI (`generativeSummary.js`, `GenerativeSummaryCard.jsx`), and greyed `libi-shimmer` skeletons + Place/Product cards (`PlaceScreen.jsx`, `ProductScreen.jsx`, `VideoDetailScreen.jsx`, `PostArticleScreen.jsx`).

**Tech Stack:** Python 3.12 (`httpx`, `pytest`), React 19, Framer Motion, IndexedDB, `@capacitor/browser`, Node built-in test runner (`node --test`), Vite (`oxlint`, `vite build`), Android Gradle (JDK 21) + `adb`.

**Spec:** [2026-12-05-mobile-library-hydration-skeletons-instructions-design.md](file:///home/wayne/Documents/GitHub/amethyst/docs/superpowers/specs/2026-12-05-mobile-library-hydration-skeletons-instructions-design.md)

## Global Constraints

- **NO MOCK DATA:** Production components use live backend/provider/extracted data only; mock fixtures live strictly inside test files.
- **notes invariant:** `item.notes` stores user-authored notes only; never auto-write `caption`, `summary`, or place synopsis into `item.notes`.
- **User title preservation:** Never overwrite manually edited titles (`extra_data.title_edited === true`).
- **Safe external & parent navigation:** Route external URLs through `onOpenLink` / `openUrl` and nested parent returns through `onBackToParent` (no raw `<a target="_blank">` in updated mobile detail screens); isolate nested synthetic entity state from parent posts.
- **Oxlint hygiene:** Newly added interactive elements in `.jsx` files must use `<motion.button>` / `<motion.textarea>` (or UI primitives) so `oxlint` reports zero new `amethyst-ui/no-raw-controls` errors.
- **Targeted testing:** Verify targeted `pytest`, `node --test`, `oxlint`, `vite build`, and Android APK install.

## Review Focus

- `thumbnailBlobCache` / IndexedDB returning stale `null` or old image after `handleReEnrich` updates `thumbnail_url` on the same `item.id`.
- `MobileLibraryItem.jsx` auto-hydrate looping infinitely when offline or when a page has no extractable thumbnail/summary (must track attempted IDs once per session).
- `PlaceScreen.jsx` geocode queries containing emojis, hashtags, or `· Place` suffixes failing Nominatim or overwriting parent coordinates when nested.
- 20-item video lists (`"20 ways to unslop your ai designs"`) being skipped by `textTrimmed.length < 40` in `shareQueue.js`, truncated to 3–5 bullets by `summarizer.py`, or dropped by `generativeSummary.js` ignoring `overview_block.steps`.
- `ProductScreen.jsx` `Where to buy` falling back safely if a store favicon fails to load (no broken `<img>` alt artifacts).

---

### Task 1: Backend Product OpenGraph Cover, Exhaustive Steps/Skill Prompting, & Full Force Re-Enrich

**Files:**
- Modify: `apps/backend/backend/library/providers/product_jsonld.py:60-123`
- Modify: `apps/backend/backend/library/enrichment/summarizer.py:40-175`
- Modify: `apps/backend/backend/library/enrich.py:280-360`
- Modify: `apps/backend/backend/library/service.py:2292-2410,2750-2960`
- Test: `tests/test_library_enrich_entity.py`, `tests/test_library_service_enrich.py`

**Interfaces:**
- Produces in `product_jsonld.py`: `ProductJSONLDParser.fetch_product(url)` returns `"cover"`, `"name"`, `"description"`, `"price"`, `"brand"`, `"url"` using JSON-LD first, falling back to OpenGraph (`og:image`, `twitter:image`, `og:title`, `og:description`, `product:price:amount`).
- Produces in `summarizer.py`: `STRUCTURED_SYSTEM_PROMPT` requires ALL N enumerated steps/ways in `overview_block.steps` (never capped at 3–5) and captures mentioned skills/repos/prompts in `entities`; `summarize_item` passes `max_tokens=4096` when client supports it.
- Produces in `service.py`: `enrich(item_id, ..., force=True)` refreshes non-Instagram URL metadata/thumbnail/outbound links when `force=True` or missing, re-hydrates `resources` via `resolve_links_and_entities`, runs `ProviderRegistry.lookup`, and updates `thumbnail_path` from provider `cover` when missing.

- [ ] **Step 1: Write failing tests**
  - In `tests/test_library_enrich_entity.py`: add `test_product_jsonld_opengraph_fallback` mocking HTML with `<meta property="og:image" ...>`, `og:title`, `og:description`, `product:price:amount` (no JSON-LD) and asserting `fetch_product` returns populated `cover`, `name`, `price`.
  - In `tests/test_library_service_enrich.py`:
    - `test_summarizer_captures_all_20_steps_and_skill`: mock LLM returning 20 `overview_block.steps` + `{"name": "unslop-ui", "type": "skill"}`; assert all 20 steps and entity survive grounding without truncation to 3–5.
    - `test_service_enrich_force_refreshes_resources_and_provider_cover`: mock item with `url="https://shop.example/headphones"`, `category="product"`, missing thumbnail, stale `resources`, and `force=True`; assert `ProviderRegistry` product `cover` + updated `resources` are persisted.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `.venv/bin/pytest tests/test_library_enrich_entity.py tests/test_library_service_enrich.py -k "opengraph_fallback or all_20_steps or force_refreshes" -v`
  - Expected: FAIL.

- [ ] **Step 3: Implement backend changes**
  - Update `product_jsonld.py`: add `_extract_opengraph_product(html, url)` fallback when `extract_product_jsonld` returns `None`.
  - Update `summarizer.py` (`STRUCTURED_SYSTEM_PROMPT` + `v5-steps:` cache key + `max_tokens: 4096` if client signature accepts it) and `enrich.py` (`PROMPT` rules for exhaustive enumerated lists and `"skill"`/`"repo"`/`"tool"` extraction, adding `"skill"` to `RESOURCE_TYPES`).
  - Update `service.py`: when `force=True` and `row.get("url")` is non-Instagram, refresh metadata (`_fetch` / `x_oembed` / `reddit_post` / `youtube_oembed`) if text is thin or thumbnail is missing, call `_save_thumb` if `thumbnail_path` missing or provider `cover` is returned, and re-run `resolve_links_and_entities` + `harvest_and_store_links` cleanly without overwriting `title_edited` or `notes`.

- [ ] **Step 4: Run tests to verify pass**
  - Run: `.venv/bin/pytest tests/test_library_enrich_entity.py tests/test_library_service_enrich.py tests/test_library_entity_checklist.py tests/test_social.py -v`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - Stage ONLY `apps/backend/backend/library/providers/product_jsonld.py`, `apps/backend/backend/library/enrichment/summarizer.py`, `apps/backend/backend/library/enrich.py`, `apps/backend/backend/library/service.py`, `tests/test_library_enrich_entity.py`, `tests/test_library_service_enrich.py` and commit.

---

### Task 2: Client Lookup API, Thumbnail Cache Invalidation, & Smart Open / Full Re-Enrich

**Files:**
- Modify: `apps/web/src/api.js` (`libraryLookup`, `libraryLookupSearch`)
- Modify: `apps/web/src/mobile/storageDb.js` (`deleteThumbnailFromDb`)
- Modify: `apps/web/src/mobile/thumbnailLoader.jsx` (`invalidateThumbnailCache`, cache-busted host fetch)
- Modify: `apps/web/src/mobile/views/MobileLibraryItem.jsx:42-460`
- Create: `apps/web/tests/mobile-hydration-cache.test.mjs`

**Interfaces:**
- Produces in `api.js`: `api.libraryLookup(type, id)` and `api.libraryLookupSearch(type, q, limit = 5)`.
- Produces in `storageDb.js`: `deleteThumbnailFromDb(id): Promise<boolean>`.
- Produces in `thumbnailLoader.jsx`: `invalidateThumbnailCache(itemId): Promise<void>` and `fetchHostThumbnail(itemId, hostBase, { force?: boolean })`.
- Produces in `MobileLibraryItem.jsx`: session-guarded smart auto-hydration on incomplete card open + full all-platform `handleReEnrich` refreshing thumbnails, `resources`, `Found in this post`, and entity/provider metadata.

- [ ] **Step 1: Write failing tests in `apps/web/tests/mobile-hydration-cache.test.mjs`**
  - Verify `invalidateThumbnailCache(itemId)` evicts both `itemId` and `String(itemId)` from `thumbnailBlobCache`.
  - Verify `api.libraryLookup` and `api.libraryLookupSearch` build `/api/library/lookup/...` paths.
  - Verify `MobileLibraryItem.jsx` source contracts: calls `invalidateThumbnailCache` in `handleReEnrich`, runs `extractPlatformPost` across non-Instagram URLs too, updates `resources`, and guards auto-hydration on open with a session-level `Set` (`autoHydratedIds`) so incomplete items hydrate once without looping.

- [ ] **Step 2: Run test to verify failure**
  - Run: `cd apps/web && node --test tests/mobile-hydration-cache.test.mjs`
  - Expected: FAIL.

- [ ] **Step 3: Implement client lookup, cache invalidation, and hydration**
  - Add `libraryLookup` & `libraryLookupSearch` to `apps/web/src/api.js`.
  - Add `deleteThumbnailFromDb(id)` to `storageDb.js`.
  - Export `invalidateThumbnailCache(itemId)` in `thumbnailLoader.jsx` (evicting `thumbnailBlobCache`, revoking `blob:` URLs, marking `bustedThumbIds` so next `fetchHostThumbnail` appends `&_v=${Date.now()}`, and calling `deleteThumbnailFromDb(itemId)`), and include `item?.updated_at`, `item?.enriched_at` in `useItemThumbnail` deps.
  - Update `MobileLibraryItem.jsx`:
    - Add `autoHydratedIds` module-level `Set` to smart-hydrate incomplete items (`!full.summary || (full.url && !full.thumbnail_url) || full.status !== 'ready' || (['place','product'].includes(screen) && !full.entity?.cover)`) once on open without overwriting `notes` or `title_edited` titles.
    - Update `handleReEnrich` to call `invalidateThumbnailCache(item.id)`, re-extract via `extractPlatformPost(working.url)` for all platforms (merging fresh `thumbnail_url`, `caption`, `resources`, `video_url`), re-enrich on PC backend (`api.enrichLibraryItem(..., { force: true })`) or on-device fallback (`analyzeVideoReel` + `summarizeInstagramItem` + `api.libraryLookup`), and refresh `item` + `resources` + local caches.

- [ ] **Step 4: Run tests to verify pass**
  - Run: `cd apps/web && node --test tests/mobile-hydration-cache.test.mjs && npm run build`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - Stage ONLY `apps/web/src/api.js`, `apps/web/src/mobile/storageDb.js`, `apps/web/src/mobile/thumbnailLoader.jsx`, `apps/web/src/mobile/views/MobileLibraryItem.jsx`, `apps/web/tests/mobile-hydration-cache.test.mjs` and commit.

---

### Task 3: Exhaustive Video/Skill Capture & `Copy all` UI

**Files:**
- Modify: `apps/web/src/mobile/geminiPipeline.js:198-320`
- Modify: `apps/web/src/mobile/shareQueue.js:465-655,950-1010,1215-1265`
- Modify: `apps/web/src/mobile/components/library/generativeSummary.js:1-194`
- Modify: `apps/web/src/mobile/components/library/GenerativeSummaryCard.jsx:24-360`
- Test: `apps/web/tests/mobile-generative-summary.test.mjs`, `apps/web/tests/mobile-social-extractor.test.mjs`

**Interfaces:**
- Produces in `geminiPipeline.js`: `analyzeVideoReel` & `analyzeCarousel` return `items: Array<{label, detail, badge}>` and `skills_or_prompts: Array<{name, type, url, instructions}>` alongside `transcript`, `summary`, `tags`, `resources`.
- Produces in `generativeSummary.js`: `parseStructuredSummary(item)` maps `overview_block.steps`, `overview_block.tips`, and `extra_data.skills` into `items` + `skills`; `formatInstructionsForClipboard(item, structured)` formats all N instructions and skills into clean clipboard text.
- Produces in `GenerativeSummaryCard.jsx`: Card 2 header includes a `"Copy all"` `<motion.button>` copying `formatInstructionsForClipboard(item, structured)`, plus 3 greyed `libi-shimmer` instruction-card skeletons while `isEnriching` is true.

- [ ] **Step 1: Write failing tests**
  - In `apps/web/tests/mobile-generative-summary.test.mjs`:
    - `parseStructuredSummary extracts all 20 overview_block.steps into normalized items`: pass an item with 20 `overview_block.steps` and assert `structured.items.length === 20`, `structured.items[0].label`, `structured.items[19].detail`.
    - `formatInstructionsForClipboard includes all 20 items and skill instructions`: assert output contains `"01"`..`"20"` (or `1.`..`20.`) and any extracted `skills` block.
  - In `apps/web/tests/mobile-social-extractor.test.mjs`:
    - Assert `shareQueue.js` runs `analyzeVideoReel` even when caption is >= 40 chars if `transcript` is empty, and `GenerativeSummaryCard.jsx` renders `"Copy all"` button and `isEnriching` instruction skeletons.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `cd apps/web && node --test tests/mobile-generative-summary.test.mjs tests/mobile-social-extractor.test.mjs`
  - Expected: FAIL.

- [ ] **Step 3: Implement exhaustive extraction, parsing, and `Copy all` UI**
  - Update `geminiPipeline.js`:
    - Upgrade `analyzeVideoReel` & `analyzeCarousel` prompts and JSON schemas to extract all on-screen + spoken enumerated `items` (explicitly banning 3–5 item caps) and `skills_or_prompts`, with `maxOutputTokens: 4096` in `generationConfig`.
  - Update `shareQueue.js`:
    - Remove `textTrimmed.length < 40` gate before `analyzeVideoReel` (run whenever `video_url` exists and `!item.transcript`); merge `videoAnalysis.items` and `videoAnalysis.skills_or_prompts` into `item` before/alongside `summarizeInstagramItem`.
    - Update `summarizeInstagramItem` prompt (`max_tokens` / instructions) to capture ALL N enumerated items and skills/prompts into `items` and `resources`/`extra_data.skills`, keeping `notes` strictly untouched.
  - Update `generativeSummary.js`:
    - Parse `overviewBlock.steps`, `overviewBlock.tips`, and `extra.skills` into `items` / `skills`, and export `formatInstructionsForClipboard(item, structured)` (plus include `skills` in `formatItemForClipboard`).
  - Update `GenerativeSummaryCard.jsx`:
    - Convert buttons to `<motion.button>` (no raw `<button>` errors), render `"Copy all"` button in Card 2 header calling `formatInstructionsForClipboard`, render any extracted `skills` instructions cleanly, and render 3 greyed `libi-shimmer` instruction skeletons while `isEnriching` is true.

- [ ] **Step 4: Run tests to verify pass**
  - Run: `cd apps/web && node --test tests/mobile-generative-summary.test.mjs tests/mobile-social-extractor.test.mjs && npx oxlint src/mobile/components/library/GenerativeSummaryCard.jsx`
  - Expected: PASS, 0 oxlint errors.

- [ ] **Step 5: Commit**
  - Stage ONLY `apps/web/src/mobile/geminiPipeline.js`, `apps/web/src/mobile/shareQueue.js`, `apps/web/src/mobile/components/library/generativeSummary.js`, `apps/web/src/mobile/components/library/GenerativeSummaryCard.jsx`, `apps/web/tests/mobile-generative-summary.test.mjs`, `apps/web/tests/mobile-social-extractor.test.mjs` and commit.

---

### Task 4: Separate Location Photo+Info Card, Reliable Pin Discovery, Product Icons, & Full Greyed Skeletons

**Files:**
- Modify: `apps/web/src/mobile/components/library/map/geoEngine.js` (`buildPlaceGeocodeCandidates`)
- Modify: `apps/web/src/mobile/components/library/PlaceScreen.jsx` & `apps/web/src/mobile/components/library/place.css`
- Modify: `apps/web/src/mobile/components/library/ProductScreen.jsx` & `apps/web/src/mobile/components/library/product.css`
- Modify: `apps/web/src/mobile/components/library/VideoDetailScreen.jsx`
- Modify: `apps/web/src/mobile/components/library/PostArticleScreen.jsx`
- Modify: `apps/web/src/mobile/components/library/BookScreen.jsx`
- Modify: `apps/web/src/mobile/components/library/GameScreen.jsx`
- Test: `apps/web/tests/mobile-place-screen.test.mjs`, `apps/web/tests/mobile-product-navigation.test.mjs`

**Interfaces:**
- Produces in `geoEngine.js`: `buildPlaceGeocodeCandidates(item, attributes): string[]` returning cleaned ordered queries (address/location, cleaned title+subtitle, cleaned title alone).
- Produces in `PlaceScreen.jsx`: resolves coords/photos/venue details via `api.libraryLookup`/`libraryLookupSearch` -> Nominatim -> Wikimedia Commons/Wikipedia REST; renders dedicated `.pl-place-card` (location photo + category/rating/address/hours/synopsis) below Title/Directions, plus greyed `libi-shimmer` skeletons while `isEnriching` is true.
- Produces in `ProductScreen.jsx`: `Where to buy` uses `RealLinkIcon` inside `.pr-shop-tile`; resolves missing product photo via `api.libraryLookup('product', url)` / `extractWebPost`; renders greyed `libi-shimmer` skeletons while `isEnriching` is true.
- Produces in `VideoDetailScreen.jsx` & `PostArticleScreen.jsx`: renders greyed `libi-shimmer` skeletons for hero, `Found in this post`, and `Referenced resources` while `isEnriching` is true, and uses `RealLinkIcon` / entity `poster`/`cover` fallbacks.

- [ ] **Step 1: Write failing tests**
  - In `apps/web/tests/mobile-place-screen.test.mjs`:
    - `buildPlaceGeocodeCandidates` strips emojis, `@handles`, hashtags, and `· Instagram` and returns ordered fallback queries `[address, "title city", "title"]`.
    - Source contract: `PlaceScreen.jsx` renders `.pl-place-card`, calls `api.libraryLookup`/`libraryLookupSearch`, queries Wikimedia/Wikipedia fallback, and renders greyed `libi-shimmer` skeletons when `isEnriching` is true.
  - In `apps/web/tests/mobile-product-navigation.test.mjs`:
    - Source contracts: `ProductScreen.jsx` imports and renders `RealLinkIcon` in `Where to buy` and `libi-shimmer` skeletons on `isEnriching`; `VideoDetailScreen.jsx` & `PostArticleScreen.jsx` render `libi-shimmer` skeletons for `Found in this post` / `Referenced resources` while `isEnriching` is true.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `cd apps/web && node --test tests/mobile-place-screen.test.mjs tests/mobile-product-navigation.test.mjs`
  - Expected: FAIL.

- [ ] **Step 3: Implement Place card, Product icons/cover, and full-card greyed skeletons**
  - Update `geoEngine.js`: export `buildPlaceGeocodeCandidates(item, attributes)`.
  - Update `PlaceScreen.jsx` & `place.css`:
    - Resolve coords + Wikimedia photo + Overpass venue info via `api.libraryLookup('place', ...)` / `api.libraryLookupSearch('place', ..., 1)` -> multi-candidate Nominatim -> Wikimedia Commons/Wikipedia REST fallback.
    - Render separate `.pl-place-card` below Title/Directions showing location photo(s) (with `PinIcon` fallback), category/rating chip, address, hours/cuisine/best-for, and synopsis (separate from `Your notes`), plus greyed `libi-shimmer` skeletons across `.pl-hero`, `.pl-place-card`, and info rows while `isEnriching` is true.
    - Keep all new JSX buttons/textareas as `<motion.button>` / `<motion.textarea>`.
  - Update `ProductScreen.jsx` & `product.css`:
    - Render `<RealLinkIcon url={shop.url} explicitType="product" size={22} />` inside `.pr-shop-tile` in `Where to buy`, resolve missing product cover via `api.libraryLookup('product', targetUrl)` / `extractWebPost`, and render greyed `libi-shimmer` skeletons in `.pr-hero`, `Where to buy`, and `Details` while `isEnriching` is true.
  - Update `VideoDetailScreen.jsx`, `PostArticleScreen.jsx`, `BookScreen.jsx`, `GameScreen.jsx`:
    - Render greyed `libi-shimmer` skeletons for hero, `Found in this post` cards, and `Links` (`Referenced resources`) rows while `isEnriching` is true, and show `RealLinkIcon` / entity `cover` fallbacks on `Found in this post` items missing `poster`.

- [ ] **Step 4: Run tests & oxlint & build**
  - Run: `cd apps/web && node --test tests/mobile-place-screen.test.mjs tests/mobile-product-navigation.test.mjs && npx oxlint src/mobile/components/library/PlaceScreen.jsx src/mobile/components/library/ProductScreen.jsx && npm run build`
  - Expected: PASS, 0 oxlint errors on `PlaceScreen.jsx` & `ProductScreen.jsx` (and no new raw-control errors on touched lines).

- [ ] **Step 5: Commit**
  - Stage ONLY the modified Task 4 files and commit.

---

### Task 5: Docs Update, Full Verification Gate, & Android ADB Build/Install

**Files:**
- Modify: `docs/agent-context/sections/library.md`

- [ ] **Step 1: Update `docs/agent-context/sections/library.md`**
  - Document `PlaceScreen` separate location photo/info card, `thumbnailLoader.jsx` `invalidateThumbnailCache`, smart auto-hydrate on open + all-platform force re-enrich, `ProductJSONLDParser` OpenGraph fallback, `RealLinkIcon` in `ProductScreen`, and exhaustive instruction/skill capture + `Copy all` in `GenerativeSummaryCard`.

- [ ] **Step 2: Run full targeted verification suites**
  - `.venv/bin/pytest tests/test_social.py tests/test_library_service_enrich.py tests/test_library_enrich_entity.py tests/test_library_entity_checklist.py tests/test_library.py -v`
  - `cd apps/web && npm run build && node --test tests/mobile-social-extractor.test.mjs tests/mobile-instagram-summary.test.mjs tests/mobile-place-screen.test.mjs tests/mobile-product-navigation.test.mjs tests/mobile-hydration-cache.test.mjs tests/mobile-generative-summary.test.mjs tests/mobile-book-screen.test.mjs tests/mobile-movie-screen.test.mjs tests/mobile-library-presentation.mjs`

- [ ] **Step 3: Commit docs, sync Capacitor, build `app-debug.apk` with JDK 21, and install + launch on connected phone (`adb`)**
  - `git add docs/agent-context/sections/library.md && git commit -m "docs: update library agent-context for full hydration, place card, skeletons, and instruction capture"`
  - `cd apps/web && npx cap sync android && cd android && JAVA_HOME=/usr/lib/jvm/java-21-openjdk ./gradlew assembleDebug && adb -s 10BD6N042K000F3 install -r app/build/outputs/apk/debug/app-debug.apk && adb -s 10BD6N042K000F3 shell monkey -p app.amethyst.companion -c android.intent.category.LAUNCHER 1`

