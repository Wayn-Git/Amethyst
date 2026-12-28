# Library Intelligence, Multimodal Extraction, Entity Notes & Tag Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Overhaul Amethyst's Library extraction, summarization, link resolution, classification, per-item bottom notes, and tag search across all content domains, platforms, and formats (backend engine + mobile parity + connected Android ADB verification).

**Architecture:** Approach A unifies the PC backend (`apps/backend/backend/library/` and `runtime/providers/`) as the canonical multimodal extraction, JSON continuation/repair, registry/web link verification, normalized tag/FTS5 search, and idempotent repair engine, while aligning mobile JS (`apps/web/src/mobile/`) to the exact same structured schema, token budgets, negative classification guards, rich per-item bottom cards, and 1-tap "Save to Library" child-note flow. Every rule is domain-agnostic so videos, reels, carousels, threads, articles, papers, tutorials, recipes, travel guides, software roundups, and media items work consistently.

**Tech Stack:** Python 3.11+ (FastAPI, SQLite FTS5, `httpx`, `pyyaml`, `ffmpeg`), React 18 + Vite + Capacitor Android (`app.amethyst.companion`), pytest (`.venv/bin/pytest`), Node `--test`, ADB (`10BD6N042K000F3`).

**Spec:** [2026-12-26-library-intelligence-design.md](../specs/2026-12-26-library-intelligence-design.md)

## Global Constraints

- Domain-agnostic design: never hardcode single-topic rules or UI copy; support all content domains (`roundup`, `tutorial`, `review`, `analysis`, `reference`, `story`, `recipe`, `travel`, `media`, `general`) and all entity types uniformly.
- Zero source destruction: markdown frontmatter updates must preserve all raw sections (`## Caption`, `## Pinned Comment`, `## Transcript`, `## Visual Content`, `## Slide Analysis`, `## Content`) even when `summary` is already populated.
- Zero fabricated URLs: remove blind `.com/.dev/.io/.org/.app` TLD guessing; every resolved URL carries provenance and `url_verified` (`True` only after explicit post URL extraction, domain registry match, or verified HTTP + content web search).
- Output budget floor: library enrichment uses `max_tokens >= 8192` where provider context allows; never truncate retry prompts below `12000` chars or slice extractive fallbacks to `280` chars.
- No mock data in production code; tests use temporary SQLite databases and mocked HTTP/LLM clients without touching unrelated dirty workspace files.

## Review Focus

- Lossless markdown rebuild: updating frontmatter or running `ensure_item_markdown_file` on an item that already has `summary` and rich raw sections must preserve all raw content sections verbatim (pinned in Task 1).
- Non-film aesthetic disambiguation: posts/videos with `"cinematic"`, `"cinema lut"`, or `"film grain"` in tags/title/captions alongside non-film subjects (shaders, mods, camera tutorials, travel reels, UI showcases) must never receive `category: "movie"` or synthetic `Movie` entity routing (pinned in Task 4 & Task 7).
- Quota fallback and half-JSON protection: primary provider `429 RESOURCE_EXHAUSTED`, truncated mid-array JSON (`finish_reason == "length"`), or template placeholder text (`"Mod 1 summary"` / `"Item 1 summary"`) must trigger continuation/repair or cascade to healthy providers instead of persisting damaged summaries (pinned in Task 3).
- Tag normalization & `#tag` search resilience: malformed JSON-array YAML (`tags: ["ai", "design"]`), `#tag` searches whose tag word is absent from body prose, multi-tag filters, and FTS5 punctuation tokens (`c++`, `v1.21.4`, `next-js`) must never corrupt `library_tags` or fail search queries (pinned in Task 1 & Task 5).
- Unverified entity links & idempotent child note saves: entities without post URLs or registry matches must never receive guessed `.com` URLs, and tapping "Save to Library" repeatedly on the same child item must deduplicate cleanly via `source_ref` (pinned in Task 4 & Task 7).

---

### Task 1: Canonical Tag Normalization & Frontmatter-Safe Markdown Storage

**Files:**
- Create: `apps/backend/backend/library/tag_utils.py`
- Create: `apps/backend/backend/library/markdown_utils.py`
- Modify: `apps/backend/backend/library/storage/migration.py:97-195`
- Modify: `apps/backend/backend/library/storage/sync_engine.py:61-86,450-465`
- Modify: `apps/backend/backend/library/enrich.py:203-260,443-495,1913-2021`
- Test: `tests/test_library_tags_and_frontmatter.py`

**Interfaces:**
- Produces:
  - `parse_raw_tags(raw: Any) -> list[str]` in `backend.library.tag_utils`
  - `normalize_tags(raw: Any, *, apply_synonyms: bool = True, max_tags: int = 12) -> list[str]` in `backend.library.tag_utils`
  - `split_frontmatter(markdown: str) -> tuple[dict[str, Any], str]` in `backend.library.markdown_utils`
  - `strip_frontmatter(markdown: str) -> str` in `backend.library.markdown_utils`
  - `merge_frontmatter_preserving_body(existing_md: str, meta: dict[str, Any], body_sections: list[str] | None = None) -> str` in `backend.library.markdown_utils`

- [ ] **Step 1: Write failing tests for tag parsing, frontmatter stripping, and lossless section preservation**

```python
from pathlib import Path
from backend.library.tag_utils import normalize_tags, parse_raw_tags
from backend.library.markdown_utils import split_frontmatter, strip_frontmatter, merge_frontmatter_preserving_body
from backend.library.enrich import body_of
from backend.library.storage.migration import ensure_item_markdown_file

def test_parse_raw_tags_handles_json_yaml_and_garbage():
    assert parse_raw_tags('["ai", "tools", "design"]') == ["ai", "tools", "design"]
    assert parse_raw_tags("#ai, #Productivity, []") == ["ai", "productivity"]
    assert normalize_tags(["cinematic", "#Instagram", "instagram"]) == ["cinematic", "instagram"]

def test_body_of_strips_yaml_frontmatter_and_unclosed_metadata():
    md = "---\ncategory: \"general\"\ntitle: \"Sample\"\ntags: [\"dev\"]\n---\n\n## Caption\nReal post text.\n"
    body, tail = body_of(md)
    assert "category:" not in body
    assert "Real post text." in body

def test_ensure_item_markdown_file_preserves_existing_raw_sections(tmp_path, monkeypatch):
    from backend.db.connection import get_connection, reset_connection
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    db_conn = get_connection()
    raw_file = tmp_path / "item.md"
    raw_file.write_text("# Old\n\n## Caption\nImportant caption\n\n## Transcript\nSpoken details\n", encoding="utf-8")
    db_conn.execute(
        "INSERT INTO library_items (id, kind, title, consumed_on, summary, text_path, tags) VALUES (1, 'video', 'Sample', '2026-12-26', 'Already summarized', ?, '[\"dev\"]')",
        (str(raw_file),),
    )
    out = ensure_item_markdown_file(db_conn, 1)
    content = out.read_text(encoding="utf-8")
    assert "## Caption\nImportant caption" in content
    assert "## Transcript\nSpoken details" in content
    assert content.startswith("---\n")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_tags_and_frontmatter.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.library.tag_utils'`

- [ ] **Step 3: Implement `tag_utils.py`, `markdown_utils.py`, and rewire `migration.py`, `sync_engine.py`, `enrich.py`**
  - Implement `parse_raw_tags(raw: Any) -> list[str]` in `apps/backend/backend/library/tag_utils.py`: parse `list`/`tuple`, JSON array strings before comma splitting, strip `#`, quotes, `[` `]`, control chars, filter out `""`, `"[]"`, `"null"`, `"none"`, punctuation-only strings.
  - Implement `normalize_tags(raw: Any, *, apply_synonyms: bool = True, max_tags: int = 12) -> list[str]`: lowercase, order-preserving dedup, safe synonym mapping without mapping `"cinematic"` -> `"cinema"`/`"movie"`.
  - Implement `split_frontmatter`, `strip_frontmatter`, and `merge_frontmatter_preserving_body` in `apps/backend/backend/library/markdown_utils.py` using `yaml.safe_load` + fallback parser and stripping leading un-delimited metadata blocks (`category:`, `title:`, `consumed_on:`, `tags:`) when ≥2 metadata lines open the text.
  - Update `apps/backend/backend/library/storage/migration.py:ensure_item_markdown_file` to call `merge_frontmatter_preserving_body` so existing raw sections are retained verbatim even when `row["summary"]` is already populated.
  - Update `apps/backend/backend/library/storage/sync_engine.py` line 454 to use `parse_raw_tags(fm.get("tags"))` instead of `fm["tags"].split(",")`.
  - Update `apps/backend/backend/library/enrich.py:body_of` to strip YAML frontmatter via `strip_frontmatter()` before `_HEADING` and `_TAIL_SECTION` matching, and align `_clean_tag`/`canonicalize_tags` on `tag_utils.py`.

- [ ] **Step 4: Run test suite for Task 1 and existing storage/enrichment tests**

Run: `.venv/bin/pytest tests/test_library_tags_and_frontmatter.py tests/test_storage_migration.py tests/test_library_sync_engine.py tests/test_enrichment.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/tag_utils.py apps/backend/backend/library/markdown_utils.py apps/backend/backend/library/storage/migration.py apps/backend/backend/library/storage/sync_engine.py apps/backend/backend/library/enrich.py tests/test_library_tags_and_frontmatter.py
git commit -m "fix(library): preserve markdown body sections and normalize tag parsing"
```

---

### Task 2: Full Multimodal Media Extraction & Force Re-Extract Endpoint

**Files:**
- Modify: `apps/backend/backend/runtime/providers/google.py:113-250`
- Modify: `apps/backend/backend/media/vision.py:10-128`
- Modify: `apps/backend/backend/library/reels.py:1-639`
- Modify: `apps/backend/backend/library/service.py:2324-2550`
- Modify: `apps/backend/backend/api/main.py:10138-10160`
- Test: `tests/test_library_multimodal_extract.py`

**Interfaces:**
- Consumes: `strip_frontmatter`, `merge_frontmatter_preserving_body` (Task 1)
- Produces:
  - `GeminiClient._to_contents(messages)` supporting `{"type": "audio", ...}` and `{"type": "video", ...}` inline & Files API upload blocks
  - `GeminiClient.upload_file(path: Path, mime_type: str)` + file delete cleanup helper
  - `extract_frames(video_path: Path, destination_dir: Path, *, max_frames: int = 16, scene_aware: bool = True) -> list[Path]` in `backend.media.vision`
  - `extract_reel_text(..., multimodal_client=None)` in `backend.library.reels` (Whisper first, automatic Gemini audio/video + dense frame OCR fallback)
  - `POST /api/library/{item_id}/enrich` accepting `{"provider": ..., "model": ..., "force": bool = True, "re_extract": bool = False}`

- [ ] **Step 1: Write failing tests for Gemini multimodal serialization, Whisper->Gemini audio fallback, and `/enrich` `force`/`re_extract` flags**

```python
import pytest
from backend.runtime.providers.google import _to_contents
from backend.library import reels

def test_gemini_to_contents_serializes_audio_and_video_inline():
    system, contents = _to_contents([{
        "role": "user",
        "content": [
            {"type": "text", "text": "Transcribe and extract overlays."},
            {"type": "audio", "data": "QUFB", "mime_type": "audio/mp3"},
            {"type": "video", "file_uri": "https://generativelanguage.googleapis.com/v1beta/files/abc", "mime_type": "video/mp4"},
        ],
    }])
    parts = contents[0]["parts"]
    assert parts[1]["inlineData"] == {"mimeType": "audio/mp3", "data": "QUFB"}
    assert parts[2]["fileData"] == {"mimeType": "video/mp4", "fileUri": "https://generativelanguage.googleapis.com/v1beta/files/abc"}

@pytest.mark.asyncio
async def test_enrich_endpoint_passes_force_and_re_extract(monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from backend.api.main import app
    seen = {}
    async def fake_enrich(self, item_id, *, provider=None, model=None, force=False, re_extract=False):
        seen.update({"item_id": item_id, "force": force, "re_extract": re_extract})
        return {"id": item_id, "summary": "Ok", "enrichment_note": None}
    monkeypatch.setattr("backend.library.service.LibraryService.enrich", fake_enrich)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post("/api/library/42/enrich", json={"force": True, "re_extract": True})
    assert resp.status_code == 200
    assert seen == {"item_id": 42, "force": True, "re_extract": True}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_multimodal_extract.py -v`
Expected: FAIL (missing `audio`/`video` parts handling & `re_extract` arg mismatch)

- [ ] **Step 3: Implement multimodal serialization, scene-aware OCR, speech fallback, and `/enrich` re-extract wiring**
  - Extend `GeminiClient._to_contents()` and add async Files API upload/poll/delete helpers in `apps/backend/backend/runtime/providers/google.py` (`audio` & `video` inline <=14MB, Files API >14MB).
  - Enhance `apps/backend/backend/media/vision.py:extract_frames` to combine uniform temporal coverage with scene-change keyframes up to `max_frames=16`.
  - Update `apps/backend/backend/library/reels.py`: when `resolve_transcription_chain()` is empty or raises, extract mono audio via `ffmpeg` and use multimodal audio/video client to obtain verbatim transcript alongside dense OCR overlays (`## Transcript` + `## Visual Content` + `## Slide Analysis`) capturing names, versions, commands, links, prices, ingredients, and specs.
  - Add `re_extract: bool = False` on `LibraryService.enrich()` (auto-enabling when body is empty or YAML-polluted while `media_path` or `url` exists) and pass `force=bool(body.get("force", True))` and `re_extract=bool(body.get("re_extract", False))` in `apps/backend/backend/api/main.py:enrich_library_item`, adding `"quota"`, `"429"`, `"resource_exhausted"` to error status detection.

- [ ] **Step 4: Run tests for Task 2 and existing video/reel diagnostics**

Run: `.venv/bin/pytest tests/test_library_multimodal_extract.py tests/test_library_video_diagnostics.py tests/test_transcribe.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/runtime/providers/google.py apps/backend/backend/media/vision.py apps/backend/backend/library/reels.py apps/backend/backend/library/service.py apps/backend/backend/api/main.py tests/test_library_multimodal_extract.py
git commit -m "feat(library): add multimodal audio/video extraction and re-extract flag on enrich"
```

---

### Task 3: Untruncated Summarization, JSON Continuation/Repair & Multi-Provider Fallback

**Files:**
- Modify: `apps/backend/backend/runtime/capability_profiles.py`
- Create: `apps/backend/backend/library/enrichment/json_repair.py`
- Modify: `apps/backend/backend/library/enrich.py:1-202,854-1910`
- Modify: `apps/backend/backend/library/enrichment/summarizer.py:1-488`
- Test: `tests/test_library_summarization_resilience.py`

**Interfaces:**
- Consumes: `normalize_tags`, `strip_frontmatter` (Task 1)
- Produces:
  - `looks_truncated(text: str, finish_reason: str | None = None) -> bool` in `backend.library.enrichment.json_repair`
  - `has_placeholder_copy(payload: dict[str, Any]) -> bool` in `backend.library.enrichment.json_repair`
  - `repair_truncated_json(raw: str) -> dict[str, Any] | None` in `backend.library.enrichment.json_repair`
  - `complete_json_with_continuation(client, messages, raw: str, *, max_tokens: int = 8192) -> dict[str, Any] | None` in `backend.library.enrichment.json_repair`
  - Canonical `overview_block` + `sections` + `entities` + `key_points` output from `enrich_text()` and `summarizer`

- [ ] **Step 1: Write failing tests for 429 cascade fallback, JSON continuation/repair, placeholder rejection, and removal of 280-char fallback truncation**

```python
import pytest
from backend.library.enrichment.json_repair import (
    has_placeholder_copy,
    looks_truncated,
    repair_truncated_json,
)
from backend.library.enrich import enrich_text

def test_json_repair_recovers_complete_prefix_and_flags_placeholders():
    truncated = '{"title": "Shaders Showcase", "what_it_is": "Overview of tools", "entities": [{"name": "Photon", "type": "shader", "detail": "Volumetric clouds"}, {"name": "Incomp'
    assert looks_truncated(truncated, finish_reason="length") is True
    repaired = repair_truncated_json(truncated)
    assert repaired is not None
    assert len(repaired["entities"]) == 1
    assert repaired["entities"][0]["name"] == "Photon"
    assert has_placeholder_copy({"summary": "Mod 1 summary and Mod 2 summary", "entities": []}) is True

@pytest.mark.asyncio
async def test_enrich_cascades_on_429_to_healthy_provider(monkeypatch):
    class QuotaClient:
        name = "google"
        async def complete(self, *a, **kw):
            raise RuntimeError("429 RESOURCE_EXHAUSTED")
    class HealthyClient:
        name = "kilocode"
        async def complete(self, *a, **kw):
            return '{"title": "Healthy Guide", "what_it_is": "A clear practical breakdown of workflows.", "summary": "Full complete summary sentence without truncation.", "key_points": ["Point A"], "sections": [], "entities": [], "tags": ["workflow"]}'
    monkeypatch.setattr("backend.library.enrich._candidate_clients", lambda *a, **kw: [QuotaClient(), HealthyClient()])
    res = await enrich_text("Long genuine article body " * 20, kind="article", url="https://example.com/guide")
    assert res is not None
    assert "Healthy Guide" in res.title
    assert "Full complete summary" in res.summary
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_summarization_resilience.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.library.enrichment.json_repair'`

- [ ] **Step 3: Implement continuation/repair, raise output ceilings to 8192, wire fallback cascade, and update domain-agnostic prompt**
  - Raise default library output budget / ceilings in `apps/backend/backend/runtime/capability_profiles.py` to `8192` for capable providers (`kilocode`, `google`, `openai`, `anthropic`, `groq`, `openrouter`, `deepseek`, `nvidia`).
  - Create `apps/backend/backend/library/enrichment/json_repair.py` implementing balanced JSON stack closure (`repair_truncated_json`), `looks_truncated`, `has_placeholder_copy` (rejecting `"Mod 1 summary"`, `"Item 1 summary"`, `"Step 1 placeholder"`, trailing unfinished ellipsis), and 1-turn `complete_json_with_continuation`.
  - Update `apps/backend/backend/library/enrich.py` and `apps/backend/backend/library/enrichment/summarizer.py`:
    - Request `max_tokens=8192`, raise retry prompt slice to `12000` chars (`summarizer.py`), remove `_build_extractive_fallback` `280`-char chop (`[:277]`), produce full clean `overview_block` + `sections` + `entities` + `key_points` across all content types.
    - Replace early-return error handling on `429`/`quota` with full cascade across candidate provider chain; clear `enrichment_note` whenever a fallback client succeeds and passes quality gate.

- [ ] **Step 4: Run tests for Task 3 and existing enrichment tests**

Run: `.venv/bin/pytest tests/test_library_summarization_resilience.py tests/test_enrichment.py tests/test_library_service_enrich.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/runtime/capability_profiles.py apps/backend/backend/library/enrichment/json_repair.py apps/backend/backend/library/enrich.py apps/backend/backend/library/enrichment/summarizer.py tests/test_library_summarization_resilience.py
git commit -m "feat(library): add JSON continuation/repair, 8k output budget, and 429 provider cascade"
```

---

### Task 4: Contextual Classification Guards & Universal Zero-Guessing Link Resolution

**Files:**
- Create: `apps/backend/backend/library/enrichment/classification.py`
- Modify: `apps/backend/backend/library/enrich.py:60-200,366-442,794-1160,1740-1860`
- Modify: `apps/backend/backend/library/enrichment/links_resolver.py:1-471`
- Test: `tests/test_library_classification_and_links.py`

**Interfaces:**
- Consumes: `canonical_url_key`, `normalize_url`, `extract_urls` (`backend.library.enrich`)
- Produces:
  - `is_genuine_movie_context(title: str, text: str, tags: list[str], *, verified_tmdb_match: bool = False) -> bool` in `backend.library.enrichment.classification`
  - `resolve_named_entity(name: str, entity_type: str, context: dict[str, Any], known_urls: list[str]) -> dict[str, Any]` & `search_verified_web_links(query: str, entity_name: str, *, client=None) -> list[dict[str, Any]]` in `backend.library.enrichment.links_resolver` returning verified URL metadata (`url`, `url_verified`, `source_urls`, `specs`, `search_url`)

- [ ] **Step 1: Write failing tests for non-film `"cinematic"` guard, Modrinth/PyPI/npm registry resolution, and zero `.com` TLD guessing**

```python
import pytest
from backend.library.enrichment.classification import is_genuine_movie_context
from backend.library.enrichment.links_resolver import resolve_named_entity
from backend.library.enrich import _resolve_working_resource_url

def test_cinematic_aesthetic_posts_not_classified_as_movie():
    assert is_genuine_movie_context("Cinematic Minecraft Mods😍🌅", "Visual shaders and Iris loader for 1.21.4", ["cinematic", "cinema"]) is False
    assert is_genuine_movie_context("Cinematic Color Grading Tutorial", "LUT workflow in DaVinci Resolve", ["cinema", "video-editing"]) is False
    assert is_genuine_movie_context("Dune: Part Two — Official Trailer", "Directed by Denis Villeneuve, in theaters March", ["sci-fi", "movie"]) is True

@pytest.mark.asyncio
async def test_no_blind_tld_guessing_on_unverified_resource(monkeypatch):
    async def no_hits(*a, **kw):
        return []
    monkeypatch.setattr("backend.library.enrichment.links_resolver.search_verified_web_links", no_hits)
    res = await _resolve_working_resource_url({"name": "ZyxqNonexistent99123", "type": "tool"}, client=None)
    assert res["url"] in (None, "")
    assert res["url_verified"] is False
    assert "duckduckgo.com" in (res.get("search_url") or "") or res.get("search_url") is not None
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_classification_and_links.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'backend.library.enrichment.classification'`)

- [ ] **Step 3: Implement contextual classification guard and universal zero-key registry + web verification resolvers**
  - Create `apps/backend/backend/library/enrichment/classification.py` enforcing negative disambiguation (`cinematic`, `shader`, `mod`, `plugin`, `color grading`, `lut`, `camera`, `gameplay`, `travel reel`, `b-roll`) unless strong positive film-release signals or verified TMDB/IMDb evidence exist without domain conflict.
  - Expand `RESOURCE_TYPES` in `enrich.py` (`tool`, `library`, `repo`, `mod`, `shader`, `plugin`, `extension`, `model`, `dataset`, `app`, `workflow`, `book`, `article`, `paper`, `movie`, `show`, `game`, `music`, `podcast`, `video`, `creator`, `recipe`, `ingredient`, `place`, `product`, `course`, `event`, `technique`, `resource`, `other`) and wire `infer_category()` / `infer_kind()` through `classification.py`.
  - Add zero-key registry clients in `apps/backend/backend/library/enrichment/links_resolver.py` for Modrinth v2 (`api.modrinth.com/v2/search`), PyPI (`pypi.org/pypi/<name>/json`), npm (`registry.npmjs.org/<name>`), GitHub search/repo (`api.github.com/search/repositories`), HuggingFace (`huggingface.co/api/models`), arXiv (`export.arxiv.org`), Steam store search, plus contextual web search (`backend.web.search_service`) with HTTP `200..399` & non-soft-404 title/snippet verification.
  - Remove blind `f"https://{slug}.{com,dev,io,org,app}"` guessing from `_resolve_working_resource_url` in `enrich.py`; set `url: None, url_verified: False` + labeled `search_url` when unverified.

- [ ] **Step 4: Run tests for Task 4**

Run: `.venv/bin/pytest tests/test_library_classification_and_links.py tests/test_web_search_fallback.py tests/test_library_fixes.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/enrichment/classification.py apps/backend/backend/library/enrich.py apps/backend/backend/library/enrichment/links_resolver.py tests/test_library_classification_and_links.py
git commit -m "feat(library): add contextual non-film guards and universal registry link resolution"
```

---

### Task 5: Tag Search, Multi-Tag Queries, Mounted Browse APIs & Idempotent Data Repair

**Files:**
- Modify: `apps/backend/backend/library/store.py:418-502,566-740,960-1060,1199-1305`
- Modify: `apps/backend/backend/library/query.py:160-320`
- Modify: `apps/backend/backend/library/service.py:3565-3615,3677-3740,3809-4090`
- Create: `apps/backend/backend/library/repair.py`
- Modify: `apps/backend/backend/api/main.py:9323-9447`
- Test: `tests/test_library_tag_search_and_repair.py`

**Interfaces:**
- Consumes: `parse_raw_tags`, `normalize_tags` (Task 1); `strip_frontmatter` (Task 1); `is_genuine_movie_context` (Task 4)
- Produces:
  - `repair_library_database(conn: sqlite3.Connection, *, dry_run: bool = False) -> dict[str, Any]` in `backend.library.repair`
  - Mounted routes in `apps/backend/backend/api/main.py`:
    - `GET /api/library` returning `filtered_total` alongside `items`, `counts`, `category_counts`, `tag_counts`, `query`
    - `GET /api/library/browse/tags`, `/api/library/browse/creators`, `/api/library/browse/sources`, `/api/library/browse/dates`
    - `POST /api/library/repair`

- [ ] **Step 1: Write failing tests for `#tag` search, FTS punctuation escaping, multi-tag `list_library`, browse endpoints, and idempotent DB repair**

```python
import pytest
from backend.library.repair import repair_library_database
from backend.library.service import LibraryService

@pytest.mark.asyncio
async def test_hashtag_and_punctuation_search_matches_tag_and_resource_without_fts_error(tmp_path, monkeypatch):
    from backend.db.connection import get_connection, reset_connection
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    _ = get_connection()
    svc = LibraryService()
    item = await svc.log_manual(kind="note", title="Build setup", text="Uses compiler flags", tags=["rust-lang", "v1.21"])
    svc.store.update(item["id"], resources='[{"name": "Next.js App Router", "type": "library"}]')
    by_hash = await svc.search("#rust-lang")
    assert [r["id"] for r in by_hash] == [item["id"]]
    by_punct = await svc.search("c++ v1.21")
    assert [r["id"] for r in by_punct] == [item["id"]]
    by_res = await svc.search("App Router")
    assert [r["id"] for r in by_res] == [item["id"]]

def test_repair_cleans_yaml_pollution_malformed_tags_and_false_cinema(tmp_path, monkeypatch):
    from backend.db.connection import get_connection, reset_connection
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    db_conn = get_connection()
    db_conn.execute(
        "INSERT INTO library_items (id, kind, category, title, summary, tags, consumed_on) VALUES "
        "(900, 'video', 'movie', 'category: \"general\" title: \"Shader Pack\"', 'category: \"general\" title: \"Shader Pack\" tags: [\"cinema\"]', '[\"[\"\"cinema\"\"\", \"instagram]\"]', '2026-12-26')"
    )
    report = repair_library_database(db_conn)
    row = db_conn.execute("SELECT title, summary, category, tags FROM library_items WHERE id = 900").fetchone()
    assert not str(row["title"]).startswith("category:")
    assert not str(row["summary"]).startswith("category:")
    assert row["category"] != "movie"
    assert "[]" not in str(row["tags"])
    assert report["repaired_rows"] >= 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/pytest tests/test_library_tag_search_and_repair.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'backend.library.repair'`)

- [ ] **Step 3: Fix tag queries, FTS escaping, browse API endpoints, `filtered_total`, and implement `repair.py`**
  - Update `apps/backend/backend/library/store.py` & `query.py`: always sync `library_items.tags` <-> `library_tags` + `library_item_tags` via `normalize_tags`, filter single & multi-tag queries via `library_item_tags JOIN library_tags`, sanitize FTS5 tokens safely, parse `#tag` tokens into exact `library_item_tags` matches, and match `resources` / `library_extracted_links` in `search_text`.
  - Update `LibraryService.tag_counts()` (`service.py:3565`) to count normalized active rows via `library_tags JOIN library_item_tags` rather than raw JSON strings.
  - Create `apps/backend/backend/library/repair.py` implementing idempotent `repair_library_database(conn, *, dry_run=False)` (normalizing tags, purging malformed `library_tags` rows, stripping YAML prefixes in `title`/`summary`, fixing false `cinema`/`movie` rows via `is_genuine_movie_context`, rebuilding `library_items_fts`, returning quota/damaged items needing re-enrichment).
  - Mount `GET /api/library/browse/tags`, `creators`, `sources`, `dates`, `POST /api/library/repair`, add `filtered_total` and normalized multi-tag filtering in `apps/backend/backend/api/main.py:list_library`.

- [ ] **Step 4: Run tests for Task 5**

Run: `.venv/bin/pytest tests/test_library_tag_search_and_repair.py tests/test_library.py tests/test_library_smart_lists.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/backend/backend/library/store.py apps/backend/backend/library/query.py apps/backend/backend/library/service.py apps/backend/backend/library/repair.py apps/backend/backend/api/main.py tests/test_library_tag_search_and_repair.py
git commit -m "feat(library): normalize tag search, mount browse endpoints, and add idempotent repair"
```

---

### Task 6: Mobile Extraction, Summary Parsing & Classification Parity

**Files:**
- Modify: `apps/web/src/api.js:1210-1340`
- Modify: `apps/web/src/mobile/llmClient.js:190-580`
- Modify: `apps/web/src/mobile/geminiPipeline.js:1-324`
- Modify: `apps/web/src/mobile/views/MobileLibrary.jsx:720-770,1520-1650`
- Modify: `apps/web/src/mobile/views/libraryPresentation.js:1-214`
- Modify: `apps/web/src/mobile/components/library/generativeSummary.js:1-225`
- Modify: `apps/web/src/mobile/components/library/GenerativeSummaryCard.jsx:1-250`
- Modify: `apps/web/src/mobile/components/library/PostArticleScreen.jsx:1-966`
- Test: `apps/web/tests/mobile-generative-summary.test.mjs`
- Test: `apps/web/tests/mobile-library-presentation.mjs`

**Interfaces:**
- Consumes: `/api/library`, `/api/library/{id}/enrich`, `/api/library/browse/*`, `/api/library/repair` (Task 5)
- Produces:
  - `api.browseLibraryTags`, `api.browseLibraryCreators`, `api.browseLibrarySources`, `api.browseLibraryDates`, `api.repairLibrary` in `apps/web/src/api.js`
  - `parseStructuredSummary(item)` in `generativeSummary.js` handling all section headings + placeholder/truncation guards
  - `<GenerativeSummaryCard defaultExpanded={true|false} ... />` in `GenerativeSummaryCard.jsx`
  - Lossless `mapSavedPipelineItem()` in `MobileLibrary.jsx`

- [ ] **Step 1: Write failing mobile JS unit tests for all structured heading variants, placeholder rejection, YAML stripping, lossless pipeline mapping, and non-movie aesthetic guard**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseStructuredSummary } from '../src/mobile/components/library/generativeSummary.js'

test('parseStructuredSummary handles Steps, Places and Tips, Pros and Cons, Featured List, and strips YAML prefix', () => {
  const res = parseStructuredSummary({
    summary: 'category: "general"\ntitle: "Guide"\n---\nPractical workflow overview.\n\n### Steps\n1. Install runtime\n2. Run check\n\n### Pros and Cons\n- Fast\n- Needs GPU',
  })
  assert.ok(!res.overview.includes('category:'))
  assert.ok(res.sections.some((s) => /steps/i.test(s.title) && s.items.length === 2))
  assert.ok(res.sections.some((s) => /pros/i.test(s.title) && s.items.length === 2))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/mobile-generative-summary.test.mjs tests/mobile-library-presentation.mjs`
Expected: FAIL on YAML stripping & missing section headings (`Steps`, `Pros and Cons`)

- [ ] **Step 3: Implement mobile summary, LLM client budget/fallback, lossless mapping, and browse API client wrappers**
  - Add browse + repair helpers to `apps/web/src/api.js`.
  - Update `apps/web/src/mobile/llmClient.js` (`maxOutputTokens: 8192` / `max_tokens: 8192`, JSON completeness/placeholder check + fallback cascade) and align `geminiPipeline.js` prompt schema (`what_it_is`, `key_points`, `sections`, `entities` with `specs`, `source_excerpt`).
  - Update `apps/web/src/mobile/views/MobileLibrary.jsx:mapSavedPipelineItem` to retain `extra_data`, `overview_block`, `entities`, `resources`, `key_points`, `takeaways`, `category`, `enrichment_model`, `enrichment_note`; remove naive `tagsStr.includes('cinema')` from Movies quick filter.
  - Update `libraryPresentation.js`, `generativeSummary.js` (support all headings + YAML strip), `GenerativeSummaryCard.jsx` (`defaultExpanded` prop), and `PostArticleScreen.jsx` (use `GenerativeSummaryCard` + remove duplicate regex & `"Summary pending"` placeholder text).

- [ ] **Step 4: Run mobile summary and presentation tests**

Run: `cd apps/web && node --test tests/mobile-generative-summary.test.mjs tests/mobile-library-presentation.mjs tests/mobile-capture-pipeline.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/api.js apps/web/src/mobile/llmClient.js apps/web/src/mobile/geminiPipeline.js apps/web/src/mobile/views/MobileLibrary.jsx apps/web/src/mobile/views/libraryPresentation.js apps/web/src/mobile/components/library/generativeSummary.js apps/web/src/mobile/components/library/GenerativeSummaryCard.jsx apps/web/src/mobile/components/library/PostArticleScreen.jsx apps/web/tests/mobile-generative-summary.test.mjs apps/web/tests/mobile-library-presentation.mjs
git commit -m "feat(mobile-library): align 8k output budget, section parsing, and lossless item mapping"
```

---

### Task 7: Mobile "Found in this post" Bottom Cards, Rich Child Note View & 1-Tap "Save to Library"

**Files:**
- Modify: `apps/web/src/mobile/components/library/entityDedup.js:1-704`
- Modify: `apps/web/src/mobile/components/library/VideoDetailScreen.jsx:440-620,1750-1950`
- Modify: `apps/web/src/mobile/components/library/PostArticleScreen.jsx:280-450,800-966`
- Modify: `apps/web/src/mobile/components/library/NoteChecklistScreen.jsx:1-436`
- Modify: `apps/web/src/mobile/views/MobileLibraryItem.jsx:160-260`
- Create: `apps/web/tests/mobile-entity-notes.test.mjs`

**Interfaces:**
- Consumes: `parseStructuredSummary`, `api.createLibraryItem` (Task 6)
- Produces:
  - `isGenuineMovieContext({ title, text, tags, verifiedTmdbMatch }) -> boolean` in `entityDedup.js`
  - `buildFoundItemsForPost(item, resources)` preserving expanded canonical types + `specs`, `links`, `source_excerpt`, `note_markdown`, `url_verified`, `search_url`
  - `onSaveToLibrary(foundItem)` & 1-tap **"Save to Library"** / **"Save All as Notes"** actions creating deduplicated `kind: "note"` items with `source_ref: "entity:${parentUuidOrId}:${entityKey}"`

- [ ] **Step 1: Write failing tests for expanded entity types, negative `"cinematic"` guard, rich bottom note payload, and deduplicated 1-tap save payload**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFoundItemsForPost,
  buildSyntheticEntityItem,
  isGenuineMovieContext,
} from '../src/mobile/components/library/entityDedup.js'

test('non-film cinematic post never produces synthetic Movie and preserves all domain item types', () => {
  const item = {
    id: 832351,
    title: 'Cinematic Visual Tools',
    tags: ['cinema', 'shaders'],
    summary: 'Breakdown of Photon Shaders and Iris.',
    entities: [
      { type: 'shader', name: 'Photon Shaders', detail: 'Volumetric lighting pack', specs: { version: '1.21.4', compatibility: 'Iris' }, url: 'https://modrinth.com/shader/photon' },
      { type: 'library', name: 'Three.js', detail: 'WebGL renderer', url: 'https://threejs.org' },
    ],
  }
  assert.equal(isGenuineMovieContext(item), false)
  const found = buildFoundItemsForPost(item)
  assert.equal(found.some((f) => f.type === 'movie'), false)
  assert.ok(found.some((f) => f.name === 'Photon Shaders' && f.type === 'shader' && f.specs?.version === '1.21.4'))
  const note = buildSyntheticEntityItem(item, found[0])
  assert.ok(note.notes.includes('Photon Shaders') && note.source_ref.includes('entity:832351:'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/mobile-entity-notes.test.mjs`
Expected: FAIL (`isGenuineMovieContext` not exported / `shader` dropped or `cinema` forced to `movie`)

- [ ] **Step 3: Implement rich "Found in this post" bottom cards, child note view, negative movie guard, and 1-tap Save to Library**
  - Update `apps/web/src/mobile/components/library/entityDedup.js`: expand `FOUND_IN_POST_TYPES`, remove blind `cinema -> movie` alias, add `isGenuineMovieContext`, include `specs`, `links`, `source_excerpt`, `note_markdown`, `url_verified`, `search_url`, and deterministic `source_ref` on `buildFoundItemsForPost` & `buildSyntheticEntityItem`.
  - Update `VideoDetailScreen.jsx` and `PostArticleScreen.jsx`: replace loose `/movie|cinema/i` checks with `isGenuineMovieContext`, pass `defaultExpanded={true}` to `GenerativeSummaryCard`, render unified rich **"Found in this post"** bottom cards (with spec pills + clickable verified domain chips) plus **"Save All as Notes"** action.
  - Upgrade `NoteChecklistScreen.jsx` and `MobileLibraryItem.jsx`: display structured specs/compatibility badges, verified direct links (Open / Copy), parent provenance backlink, and 1-tap **"Save to Library"** button (checking existing Library items by `source_ref` to show `"Saved ✓ — View Note"` idempotently and queuing offline captures cleanly).

- [ ] **Step 4: Run tests for Task 7**

Run: `cd apps/web && node --test tests/mobile-entity-notes.test.mjs tests/mobile-note-checklist.test.mjs tests/mobile-movie-screen.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/mobile/components/library/entityDedup.js apps/web/src/mobile/components/library/VideoDetailScreen.jsx apps/web/src/mobile/components/library/PostArticleScreen.jsx apps/web/src/mobile/components/library/NoteChecklistScreen.jsx apps/web/src/mobile/views/MobileLibraryItem.jsx apps/web/tests/mobile-entity-notes.test.mjs
git commit -m "feat(mobile-library): add rich Found in this post cards and 1-tap Save to Library notes"
```

---

### Task 8: Mobile Search Facets, Multi-Tag Filters, Live DB Repair & ADB Android Verification

**Files:**
- Create: `apps/web/src/mobile/components/library/librarySearchUtils.js`
- Modify: `apps/web/src/mobile/components/library/LibrarySearchScreen.jsx:1-545`
- Modify: `apps/web/src/mobile/components/library/FilterSortSheet.jsx:1-318`
- Modify: `apps/web/src/mobile/components/library/TagManagerSheet.jsx:1-350`
- Modify: `apps/web/src/mobile/views/MobileLibrary.jsx:1600-1850`
- Modify: `docs/agent-context/sections/library.md`
- Create: `apps/web/tests/mobile-search-tags.test.mjs`

**Interfaces:**
- Consumes: `/api/library` (`filtered_total`, `tags[]`), `/api/library/browse/{tags,creators,sources,dates}`, `/api/library/repair` (Task 5 & Task 6)
- Produces:
  - `normalizeClientTag(raw)`, `aggregateLocalFacets(items)`, `filterItemsByFacetState(items, applied)` in `librarySearchUtils.js`
  - Working `Tags`, `Creators`, `Sources`, and `Date saved` browse drawers/views in `LibrarySearchScreen.jsx`
  - Accurate `filtered_total` count & normalized multi-tag filter pills + active dismissible filter chips in `FilterSortSheet.jsx` & `MobileLibrary.jsx`

- [ ] **Step 1: Write failing tests for mobile tag normalization, multi-tag filtering, and browse facet helper logic**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { filterItemsByFacetState, normalizeClientTag } from '../src/mobile/components/library/librarySearchUtils.js'

test('multi-tag filter matches normalized tags exactly without substring collisions', () => {
  const items = [
    { id: 1, tags: ['ai', 'tools', 'shader'], author: 'Alice', site: 'github.com', consumed_on: '2026-12-22' },
    { id: 2, tags: ['tailwind'], author: 'Bob', site: 'x.com', consumed_on: '2026-12-21' },
  ]
  assert.equal(normalizeClientTag('#AI'), 'ai')
  assert.deepEqual(filterItemsByFacetState(items, { tags: ['ai'] }).map((x) => x.id), [1])
  assert.deepEqual(filterItemsByFacetState(items, { tags: ['ai', 'shader'] }).map((x) => x.id), [1])
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/web && node --test tests/mobile-search-tags.test.mjs`
Expected: FAIL

- [ ] **Step 3: Wire browse facets, multi-tag filtering, active chips, clean `TagManagerSheet`, and update `docs/agent-context/sections/library.md`**
  - Extract clean helper functions in `librarySearchUtils.js` (used by both `LibrarySearchScreen.jsx`, `FilterSortSheet.jsx`, `MobileLibrary.jsx`, and `TagManagerSheet.jsx`) for client tag normalization, local facet aggregation fallback (`tags`, `creators`, `sources`, `dates`), and multi-tag filter matching.
  - Update `LibrarySearchScreen.jsx` so tapping `Tags`, `Creators`, `Sources`, or `Date saved` opens live populated facet chips/rows fetched from `api.browseLibrary*()` (with offline fallback over `items`) and clicking any chip executes a real `#tag` / facet search.
  - Update `FilterSortSheet.jsx` to read `res?.filtered_total ?? res?.items?.length ?? 0` and clean normalized tag pills; update `MobileLibrary.jsx` to apply all selected `applied.tags` cleanly and display dismissible active tag chips above the feed.
  - Update `docs/agent-context/sections/library.md` to match implemented backend/mobile file paths, schemas, browse endpoints, and repair flow.

- [ ] **Step 4: Run all backend & mobile test suites**

Run: `.venv/bin/pytest tests/test_library_tags_and_frontmatter.py tests/test_library_multimodal_extract.py tests/test_library_summarization_resilience.py tests/test_library_classification_and_links.py tests/test_library_tag_search_and_repair.py tests/test_library.py tests/test_enrichment.py -v && cd apps/web && node --test tests/mobile-generative-summary.test.mjs tests/mobile-library-presentation.mjs tests/mobile-entity-notes.test.mjs tests/mobile-search-tags.test.mjs tests/mobile-capture-pipeline.test.mjs tests/mobile-note-checklist.test.mjs`
Expected: PASS

- [ ] **Step 5: Run live DB repair, re-enrich affected items, and deploy/verify on ADB phone `10BD6N042K000F3`**
  - Restart/reload PC backend server and run `POST /api/library/repair` + re-enrich affected items across multiple content types (`832322`, `832324`, `832349`, `832351`, etc.), verifying clean titles, untruncated summaries, real verified links, non-movie routing, and normalized tags.
  - Build mobile bundle & Android APK: `cd apps/web && npm run build && npx cap sync android && cd android && ./gradlew assembleDebug` -> `adb -s 10BD6N042K000F3 install -r app/build/outputs/apk/debug/app-debug.apk`.
  - Open Amethyst on `10BD6N042K000F3` via ADB and visually inspect Library search (`#tag`, `Tags`, `Creators`, `Sources`, `Date saved`), multi-domain item detail views, `"Found in this post"` bottom cards, rich Note screen, and 1-tap **"Save to Library"**.

- [ ] **Step 6: Final Commit**

```bash
git add apps/web/src/mobile/components/library/librarySearchUtils.js apps/web/src/mobile/components/library/LibrarySearchScreen.jsx apps/web/src/mobile/components/library/FilterSortSheet.jsx apps/web/src/mobile/components/library/TagManagerSheet.jsx apps/web/src/mobile/views/MobileLibrary.jsx apps/web/tests/mobile-search-tags.test.mjs docs/agent-context/sections/library.md
git commit -m "feat(mobile-library): wire browse facets, multi-tag filters, and update library docs"
```
