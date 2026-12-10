# Library Adaptive Post UI & Curated Entity Roundup Checklists

**Date:** 2026-12-04
**Status:** Draft for Review
**Scope:** Desktop & backend Library enrichment, adaptive detail routing, curated entity roundup checklists (`movie`, `book`, `game`, `product`, `place`), and inline synthetic entity detail navigation.

---

## 1. Problem Statement

Saved posts and reels vary widely in structure:

1. **Single-entity posts** focus on one movie, book, game, product, place, or recipe.
2. **Curated entity roundup posts** ("Top 10 Sci-Fi Movies", "5 Cozy Indie Games", "7 Best Desk Gadgets", "Must-Read Books") list multiple distinct catalogable works.
3. **Advice / action / fix lists** ("10 things in this app to fix", "7 habits", "5 debugging tips") contain numbered tips or steps, **not** catalogable media/products.

Currently, Amethyst handles (2) poorly across both extraction and UI:
- `backend/library/enrichment/overview_block.py` only models `ingredients_and_steps`, `places_and_tips`, `pros_and_cons`, `steps`, and `takeaways`.
- `backend/library/service.py:enrich()` runs single-entity provider lookup (`target_kind`) even when a post mentions multiple works, overwriting `item.entity` and sometimes `item.title` with the first matched item and discarding the rest of the list.
- `apps/web/src/views/Library.jsx:getDesktopDetailScreen()` routes any reel/post with single-entity attributes directly into `PcMovieDetail` / `PcBookDetail` / `PcGameDetail` / `PcProductDetail`, hiding the post context and failing to show the list.
- `PcVideoDetail.jsx` and `PcArticleDetail.jsx` only render flat `Mentioned in this video` rows with a `Save` button—no completion checkboxes, no per-item ratings/covers, and no click-through to each item's dedicated detail screen.

---

## 2. Goals & Non-Goals

### Goals
1. **Adapt the UI to the post's actual structure** rather than forcing every post into one template or hijacking a roundup into a single entity card.
2. **Introduce `entity_checklist` (`overview_block.type = "entity_checklist"`)** for multi-entity roundups covering `movie`, `book`, `game`, `product`, and `place` items.
3. **Strictly exclude non-entity lists** (e.g., "10 things in this app to fix", "5 productivity habits", engineering tips) from `entity_checklist`; those remain `takeaways` or `steps`.
4. **Hydrate each roundup item** with cached provider metadata (`poster`/`cover`, `rating`, `year`/`author`/`price`, `synopsis`, `attributes`, `actions`, `where_to_watch`, `trailers`, `similar`) so every row is informative and opens a complete dedicated detail page (`PcMovieDetail`, `PcBookDetail`, `PcGameDetail`, `PcProductDetail`, `PcPlaceDetail`).
5. **Support interactive checklist state & navigation stack** on Desktop: users can check/uncheck items on the post, open any item's dedicated detail view inline (`Back to <Post Title>`), and optionally save individual items into their main Library grid.

### Non-Goals
- Do not auto-create N separate rows in `library_items` or auto-create a collection on capture (the roundup remains one Library item unless the user explicitly clicks `Save`).
- Do not redesign existing single-entity detail pages (`PcMovieDetail`, `PcBookDetail`, `PcGameDetail`, `PcProductDetail`, `PcPlaceDetail`, `PcRecipeDetail`).
- Do not modify Mobile (`apps/web/src/mobile/`) in this pass beyond keeping `libraryPresentation.js` / API payloads backward-compatible (desktop PC detail views are the target).

---

## 3. Architecture & Data Model

### 3.1 `overview_block.type = "entity_checklist"`

Extend `backend/library/enrichment/overview_block.py` with a new block type `"entity_checklist"`:

```json
{
  "type": "entity_checklist",
  "attribution": "caption and transcript",
  "list_kind": "movie",
  "list_title": "Top 10 Sci-Fi Movies",
  "items": [
    {
      "id": "ent-1",
      "rank": 1,
      "title": "Arrival",
      "kind": "movie",
      "subtitle": "Denis Villeneuve · 2016",
      "note": "Linguistics-driven sci-fi drama mentioned at #1.",
      "checked": false,
      "url": "https://www.themoviedb.org/movie/329865",
      "poster": "https://image.tmdb.org/t/p/w500/...",
      "rating": "7.9/10 TMDB",
      "saved_item_id": null,
      "entity_data": {
        "title": "Arrival",
        "subtitle": "Denis Villeneuve · Sci-Fi",
        "rating": "7.9/10 TMDB",
        "synopsis": "...",
        "poster": "https://image.tmdb.org/t/p/w500/...",
        "backdrop": "https://image.tmdb.org/t/p/w1280/...",
        "actions": [],
        "attributes": { "Director": "Denis Villeneuve", "Released": "2016" }
      }
    }
  ]
}
```

Supported `kind` values inside `entity_checklist` are strictly catalogable entities:
`CATALOGABLE_ENTITY_KINDS = ("movie", "book", "game", "product", "place")`.

Any normalized synonym (`film`, `show`, `series` -> `movie`; `novel` -> `book`; `restaurant`, `cafe`, `destination` -> `place`) maps into one of those 5 canonical kinds.

### 3.2 Guardrail: Distinguishing Entity Roundups from Advice/Task/Fix Lists

Two-stage gate prevents misclassifying "10 things in this app to fix" or "5 UI improvements" as an entity checklist:

1. **Prompt-level strict typing** (`LibrarySummarizer` in `backend/library/enrichment/summarizer.py`):
   - Instruct the LLM to emit `"overview_block": {"type": "entity_checklist", "items": [...]}` **only** when the source text enumerates 2+ named, external catalogable works/items (`movie`, `book`, `game`, `product`, `place`). (`build_overview_block` also accepts `"entities_list"` as an alias normalized into `"items"`.)
   - Explicitly instruct that bug lists, feature backlogs, advice, workflows, habits, code rules, or "10 things to fix" MUST use `"type": "steps"` or `"type": "takeaways"` with an empty `entities_list`.
2. **Deterministic backend validation** (`detect_overview_block_type` & `build_overview_block` in `overview_block.py`):
   - `entity_checklist` requires **at least 2** grounded items whose normalized `kind` is in `CATALOGABLE_ENTITY_KINDS`.
   - Reject entries that look like generic imperative sentences/tasks (e.g., > 80 chars, starting with imperative verbs like `Fix `, `Add `, `Check `, `Update `, `Remove `, `Avoid `, `Make sure `, or matching task/fix phrasing when no catalogable entity kind is verified).
   - If fewer than 2 valid catalogable items remain after grounding and filtering, automatically downgrade `block_type` to `"steps"` or `"takeaways"` so no broken/bogus checklist renders.

### 3.3 Backend Enrichment & Provider Hydration (`backend/library/service.py`)

In `LibraryService.enrich()`:

1. **Exhaustive extraction without truncation:**
   - Pass all `sum_res` `entity_checklist` items through `filter_grounded_entities` so only entities grounded in the source text/caption/transcript survive.
2. **Single-entity vs Roundup branch:**
   - Compute `is_roundup = (overview_block.get("type") == "entity_checklist" and len(overview_block.get("items") or []) >= 2)`.
   - **When `is_roundup` is `True`:**
     - **Skip** single-entity `reg.lookup`/`reg.search` hijack and **do not** overwrite `row["title"]` or populate a single `item.entity`.
     - **Hydrate each checklist item** (up to 15 items, bounded `asyncio.Semaphore(4)` concurrency, using `ProviderRegistry.get_instance()` + `ProviderCache`) by searching/looking up `(item["kind"], item["title"])`.
     - Populate `poster`, `rating`, `subtitle`, `url`, and `entity_data` on each checklist entry without failing the whole enrichment if one lookup misses.
     - Store `extra_dict["overview_block"]` and also mirror `extra_dict["mentioned"]` (or keep `overview_block.items` as primary source of truth) so existing readers and search indexing see every named work.
   - **When `is_roundup` is `False`:**
     - Preserve existing single-entity provider enrichment (`target_kind`) for single movie/book/game/product/place/recipe posts.
3. **Markdown rendering (`render_overview_block_markdown`):**
   - Render `entity_checklist` as a numbered Markdown list (`1. [ ] **Title** (kind) — note`) so the `.md` vault file (source of truth per ADR-0004) stays human-readable and full-text searchable.

### 3.4 Persistence of Checklist Toggles

- Frontend toggles `checked` state on `overview_block.items[idx]` and persists via existing `PATCH /api/library/{id}` (`updateLibraryItem`), sending updated `extra_data` (preserving `If-Match` / existing `extra_data` keys).
- Saving an item individually via `POST /api/library` sets `saved_item_id` on that checklist entry inside `extra_data.overview_block.items` (and passes pre-fetched `entity` + `thumbnail_url` so the newly saved item immediately has rich metadata and cover art).

---

## 4. Frontend Adaptive Routing & UI Design

### 4.1 Adaptive Detail Routing (`apps/web/src/views/Library.jsx`)

Refactor `getDesktopDetailScreen(item, resources)` out of the inline JSX IIFE into a pure exported helper (testable by Node tests) with explicit priority:

1. **Synthetic sub-item (`item.synthetic === true`):**
   - Route directly by the item's own `kind` (`movie` -> `PcMovieDetail`, `book` -> `PcBookDetail`, `game` -> `PcGameDetail`, `product` -> `PcProductDetail`, `place` -> `PcPlaceDetail`).
2. **Roundup post (`extra_data.overview_block.type === 'entity_checklist'` with `items.length >= 2`):**
   - Route to the post's native container (`PcVideoDetail` for reels/videos, `PcArticleDetail` for articles/posts/threads), **never** hijacked into a single `PcMovieDetail` / `PcGameDetail` / etc.
3. **Single-entity & standard items:**
   - Keep existing `recipe` / `game` / `movie` / `book` / `podcast` / `place` / `product` / `video` / `article` / `note` routing.

### 4.2 Navigation Stack (`Library.jsx` + Detail Shells)

Maintain a clean navigation stack in `Library.jsx`:
- `detailStack`: array of items `[parentPost, syntheticChild]` (depth 1 for normal open, depth 2 when clicking a checklist entity from a roundup post).
- Passing `backLabel={parentItem ? \`Back to ${parentItem.title}\` : 'Library'}` to `PcDetailShell` (`PcDetailPrimitives.jsx`) so the back button pops the stack back to the roundup post instead of closing the modal back to the grid.
- Passing `onOpenEntityItem(checklistEntry)` to `PcVideoDetail` and `PcArticleDetail`, which constructs a `synthetic: true` item pre-loaded with `checklistEntry.entity_data`, `checklistEntry.poster`, `checklistEntry.kind`, and `savedFrom: item`.
- When viewing a `synthetic` detail page (`PcMovieDetail`, `PcBookDetail`, `PcGameDetail`, `PcProductDetail`, `PcPlaceDetail`), `PcDetailSidebar` / header actions adapt cleanly:
  - Hide destructive `Delete` on synthetic views (or show `"Save to Library"` primary action if not yet saved, or `"Open Saved Item"` if `saved_item_id` exists).
  - Allow toggling the parent post's checklist completion directly from the sub-page (`"Watched"`, `"Read"`, `"Played"`, `"Bought"`, `"Visited"`).

### 4.3 Interactive Entity Checklist UI (`PcEntityChecklist.jsx`)

Create a shared component `apps/web/src/views/library/pc/phase-07-video-detail/PcEntityChecklist.jsx` used by both `PcVideoDetail.jsx` and `PcArticleDetail.jsx`:

- **Header:** Dynamic title matching the list (`e.g. "Movies in this video" / "Books in this post" / "Recommended products"`), progress counter pill (`3 / 10 checked`), and filter toggle (`All` / `Unchecked` when >= 5 items).
- **Row layout:**
  - Interactive checkbox button (toggles `checked` optimistically and persists to `extra_data`).
  - Crisp `44×60` (poster) or `48×48` (square product/game) thumbnail with kind-specific fallback icon.
  - Rank badge (`#1`), title, subtitle (`Director · Year`, `Author`, `Price`, `Rating`), and concise 1-line note from the post.
  - Actions: `"Open"` / row click -> pushes dedicated `Pc*Detail` screen onto `detailStack`; `"Save"` -> saves standalone Library item (or `"Saved"` badge if already saved).
- **Non-roundup fallback:**
  - Posts without `entity_checklist` keep `Executive overview` + `Summary / Key Takeaways` (or `Steps` / `Pros & Cons` / `Places & Tips`) and only show `Mentioned` rows if single secondary references exist.

---

## 5. Error Handling & Edge Cases

- **Missing LLM / Offline Fallback:** In `_extractive_fallback` (`summarizer.py`), parse numbered/bulleted lists only into `entity_checklist` if items match known entity links or `ProviderRegistry` patterns; otherwise default safely to `takeaways`/`steps` so offline capture never misclassifies advice lists.
- **Provider lookup timeouts / misses:** Hydrate checklist items concurrently with per-item try/except and short timeouts; a missing provider match still renders the row with its title, note, and kind fallback icon, and clicking it still opens the dedicated `Pc*Detail` page using the post's extracted context.
- **Legacy saved items:** Items enriched before this change without `entity_checklist` continue rendering cleanly; clicking `Re-enrich` upgrades eligible roundup posts in place.

---

## 6. Testing Strategy

1. **Backend unit & integration tests (`tests/test_library_entity_checklist.py`):**
   - `detect_overview_block_type` + `build_overview_block` distinguish `"Top 10 Movies to Watch"` (`entity_checklist`) from `"10 Things in Amethyst to Fix"` (`steps`/`takeaways`).
   - `LibraryService.enrich()` with mocked `LibrarySummarizer` + `ProviderRegistry` does **not** overwrite parent `title` or collapse into one `entity` when `entity_checklist` has >= 2 items, and hydrates per-item `poster`/`rating`/`entity_data`.
   - Single-movie post still populates `item.entity` as before.
   - `render_overview_block_markdown` formats `entity_checklist` cleanly.
2. **Frontend tests (`apps/web/tests/library-pc-adaptive-roundup.mjs`):**
   - `getDesktopDetailScreen` routes `entity_checklist` reels to `video`, `entity_checklist` articles to `article`, and `synthetic` checklist entries to `movie` / `book` / `game` / `product` / `place`.
   - `PcEntityChecklist.jsx` and `PcVideoDetail.jsx` / `PcArticleDetail.jsx` contain no hardcoded sample strings, wire checklist persistence (`api.updateLibraryItem`) and entity saving (`api.addLibraryItem`), and support `onOpenEntityItem`.
3. **Full verification:**
   - `pytest` on new and existing library tests, `node --test` on PC detail tests, and `cd apps/web && npm run build`.
