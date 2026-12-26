# Mobile Library Extraction, Location Map, Titles, and Product Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix X/Twitter & Reddit link extraction (including schemeless/custom-TLD URLs like `http.cats`), generate informative topic-first titles, separate `notes` from `summary`/`caption`, add fullscreen discovered-location map viewing & `Saved from` on `PlaceScreen`, and fix product deduplication, entity scroll-to-top, and `Saved from` parent navigation.

**Architecture:** Fix extraction and title synthesis identically on both the Python backend (`backend/web/reader.py`, `backend/library/`) and the mobile JS extractors/queue (`apps/web/src/mobile/`) so offline mobile captures and PC-synced items behave consistently. Cleanly isolate user-authored `notes` from extracted `caption`/`summary`, extract a small shared JS product/entity deduplication helper (`entityDedup.js`), and unify nested entity drilldown scroll reset and `onBackToParent`/`openUrl` routing in `MobileLibraryItem.jsx` and its child screens.

**Tech Stack:** Python 3.11+ (`httpx`, `pytest`), React 19, Framer Motion, MapLibre GL / Leaflet, Capacitor `@capacitor/browser`, Node built-in test runner (`node --test`), Vite (`oxlint`, `vite build`).

**Spec:** [2026-12-05-mobile-library-extraction-ux-design.md](file:///home/wayne/Documents/GitHub/amethyst/docs/superpowers/specs/2026-12-05-mobile-library-extraction-ux-design.md)

## Global Constraints

- **NO MOCK DATA:** All UI components render real item/provider/backend data only; test fixtures belong strictly inside test files.
- **notes invariant:** `item.notes` stores user-written notes only; never write `caption`, `text`, or AI `summary` into `item.notes`.
- **Safe external navigation:** Never use unguarded `<a href={item.url} target="_blank">` in mobile detail screens where Capacitor WebView could navigate to `/`; route external links through `onOpenLink` / `openUrl` (`@capacitor/browser` on mobile) and parent post returns through `onBackToParent`.
- **User title preservation:** Never overwrite a manually edited title (`extra_data.title_edited === true`).
- **Stageshow visual craft:** Keep mobile layouts restrained at `390px` width, avoid clipped controls or duplicate cards, and use clean glass controls.
- **Targeted testing:** Run targeted `pytest` suites and `node --test` suites for modified modules plus `vite build` / `oxlint` when changing `apps/web`.

## Review Focus

- Schemeless domain harvesting matching false positives like `photo.jpg`, `main.py`, `config.json`, `v2.1.0`, or `e.g.` instead of real domains like `http.cats` / `https.cats`.
- X/Twitter syndication/fxtwitter payloads having both media `t.co` links (photos/video) and external `entities.urls` — media `t.co` links must not leak as bogus external cards while real outbound URLs are preserved.
- Re-enrichment overwriting a user's manually customized item title (`extra_data.title_edited = true`).
- A single-product post mentioning `Sony WH-1000XM4` with multiple store links (Amazon, Best Buy, Sony) collapsing into one `ProductScreen` entry with 3 deduplicated `Where to buy` store rows rather than 3 duplicate product cards.
- `Saved from` behavior on standalone vs nested detail screens: nested entity drilldown (`item.savedFrom` present) returns to the parent post via `onBackToParent()`, whereas standalone items (`item.savedFrom` absent) open `item.url` via `onOpenLink`/`openUrl` without leaving the Library tab or jumping to Home.

---

### Task 1: Backend X/Twitter & Reddit Link Expansion + Schemeless Domain Harvesting

**Files:**
- Modify: `backend/web/reader.py:374-670` (`x_oembed`, `reddit_post`)
- Modify: `backend/library/enrich.py:440-445,561-623` (`URL_PATTERN`, `normalize_url`, `extract_urls`)
- Modify: `backend/library/service.py:730-850,950-970` (capture `external_links` into `resources`)
- Test: `tests/test_social.py`

**Interfaces:**
- Produces in `backend/web/reader.py`: `x_oembed(url: str, *, timeout: float = 10.0) -> dict[str, Any] | None` returning `"external_links": list[dict[str, str]]` (`{"url", "title", "display_url"}`) and expanded `"text": str`.
- Produces in `backend/web/reader.py`: `reddit_post(url: str, *, timeout: float = 10.0) -> dict[str, Any] | None` returning `"external_links": list[dict[str, str]]` even when `selftext` is non-empty.
- Produces in `backend/library/enrich.py`: `extract_urls(text: str) -> list[str]` matching schemeless custom-TLD domains (`http.cats`, `https.cats/404`) while rejecting file extensions and version numbers.

- [ ] **Step 1: Write the failing tests in `tests/test_social.py`**

Add tests covering:
- `test_x_oembed_expands_entities_urls_and_quote`: mock Syndication/fxtwitter JSON containing `text: "Check cats https://t.co/abc"` + `entities.urls: [{"url": "https://t.co/abc", "expanded_url": "https://http.cats", "display_url": "http.cats"}]` + `quoted_tweet`; assert `"https://http.cats"` is in `res["text"]` and `res["external_links"]` and `t.co` is replaced.
- `test_reddit_post_keeps_dest_url_with_selftext`: mock Reddit JSON with both `selftext: "See [docs](https://http.cats/200)"` and `url_overridden_by_dest: "https://sony.com/wh1000xm4"`; assert both URLs appear in `res["external_links"]`.
- `test_extract_urls_captures_schemeless_custom_tld_and_ignores_files`: assert `extract_urls("Try http.cats or https.cats/404 not photo.jpg or main.py or v2.1.0")` returns `["https://http.cats", "https://https.cats/404"]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_social.py -k "expands_entities or dest_url_with_selftext or schemeless_custom_tld" -v`
Expected: FAIL (missing `external_links` / `http.cats` not matched).

- [ ] **Step 3: Implement X/Reddit link expansion and schemeless URL harvesting**

- In `backend/web/reader.py`:
  - Add helper `_expand_x_entities(text: str, entities: dict | None, card: dict | None, quoted: dict | None) -> tuple[str, list[dict[str, str]]]` that replaces `t.co` URLs in `text` with `expanded_url`, appends quoted tweet text/links if present, and returns deduplicated `external_links` excluding `x.com`/`twitter.com` status/media links.
  - Wire `_expand_x_entities` into Syndication, fxtwitter, and vxtwitter branches of `x_oembed`.
  - In `reddit_post` JSON branch, always extract `post.get("url_overridden_by_dest")` (when non-Reddit) plus Markdown `[label](url)` links from `selftext` into `external_links` and include referenced link in `text` when not already in `selftext`.
- In `backend/library/enrich.py`:
  - Define `_NON_DOMAIN_EXTENSIONS` (`jpg`, `jpeg`, `png`, `webp`, `gif`, `svg`, `mp4`, `mov`, `webm`, `mp3`, `m4a`, `json`, `js`, `ts`, `jsx`, `tsx`, `py`, `rb`, `go`, `rs`, `css`, `scss`, `html`, `xml`, `yaml`, `yml`, `toml`, `md`, `txt`, `csv`, `pdf`, `zip`, `tar`, `gz`, `exe`, `apk`, `dmg`, `log`, `env`, `lock`).
  - Update `URL_PATTERN` so schemeless matches allow `[a-z]{2,12}` TLDs, and filter out matches in `normalize_url` / `extract_urls` whose TLD is in `_NON_DOMAIN_EXTENSIONS` (when schemeless) or whose host has purely numeric segments.
- In `backend/library/service.py`:
  - Persist `meta.get("external_links")` (from `x_oembed` and `reddit_post`) into `all_resources` / `threads_slides` / `resources` during initial capture so outbound links are immediately available before async enrichment completes.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_social.py tests/test_enrichment.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/web/reader.py backend/library/enrich.py backend/library/service.py tests/test_social.py
git commit -m "feat(library): expand X/Reddit links and harvest custom-TLD domains"
```

---

### Task 2: Backend Informative Title Generation & `title_edited` Preservation

**Files:**
- Modify: `backend/library/enrichment/summarizer.py:40-76,248-275,340-360`
- Modify: `backend/library/service.py:2522-2570` (`update_fields["title"]` + `is_generic_title`), `PATCH /api/library/{id}` handler (flag `title_edited`)
- Test: `tests/test_library_service_enrich.py`

**Interfaces:**
- Produces in `backend/library/enrichment/summarizer.py`: `LibrarySummarizer.summarize_item(...)` returns `"suggested_title": str | None`.
- Produces in `backend/library/service.py`: `is_generic_social_or_url_title(title: str, url: str = "") -> bool` and preserves `extra_data["title_edited"] = True` when user updates `title` via PATCH.

- [ ] **Step 1: Write the failing tests in `tests/test_library_service_enrich.py`**

Add tests covering:
- `test_summarizer_emits_suggested_title`: mock LLM JSON with `"title": "HTTP Cats — Visual HTTP Status Codes"`, assert `res["suggested_title"] == "HTTP Cats — Visual HTTP Status Codes"`.
- `test_enrich_replaces_at_handle_title_with_suggested_title`: item with `title="@dev: check https://t.co/xyz…"`, assert enrichment updates `title` to informative headline.
- `test_enrich_preserves_user_edited_title`: item with `extra_data={"title_edited": True}` and `title="My Custom Name"`, assert enrichment leaves `title == "My Custom Name"`.

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_library_service_enrich.py -k "suggested_title or at_handle_title or user_edited_title" -v`
Expected: FAIL.

- [ ] **Step 3: Implement informative title generation and user-edit protection**

- In `backend/library/enrichment/summarizer.py`:
  - Add `"title": "Concise 5-9 word informative headline describing the topic or entity (no @handle prefix)"` to `STRUCTURED_SYSTEM_PROMPT` JSON schema and rules.
  - Extract and clean `suggested_title` in `summarize_item` (rejecting CJK hallucinations when source has no CJK and capping at 120 chars).
- In `backend/library/service.py`:
  - Extract helper `is_generic_social_or_url_title(title: str, url: str = "") -> bool` matching `@handle: ...`, `Post by @...`, `X Post`, `Reddit Post`, `Reddit post in r/...`, `Instagram Reel (...)`, bare domains (`x.com`, `reddit.com`, etc.), `t.co/` substrings, and truncated `…` slices.
  - In enrichment update logic, skip title replacement if `extra_dict.get("title_edited")` is truthy; otherwise if `is_generic_social_or_url_title(existing_title, row.get("url"))`, prefer `sum_res.get("suggested_title")`, then `roundup_title` / `entity.title`, then clean summary headline.
  - In `LibraryService.update` / PATCH route where `title` is explicitly patched by the user (check `backend/api/main.py` or `service.py` `update_item`), merge `"title_edited": True` into `extra_data` so enrichment never clobbers manual renames.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_library_service_enrich.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/library/enrichment/summarizer.py backend/library/service.py tests/test_library_service_enrich.py
git commit -m "feat(library): generate informative titles while preserving user edits"
```

---

### Task 3: Mobile X/Reddit Link Expansion, `notes` Separation, & Title Refinement

**Files:**
- Modify: `apps/web/src/mobile/socialExtractor.js:23-290,291-474,600-675`
- Modify: `apps/web/src/mobile/shareQueue.js:46-70,449-585,1043-1240`
- Modify: `apps/web/src/mobile/views/MobileLibrary.jsx:134-205`
- Test: `apps/web/tests/mobile-social-extractor.test.mjs`

**Interfaces:**
- Produces in `apps/web/src/mobile/socialExtractor.js`: `extractUrlsFromText(text: string): string[]`, `extractXPost` & `extractRedditPost` returning `externalLinks` and populated `resources: Array<{type, name, detail, url}>`.
- Produces in `apps/web/src/mobile/shareQueue.js`: `isGenericItemTitle(title: string): boolean`, clean `notes: ''` (never polluted with `caption` or `summary`), and `extra_data.title_edited` respect.

- [ ] **Step 1: Write the failing tests in `apps/web/tests/mobile-social-extractor.test.mjs`**

Add tests covering:
- `extractXPost expands entities.urls t.co links and captures https.cats in resources`: mock Syndication/fxtwitter with `t.co/xyz` -> `https://http.cats` and quoted tweet; assert `res.text` contains `https://http.cats`, `res.resources` includes `{ url: 'https://http.cats' }`.
- `extractRedditPost captures url_overridden_by_dest even when selftext exists` and parses Markdown links.
- `extractUrlsFromText matches http.cats and https.cats/404 and skips photo.jpg and v2.0`.
- `shareQueue inbox flow keeps item.notes empty and replaces @handle: title with AI headline`: run `processJob` with mocked `http` + LLM bundle; assert `savedItem.notes === ''`, `savedItem.caption` holds tweet text, and `savedItem.title` equals the LLM's informative headline.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/mobile-social-extractor.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement mobile extractor, `notes` isolation, and title refinement**

- In `apps/web/src/mobile/socialExtractor.js`:
  - Export `extractUrlsFromText(text)` supporting `https?://...` and schemeless `domain.tld(/path)` with 2–12 alpha TLDs excluding file extensions/version numbers.
  - In `extractXPost`, expand `entities.urls` (`t.co` -> `expanded_url`) across Syndication, fxtwitter, and vxtwitter, append quoted-tweet text/URLs, and build `resources` from expanded outbound links + `extractUrlsFromText(expandedText)` (filtering `INTERNAL_MEDIA_DOMAINS` and self-status URLs).
  - In `extractRedditPost`, always extract `post.url_overridden_by_dest` (non-Reddit) + Markdown links + `extractUrlsFromText(selftext)` into `resources` even when `selftext` is non-empty.
- In `apps/web/src/mobile/shareQueue.js`:
  - Broaden `isGenericItemTitle` for `@handle: ...`, `t.co/`, bare domains, `X Post`, `Reddit Post`, `Reddit post in r/...`.
  - In `summarizeInstagramItem` (line 575) and `inbox` route (line 1096), set `notes: item.notes || ''` (never `meta?.text`, `meta?.caption`, or `summary`). When calling `api.createLibraryItem`, only send `notes` if user explicitly provided notes, and pass `title` / `text` / `caption` cleanly.
  - Respect `item.extra_data?.title_edited` before replacing `item.title` with `refinedTitle`.
- In `apps/web/src/mobile/views/MobileLibrary.jsx`:
  - In `formatPipelineItem` and initial `saved` hydration (lines 145, 185), change `notes: p.summary || p.caption || ''` to `notes: p.notes || ''` and preserve `summary: p.summary || ''` and `caption: p.caption || ''`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && node --test tests/mobile-social-extractor.test.mjs tests/mobile-instagram-summary.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/mobile/socialExtractor.js apps/web/src/mobile/shareQueue.js apps/web/src/mobile/views/MobileLibrary.jsx apps/web/tests/mobile-social-extractor.test.mjs
git commit -m "feat(mobile): fix X/Reddit link extraction, title refinement, and notes separation"
```

---

### Task 4: Location Map Discovery, Fullscreen Expand Modal, & `Actions` -> `Saved from`

**Files:**
- Modify: `apps/web/src/mobile/components/library/map/geoEngine.js:66-110`
- Modify: `apps/web/src/mobile/components/library/map/AmethystMap.jsx:192-215,475-619`
- Modify: `apps/web/src/mobile/components/library/map/map.css`
- Modify: `apps/web/src/mobile/components/library/PlaceScreen.jsx:132-578`
- Modify: `apps/web/src/mobile/components/library/place.css`
- Create: `apps/web/tests/mobile-place-screen.test.mjs`

**Interfaces:**
- Produces in `geoEngine.js`: `calculateContextBounds` with neutral empty fallback (`center: [0, 20], initialZoom: 1.5`) — no Pune city bias; plus `collectPlaceLocations(item, resources)` helper returning coordinate-bearing locations for `PlaceScreen`.
- Produces in `AmethystMap.jsx`: optional `onExpand` prop rendering top-left glass Expand button.
- Produces in `PlaceScreen.jsx`: accepts `{ item, resources, isEnriching, onUpdate, onReEnrich, onOpenLink, onBackToParent, showToast }`, opens fullscreen `AnimatePresence` map modal when expanded, excludes post URLs from `Actions`, and renders `Saved from` card.

- [ ] **Step 1: Write the failing tests in `apps/web/tests/mobile-place-screen.test.mjs`**

Test exported helpers + source contract assertions:
- `calculateContextBounds([])` returns `type: 'empty'` and does NOT return `[73.8567, 18.5204]`.
- `buildGeocodeQuery(item, attributes)` uses `[attributes.location || attributes.address || item.location, item.title, entity.subtitle]` and ignores `item.notes` and long `item.text`.
- `filterPlaceActions(actions, item)` drops actions pointing to `item.url`, `item.savedFrom?.url`, or social post URLs while preserving real venue/menu/booking links.
- `collectPlaceLocations(item, resources)` gathers all coordinate-bearing discovered locations from `item` and place-typed `resources`/`overview_block.places`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/mobile-place-screen.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement geoEngine, AmethystMap expand control, and PlaceScreen updates**

- In `apps/web/src/mobile/components/library/map/geoEngine.js`:
  - Replace `fallbackCenter = [73.8567, 18.5204]` with `[0, 20]` (`initialZoom: 1.5`).
  - Export `collectPlaceLocations(item, resources = [])` extracting primary place + any discovered coordinate-bearing `resources` / `extra_data.overview_block.places` / `overview_block.items`.
- In `apps/web/src/mobile/components/library/map/AmethystMap.jsx` & `map.css`:
  - Accept optional `onExpand` callback prop; when provided, render a top-left glass expand icon button (`.amethyst-map-expand-btn`) matching `.amethyst-map-btn`.
- In `apps/web/src/mobile/components/library/PlaceScreen.jsx` & `place.css`:
  - Export pure helpers `buildGeocodeQuery(item, attributes)` and `filterPlaceActions(actions, item)` for direct unit testing.
  - Remove `item.notes` from `effectiveLocation` and geocoding query.
  - When `discoveredLocations.length === 0`, render a clean unlocated hero state inside `.pl-hero` (`"Location pin unavailable"` + subtitle/address if known + `"Search in Maps"` button calling `onOpenLink`/`openUrl`) instead of an unpinned city map.
  - When `discoveredLocations.length > 0`, render `AmethystMap` with `onExpand={() => setMapExpanded(true)}` and a fullscreen `AnimatePresence` modal (`position: fixed; inset: 0; z-index: 220`) containing interactive `AmethystMap`, top-left Close button, and floating glass selected-place preview card with `Directions`.
  - Filter `actions` via `filterPlaceActions` (only showing non-post place actions if present) and add the `Saved from` section calling `onBackToParent()` when `item.savedFrom` exists or `onOpenLink(item.url)` when standalone.
  - Route `Directions` and `Open in Maps` taps through `onOpenLink` / `openUrl` rather than unintercepted `<a target="_blank">`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/web && node --test tests/mobile-place-screen.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/mobile/components/library/map/geoEngine.js apps/web/src/mobile/components/library/map/AmethystMap.jsx apps/web/src/mobile/components/library/map/map.css apps/web/src/mobile/components/library/PlaceScreen.jsx apps/web/src/mobile/components/library/place.css apps/web/tests/mobile-place-screen.test.mjs
git commit -m "feat(mobile): expand place map with discovered pins, clean notes, and Saved from"
```

---

### Task 5: Product Deduplication, Scroll Reset, & `Saved from` Parent Post Navigation

**Files:**
- Create: `apps/web/src/mobile/components/library/entityDedup.js`
- Modify: `backend/library/enrich.py:1300-1430` (single-product store link consolidation into `entity.actions`)
- Modify: `backend/library/service.py:2435-2456` (dedupe `resources` by canonical URL & normalized name)
- Modify: `apps/web/src/mobile/components/library/VideoDetailScreen.jsx:624-740`
- Modify: `apps/web/src/mobile/components/library/PostArticleScreen.jsx:690-825`
- Modify: `apps/web/src/mobile/components/library/ProductScreen.jsx:150-296`
- Modify: `apps/web/src/mobile/components/library/BookScreen.jsx:534-564`
- Modify: `apps/web/src/mobile/components/library/GameScreen.jsx` (`Saved from` / `onBackToParent` + `onOpenLink` if present)
- Modify: `apps/web/src/mobile/views/MobileLibraryItem.jsx:141-200,563-591`
- Modify: `apps/web/src/mobile/views/LibraryTypeDetails.jsx:33-62`
- Create: `apps/web/tests/mobile-product-navigation.test.mjs`
- Modify: `tests/test_library_enrich_entity.py`

**Interfaces:**
- Produces in `entityDedup.js`:
  - `normalizeEntityKey(name: string): string`
  - `canonicalUrlKey(url: string): string`
  - `dedupeEntityEntries(entries: Array<object>): Array<object>` (merges duplicate products/entities by normalized key or canonical URL, folding extra store links into `entity.actions`)
  - `dedupeStoreLinks(shops: Array<{label, url}>): Array<{label, url}>` (deduplicates by `host + pathname` ignoring tracking params/trailing slash).
- Consumes in `MobileLibraryItem.jsx`: `mainScrollRef` + `useLayoutEffect` resetting `scrollTop = 0` on `[activeEntityScreen?.item?.id, activeEntityScreen?.screen, item?.id]`.

- [ ] **Step 1: Write the failing tests**

- In `tests/test_library_enrich_entity.py`: add `test_single_product_consolidates_store_links_without_duplicate_resources` asserting multiple store URLs for `Sony WH-1000XM4` collapse into `entity.actions` and deduplicated `resources`.
- In `apps/web/tests/mobile-product-navigation.test.mjs`:
  - `dedupeEntityEntries` collapses duplicate `"Sony WH-1000XM4"` / `"Sony WH-1000XM4 (Amazon)"` entries into one entry whose `entity.actions` preserves all unique store URLs.
  - `dedupeStoreLinks` deduplicates `https://www.amazon.com/dp/B0863TXGM3?tag=foo` and `https://amazon.com/dp/B0863TXGM3/` into 1 row.
  - Static/source contract checks verifying `MobileLibraryItem.jsx` resets `scrollTop = 0` on `activeEntityScreen` transitions and `ProductScreen.jsx` / `BookScreen.jsx` / `PlaceScreen.jsx` wire `onBackToParent` and `onOpenLink` on `Saved from`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pytest tests/test_library_enrich_entity.py -k "single_product" -v && cd apps/web && node --test tests/mobile-product-navigation.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement backend + mobile deduplication, scroll reset, and `Saved from` routing**

- In `apps/web/src/mobile/components/library/entityDedup.js`:
  - Implement `normalizeEntityKey`, `canonicalUrlKey`, `dedupeEntityEntries`, and `dedupeStoreLinks`.
- In `backend/library/enrich.py` & `backend/library/service.py`:
  - Deduplicate `resources` by canonical `(type, normalized_name)` and stripped canonical URL (ignoring `www.`, trailing `/`, tracking params). When a single `product` entity is extracted alongside multiple store/product URLs matching it, fold those store URLs into `entity["actions"]` instead of leaving duplicate product entries.
- In `apps/web/src/mobile/components/library/VideoDetailScreen.jsx` & `PostArticleScreen.jsx`:
  - Pass `foundItems` (and `PostArticleScreen` `resources` when matching products/entities) through `dedupeEntityEntries` so a single product like `Sony WH-1000XM4` renders once with merged `entity.actions`.
- In `apps/web/src/mobile/views/MobileLibraryItem.jsx`:
  - Add `const mainScrollRef = useRef(null)` on `<main ref={mainScrollRef} className="libi-scroll">`.
  - Add `useLayoutEffect` resetting `mainScrollRef.current.scrollTop = 0` (plus `requestAnimationFrame` safety) whenever `activeEntityScreen` or `item?.id` changes.
  - In `handleNavigateToEntity`, include `savedFrom: item` and pass `onBackToParent={() => setActiveEntityScreen(null)}` + `onOpenLink={handleOpenLink}`.
- In `apps/web/src/mobile/components/library/ProductScreen.jsx`:
  - Accept `{ item, resources, isEnriching, onUpdate, onReEnrich, onOpenLink, onBackToParent, showToast }`.
  - Deduplicate `shopRows` using `dedupeStoreLinks`, and route `Where to buy` clicks via `onOpenLink ? (e) => { e.preventDefault(); onOpenLink(shop.url) } : undefined`.
  - In `Saved from`, render a button/card that calls `onBackToParent()` when `item.savedFrom && onBackToParent`, or calls `onOpenLink(item.url)` / `openUrl(item.url)` when standalone (`hasUrl`), never letting raw `<a target="_blank">` reload Capacitor WebView to Home.
- In `BookScreen.jsx` (and `GameScreen.jsx` if applicable):
  - Accept `onBackToParent` and wire `Saved from` to call `onBackToParent()` when `item.savedFrom` is present, else `onOpenLink(item.url)` / `openUrl(item.url)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_library_enrich_entity.py tests/test_library_entity_checklist.py -v && cd apps/web && node --test tests/mobile-product-navigation.test.mjs tests/mobile-book-screen.test.mjs tests/mobile-game-screen.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/mobile/components/library/entityDedup.js apps/web/src/mobile/components/library/VideoDetailScreen.jsx apps/web/src/mobile/components/library/PostArticleScreen.jsx apps/web/src/mobile/components/library/ProductScreen.jsx apps/web/src/mobile/components/library/BookScreen.jsx apps/web/src/mobile/components/library/GameScreen.jsx apps/web/src/mobile/views/MobileLibraryItem.jsx apps/web/src/mobile/views/LibraryTypeDetails.jsx backend/library/enrich.py backend/library/service.py apps/web/tests/mobile-product-navigation.test.mjs tests/test_library_enrich_entity.py
git commit -m "fix(mobile): dedupe product cards, reset entity scroll, and return to parent post on Saved from"
```

---

### Task 6: Documentation Update & Full Verification Gate

**Files:**
- Modify: `docs/agent-context/sections/library.md` (document expanded Place map, `notes` vs `caption`/`summary` invariant, X/Reddit link expansion, informative titles, and `Saved from` parent navigation)

- [ ] **Step 1: Update `docs/agent-context/sections/library.md`**

Update the Mobile Library and Link Unshortening / Extractive Summaries sections concisely with the verified file paths (`entityDedup.js`, `AmethystMap.jsx`, `PlaceScreen.jsx`, `socialExtractor.js`, `reader.py`) and updated verification date.

- [ ] **Step 2: Run full targeted backend & mobile test suites + linter + Vite production build**

Run:
```bash
pytest tests/test_social.py tests/test_enrichment.py tests/test_library_service_enrich.py tests/test_library_enrich_entity.py tests/test_library_entity_checklist.py -v
cd apps/web && npm run lint && npm run build && npm run test:mobile
```
Expected: All `pytest` suites PASS, `oxlint` exits 0, `vite build` succeeds cleanly, and `npm run test:mobile` passes all tests.

- [ ] **Step 3: Commit documentation update**

```bash
git add docs/agent-context/sections/library.md
git commit -m "docs: update library agent-context for mobile extraction and UX fixes"
```

