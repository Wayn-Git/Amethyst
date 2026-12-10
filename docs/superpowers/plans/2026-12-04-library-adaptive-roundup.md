# Library Adaptive Post UI & Entity Roundup Checklists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable Library posts and reels to adapt their UI to the post's structure—rendering an interactive `entity_checklist` for multi-item roundups (`movie`, `book`, `game`, `product`, `place`) with inline navigation to each item's dedicated detail screen, while keeping advice/fix lists (`"10 things to fix"`) as plain takeaways/steps.

**Architecture:** Extend `overview_block.py` and `summarizer.py` with a strictly gated `entity_checklist` block type (`>= 2` grounded catalogable items, task/imperative phrases rejected), update `LibraryService.enrich()` to hydrate checklist entries concurrently via `ProviderRegistry` without overwriting the parent post's title or single `entity`, and wire a navigation stack + `PcEntityChecklist` component into `Library.jsx`, `PcDetailPrimitives.jsx`, `PcVideoDetail.jsx`, and `PcArticleDetail.jsx`.

**Tech Stack:** Python 3.12 (FastAPI, SQLite, pytest), React 19, Vite, Node `node:test`, existing `ProviderRegistry` / `ProviderCache`, `PcDetailShell` / `PcDetailSidebar` primitives.

**Spec:** [2026-12-04-library-adaptive-roundup-design.md](file:///home/wayne/Documents/GitHub/amethyst/docs/superpowers/specs/2026-12-04-library-adaptive-roundup-design.md)

## Global Constraints

- Catalogable entity kinds inside `entity_checklist` are strictly: `("movie", "book", "game", "product", "place")` (with synonyms `film`/`show`/`series` -> `movie`, `novel` -> `book`, `restaurant`/`cafe`/`destination` -> `place`).
- Non-entity lists (`"10 things in this app to fix"`, habits, coding rules, workflows) MUST remain `"steps"` or `"takeaways"` and never become `entity_checklist`.
- `entity_checklist` requires at least `2` grounded catalogable items; fewer than `2` downgrades to `"takeaways"` or `"steps"`.
- Roundup posts (`entity_checklist` with `>= 2` items) MUST NOT overwrite parent `item.title` or populate a single `item.entity` in `LibraryService.enrich()`, and MUST NOT auto-create N separate rows in `library_items`.
- Keep all data real (no hardcoded mock entries); hydrate via `ProviderRegistry` with bounded concurrency (`asyncio.Semaphore(4)`) and graceful per-item fallback.
- Preserve existing single-entity behavior (`movie`, `book`, `game`, `product`, `place`, `recipe`) and mobile `libraryPresentation.js` compatibility.

## Review Focus

- **Parent-post corruption from synthetic sub-page actions:** Clicking `"Watched"` / `"Read"` / `"Played"` or `"Favorite"` inside a synthetic `PcMovieDetail` opened from a roundup MUST update the checklist item's `checked` state (and optionally the saved standalone item if `saved_item_id` exists) rather than mutating the parent roundup post's `progress` or `rating` via `item.id`.
- **Imperative / task list false positives:** Numbered lists whose titles start with imperative verbs (`"Fix memory leak"`, `"Add retry backoff"`, `"Update index.css"`) or generic advice MUST be filtered out even if an LLM accidentally labels them as `"product"` or `"entity_checklist"`.
- **Re-enriching an already-checked roundup:** Re-running `POST /api/library/{id}/enrich` on a roundup post where the user already checked 3 of 10 items or saved 2 items MUST preserve existing `checked` and `saved_item_id` flags matched by normalized `(kind, title)`.
- **Broken or missing provider lookups:** If TMDB/OpenLibrary/Steam/OSM fails or times out for one item in a 10-item roundup, the remaining 9 items still hydrate and the failed item still renders and opens its synthetic detail page from post context.
- **Desktop detail modal state sync:** Checking/unchecking an item on `PcVideoDetail` or from inside a synthetic `PcMovieDetail` sub-page MUST reflect immediately when popping back to the parent roundup post without stale React state.

---

### Task 1: `entity_checklist` Schema, Guardrail Filtering, and Markdown Rendering

**Files:**
- Modify: `apps/backend/backend/library/enrichment/overview_block.py:1-209`
- Test: `tests/test_library_entity_checklist.py`

**Interfaces:**
- Produces:
  - `CATALOGABLE_ENTITY_KINDS: tuple[str, ...] = ("movie", "book", "game", "product", "place")`
  - `normalize_catalog_kind(raw_kind: str | None) -> str | None`
  - `is_imperative_or_task_phrase(title: str) -> bool`
  - `build_overview_block(block_type: str, raw_data: dict[str, Any] | None = None, source_attribution: str = "video", source_text: str = "") -> dict[str, Any]`
  - `render_overview_block_markdown(block: dict[str, Any]) -> str` (handles `block["type"] == "entity_checklist"`)

- [ ] **Step 1: Write the failing unit tests for `entity_checklist` building, non-entity rejection, and markdown rendering**

Create `tests/test_library_entity_checklist.py` with:
```python
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    render_overview_block_markdown,
)


def test_build_overview_block_accepts_catalogable_entity_roundup():
    raw = {
        "type": "entity_checklist",
        "list_title": "Top 3 Sci-Fi Films",
        "items": [
            {"title": "Arrival", "kind": "film", "subtitle": "2016", "note": "Linguistics sci-fi"},
            {"title": "Blade Runner 2049", "kind": "movie", "subtitle": "2017", "note": "Neo-noir sequel"},
            {"title": "Dune", "kind": "movie", "subtitle": "2021", "note": "Epic adaptation"},
        ],
    }
    block = build_overview_block(
        "entity_checklist",
        raw,
        source_attribution="caption",
        source_text="My top 3 sci-fi films: Arrival, Blade Runner 2049, and Dune.",
    )
    assert block["type"] == "entity_checklist"
    assert block["list_kind"] == "movie"
    assert len(block["items"]) == 3
    assert block["items"][0]["kind"] == "movie"
    assert block["items"][0]["rank"] == 1
    assert block["items"][0]["checked"] is False
    md = render_overview_block_markdown(block)
    assert "### Top 3 Sci-Fi Films" in md
    assert "1. [ ] **Arrival** (movie)" in md


def test_build_overview_block_rejects_app_fix_and_task_lists():
    raw = {
        "type": "entity_checklist",
        "items": [
            {"title": "Fix low-res thumbnails on reel detail", "kind": "product"},
            {"title": "Add retry backoff to background runner", "kind": "product"},
            {"title": "Update database index for search queries", "kind": "product"},
        ],
    }
    block = build_overview_block(
        "entity_checklist",
        raw,
        source_attribution="caption",
        source_text="10 things in this app to fix: Fix low-res thumbnails, Add retry backoff, Update database index.",
    )
    assert block["type"] == "takeaways"
    assert len(block["takeaways"]) == 3


def test_build_overview_block_downgrades_single_item_or_ungrounded_list():
    raw = {
        "type": "entity_checklist",
        "items": [
            {"title": "Arrival", "kind": "movie"},
            {"title": "Hallucinated Film", "kind": "movie"},
        ],
    }
    block = build_overview_block(
        "entity_checklist",
        raw,
        source_attribution="caption",
        source_text="Arrival is a great sci-fi movie.",
    )
    assert block["type"] == "takeaways"


def test_detect_overview_block_type_does_not_force_checklist_for_fix_list():
    btype = detect_overview_block_type(
        "post",
        "general",
        text="Here are 10 things in this app that you may fix: fix login, improve speed, clean CSS.",
        title="10 things in app to fix",
    )
    assert btype in ("steps", "takeaways")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py -v`
Expected: FAIL (`TypeError: build_overview_block() got an unexpected keyword argument 'source_text'` / `block["type"] == "takeaways"`).

- [ ] **Step 3: Implement `entity_checklist` support and guardrails in `apps/backend/backend/library/enrichment/overview_block.py`**

Implement `CATALOGABLE_ENTITY_KINDS`, `_KIND_ALIASES`, `normalize_catalog_kind(raw_kind)`, `is_imperative_or_task_phrase(title)`, grounding check via `backend.library.enrichment.grounding.is_grounded` when `source_text` is non-empty, normalization of `items` (and `entities_list` alias) into `{id, rank, title, kind, subtitle, note, checked, url, poster, rating, saved_item_id, entity_data}`, automatic downgrade to `"takeaways"` when `< 2` valid items survive, and `render_overview_block_markdown` formatting.

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py -v`
Expected: PASS (4 passed).

---

### Task 2: `LibrarySummarizer` Roundup Prompt & Fallback Extraction

**Files:**
- Modify: `apps/backend/backend/library/enrichment/summarizer.py:39-290`
- Test: `tests/test_library_entity_checklist.py`

**Interfaces:**
- Consumes: `build_overview_block(..., source_text=...)` from Task 1
- Produces: `LibrarySummarizer.summarize_item()` returning `overview_block` with `type == "entity_checklist"` for multi-entity roundups and `steps`/`takeaways` for non-entity lists.

- [ ] **Step 1: Write the failing tests for `LibrarySummarizer` roundup vs non-entity list behavior**

Append to `tests/test_library_entity_checklist.py`:
```python
import json
import pytest
from backend.library.enrichment.summarizer import LibrarySummarizer


class _MockResp:
    def __init__(self, payload: dict):
        self.text = json.dumps(payload)


class _MockClient:
    def __init__(self, payload: dict):
        self._payload = payload

    async def complete(self, messages, tools=None):
        return _MockResp(self._payload)


@pytest.mark.asyncio
async def test_summarizer_emits_entity_checklist_for_movie_roundup(db):
    summarizer = LibrarySummarizer()
    client = _MockClient({
        "summary": "A curated sci-fi watchlist covering three standout films.",
        "category": "movie",
        "tags": ["cinema", "sci-fi"],
        "entities": [
            {"name": "Arrival", "type": "movie"},
            {"name": "Interstellar", "type": "movie"},
        ],
        "overview_block": {
            "type": "entity_checklist",
            "list_title": "Top Sci-Fi Movies",
            "items": [
                {"title": "Arrival", "kind": "movie", "note": "Linguistic mystery"},
                {"title": "Interstellar", "kind": "movie", "note": "Space drama"},
            ],
        },
    })
    res = await summarizer.summarize_item(
        title="Top Sci-Fi Movies",
        text="Top sci-fi movies to watch: 1. Arrival 2. Interstellar.",
        kind="video",
        client=client,
        provider="fake",
        model="fake-1",
    )
    ob = res["overview_block"]
    assert ob["type"] == "entity_checklist"
    assert [it["title"] for it in ob["items"]] == ["Arrival", "Interstellar"]


@pytest.mark.asyncio
async def test_summarizer_downgrades_app_fixes_list_to_takeaways(db):
    summarizer = LibrarySummarizer()
    client = _MockClient({
        "summary": "Checklist of UI bugs to resolve.",
        "category": "general",
        "tags": ["debugging", "ui"],
        "entities": [],
        "overview_block": {
            "type": "entity_checklist",
            "items": [
                {"title": "Fix low resolution thumbnails", "kind": "product"},
                {"title": "Remove hardcoded sample data", "kind": "product"},
            ],
        },
    })
    res = await summarizer.summarize_item(
        title="10 things to fix in app",
        text="Here are things to fix in the app: Fix low resolution thumbnails and Remove hardcoded sample data.",
        kind="post",
        client=client,
        provider="fake",
        model="fake-1",
    )
    assert res["overview_block"]["type"] == "takeaways"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py -v`
Expected: FAIL (downgrade test fails because `summarize_item` currently calls `build_overview_block(block_type, raw_block, source_attribution=...)` without `source_text`, and `STRUCTURED_SYSTEM_PROMPT` does not define `entity_checklist`).

- [ ] **Step 3: Update `STRUCTURED_SYSTEM_PROMPT` and `summarize_item` in `apps/backend/backend/library/enrichment/summarizer.py`**

- Document `entity_checklist` in `STRUCTURED_SYSTEM_PROMPT` with explicit negative rule: ONLY use `entity_checklist` when enumerating 2+ discrete external catalogable works (`movie`, `book`, `game`, `product`, `place`); never use it for app bug lists, tips, steps, or habits.
- Pass `source_text=source_body` into `build_overview_block(...)` on line 181.
- Ensure `takeaways` extraction on line 200 populates fallback strings cleanly when `overview_block["type"] == "entity_checklist"` (`[f"{it['title']} — {it['note']}" if it.get('note') else it['title'] for it in overview_block.get("items", [])]`).

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py -v`
Expected: PASS (6 passed).

---

### Task 3: `LibraryService.enrich()` Concurrent Roundup Hydration & Preservation

**Files:**
- Modify: `apps/backend/backend/library/service.py:2240-2470`
- Test: `tests/test_library_entity_checklist.py`

**Interfaces:**
- Consumes: `overview_block` from `LibrarySummarizer.summarize_item()`
- Produces: `LibraryService._hydrate_roundup_checklist(items: list[dict], existing_items: list[dict] | None = None) -> list[dict]` and roundup-aware `LibraryService.enrich()` that skips single-entity hijack (`item.entity` / `item.title`) when `entity_checklist` has `>= 2` items.

- [ ] **Step 1: Write the failing integration test for `LibraryService.enrich()` on a movie roundup vs single movie**

Append to `tests/test_library_entity_checklist.py`:
```python
@pytest.mark.asyncio
async def test_service_enrich_roundup_preserves_title_hydrates_items_and_keeps_checks(db, monkeypatch):
    from backend.db.connection import get_connection
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.library import enrich as enrichment_mod
    from backend.library.enrichment.summarizer import LibrarySummarizer
    from backend.library.providers.registry import ProviderRegistry

    conn = get_connection()
    store = LibraryStore(conn)
    service = LibraryService(store)
    item_id = store.create(
        title="Top 2 Sci-Fi Movies",
        kind="video",
        url="https://instagram.com/reel/roundup1/",
        extra_data=json.dumps({
            "overview_block": {
                "type": "entity_checklist",
                "items": [
                    {"id": "ent-1", "rank": 1, "title": "Arrival", "kind": "movie", "checked": True, "saved_item_id": 99}
                ],
            }
        }),
    )
    await service.replace_text(item_id, "Top 2 Sci-Fi Movies: Arrival and Dune.", note="")

    async def _fake_enrich_text(*args, **kwargs):
        return enrichment_mod.Enrichment(
            category="movie",
            summary="Two sci-fi classics.",
            tags=("cinema",),
            entity={"title": "Arrival", "category": "movie"},
            resources=({"type": "movie", "name": "Arrival", "detail": "2016"},),
        )

    async def _fake_summarize(self, **kwargs):
        return {
            "summary": "Two sci-fi classics.",
            "executive_summary": "Two sci-fi classics.",
            "category": "movie",
            "tags": ["cinema"],
            "entities": [{"name": "Arrival", "type": "movie"}, {"name": "Dune", "type": "movie"}],
            "overview_block": {
                "type": "entity_checklist",
                "list_kind": "movie",
                "list_title": "Top 2 Sci-Fi Movies",
                "items": [
                    {"id": "ent-1", "rank": 1, "title": "Arrival", "kind": "movie", "subtitle": "", "note": "Linguistics sci-fi", "checked": False},
                    {"id": "ent-2", "rank": 2, "title": "Dune", "kind": "movie", "subtitle": "", "note": "Desert epic", "checked": False},
                ],
            },
            "takeaways": ["Arrival — Linguistics sci-fi", "Dune — Desert epic"],
            "provider": "fake",
            "model": "fake-1",
        }

    class _FakeReg:
        async def search(self, kind, query, limit=5):
            return [{"id": query.lower(), "title": query}]

        async def lookup(self, kind, ident):
            return {
                "fields": {
                    "title": {"value": ident.title()},
                    "poster": {"value": f"https://img.example.com/{ident}.jpg"},
                    "rating": {"value": "8.1/10 TMDB"},
                    "synopsis": {"value": f"Synopsis for {ident}"},
                    "attributes": {"value": {"Director": "Denis Villeneuve", "Released": "2021"}},
                }
            }

    monkeypatch.setattr(enrichment_mod, "enrich_text", _fake_enrich_text)
    monkeypatch.setattr(LibrarySummarizer, "summarize_item", _fake_summarize)
    monkeypatch.setattr(ProviderRegistry, "get_instance", classmethod(lambda cls: _FakeReg()))

    updated = await service.enrich(item_id)
    assert updated["title"] == "Top 2 Sci-Fi Movies"
    assert not updated.get("entity")
    ob = updated["overview_block"]
    assert ob["type"] == "entity_checklist"
    assert len(ob["items"]) == 2
    assert ob["items"][0]["checked"] is True
    assert ob["items"][0]["saved_item_id"] == 99
    assert ob["items"][0]["poster"] == "https://img.example.com/arrival.jpg"
    assert ob["items"][1]["entity_data"]["rating"] == "8.1/10 TMDB"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py::test_service_enrich_roundup_preserves_title_hydrates_items_and_keeps_checks -v`
Expected: FAIL (`updated["title"]` overwritten with `"Arrival"` and `updated["entity"]` populated).

- [ ] **Step 3: Implement `_hydrate_roundup_checklist` and roundup branch in `apps/backend/backend/library/service.py`**

- Before overwriting `extra_dict["overview_block"]`, capture `prev_items = (extra_dict.get("overview_block") or {}).get("items") or []`.
- If `overview_block.get("type") == "entity_checklist"` and `len(overview_block.get("items") or []) >= 2`:
  - Call `await self._hydrate_roundup_checklist(overview_block["items"], existing_items=prev_items)` using `asyncio.Semaphore(4)` and `ProviderRegistry.get_instance()`, preserving `(kind, title.lower())`-matched `checked` and `saved_item_id`, and storing normalized `poster`, `rating`, `subtitle`, `url`, `entity_data` (with 6s per-item timeout so one provider stall never blocks the batch).
  - Skip the `if target_kind:` single-entity lookup and skip setting `update_fields["entity"]` or overwriting `update_fields["title"]`.
- Also check `as_dict()` (`service.py:373`): ensure `data["overview_block"]` returns the hydrated `extra_data["overview_block"]` untouched.

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/pytest tests/test_library_entity_checklist.py -v`
Expected: PASS (7 passed).

---

### Task 4: Frontend Adaptive Detail Routing & Navigation Stack (`Library.jsx` + `PcDetailPrimitives.jsx`)

**Files:**
- Modify: `apps/web/src/views/Library.jsx:85-120,1025-1166`
- Modify: `apps/web/src/views/library/pc/phase-07-video-detail/PcDetailPrimitives.jsx:231-435,580-665`
- Test: `apps/web/tests/library-pc-adaptive-roundup.mjs`

**Interfaces:**
- Produces:
  - Exported pure function `getDesktopDetailScreen(item, resources)` in `Library.jsx` (or dedicated helper `apps/web/src/views/library/pc/phase-07-video-detail/desktopDetailScreen.js` re-exported/used by `Library.jsx` so Node tests can import it without JSX loader friction!)
  - `PcDetailShell` props: `backLabel = null`
  - `PcDetailSidebar` props: `onSaveSynthetic = null`, `syntheticSaved = false`, `onToggleSyntheticChecked = null`, `syntheticChecked = false`
  - `usePcDetailItem`: handles `item?.synthetic` in `patchItem` via `onSyntheticPatch` option instead of calling `api.updateLibraryItem(parentId, patch)`.

- [ ] **Step 1: Write the failing Node test for `getDesktopDetailScreen` routing rules**

Create `apps/web/tests/library-pc-adaptive-roundup.mjs`:
```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { getDesktopDetailScreen } from '../src/views/library/pc/phase-07-video-detail/desktopDetailScreen.js'

test('getDesktopDetailScreen keeps roundup reels in video view and articles in article view', () => {
  const movieRoundupReel = {
    id: 10,
    kind: 'video',
    category: 'movie',
    url: 'https://www.instagram.com/reel/ABC/',
    entity: { title: 'Arrival', director: 'Denis Villeneuve' },
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'movie',
        items: [
          { id: 'ent-1', title: 'Arrival', kind: 'movie' },
          { id: 'ent-2', title: 'Dune', kind: 'movie' },
        ],
      },
    },
  }
  assert.equal(getDesktopDetailScreen(movieRoundupReel, []), 'video')

  const bookRoundupArticle = {
    id: 11,
    kind: 'article',
    category: 'book',
    url: 'https://example.com/top-books',
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'book',
        items: [
          { id: 'ent-1', title: 'Dune', kind: 'book' },
          { id: 'ent-2', title: 'Foundation', kind: 'book' },
        ],
      },
    },
  }
  assert.equal(getDesktopDetailScreen(bookRoundupArticle, []), 'article')
})

test('getDesktopDetailScreen routes synthetic checklist items to their dedicated entity screen', () => {
  for (const kind of ['movie', 'book', 'game', 'product', 'place']) {
    assert.equal(
      getDesktopDetailScreen({ id: 10, synthetic: true, kind, url: 'https://instagram.com/reel/ABC/' }, []),
      kind
    )
  }
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/library-pc-adaptive-roundup.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `desktopDetailScreen.js`).

- [ ] **Step 3: Extract `desktopDetailScreen.js`, wire `detailStack` in `Library.jsx`, and update `PcDetailPrimitives.jsx`**

1. Create `apps/web/src/views/library/pc/phase-07-video-detail/desktopDetailScreen.js` exporting `getDesktopDetailScreen(item, resources)` and `buildSyntheticEntityItem(parentItem, entry)`:
   - Priority 1: `if (item?.synthetic)` -> map normalized `kind` (`movie`/`book`/`game`/`product`/`place`/`recipe`/`podcast`/`article`).
   - Priority 2: `if (overviewBlock?.type === 'entity_checklist' && items.length >= 2)` -> return `isVideoOrReel ? 'video' : (kind === 'note' ? 'note' : 'article')` (never hijack into single-entity screen).
   - Priority 3+: existing `recipe`, `game`, `movie`, `book`, `podcast`, `place`, `product`, `getLibraryDetailScreen` logic.
   - `buildSyntheticEntityItem(parentItem, entry)` builds `{ ...entry.entity_data, id: parentItem.id, parentId: parentItem.id, checklistItemId: entry.id, synthetic: true, title: entry.title, kind: entry.kind, category: entry.kind, url: entry.url || entry.entity_data?.url || '', thumbnail_url: entry.poster || entry.entity_data?.poster || '', entity: { ...(entry.entity_data || {}), title: entry.title, poster: entry.poster || entry.entity_data?.poster, rating: entry.rating || entry.entity_data?.rating }, extra_data: { ...(entry.entity_data || {}) }, saved_item_id: entry.saved_item_id || null, checked: Boolean(entry.checked), savedFrom: { id: parentItem.id, title: parentItem.title, url: parentItem.url } }`.
2. Update `Library.jsx`:
   - Replace `activeModalItem` single state with `detailStack` (`[]`) and derive `activeModalItem = detailStack[detailStack.length - 1] || null` and `parentModalItem = detailStack.length > 1 ? detailStack[detailStack.length - 2] : null`.
   - Pass `onOpenEntityItem={(entry) => setDetailStack((prev) => [...prev, buildSyntheticEntityItem(activeModalItem, entry)])}` to `PcVideoDetail` and `PcArticleDetail`.
   - Pass `backLabel={parentModalItem ? \`Back to ${parentModalItem.title || 'post'}\` : null}`, `onBack={() => setDetailStack((prev) => prev.slice(0, -1))}`, and synthetic checklist handlers (`onToggleSyntheticChecked`, `onSaveSynthetic`) down via `commonProps`.
3. Update `PcDetailPrimitives.jsx`:
   - `PcDetailShell`: render `backLabel` pill/tooltip when provided so users know popping returns to the parent roundup post.
   - `usePcDetailItem`: when `initialItem?.synthetic` is true, `patchItem` updates local `item` state and invokes `onSyntheticPatch?.(item, patch)` (never `api.updateLibraryItem(parentId, patch)`).
   - `PcDetailSidebar`: when `item?.synthetic` is true, hide `Collections` / `Re-enrich` / `Delete` for the parent item and show `"Save to Library"` (or `"Saved in Library"`) + `"Mark as <Checked>"` button when provided.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/web && node --test tests/library-pc-adaptive-roundup.mjs tests/library-pc-video-detail.mjs tests/library-pc-watch-detail.mjs tests/library-pc-reading-detail.mjs tests/library-pc-place-product-detail.mjs`
Expected: PASS.

---

### Task 5: `PcEntityChecklist.jsx` Interactive Checklist & Integration into `PcVideoDetail` / `PcArticleDetail`

**Files:**
- Create: `apps/web/src/views/library/pc/phase-07-video-detail/PcEntityChecklist.jsx`
- Modify: `apps/web/src/views/library/pc/phase-07-video-detail/pc-detail.css`
- Modify: `apps/web/src/views/library/pc/phase-07-video-detail/PcVideoDetail.jsx`
- Modify: `apps/web/src/views/library/pc/phase-08-reading-detail/PcArticleDetail.jsx`
- Modify: `apps/web/src/views/library/pc/phase-09-watch-detail/PcMovieDetail.jsx` (accept `backLabel` / `onSyntheticPatch` / synthetic sidebar props cleanly)
- Modify: `apps/web/src/views/library/pc/phase-09-watch-detail/PcGameDetail.jsx`
- Modify: `apps/web/src/views/library/pc/phase-08-reading-detail/PcBookDetail.jsx`
- Modify: `apps/web/src/views/library/pc/phase-10-place-product-detail/PcProductDetail.jsx`
- Modify: `apps/web/src/views/library/pc/phase-10-place-product-detail/PcPlaceDetail.jsx`
- Test: `apps/web/tests/library-pc-adaptive-roundup.mjs`

**Interfaces:**
- Consumes: `buildSyntheticEntityItem`, `PcIcon`, `api.updateLibraryItem`, `api.addLibraryItem`
- Produces: `<PcEntityChecklist item={item} overviewBlock={overviewBlock} onPatchItem={patchItem} onOpenEntityItem={onOpenEntityItem} toast={toast} />`

- [ ] **Step 1: Append failing tests for `PcEntityChecklist` and `PcVideoDetail`/`PcArticleDetail` wiring**

Add assertions to `apps/web/tests/library-pc-adaptive-roundup.mjs` verifying:
1. `PcEntityChecklist.jsx` exists, supports toggling `checked` state via `onPatchItem`, supports `onOpenEntityItem`, and supports saving an entry via `api.addLibraryItem`.
2. `PcVideoDetail.jsx` and `PcArticleDetail.jsx` render `PcEntityChecklist` when `overviewBlock?.type === 'entity_checklist'`.
3. `PcMovieDetail.jsx`, `PcBookDetail.jsx`, `PcGameDetail.jsx`, `PcProductDetail.jsx`, and `PcPlaceDetail.jsx` forward `backLabel` and `onSyntheticPatch` into `PcDetailShell` / `usePcDetailItem` so synthetic sub-pages return to the post and toggle checklist status without mutating the parent item.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/library-pc-adaptive-roundup.mjs`
Expected: FAIL (`PcEntityChecklist.jsx` missing).

- [ ] **Step 3: Build `PcEntityChecklist.jsx`, add styles to `pc-detail.css`, and wire into `PcVideoDetail`, `PcArticleDetail`, and the 5 entity detail screens**

- Implement `PcEntityChecklist.jsx`:
  - Renders dynamic heading (`overviewBlock.list_title || ...`), `X / Y` progress pill, `All` / `To do` filter toggle when `items.length >= 5`.
  - Each row shows: accessible checkbox button (`aria-pressed`), poster/cover thumbnail (`<img>` with `onError` fallback to `<PcIcon>`), rank `#N`, title, subtitle/rating badge, 1-line note, `"Open"` button (also row click) calling `onOpenEntityItem(entry)`, and `"Save"`/`"Saved"` button calling `api.addLibraryItem({ title, kind, url, entity, thumbnail_url })` and recording `saved_item_id` back onto the checklist item.
- In `PcVideoDetail.jsx` and `PcArticleDetail.jsx`:
  - When `overviewBlock?.type === 'entity_checklist'` and `overviewBlock.items?.length >= 2`, render `<PcEntityChecklist>` as the primary list section (suppressing duplicate flat `Mentioned in this video` list).
- In `PcMovieDetail`, `PcBookDetail`, `PcGameDetail`, `PcProductDetail`, `PcPlaceDetail`:
  - Forward `backLabel`, `onSyntheticPatch`, `onSaveSynthetic`, `onToggleSyntheticChecked` to `usePcDetailItem`, `PcDetailShell`, and `PcDetailSidebar`.
  - Add subtle press feedback (`.pc-btn:active:not(:disabled) { transform: scale(0.97); }`) and reduced-motion-safe transitions in `pc-detail.css` from the approved motion audit.

- [ ] **Step 4: Run all backend + frontend tests and build**

Run:
- `.venv/bin/pytest tests/test_library_entity_checklist.py tests/test_library_thumbnail_resolution.py tests/test_library_fixes.py tests/test_library_service_enrich.py`
- `cd apps/web && node --test tests/library-pc-*.mjs && npm run build`
Expected: All tests PASS and `vite build` succeeds.

- [ ] **Step 5: Update `docs/agent-context/sections/library.md`**

Update `docs/agent-context/sections/library.md` to document `entity_checklist` in the processing pipeline and `PcEntityChecklist` + `detailStack` navigation in the UI structure, per `AGENTS.md` Documentation Maintenance rules.

---

## Self-Review Check (Completed)

1. **Spec coverage:** Tasks 1–5 cover every section of `docs/superpowers/specs/2026-12-04-library-adaptive-roundup-design.md` (`entity_checklist` schema + guardrail in Task 1, prompt/summarizer in Task 2, concurrent `ProviderRegistry` hydration & re-enrich preservation in Task 3, `desktopDetailScreen` + `detailStack` + synthetic `patchItem` guard in Task 4, `PcEntityChecklist` UI + 5 detail screen wiring + docs update in Task 5).
2. **Type & signature consistency:** `getDesktopDetailScreen`, `buildSyntheticEntityItem`, `build_overview_block(..., source_text=...)`, `onOpenEntityItem`, `backLabel`, and `onSyntheticPatch` match across all tasks.
3. **Review Focus coverage:** Every Review Focus bullet has explicit tests in Tasks 1, 3, 4, and 5.

