# Mobile Library Extraction, Location Map, Titles, and Product Navigation — Design Spec

**Date:** 2026-12-05
**Status:** Proposed for review
**Scope:** Mobile Library UI (`apps/web/src/mobile/`), Mobile Extractors/Queue (`apps/web/src/mobile/`), and Backend Library Extraction/Enrichment (`backend/web/reader.py`, `backend/library/`)

---

## 1. Problem Statement & Goals

Five interconnected defects degrade capturing and browsing social posts, locations, and products in the mobile Library:

1. **X/Twitter & Reddit link and context loss:** `x_oembed` (`backend/web/reader.py`) and `extractXPost` (`apps/web/src/mobile/socialExtractor.js`) do not expand `t.co` URLs via `entities.urls` or capture embedded card/quoted links; `reddit_post` and `extractRedditPost` skip `url_overridden_by_dest` whenever `selftext` is non-empty; `URL_PATTERN` (`backend/library/enrich.py`) uses a hardcoded TLD allowlist that drops valid schemeless domains such as `http.cats` / `https.cats`.
2. **Location map fallback, missing expand view, and `Your Notes` pollution:** `PlaceScreen` (`apps/web/src/mobile/components/library/PlaceScreen.jsx`) builds its Nominatim query from `[title, notes, text]` (often failing when `notes`/`text` is a long post caption), and when coordinates are absent, `geoEngine.js` falls back to hardcoded `[73.8567, 18.5204]` (Pune) with no pin. There is no fullscreen expand control on `InteractiveMapHero` to inspect discovered post location(s). Meanwhile, `shareQueue.js` and `MobileLibrary.jsx` write post `summary`/`caption` into `item.notes`, polluting `Your notes` and address fallbacks.
3. **Location `Actions` section:** `PlaceScreen` renders an `Actions` card from `entity.actions` that frequently just points back to the saved social post URL instead of distinguishing real place actions from a `Saved from` navigation card.
4. **Uninformative titles:** X/Twitter extraction produces raw `@handle: <first 75 chars>` titles containing `t.co` links or mid-word cuts, and `LibrarySummarizer` (`backend/library/enrichment/summarizer.py`) lacks a `title` output field; `service.py` also fails to treat `@handle: ...` and bare domain/platform placeholders as replaceable titles.
5. **Product duplicates, scroll offset, and broken `Saved from` navigation:**
   - Saving a post mentioning a single product (e.g., `Sony WH-1000XM4`) produces multiple links/duplicate cards across `resources`, `Found in this post`, `entity_checklist`, and `ProductScreen` store rows.
   - Tapping an entity card (`Found in this post` / `MobileEntityChecklist`) mounts `activeEntityScreen` inside `<main className="libi-scroll">` in `MobileLibraryItem.jsx` without resetting `scrollTop`, so the opened sub-screen starts scrolled to the bottom.
   - `ProductScreen.jsx` (and sibling `BookScreen.jsx` / `PlaceScreen.jsx`) renders `Saved from` as a raw `<a href={item.url} target="_blank">` without using `onBackToParent` / `savedFrom`, or `onOpenLink` (`openUrl`), sending the user back to the app home page or out of the post instead of returning to the parent saved post.

---

## 2. Architecture & Data Flow

### 2.1 X/Twitter, Reddit, and Schemeless Domain Extraction

```
Shared URL (X / Reddit / Web)
   │
   ├─► X/Twitter (`backend/web/reader.py:x_oembed` & `socialExtractor.js:extractXPost`)
   │     1. Read `entities.urls` (Syndication / fxtwitter / vxtwitter)
   │     2. Replace `t.co/...` inside `text` with `expanded_url`
   │     3. Collect `card.url`, `entities.urls`, and quoted-tweet text + URLs
   │     4. Emit `external_links: [{url, title, display_url}]` + expanded `text`
   │     5. On oEmbed fallback, unshorten `t.co` links (`links_resolver.py` / mobile redirect probe)
   │
   ├─► Reddit (`backend/web/reader.py:reddit_post` & `socialExtractor.js:extractRedditPost`)
   │     1. Always capture `post.url_overridden_by_dest` (when non-Reddit) even if `selftext` exists
   │     2. Parse Markdown `[label](url)` links from `selftext`
   │     3. Emit `external_links` alongside `text`
   │
   └─► URL Harvester (`backend/library/enrich.py:URL_PATTERN` & `socialExtractor.js`)
         1. Match `https?://...` AND schemeless `domain.tld(/path)` (2–12 alpha TLDs, e.g. `.cats`)
         2. Exclude file-extension false positives (`.jpg`, `.png`, `.webp`, `.mp4`, `.json`, `.js`, `.py`, `.md`, `.css`, `.html`, `.pdf`, `.txt`, `.csv`, `.zip`) and version numbers (`v1.2`, `3.14`)
         3. Normalize schemeless matches via `https://...` and attach to `resources`
```

**Design rules:**
- `x_oembed` (`reader.py`) and `extractXPost` (`socialExtractor.js`) share identical semantics for expanding `t.co` links and preserving quoted tweet text so PC captures and offline mobile captures produce consistent `text` and `resources`.
- In `backend/library/service.py`, X/Twitter and Reddit capture paths persist extracted `external_links` as clean `{type, name, url, detail}` entries in `resources` (filtering `INTERNAL_MEDIA_DOMAINS` and self-status URLs).
- In `backend/library/enrich.py`, `URL_PATTERN` replaces the closed TLD tuple with a bounded alpha TLD pattern (`[a-z]{2,12}`) guarded by a negative lookahead/filter against known non-domain extensions and numeric-only segments.

### 2.2 Informative Title Generation

- **Backend (`backend/library/enrichment/summarizer.py` & `backend/library/service.py`):**
  - Add `"title"` to `STRUCTURED_SYSTEM_PROMPT` JSON schema: a concise, factual 5–9 word topic-first headline grounded in `<text>` (e.g., `"HTTP Cats — Cat Photos for HTTP Status Codes"` or `"Sony WH-1000XM4 Wireless ANC Headphones"`), never starting with `@handle:` or meta-commentary.
  - Propagate `title` in `LibrarySummarizer.summarize_item` output (`suggested_title`) and wire it into `backend/library/enrich.py` and `backend/library/service.py`.
  - In `service.py`, broaden `is_generic_title` to match:
    - `@handle: ...` prefixes (`^@[A-Za-z0-9_]+:\s*`)
    - `"X Post"`, `"Reddit Post"`, `"Reddit post in r/..."`, `"Post by @..."`, `"Post on X"`
    - Bare domains / URLs (`x.com`, `twitter.com`, `reddit.com`, `threads.net`, `http://...`, `https://...`)
    - Titles containing unexpanded `t.co/` shortlinks or truncated with `…` at arbitrary character slices.
  - Respect user edits: when a user edits an item's title manually (`PATCH /api/library/{id}` with `title`), record `extra_data.title_edited = true` so subsequent enrichment runs preserve the user's custom title.
- **Mobile (`apps/web/src/mobile/shareQueue.js`):**
  - Broaden `isGenericItemTitle` with the same patterns (`@handle:`, `t.co/`, bare domains, `Reddit post in r/...`, `X Post`, `Reddit Post`).
  - Keep `@handle`, `/u/author`, `r/subreddit`, and `site` in `author` / `extra_data.subreddit` / `domain` so list cards (`formatCardSubtitle`) continue showing source attribution below the informative headline.

### 2.3 Clean Separation of `notes` vs `summary` / `caption`

- **Invariant:** `item.notes` stores **only** user-written notes. It must never be auto-populated with post captions, tweet bodies, or AI summaries.
- **Fixes:**
  - `apps/web/src/mobile/shareQueue.js`: remove `notes: meta?.text || meta?.caption || ''` (line 1096) and `notes: item.notes || summary` (line 575). Set `notes: ''` for newly extracted items (unless user explicitly typed a note in `CreateItemSheet`), keeping `caption`, `text_content`, and `summary` in their dedicated fields. When syncing to backend (`api.createLibraryItem`), pass `text` / `caption` separately instead of sending `notes` unless user wrote notes.
  - `apps/web/src/mobile/views/MobileLibrary.jsx`: in `formatPipelineItem` and initial state hydration, stop mapping `notes: p.summary || p.caption || ''`. Keep `notes: p.notes || ''`.
  - `apps/web/src/mobile/components/library/PlaceScreen.jsx`: remove `item.notes` from `effectiveLocation` fallback and from the Nominatim geocoding query.

### 2.4 Location Map, Discovered Locations, Fullscreen Expand, and `Saved from`

- **Structured Geocoding (`PlaceScreen.jsx`):**
  - Build the geocoding query strictly from structured place identifiers in priority order:
    1. `attributes.location || attributes.address || item.location`
    2. `[placeTitle, entity.subtitle]` (filtering out generic phrases and URLs), only when `placeTitle` is not a bare URL or handle.
  - Check `item.latitude`/`longitude`, `attributes.coordinates`, URL coordinates, and any resolved place resources before querying Nominatim.
- **Multi-Location Discovery (`PlaceScreen.jsx` & `MobileLibraryItem.jsx`):**
  - When a post/roundup contains discovered places (`entity` + `resources` of place types + `overview_block.places` / `overview_block.items` with `kind === 'place'`), pass all coordinate-bearing locations to `AmethystMap` so every discovered spot is viewable as a pin.
- **Remove Misleading Current-City Fallback (`geoEngine.js` & `PlaceScreen.jsx`):**
  - In `geoEngine.js:calculateContextBounds`, when `locations` is empty, return `type: 'empty'` with `coords: null` / neutral world bounds (`center: [0, 20]`, `initialZoom: 1.5`) instead of `[73.8567, 18.5204]` (Pune).
  - In `PlaceScreen.jsx:InteractiveMapHero`, when `locations.length === 0` (no resolved coordinates yet), render an informative empty-map hero state (`"Location coordinates unavailable"`, showing the discovered place name/address if known + `"Search in Maps"` button) rather than rendering an unpinned map of the user's local city.
- **Fullscreen Expand Map (`AmethystMap.jsx` & `PlaceScreen.jsx`):**
  - Add an **Expand** icon button (`Maximize2`) in the top-left corner of `InteractiveMapHero` (`AmethystMap.jsx` / `PlaceScreen.jsx`).
  - Tapping **Expand** opens a fullscreen `AnimatePresence` modal sheet (`100dvh`, `z-index: 200`) containing a full-height interactive `AmethystMap` with:
    - All discovered location pin(s) from the item/post,
    - Interactive pin selection + floating bottom preview card (`pl-map-card pl-glass` styling) showing title, address, and `Directions` / `Open in Maps` button,
    - Style switcher, recenter button, and a glass `Close` / `Back` button top-left.
- **Replace `Actions` with `Saved from` (`PlaceScreen.jsx`):**
  - Filter `entity.actions` in `PlaceScreen.jsx` to exclude URLs matching `item.url`, `item.savedFrom?.url`, or social post URLs (`instagram.com`, `x.com`, `twitter.com`, `reddit.com`, `tiktok.com`, `threads.net`).
  - Only render place-specific external actions (e.g. official website, reservation, menu) if real non-post actions remain, or fold website into `Info` and keep `Directions` as the primary CTA.
  - Render a dedicated `Saved from` card at the bottom of `PlaceScreen` (matching `MovieScreen` / `ProductScreen`) that returns to the parent post (`onBackToParent`) when nested, or opens `item.url` via `onOpenLink` when standalone.

### 2.5 Product Deduplication, Scroll Reset, and `Saved from` Navigation

- **Single Product Consolidation (`enrich.py`, `overview_block.py`, `VideoDetailScreen.jsx`, `PostArticleScreen.jsx`, `ProductScreen.jsx`):**
  - Introduce a shared normalization helper (`normalizeProductKey` / `_normalize_entity_key`): lowercase, strip punctuation, strip common store/retailer prefixes/suffixes (`amazon.com`, `bestbuy.com`, `- amazon`, `buy `, `shop `), and canonicalize URLs (strip `www.`, trailing `/`, and tracking params).
  - **Backend (`enrich.py`, `service.py`):**
    - When enrichment detects a single primary product (e.g., `Sony WH-1000XM4`), consolidate all store/buy URLs pointing to that product into `entity.actions` (`[{label, url, kind: "store"}]`) rather than keeping duplicate `product` / `link` entries in `resources` or triggering a multi-item `entity_checklist`.
    - Deduplicate `resources` by both canonical URL and normalized `(type, name)`.
  - **Mobile (`VideoDetailScreen.jsx`, `PostArticleScreen.jsx`, `MobileEntityChecklist.jsx`, `ProductScreen.jsx`):**
    - In `VideoDetailScreen.jsx:foundItems`, deduplicate entries by canonical `(kind, normalizedTitle)` and canonical URL, and collapse secondary store/product links for the same product into the single primary product entry's `entity.actions` (preserving all store links inside `ProductScreen`'s `Where to buy` list!).
    - In `ProductScreen.jsx:shopRows`, deduplicate by normalized `host + pathname` (ignoring tracking query params and trailing slashes) so duplicate merchant cards never appear.
    - When `MobileEntityChecklist` renders >= 2 items, suppress `Found in this post` (already done on `VideoDetailScreen`), and ensure `PostArticleScreen` does not render duplicate product rows alongside `MobileEntityChecklist`.
- **Scroll Reset on Entity Drilldown (`MobileLibraryItem.jsx`):**
  - Attach `mainScrollRef = useRef(null)` to `<main ref={mainScrollRef} className="libi-scroll">` in `MobileLibraryItem.jsx`.
  - Add a `useLayoutEffect` (and `requestAnimationFrame` fallback for Framer Motion mounts) triggered on `[activeEntityScreen?.item?.id, activeEntityScreen?.screen, item?.id]` that sets `mainScrollRef.current.scrollTop = 0`.
- **Reliable `Saved from` Navigation (`MobileLibraryItem.jsx`, `LibraryTypeDetails.jsx`, `ProductScreen.jsx`, `BookScreen.jsx`, `PlaceScreen.jsx`, `GameScreen.jsx`, `PodcastScreen.jsx`):**
  - Update `MobileLibraryItem.jsx:handleNavigateToEntity`:
    - Preserve `savedFrom: item` on `syntheticItem` and set `syntheticItem.sourceUrl = item.url`.
    - Keep `activeEntityScreen` state cleanly stacked above the parent post; tapping top-bar Back or `Saved from` when `onBackToParent` is present invokes `onBackToParent()`, returning directly to the original saved post (preserving parent item state and avoiding `Companion.jsx` closing `MobileLibraryItem` back to Home).
  - Update `ProductScreen.jsx` (and `BookScreen.jsx`, `PlaceScreen.jsx`, `GameScreen.jsx`):
    - Accept `onBackToParent` and `onOpenLink` props.
    - In `Saved from` card:
      - If `item.savedFrom && onBackToParent`: render title `"The post you saved"` (or `item.savedFrom.title`) + subtitle `"Back to saved post"` and call `onBackToParent()` on click (using `<button type="button">` / `<motion.div>` — **not** an `<a href target="_blank">` that can reload Capacitor WebView to `/`).
      - Else if `hasUrl`: call `onOpenLink ? onOpenLink(item.url) : openUrl(item.url)` inside `onClick` with `e.preventDefault()`, preventing raw WebView navigation from bouncing back to the home screen.
    - Also route `Where to buy` (`ProductScreen`) and `Directions` / `Open in Maps` (`PlaceScreen`) external links through `onOpenLink` / `openUrl` so Capacitor opens the native browser cleanly without hijacking the app WebView.

---

## 3. Error Handling & Edge Cases

- **Private/deleted tweets or unreachable Reddit JSON:** Preserve partial capture with clear `capture_note` (`x_oembed` / `reddit_post` fallback); never fail the save.
- **Schemeless text false positives:** `file.jpg`, `v2.0`, `e.g.`, `node.js`, `main.py` must NOT be treated as clickable web URLs; only domains passing extension/numeric exclusions and having a valid 2–12 alpha TLD are extracted.
- **Unresolved place coordinates:** Show an explicit unlocated hero card with `"Open in Maps"` search link rather than displaying the user's current city or `(0, 0)` ocean coordinates.
- **Empty `savedFrom` or standalone `ProductScreen`:** When a product is saved directly (not drilled down from a post), `Saved from` opens the product URL via `openUrl` (`@capacitor/browser` on mobile) and top-bar Back returns to Library list.

---

## 4. Verification & Testing Plan

1. **Backend unit tests (`pytest`):**
   - `x_oembed`: expands `t.co` links from `entities.urls` and extracts outbound links (including `http.cats` / `https.cats`) and quoted tweet text.
   - `reddit_post`: extracts `url_overridden_by_dest` even when `selftext` is present, plus Markdown links inside `selftext`.
   - `enrich.py`: `URL_PATTERN` captures `http.cats` / `https.cats` while ignoring `.png`/`.json`/`v1.2`.
   - `summarizer.py` & `service.py`: generates informative `title` for `@handle:` / generic items, preserves `title_edited` items, keeps `notes` untouched by summary/caption, and deduplicates single-product `resources` into `entity.actions`.
2. **Mobile unit/component tests (Vitest / JSDOM):**
   - `socialExtractor.js`: X `entities.urls` expansion, Reddit `url_overridden_by_dest` with `selftext`, schemeless `http.cats` capture.
   - `shareQueue.js`: `notes` remains `""` when saving/summarizing; `isGenericItemTitle` replaces `@handle:` and bare domains with AI headline.
   - `PlaceScreen.jsx` & `geoEngine.js`: no Pune fallback on empty locations; expand map modal opens/closes with discovered pin(s); `Actions` post-link removed and `Saved from` calls `onBackToParent` / `onOpenLink`; `Your notes` stays empty.
   - `MobileLibraryItem.jsx` & `ProductScreen.jsx`: `scrollTop` resets to `0` on `activeEntityScreen` open; duplicate product cards/stores collapsed into one product with deduplicated `Where to buy` rows; `Saved from` calls `onBackToParent()` instead of navigating to Home.
3. **Visual & Interactive Verification:**
   - Follow **Stageshow** framing/hierarchy craft rules for the expanded Place map sheet, unlocated map hero, and `Saved from` cards (restrained copy, clean glass controls, zero clipped controls at 390px mobile width).
   - Verify mobile bundle build (`cd frontend && npm run build` / `apps/web` build check) and inspect live mobile Library views.

