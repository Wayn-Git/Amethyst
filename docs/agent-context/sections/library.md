# Library

The knowledge vault at `/library`: capture anything with a URL, store the text
as a Markdown file, enrich it, index it, and search it by keyword or meaning.

**Verified 2026-12-26 · Generalized Library Intelligence (`feat/library-intelligence`) across PC backend + mobile UI.**

## Entry points

| Layer | Path |
|---|---|
| Desktop View | `apps/web/src/views/Library.jsx` (`apps/web/src/views/library/`) |
| Mobile Views | `apps/web/src/mobile/views/MobileLibrary.jsx`, `MobileLibraryItem.jsx`, `libraryPresentation.js`, `mapSavedPipelineItem.js` |
| Mobile Components | `apps/web/src/mobile/components/library/` (`FoundInPostSection.jsx`, `NoteChecklistScreen.jsx`, `GenerativeSummaryCard.jsx`, `generativeSummary.js`, `entityDedup.js`, `LibrarySearchScreen.jsx`, `librarySearchUtils.js`, `FilterSortSheet.jsx`, `TagManagerSheet.jsx`) |
| Client | `apps/web/src/api.js` → `api.library`, `api.libraryItem`, `api.addLibraryItem`, `api.enrichLibraryItem`, `api.browseLibraryTags`, `api.browseLibraryCreators`, `api.browseLibrarySources`, `api.browseLibraryDates`, `api.repairLibrary`, `api.libraryCounts`, `api.libraryResume`, `api.libraryDetect`, `api.libraryBulk*`, `api.libraryKeys`, `api.librarySync*` |
| Routes | `apps/backend/backend/api/main.py` (`/api/library*`, `/api/library/browse/{tags,creators,sources,dates}`, `/api/library/repair`, `/api/library/sync/*`) |
| Service & Store | `apps/backend/backend/library/service.py`, `store.py`, `query.py`, `tag_utils.py`, `markdown_utils.py`, `repair.py` |
| Enrichment & Media | `apps/backend/backend/library/enrich.py`, `reels.py`, `enrichment/{summarizer,json_repair,classification,links_resolver,web_research,quota}.py`, `media/vision.py` |
| Retrieval | `apps/backend/backend/retrieval/` |
| Tables | `library_items`, `library_lists`, `library_list_members`, `library_extracted_links`, `library_tags`, `library_item_tags`, `library_creators`, `library_sources`, `library_items_fts` |

## UI structure

- Left rail (`LibraryTagRail.jsx`): Library / Favorites / Reminders navigation, custom/smart collections (`library_lists`), app sources (`youtube`, `x`, `instagram`, `pinterest`, etc.), topic/tag filter search + pills, and Settings shortcut (`navigate('/settings')`).
- Unified command header & toolbar (`LibraryToolbar.jsx`): format pill track (`All`, `Video`, `Article`, `Post`, `Note`), search box (`Ctrl/Cmd+K`), Filter popover (`Added this week`, `Unread only`, `Has notes`), Sort selector (`Newest`, `Oldest`, `Top rated`), Grid/List view toggle, Google Drive sync button, and Organize dropdown (`Auto-Cluster`, tag/list management).
- Grid and list views: `LibraryGrid.jsx` renders date-grouped sections of `LibraryCard.jsx` in responsive 1–4 CSS `column-count` masonry (`.lib-bento-grid`), plus `LibraryListView.jsx` + `LibraryRow.jsx` stream rows and `LoadMoreSentinel` infinite pagination.
- Detail modal (`LibraryDetailModal.jsx` with `detailStack` navigation in `Library.jsx` and `/library?item=<id>` deep-linking): 3-region studio view (resizable left media/player column, center hero/progress/reminder/tabs/summary/resources/outbound links/transcripts/private notes workbench, right rating/tags/collections/notes inspector).
- Visual styling: keeps the dark (`#111112` canvas, `#171718` card surface, `#1D1D1F` inset, `#3B82F6` cobalt accent) and light (`#FFFFFF` / `#F4F4F6` / `#2563EB`) design tokens, `10px` card radii, frosted dropdowns, `:focus-visible` outlines, and `prefers-reduced-motion` safeguards in `library.css` and `library-detail.css`.
- Secondary modals: `AddContentModal`, `CreateListModal`, `MergeListsModal`, `ManageListsModal`, `ExportPlaylistModal`, `AskChatModal`, `LibraryShortcutsModal`, and `SharePanels`.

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
| Browser extension | `apps/extension/` → `POST /api/library`, `DELETE /api/library/{id}`, `GET/POST /api/library/lists`, `GET /api/library/tags`, plus `/library?item=<id>` deep-link |
| Browser bookmarks | `amethyst bookmarks sync` |
| Instagram | relay → `backend/library/reels.py` |
| Agent | `log_library_item`, `search_library` tools (`backend/tools/builtin/library.py`) |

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
- Playback uses native `<video>` served by `/api/library/{id}/media`, carousel slide frames (`/api/library/{id}/slides/{idx}`), or platform embeds.
- Legacy video files can be cleaned up using `POST /api/library/purge-media` (`LibraryService.purge_legacy_video_files`).
- `apps/backend/backend/library/enrich.py` + `enrichment/{summarizer,json_repair,classification,links_resolver}.py` run structured LLM summarization (`max_tokens >= 8192`), 1-turn JSON continuation & balanced prefix repair, 429/410/placeholder cascade across configured providers, non-film `"cinematic"` context guards (`is_genuine_movie_context`), zero-key registry resolvers (Modrinth, PyPI, npm, GitHub, HuggingFace, arXiv, Steam) + SSRF-safe contextual web search verification (`url_verified` + `search_url`, no `.com` TLD guessing).
- `markdown_utils.py` preserves all raw `## Caption` / `## Transcript` / `## Visual Content` / `## Slide Analysis` sections across frontmatter updates and `re_extract=True`; `tag_utils.py` + `repair.py` keep `library_items.tags` 1:1 synced with `library_tags`/`library_item_tags` and repair legacy YAML/tag/movie rows idempotently (`POST /api/library/repair`).
- Mobile detail views (`VideoDetailScreen`, `PostArticleScreen`) display full expanded summaries (`GenerativeSummaryCard`) and unified bottom **"Found in this post"** cards (`FoundInPostSection.jsx`) opening into rich `NoteChecklistScreen` child notes with specs, verified links, and idempotent 1-tap **"Save to Library"** (`source_ref`).
- PC detail views (`apps/web/src/views/library/pc/` — `PcDetailPrimitives.jsx`, `PcVideoDetail.jsx`, `PcArticleDetail.jsx`, `PcNoteDetail.jsx`, `PcGameDetail.jsx`, `PcEntityChecklist.jsx`, `PcLibraryCard.jsx`, `desktopDetailScreen.js`) share `entityDedup.js` (`buildFoundItemsForPost`, `buildSyntheticEntityItem`, `buildLibraryNotePayload`) and `linkIcons.jsx` (`RealLinkIcon`) with Mobile for unified **Found in this post** cards, parent attributions, rich notes/specs/links, and brand/site icons.
- `sync_engine.py` and `apps/web/src/mobile/collectionsSync.js` export and ingest sharded Drive catalogs (`library-catalog.json` v2 manifest + `library-catalog.part-*.json` <= 520 KB, omitting inline base64 blobs and transient `evidence`) while preserving `entity`, `extra_data`, `checklist`, `summary_fields`, and enrichment metadata.
- `GET /api/library` returns pre-slice `filtered_total` and supports `#tag` search + multi-tag intersection; `LibrarySearchScreen.jsx` wires `Tags`, `Creators`, `Sources`, and `Date saved` to `/api/library/browse/*` with local fallback.
- Polling in `Library.jsx` updates grid cards and any open detail modal when background processing finishes.
- `backend/retrieval/indexer.py` chunks and indexes. `search.py` combines
  keyword and vector candidates.
- `POST /api/library/{id}/reindex` rebuilds one item; `POST /api/library/{id}/enrich` re-runs enrichment.
- Enrichment uses configured provider keys / `load_library()` settings (`GET/POST /api/library/keys`, `backend/config.py:get_default_library_model`).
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

## Link unshortening and outbound references

- `backend/web/reader.py` performs shortlink redirect resolution (for `t.co` links) during reading/fetching.
- `backend/library/links.py` harvests, normalizes, strips tracking query params, and deduplicates outbound references per item in `library_extracted_links`, while `curate_extracted_links` filters internal CDN URLs and bare platform roots for `GET /api/library/links`.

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
3. **YouTube / Social Thumbnails**: Platform thumbnail extraction for video links and captured reel frames.
4. **Host Thumbnail API with Token Authentication**: Remote mobile companions append `?token=...` via `appendAuthToken()` to `/api/library/{id}/thumbnail` so requests satisfy `RemoteCallerGuard`. MovieScreen and RecipeScreen feature high-res photo fallbacks and `CastAvatar` colored initial badges preventing blank placeholders.
5. **Instagram & Video Embed Fallbacks**: Instagram reels and videos populate iframe embed resources (`https://www.instagram.com/reel/{shortcode}/embed/`) so mobile clients can play media even when direct anonymous video downloads are blocked.
6. **Reel-to-Movie Navigation & Movie Detail Upgrades**: Reel shares retain video presentation as primary view with clean author header, summary, and "Found in this post" entity cards leading to `MovieScreen`. `MovieScreen` features a full-size poster lightbox modal, normalized watch progress states (`unstarted`, `in_progress`, `completed`), unified rating chips and cards (IMDb, Rotten Tomatoes, TMDB), curated trailers and extras, expand/collapse full cast with TMDB profile photos, similar movies with live TMDB posters, and real regional watch providers with TMDB provider logos and JustWatch deep links. Movie metadata, cast, trailers, providers, and recommendations come only from the live provider response; the mobile screen has no per-title preset or hardcoded fallback data.

## Settings & Cloud Integration

- Main Desktop Settings (`frontend/src/views/Settings.jsx`) integrates `LibraryCloudStorage.jsx` under the `library` section.
- Controls Google Drive sync, remote catalog migration status, auto-clustering smart collections (`POST /api/library/lists/auto-cluster`), and legacy video cache cleanup (`POST /api/library/purge-media`).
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
- `POST /api/library` (`backend/api/main.py`) handles URL captures (`capture_url`), notes (`log_manual`), and uploads via `LibraryService`.

_Last verified: 2026-12-15 · Desktop Library (`LibraryTagRail`, `LibraryToolbar`, `LibraryGrid`, `LibraryCard`, `LibraryListView`, `LibraryDetailModal`) and `backend/library/` restored to pre-Phase-0 (`b5202faf`) while preserving existing dark/light visual styling tokens and Mobile Library._
