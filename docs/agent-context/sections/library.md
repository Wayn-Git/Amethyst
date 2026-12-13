# Library

The knowledge vault at `/library`: capture anything with a URL, store the text
as a Markdown file, enrich it, index it, and search it by keyword or meaning.

**Verified 2026-11-04 · Zero video download & Smart Lists pipeline.**

## Entry points

| Layer | Path |
|---|---|
| View | `frontend/src/views/Library.jsx` |
| UI modules | `frontend/src/views/library/` |
| Client | `frontend/src/api.js` → `api.library`, `api.libraryItem`, `api.addLibraryItem`, `api.enrichLibraryItem`, `api.reindexLibraryItem`, `api.librarySyncStart`, `api.librarySyncStatus`, `api.librarySyncDetect` |
| Routes | `backend/api/main.py` `/api/library*`, `/api/library/sync/*` |
| Service | `backend/library/service.py` |
| Enrichment | `backend/library/enrich.py` |
| Link Harvester | `backend/library/links.py` |
| Semantic Clustering | `backend/library/clustering.py` |
| Reels | `backend/library/reels.py` |
| Background sweep | `backend/library/runner.py` |
| Store | `backend/library/store.py` |
| Retrieval | `backend/retrieval/` |
| Tables | `library_items`, `library_lists`, `library_list_members`, `library_extracted_links`, `library_tags` |

## UI structure

- Capture box: paste a URL and press Enter. The same box searches when the
  input is not a URL.
- “More capture options”: upload/drop a file, type a note, resolve a Wikipedia
  topic.
- Lists & Organize dropdown controls in `frontend/src/views/library/LibraryToolbar.jsx`:
  switch between "All Items", smart clustered lists and custom lists,
  with "+ Create new list", "Merge lists", and "Auto-Group" actions.
- Grid and list views with progressive batch rendering and infinite scroll sentinel.
  The grid is a balanced masonry layout (`LibraryGrid.jsx`): items are distributed
  into 1–4 responsive columns by estimated card weight, and each card sizes its
  media from the real image/video aspect ratio (`--pc-card-ratio`, clamped
  `0.54–2.05`) instead of fixed per-variant heights. Ultra-wide media switches to
  `object-fit: contain` rather than being cropped.
- Tag rail, kind filter, category filter, sort order.
- Detail modal (`detailStack` navigation in `Library.jsx`) with summary, tags, resources, harvested outbound links, source, reading progress, notes, `PcEntityChecklist` for curated media/product/place roundups, inline synthetic sub-page drilldown (`PcMovieDetail`, `PcBookDetail`, `PcGameDetail`, `PcProductDetail`, `PcPlaceDetail`), and full-resolution detail media (`?size=full`).
- Shelves/collections, playlist export, merge lists.
- Ask/search panel.
- Shortcuts modal.
- Share panels for bookmarklet and phone capture.

## Smart lists & link harvesting

- Embedded URLs and Markdown links are automatically extracted, stripped of tracking
  parameters (`utm_*`, `fbclid`, `igsh`, etc.), normalized, and stored in `library_extracted_links`
  with zero duplicates per item.
- `library_lists` and `library_list_members` support grouping items and extracted links with
  database-level `UNIQUE(list_id, item_id)` and `UNIQUE(list_id, link_id)` constraints.
  `library_lists` tracks `uuid` and `updated_hlc` for bi-directional peer relay sync and Google Drive catalog sync preservation.
- `backend/library/clustering.py` automatically synthesizes thematic smart lists using
  shared tags, semantic vector representations, and domain analysis.
- Detail modals feature a "Referenced Outbound Links" card allowing single-click external navigation
  and list assignment.
- `GET /api/library/links` passes rows through `curate_extracted_links`
  (`backend/library/links.py`), which drops CDN media blobs, search stubs,
  SEO/aggregator spam hosts, and bare platform roots while keeping real external
  destinations.

## Capture paths

| Source | Path |
|---|---|
| Library page | `POST /api/library` |
| URL | `LibraryService.capture_url` |
| Note | `LibraryService.log_manual` |
| File upload | library upload path |
| Phone | `POST /api/mobile/captures` (durable job) |
| Bookmarklet | `/library?url=...`, then capture |
| Browser extension | `apps/extension/` → `POST /api/library` (`collection_id`, `tags`, `extra_data`), `DELETE /api/library/{id}` (Undo), `GET/POST /api/library/lists`, `GET /api/library/tags`, plus `/library?item=<id>` deep-link |
| Browser bookmarks | `amethyst bookmarks sync` |
| Instagram | relay → `backend/library/reels.py` (falls back to embed player if age/login gated) |
| Agent | `log_library_item`, `lookup_library_metadata` tools |
| Movies & Entities | `backend/library/providers/movie.py` (TMDB/OMDb with Wikipedia REST & yt-dlp fallback) |

Every path ends in the same service. A capture that partly fails still writes an
item and records `capture_note`, because an item with no text and no
explanation is indistinguishable from a bug.

## Storage model

- Text: Local `~/.amethyst/library/{id}-{slug}.md` or Google Drive (`Amethyst/Library/articles/`, etc.).
- Media: Local `~/.amethyst/library/media/` or Google Drive (`Amethyst/Library/media/`).
- Cache: `~/.amethyst/cache/library/` for on-demand cloud caching and offline access.
- Metadata: `library_items` row with `storage_provider` (`local` | `google_drive`), `external_id`, `cached_locally`, `sync_state`.
- Provider layer: `backend/library/storage/` (`StorageProvider`, `LocalStorageProvider`, `GoogleDriveProvider`, `FileContentAccessor`, `MigrationEngine`, `LibrarySyncEngine`).
- Index: `chunks_fts` and `chunk_vectors`, created in `backend/retrieval/store.py`.
- Status: `received`, `processing`, `enriching`, `ready`, `failed`.

The filesystem is the source of truth for text (ADR-0004). Re-indexing can
rebuild the database from files. The reverse is not true.

## Processing pipeline

```mermaid
flowchart LR
  CAP[capture: fast metadata & thumbnail] --> ROW[library_items card]
  ROW --> BG[background: ephemeral audio transcription]
  ROW --> ENR[enrich: exhaustive summary, tags, grounded resources]
  ROW --> CHUNK[chunk Markdown]
  CHUNK --> FTS[chunks_fts]
  CHUNK --> VEC[chunk_vectors]
  ENR --> ROW
  FTS --> SEARCH[hybrid search]
  VEC --> SEARCH
```

- `capture_url` normalizes the URL and rejects private addresses through
  `backend/mcp/ssrf.py`.
- It tries Instagram, X, YouTube, Pinterest, Reddit and Threads handlers, then
  plain readable text.
- Video and reel captures use zero video download (`dest=None`), immediately creating
  the item card and thumbnail within ~1 second while deferring ephemeral audio transcription
  to background workers (with no persistent `.mp4` video downloads or Google Drive video sync).
- Playback uses native `<video>` backed by the zero-download HTTP Range streaming proxy (`backend/media/stream.py` via `/api/library/{id}/media`), responsive carousel slides (`/api/library/{id}/slides/{idx}`), or platform embeds when streaming URLs expire.
- Legacy video files can be cleaned up using `POST /api/library/purge-media`.
- `backend/library/enrich.py` and `backend/library/enrichment/` (`web_research.py`, `summarizer.py`, `links_resolver.py`) run date-aware live web research, generate thorough structured summaries, resolve real creator/mod/official URLs instead of search stubs when available, and detect curated entity roundups (`overview_block.type = "entity_checklist"` for 2+ catalogable `movie`/`book`/`game`/`product`/`place` items, rejecting advice/task lists as `steps`/`takeaways`). Roundup items hydrate concurrently via `ProviderRegistry` without overwriting the parent item title.
- Polling in `Library.jsx` simultaneously updates grid cards and any open detail modal
  the moment background processing finishes.
- `backend/library/runner.py` sweeps unsummarized and shallow/unenriched (`local*`, `flash-lite`, null-model) items in the background.
- `backend/retrieval/indexer.py` chunks and indexes. `search.py` combines
  keyword and vector candidates.
- `POST /api/library/{id}/reindex` rebuilds one item.
- `POST /api/library/{id}/enrich` re-runs enrichment. Explicit non-default provider selections execute strictly against the requested model and do not fall back to random background chains.
- Enrichment defaults to Google Gemini (`gemini-3.5-flash` with fallback cascade to `gemini-3-flash-preview` and `gemini-3.8-flash`) for the Library section only (chat and other tiers remain untouched). If no Gemini API key or model is configured, a clean fallback note prompts for Google Gemini in Settings.
- `POST /api/models/test` tests a candidate model before setting it as the library's enrichment model.

## Search

`SearchService.search` returns `SearchHit` rows with content, path, heading
path, score, source and title. Candidate pools are wider when a source or path
filter is applied, because filtering happens after ranking.

Library search and the agent's `search_documents` use the same index. A saved
article is found exactly like a vault note.

## Modification guide

| Change | Touch |
|---|---|
| Add a capture source | `backend/library/service.py`, possibly `backend/web/reader.py` |
| Change enrichment prompt or fields | `backend/library/enrich.py` |
| Change indexing | `backend/retrieval/indexer.py`, `chunking.py` |
| Change search ranking | `backend/retrieval/search.py`, `store.py` |
| Change the library UI | `frontend/src/views/library/` |
| Change item fields | schema, `LibraryStore`, `LibraryService`, detail modal |
| Change the background sweep | `backend/library/runner.py` |

Rules:

- Write the file first, then the row. A row without a file is a broken item.
- Keep partial captures. Record why text is missing.
- Do not index content that failed SSRF checks.
- Do not search the filesystem per request; use the index.
- Keep `capture_note` user-readable.

## Providers, privacy, and metadata resolution

- **Zero-Key First Architecture**: OpenLibrary (books), Steam (games), CheapShark (deals), Apple iTunes (podcasts/music), MusicBrainz (music), OpenStreetMap / Nominatim (places), Wikimedia Commons (place imagery), TheMealDB (recipes), GitHub API (apps), and Odesli (cross-platform music links) operate out of the box with zero keys required.
- **Optional Keyed Providers**: TMDB (movies/series) requires a user-configured key or `TMDB_API_KEY`; RAWG and OMDb are optional per-user overrides. Missing keys never block captures or fail saves.
- **Provider Registry & Cache**: `backend/library/providers/registry.py` coordinates lookups and searches through `backend/library/providers/cache.py` (SQLite `provider_cache` table with configurable TTL and auto-purging). Empty, blank-valued, or missing-key lookups and searches are never cached, and legacy empty cache rows are evicted on read so a transient miss cannot block a fresh fetch for the provider TTL.
- **Provider enrichment is independent of summarization**: `LibraryService.enrich` falls back to the stored entity when the summarizer is unavailable, so movies, games, books, and other structured items still receive authoritative provider metadata, artwork, watch providers, cast, and recommendations.
- **Privacy Controls**: `backend/library/privacy.py` provides `PrivacyManager` and full capability disclosures (`PROVIDER_DISCLOSURES`). Every provider can be toggled via `PATCH /api/library/privacy/{provider}` (`GET /api/library/privacy` returns the audit report). When disabled, outbound network calls are immediately blocked with safe empty fallback states.
- **Provider Metrics**: `GET /api/library/providers/metrics` returns provider uptime, health state, and cache row statistics.
- **Captured thumbnails win**: provider enrichment only replaces `thumbnail_path` when the item has no captured thumbnail, or when a catalog item (`movie`/`book`/`game`) has no slides. Social reels, posts, and tools keep their captured frame instead of receiving provider search art.
- **Enrichment quota guard**: `backend/library/enrichment/quota.py` tracks per-model LLM quota exhaustion (429 `RESOURCE_EXHAUSTED`). `enrich.py`, `summarizer.py`, `vision.py`, and `LibraryService` consult it to skip exhausted models and pause the auto-enrichment sweep for a 30-minute cooldown. `GET /api/library/keys` reports `quota` status, `PcLibraryShell` surfaces it as a banner with retry/settings actions, and updating library keys or settings clears the recorded state.

## Link unshortening and outbound links resolver

- `backend/library/enrichment/links_resolver.py` automatically follows redirect shortlinks (`t.co`, `bit.ly`, `tinyurl.com`, `buff.ly`, `goo.gl`, etc.) via fast HEAD/GET to resolve canonical destination project URLs (e.g. `t.co/JWsZe5XAoc` → `https://chatcn.dev/docs/icons`).
- X/Twitter extraction (`backend/web/reader.py:x_oembed` and `apps/web/src/mobile/socialExtractor.js:extractXPost`) expands `entities.urls`, `card` links, and quoted tweets; Reddit extraction harvests `url_overridden_by_dest` and Markdown links; schemeless custom-TLD domains are harvested via `backend/library/enrich.py:URL_PATTERN` and `extractUrlsFromText` in `socialExtractor.js`.
- Outbound references filter internal media CDNs (`video.twimg.com`, `pbs.twimg.com`, `fbcdn.net`, etc.) and platform self-status links to ensure only real external project links appear in the Links tab and outbound references card.

## Extractive summaries and grounding

- `LibraryService.as_dict` normalizes `extra_data.overview_block` whether it is already a dict or a legacy JSON string, so one old row can never fail the whole `GET /api/library` list.
- Extractive fallback summarization in `backend/library/enrich.py` and `backend/library/enrichment/summarizer.py` eliminates synthetic `Executive Overview:` prefixes and strictly deduplicates takeaways against the summary narrative.
- `summarizer.py` and `backend/library/service.py` generate informative topic-first `suggested_title` headlines for generic captures while preserving user-edited titles via `extra_data.title_edited`.
- Entity grounding filters out hallucinated links against document text and `<known_links>`, and `backend/library/enrich.py` deduplicates store/product resources via `dedupe_resources` and `consolidate_single_product_links`.

## Safety, concurrency, and upkeep (Phase 9)

- **Optimistic Concurrency Control**: `GET /api/library/{id}` emits an `ETag` header formatted from `updated_at`. `PATCH /api/library/{id}` inspects incoming `If-Match` headers (stripping weak prefixes `W/` and quotes) and raises `HTTP 412 Precondition Failed` if another device or session updated the item concurrently.
- **Sliding-Window Rate Limiter**: `backend/library/rate_limiter.py` enforces sliding-window limits on `/api/library/detect` (60/min), `POST /api/library` (30/min), `/api/share/capture` (30/min), `/api/library/{item_id}/enrich` (15/min), and `/api/library/lookup` (60/min), raising `HTTP 429 Too Many Requests` with a standard `Retry-After` header.
- **Retention Purge and File Upkeep**: `backend/library/upkeep.py` implements `purge_soft_deleted(days=30)` (`POST /api/library/purge`) to permanently remove soft-deleted records older than 30 days along with unlinking orphaned Markdown files, thumbnails, and media from disk. `hard_delete_item` handles complete filesystem unlinking.

## Mobile library

The mobile Library lives in `apps/web/src/mobile/` and mirrors the desktop
section with a liquid-glass iOS-style design (background `#F2F2F7`, ink
`#151517`, blue `#0B5FD9`/`#0A55C4`, delete red `#B3261E`, card radius 22,
sheet radius 28; see `docs/agent-context/FRONTEND.md` for token conventions).

| Piece | Path |
|---|---|
| List view | `apps/web/src/mobile/views/MobileLibrary.jsx` |
| Item detail | `apps/web/src/mobile/views/MobileLibraryItem.jsx` |
| Per-kind detail cards | `apps/web/src/mobile/views/LibraryTypeDetails.jsx` |
| Kind→screen mapping | `apps/web/src/mobile/views/libraryPresentation.js` |
| Kind detail screens | `apps/web/src/mobile/components/library/` (`PlaceScreen.jsx`, `ProductScreen.jsx`, `BookScreen.jsx`, `GameScreen.jsx`, `MovieScreen.jsx`, `VideoDetailScreen.jsx`, `PostArticleScreen.jsx`) |
| Map & geo engine | `apps/web/src/mobile/components/library/map/AmethystMap.jsx`, `geoEngine.js` |
| Entity dedup & social | `apps/web/src/mobile/components/library/entityDedup.js`, `apps/web/src/mobile/socialExtractor.js` |
| Shared UI primitives | `apps/web/src/mobile/components/libraryUi.jsx` |
| Styles | `apps/web/src/mobile/companion.css` (`lb-*` classes) |

Shared primitives in `libraryUi.jsx`: `CARD_EASE`, `GlassIconButton`,
`Segmented`, `ChipRow`, `SectionHead`, `BottomSheet`, `AddToCollectionSheet`.
The add-to-collection sheet toggles membership immediately through
`api.addLibraryListMember` / `api.removeLibraryListMember`
(`POST/DELETE /api/library/lists/{id}/members`). Design markup boards for this
revamp live in `docs/widget-playground/` reference material and follow the
"preview is the visual contract" rule.

Mobile Library UX invariants:
- **Strict `notes` invariant**: `item.notes` stores user-authored notes only, never post `caption` or `summary`.
- **Place map & fullscreen modal**: `PlaceScreen.jsx` renders an interactive `AmethystMap` with an expandable fullscreen modal; `geoEngine.js` uses a neutral empty fallback when coordinates are missing (never defaulting to a city).
- **Entity deduplication & navigation**: `entityDedup.js` (`dedupeEntityEntries`, `dedupeStoreLinks`, `foldSingleProductStoreLinks`, `buildFoundItemsForPost`) collapses duplicate entity/brand/store cards, drops self-referencing post entities and Google search stubs, and never defaults non-movies to `movie` (routing tools/websites/concepts to `note`); `MobileLibraryItem.jsx` resets `mainScrollRef` scroll position across entity and item transitions; `ProductScreen`, `BookScreen`, `GameScreen`, `PlaceScreen`, and `MovieScreen` support `Saved from` parent return via `onBackToParent` and external opening via `onOpenLink` / `openUrl` (with `ProductScreen`, `BookScreen`, `GameScreen`, and `PlaceScreen` falling back directly to `openUrl` and `MovieScreen` delegating via `onOpenLink`).

The item menu sheet rows (`.lb-act`) and the delete confirm dialog follow the
design boards; "Archive" is intentionally not wired — `LibraryPatch` has no
`archived` field (only conversations do).

## Thumbnail Resolution & Fallback Pipeline

Thumbnails across Mobile Library, Jump Back In cards, grid items, and collections follow a 4-tier authenticated pipeline (`apps/web/src/mobile/thumbnailLoader.jsx` and `linkPlatform.js`):
1. **Direct WebP/Data URLs & Local Files**: In-memory blob cache or local filesystem path.
2. **Platform & Media URL Extractions**: YouTube video IDs (`https://img.youtube.com/vi/{id}/hqdefault.jpg`), Instagram, and entity-level posters/backdrops.
3. **Open Provider Fallbacks**: Backend service (`backend/library/service.py`) automatically fetches open covers on creation or on-demand: TheMealDB for recipes without URLs, Wikipedia REST API and YouTube flat trailers for movies, OpenLibrary for books, and Steam for games. Agent metadata lookup (`backend/tools/builtin/library.py:lookup_library_metadata`) provides zero-key lookup for trailers, cast, director, and summaries.
4. **Host Thumbnail API with Token Authentication**: Remote mobile companions append `?token=...` via `appendAuthToken()` to `/api/library/{id}/thumbnail` so requests satisfy `RemoteCallerGuard`. MovieScreen and RecipeScreen feature high-res photo fallbacks and `CastAvatar` colored initial badges preventing blank placeholders.
5. **Instagram & Video Embed Fallbacks**: Instagram reels and videos populate iframe embed resources (`https://www.instagram.com/reel/{shortcode}/embed/`) so mobile clients can play media even when direct anonymous video downloads are blocked.
6. **Reel-to-Movie Navigation & Movie Detail Upgrades**: Reel shares retain video presentation as primary view with clean author header, summary, and "Found in this post" entity cards leading to `MovieScreen`. `MovieScreen` features a full-size poster lightbox modal, normalized watch progress states (`unstarted`, `in_progress`, `completed`), unified rating chips and cards (IMDb, Rotten Tomatoes, TMDB), curated trailers and extras, expand/collapse full cast with TMDB profile photos, similar movies with live TMDB posters, and real regional watch providers with TMDB provider logos and JustWatch deep links. Movie metadata, cast, trailers, providers, and recommendations come only from the live provider response; the mobile screen has no per-title preset or hardcoded fallback data.

## Settings & Cloud Integration

- Main Desktop Settings (`frontend/src/views/Settings.jsx`) integrates `LibraryCloudStorage.jsx` under the `library` section.
- Controls Google Drive sync, remote catalog migration status, auto-clustering smart collections (`POST /api/library/lists/auto-cluster`), and data retention purge (`POST /api/library/purge`, `POST /api/library/purge-media`).
- Mobile Companion (`frontend/src/mobile/views/MobileSettings.jsx`) exposes "Library & Saves" directly wiring to `LibrarySettingsScreen`.
- `LibrarySettingsScreen` provides real, non-mock controls: Gemini API key setup for `gemini-3.5-flash-lite`, auto-enrich toggle (`/settings/library`), live save counts (`/api/library/counts`), real JSON library export (`/api/library?limit=1000`), and media cache purge.

## Known issues

- Enrichment and indexing are asynchronous. A new item may be searchable before
  it is enriched, or enriched before vectors are written.
- A paywalled or blocked page produces a partial item. The detail view must
  show `capture_note` rather than an empty body.
- Vector search depends on a configured embedder. Without one, keyword search
  still works.
- The library UI is split across many components; check `Library.jsx` for which
  one owns a given state before editing a child.
- `backend/library/service.py` is the only writer. Routes that write items
  directly would bypass file creation and indexing.

## Related

- [DATABASE.md](../DATABASE.md)
- [DATA-FLOW.md](../DATA-FLOW.md) — capture and retrieval
- [sections/today.md](today.md) — library widgets
- [systems/storage.md](../systems/storage.md)
- [AGENT-SYSTEM.md](../AGENT-SYSTEM.md)

- `frontend/src/views/Library.jsx` supports `/library?item=<id>` deep-linking (opens item detail modal in `detailStack` and strips `item` param).
- `POST /api/library` (`backend/api/main.py`) skips automatic URL extraction (`is_note_with_body`) when `kind: "note"` or `extra_data.capture_mode` is sent with non-URL text (preserving `Source: [...](url)` markdown on extension highlights/quotes/notes for `LibraryService.log_manual`) and persists `extra_data`.
- Game metadata & UI skeletons (`GameScreen.jsx`, `PcGameDetail.jsx`, `PcLibraryCard.jsx`, `libraryUi.jsx`, `providers/game.py`, `providers/steam.py`): release status is derived from `release_status`/parsed `released` date instead of defaulting `unstarted` items to `'Upcoming'`; non-movie re-enrichment strips stale movie attributes; `links_resolver.py` discovers official tool/library URLs via `search_web` when `allow_web_search=True`.

_Last verified: 2026-12-12 · Legacy string `overview_block` normalization, integer item-id route converters, ephemeral multi-frame reel extraction, exhaustive breakdown note cards, `buildFoundItemsForPost`, non-movie routing, game status inference, enrichment shimmers, and web-search link resolution._
