# Library Context Extraction, Entity Routing & Breakdown Presentation Design

**Date:** 2026-12-09
**Scope:** Backend reel/post capture & enrichment + Mobile Library UI + Desktop PC Library UI

## Root Causes Addressed

1. **Non-movies routed to Movie page (`MovieScreen` / `PcMovieDetail`):**
   - `VideoDetailScreen.jsx` and `PostArticleScreen.jsx` push `item.entity` (the post's own metadata) into `foundItems` (`Found in this post`).
   - `backend/library/enrich.py:_clean_entity` omits `type` / `category`, causing `kind: 'entity'`.
   - `apps/web/src/mobile/components/library/entityDedup.js:buildSyntheticEntityItem` falls back to `'movie'` on both branches when `normalizeKind` is empty, opening `MovieScreen` with blank movie fields. Desktop `desktopDetailScreen.js` also falls back to `entry?.kind || 'movie'`.
2. **Duplicate cards:**
   - `VideoDetailScreen.jsx` renders both `Found in this post` (`foundItems`) and `Mentioned in this video` (`mentionedEntities`) from overlapping data.
   - `item.entity` (representing the item itself) duplicates entries in `resources`, and domain/brand variants (e.g. `Stillform` vs `stillform.com` vs Google search stub) are not merged.
3. **Incomplete list/library extraction (2–5 of 20 items, 1 of 5 libraries):**
   - `backend/library/reels.py:_open` uses `dest=None`, leaving `reel.video_path = None`. `_process_video` skips multi-frame extraction (`if reel.video_path ...`), so `service.py` falls back to reading 1 static thumbnail.
   - `backend/library/enrichment/summarizer.py` caps `takeaways` to `3-5` bullets and excludes tools/libraries/websites/tips from exhaustive extraction.
4. **Inaccurate tool/library/person link resolution:**
   - `links_resolver.py` + `AppProvider` run blind `GitHubProvider.search` for any `app`/`tool` entity and lack a `person` entity type, attaching unrelated GitHub repos or emitting `google.com/search` stubs into entity cards.
5. **Fragmented `"Laws & Principles"` per-item copy cards:**
   - `shareQueue.js` + `GenerativeSummaryCard.jsx` split numbered tips/laws into `"Laws & Principles"` cards with per-item copy buttons plus a duplicate `"Key takeaways"` card.

## Target Behavior

1. **Ephemeral Multi-Frame Extraction (Zero Persistent Video):**
   - `ReelCapture._process_video` samples 8–12 frames ephemerally from `reel.direct_video_url` (or a temporary file inside `scratch`, unlinked in `finally:`) when `reel.video_path` is `None`. Preserves zero persistent `.mp4` policy.
2. **Exhaustive Context-Aware Enrichment:**
   - `summarizer.py` & `shareQueue.js`: when a post enumerates a list (e.g. "20 ways...", "5 UI libraries", "10 laws..."), extract **all** items without a 3–5 truncation cap.
   - `overview_block.py`: preserve full list content cleanly (`steps`, `takeaways`, or `entity_checklist` including `tool`/`library`/`website`/`repo` roundups where appropriate).
   - `_clean_entity`: stamp `type` / `category` explicitly (never untyped `'entity'`).
   - `links_resolver.py` & `app_provider.py`: add `person` type (no GitHub/app search for people); check `KNOWN_TOOL_URLS` and extracted source URLs first; only accept GitHub search matches when exact/strong repo match exists and never attach unrelated repos; strip `google.com/search` stubs from entity cards.
3. **Unified Summary + Full Breakdown Note Card (Mobile & Desktop):**
   - Render **Executive Overview** (scannable summary + `Copy`) and one **Breakdown / Notes** card displaying all numbered ways, laws, principles, or steps together cleanly with one-tap `Copy` (replacing per-item `"Laws & Principles"` copy cards and eliminating duplicated `"Key takeaways"`).
4. **Deduplicated `"Found in this post"` & Safe Routing (Mobile & Desktop):**
   - Remove the duplicate `"Mentioned in this video"` section on `VideoDetailScreen.jsx`.
   - Exclude the post's own primary subject (`item.entity` matching `item.title` or single-subject screens) from `"Found in this post"`.
   - Collapse domain/brand duplicates (`Stillform` / `stillform.com`) and filter out `google.com/search` stubs.
   - Remove the `'movie'` default fallback in `entityDedup.js` and `desktopDetailScreen.js`: only open `MovieScreen`/`PcMovieDetail` for explicit `movie`/`film`/`show`/`series`/`tv`/`anime`. Non-media tools/websites/concepts open their verified external URL directly or a clean `note` view (`NoteChecklistScreen` / `PcNoteDetail`) with full context and save controls.
