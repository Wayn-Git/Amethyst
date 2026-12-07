# Mobile Library Full Hydration, Skeleton Loading, Place Info Card, Product Icons, & Exhaustive Instruction Capture — Design Spec

**Date:** 2026-12-05
**Status:** Proposed for review
**Scope:** Mobile Library UI & Hydration (`apps/web/src/mobile/`, `apps/web/src/api.js`) and Backend Enrichment/Providers (`apps/backend/backend/library/`)

---

## 1. Problem Statement & Goals

Real-device testing on Android (`10BD6N042K000F3`) surfaced four remaining usability and extraction gaps:

1. **Location screen lacks place photos/info and shows `"Location pin unavailable"`:**
   - `PlaceScreen.jsx` currently shows only `AmethystMap` (or `"Location pin unavailable"` when Nominatim fails from Android WebView or receives noisy queries) and omits a dedicated place card with imagery and venue details—even though `PlaceProvider` (`backend/library/providers/place.py`) already aggregates OpenStreetMap/Overpass venue data and Wikimedia Commons photos.
2. **Enriching shows only a spinning icon and leaves thumbnails/`Found in this post`/`Links` stale:**
   - During `isEnriching`, only the summary card shows 3 shimmer lines while the hero, `Found in this post`, `Links`, `Where to buy`, and `Place` card remain static.
   - `thumbnailBlobCache` (`thumbnailLoader.jsx`) never invalidates on re-enrich or update; `MobileLibraryItem.jsx:handleReEnrich` skips non-Instagram extractors; opening an incomplete card does not auto-hydrate missing thumbnails/metadata; and `Found in this post` + `Links` (`resources`) are not re-enriched when tapping Re-enrich.
3. **Missing thumbnails and icons on Products, Places, and Links:**
   - `ProductScreen.jsx` `Where to buy` (`pr-shop-tile`) renders a single capital letter instead of the store's favicon/brand icon (`RealLinkIcon`), and product heroes fall back to `<BoxIcon />` when `ProductJSONLDParser` (`product_jsonld.py`) finds no JSON-LD `@type: Product` (ignoring `og:image`/`twitter:image`/price meta tags).
4. **Exhaustive video/list/skill extraction & `Copy all` (`"20 ways to unslop your ai designs"`):**
   - `shareQueue.js` skips `analyzeVideoReel` whenever `caption >= 40` chars, and `geminiPipeline.js` (`analyzeVideoReel`) asks only for a 2–3 sentence summary and audio transcript—missing on-screen numbered lists, skills (`SKILL.md`), prompts, and instructions.
   - `backend/library/enrichment/summarizer.py` instructs `takeaways` to output `3-5` bullets rather than all N enumerated ways/steps, `generativeSummary.js` ignores `overview_block.steps` and `overview_block.tips`, and `GenerativeSummaryCard.jsx` lacks a `"Copy all"` action on the extracted instructions list.

---

## 2. Architecture & Design

### 2.1 Smart Auto-Hydration on Open, Cache Invalidation, & Full Re-Enrich

- **Thumbnail Cache Invalidation (`apps/web/src/mobile/thumbnailLoader.jsx`):**
  - Export `invalidateThumbnailCache(itemId)` to evict `itemId` / `String(itemId)` from `thumbnailBlobCache` (revoking `blob:` URLs) and delete its IndexedDB thumbnail record (`deleteThumbnailFromDb(itemId)` in `storageDb.js`).
  - Include `item?.updated_at` / `item?.enriched_at` in `useItemThumbnail` dependencies and pass `?v=...` cache-busting query on host thumbnail fetches after invalidation so refreshed thumbnails always reload visually.
- **Smart Auto-Hydrate on Card Open (`apps/web/src/mobile/views/MobileLibraryItem.jsx`):**
  - After `loadRemoteItem` resolves (or immediately for local-only items), check if the item is incomplete:
    - `status !== 'ready'`, OR missing `summary`, OR URL-backed item missing `thumbnail_url` (for non-Instagram or stale saves), OR `place`/`product` missing `entity.cover` / `latitude` / `attributes`.
  - If incomplete (and not already `isEnriching`), trigger non-blocking background hydration:
    - Refresh missing `thumbnail_url` / provider metadata (`api.libraryLookup` or `extractPlatformPost` + `Product`/`Place` lookup) and fill missing enrichment fields without overwriting user-edited `title` or `notes`.
- **Full Force Re-Enrich (`MobileLibraryItem.jsx:handleReEnrich` & `backend/library/service.py:enrich(force=True)`):**
  - **Mobile `handleReEnrich`:**
    1. Call `invalidateThumbnailCache(item.id)` immediately so the hero refreshes when enrichment finishes.
    2. Re-run `extractPlatformPost(working.url)` for **all** URL platforms (Instagram, X, Reddit, YouTube, TikTok, Threads, Pinterest, Web)—not only Instagram—refreshing `thumbnail_url`, `caption`, `video_url`, `slideUrls`, and `resources` (`externalLinks`).
    3. When PC backend is reachable (`api.enrichLibraryItem(remoteId, { force: true })`), merge updated `title`, `summary`, `resources`, `entity`, `overview_block`, `thumbnail_url`, `latitude`, `longitude`, `location`, and `extra_data`, then reload thumbnail.
    4. When using on-device fallback (`summarizeInstagramItem`), also re-run `analyzeVideoReel` (when `video_url` exists) + resolve `resources` favicons/links + lookup Place/Product imagery so `Found in this post` and `Links` refresh alongside the summary.
  - **Backend `service.py:enrich(item_id, force=True)`:**
    - When `force=True`, re-run `extract_urls` + `resolve_links_and_entities` + `ProviderRegistry.lookup` (for `place`, `product`, `movie`, `book`, `game`) and refresh `thumbnail_url` / `_save_thumb` if missing or upgraded by provider `cover`, plus hydrate every item in `Found in this post` / `overview_block.items` (`_hydrate_roundup_checklist` or `resolve_links_and_entities`).

### 2.2 Greyed Skeleton Loading Across All Card Sections (`isEnriching`)

- Replace the minimal spinning-icon-only feel with cohesive greyed shimmer skeletons (`libi-shimmer` / `Skeleton`) across every detail screen while `isEnriching` is true:
  - **Hero media / map:** Shimmer overlay matching the hero container's exact aspect ratio (`16:9`, `4:5`, `1:1`, or `250px` place map/photo card) while retaining existing image if already loaded or greyed skeleton when missing.
  - **`GenerativeSummaryCard.jsx`:** Show header pill `"Enriching…"` + greyed narrative shimmer lines **and** 3 greyed instruction-card skeletons (`libi-shimmer`) for Card 2.
  - **`VideoDetailScreen.jsx` & `PostArticleScreen.jsx`:** Show greyed `Found in this post` card skeletons (2 rounded `78px` skeleton cards) and `Referenced resources` row skeletons (`Links` tab) while `isEnriching` is true instead of frozen stale cards.
  - **`PlaceScreen.jsx` & `ProductScreen.jsx`:** Show greyed skeleton placeholders inside the Place Photo & Info card, `Where to buy` store list, and `Details` card while `isEnriching` is true.
  - **Stageshow craft:** Maintain calm Apple Liquid-Glass hierarchy at `390px` width with zero layout shift between skeleton and hydrated cards.

### 2.3 Separate Location Photo & Info Card + Reliable Geocoding (`PlaceScreen.jsx`, `api.js`, `place.py`)

- **Client API Lookup Helpers (`apps/web/src/api.js`):**
  - Add `api.libraryLookup(type, id)` (`GET /api/library/lookup/{type}?id=...`) and `api.libraryLookupSearch(type, q, limit)` (`GET /api/library/lookup/search?type=...&q=...&limit=...`).
- **Reliable Pin & Metadata Resolution (`PlaceScreen.jsx`, `geoEngine.js`):**
  - Build a multi-step query fallback in `buildPlaceGeocodeCandidates(item, attributes)` (stripping emojis, `@handles`, hashtags, and `· Place`/`· Instagram` suffixes):
    1. `attributes.location || attributes.address || item.location`
    2. Cleaned `placeTitle` + cleaned city/region from `entity.subtitle`
    3. Cleaned `placeTitle` alone
  - When coordinates or photos are missing, try backend `api.libraryLookup('place', item.url || query)` / `api.libraryLookupSearch('place', query, 1)` first (which runs `PlaceProvider`: OSM Nominatim + Overpass hours/cuisine/website + Wikimedia Commons photos cleanly from Python without WebView CORS/User-Agent limits), with direct client-side Nominatim + Wikimedia Commons / Wikipedia REST summary fallback when offline.
- **Separate Place Photo & Info Card (`PlaceScreen.jsx`, `place.css`):**
  - Render a dedicated **Location Card** (`.pl-place-card`) below the map hero + Title + `Directions` CTA displaying:
    - **Place Imagery:** Photo carousel / hero thumbnail from `entity.photos`, `entity.cover`, `item.thumbnail_url`, or Wikimedia Commons/Wikipedia REST image (with crisp `PinIcon` fallback tile if unavailable).
    - **Specific Place Details:** Venue category/type chip, rating badge (if present), concise address, hours/cuisine/best-for summary, and place synopsis (`entity.synopsis` or Wikipedia extract), kept cleanly separate from `Your notes`.
  - Keep `AmethystMap` above expandable fullscreen with discovered location pins.

### 2.4 Product & Link Icons and Thumbnails (`ProductScreen.jsx`, `product_jsonld.py`, `product.py`)

- **Real Store & Link Icons (`ProductScreen.jsx`):**
  - Replace the single-letter `<span className="pr-shop-tile">{shop.label.charAt(0)}</span>` in `Where to buy` with `RealLinkIcon` (using `linkIcons.jsx` high-res domain favicons and real brand glyphs inside a clean `40×40` rounded tile).
  - In `VideoDetailScreen.jsx` / `PostArticleScreen.jsx` `Found in this post`, resolve fallback thumbnails via `entity.poster || entity.cover || entity.image` or domain favicon (`RealLinkIcon`) when no poster exists, and show loading skeletons during `isEnriching`.
- **Product Cover & OpenGraph Extraction (`product_jsonld.py`, `product.py`, `ProductScreen.jsx`):**
  - Extend `ProductJSONLDParser.fetch_product` (`apps/backend/backend/library/providers/product_jsonld.py`) to fall back to HTML OpenGraph/meta tags (`og:image`, `twitter:image`, `og:title`, `og:description`, `product:price:amount` + `product:price:currency`, `og:site_name`) whenever JSON-LD `@type: Product` is absent.
  - Propagate `cover` to `item.thumbnail_url` during backend `enrich()` / `ProductProvider` lookup, and on mobile `ProductScreen.jsx` / `handleReEnrich`, resolve missing product cover via `api.libraryLookup('product', productUrl)` or `extractWebPost(productUrl)` so the product hero displays the real product photo.

### 2.5 Exhaustive Instruction/Way/Skill Capture & `Copy all` (`geminiPipeline.js`, `shareQueue.js`, `summarizer.py`, `generativeSummary.js`, `GenerativeSummaryCard.jsx`)

- **Mobile Video & Carousel Extraction (`geminiPipeline.js`, `shareQueue.js`):**
  - Remove the `textTrimmed.length < 40` gate in `shareQueue.js` (`inbox` and `instagram` routes): whenever `video_url` is present and `transcript` is empty (or during Re-enrich), run `analyzeVideoReel` so long captions do not skip video visual/audio analysis.
  - Expand `analyzeVideoReel` and `analyzeCarousel` schemas (`geminiPipeline.js`) to extract:
    - `"transcript"`: complete spoken transcript **and** verbatim on-screen slide/overlay text,
    - `"items"`: `[{"label": "...", "detail": "...", "badge": "..."}]` — **all** enumerated tips, ways, rules, or steps shown or spoken (e.g., all 20 items for `"20 ways to unslop your AI designs"`, explicitly instructing never to cap at 3–5),
    - `"skills_or_prompts"`: `[{"name": "...", "type": "skill|prompt|repo|tool", "url": "...", "instructions": "..."}]` for any named skills (`SKILL.md`), prompts, rules, commands, or repos mentioned/shown.
  - Persist `skills_or_prompts` into `resources` / `extra_data.skills` and merge extracted `items` into `item.items` / `extra_data.items` in `shareQueue.js`.
- **Backend Exhaustive List & Skill Prompting (`summarizer.py`, `enrich.py`, `service.py`):**
  - Update `STRUCTURED_SYSTEM_PROMPT` (`summarizer.py`) and `PROMPT` (`enrich.py`) so:
    - When content enumerates N ways, rules, tips, or steps (e.g., 10, 15, 20+), **all N items** are extracted sequentially into `overview_block.steps` (`[{"step": 1, "title": "...", "instruction": "..."}]`) or `takeaways`—explicitly forbidding `3-5` truncation on enumerated lists.
    - Any mentioned AI skills, prompts, commands, or GitHub repos (`SKILL.md`, `.agents/skills/...`, prompt templates) are captured in `entities` / `resources` (`type: "skill"` / `"tool"` / `"repo"`) and `overview_block.steps`.
    - Pass higher `max_tokens` (`4096`) when `summarize_item` calls LLM clients that support it so 20-item lists never truncate mid-JSON.
- **Unified Parsing & `Copy all` UI (`generativeSummary.js`, `GenerativeSummaryCard.jsx`):**
  - Update `generativeSummary.js:parseStructuredSummary` to read `overviewBlock.steps` (`step`, `title`/`label`, `instruction`/`detail`), `overviewBlock.tips`, `overviewBlock.places`, and `extra.skills` into normalized `items` (preserving order `01`..`N`) whenever `directItems` is empty.
  - Update `formatItemForClipboard` (`generativeSummary.js`) and add a **"Copy all"** pill button (`copyInstructionsText` / `formatInstructionsForClipboard`) directly in `GenerativeSummaryCard.jsx` Card 2's header (`Laws & Principles` / `Steps & Actions` / `Instructions & Tips`), copying every numbered instruction + skill instructions cleanly with one tap (`Copied ✓`).

---

## 3. Error Handling & Edge Cases

- **Rate-limited or offline Geocoding / Wikimedia:** If backend lookup and client Nominatim/Wikimedia all fail, keep `coords: null`, show `"Location pin unavailable"` on the map hero with `"Search in Maps"`, and still render the Location Info Card with whatever address/venue details exist.
- **20+ item JSON truncation:** If a provider truncates JSON on long videos, `summarizeInstagramItem` and `LibrarySummarizer` preserve all complete numbered lines extracted from `transcript`/`summary` via `parseStructuredSummary`'s numbered-line parser rather than losing the whole list.
- **Incomplete card auto-hydrate loop guard:** Track hydrated item IDs in a per-session `Set` / `ref` in `MobileLibraryItem.jsx` so opening a partial item auto-hydrates at most once per item and never loops endlessly when offline or lacking an API key.

---

## 4. Verification & Testing Plan

1. **Backend (`pytest`):**
   - `ProductJSONLDParser.fetch_product` OpenGraph fallback (no JSON-LD -> extracts `og:image`, `og:title`, `og:description`, `product:price:amount`).
   - `LibrarySummarizer` captures 20 enumerated steps into `overview_block.steps` without truncating to 3–5, and captures mentioned skills/repos.
   - `LibraryService.enrich(..., force=True)` refreshes missing thumbnails, `resources`, and `ProviderRegistry` place/product metadata.
2. **Mobile (`node --test` + `oxlint` + `vite build`):**
   - `thumbnailLoader.jsx`: `invalidateThumbnailCache(id)` clears `thumbnailBlobCache`.
   - `generativeSummary.js` & `GenerativeSummaryCard.jsx`: parses `overview_block.steps` (20 items) into `items`, `formatInstructionsForClipboard` formats all 20 items + skills, and Card 2 header exposes `Copy all`.
   - `geminiPipeline.js` & `shareQueue.js`: `analyzeVideoReel` runs even when `caption >= 40` chars if `transcript` is empty; merges extracted `items` and `skills_or_prompts`.
   - `PlaceScreen.jsx` & `geoEngine.js`: multi-step cleaned geocode candidates + `api.libraryLookup` fallback + dedicated Location Photo & Info card (`pl-place-card`); greyed skeletons on `isEnriching`.
   - `ProductScreen.jsx`, `VideoDetailScreen.jsx`, `PostArticleScreen.jsx`: `RealLinkIcon` store icons in `Where to buy`, greyed skeletons on `isEnriching`, and full re-enrich across all platforms.
3. **Android Deploy Verification:**
   - `npm run build && npx cap sync android`, JDK 21 `./gradlew assembleDebug`, and `adb install -r` verification on connected device.

