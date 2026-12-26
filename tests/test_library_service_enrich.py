import pytest
import json
from unittest.mock import AsyncMock, patch
from backend.library.enrich import Enrichment
from backend.library.service import LibraryService
from backend.library.store import LibraryStore
from backend.retrieval.indexer import Indexer

class FakeEmbedder:
    provider, model = "ollama", "nomic-embed-text"
    async def embed(self, texts):
        return [[0.1, 0.2] for _ in texts]
    async def embed_one(self, text):
        return [0.1, 0.2]

@pytest.mark.asyncio
async def test_service_enrich_persists_entity(db, amethyst_home):
    mock_enrichment = Enrichment(
        category="movie",
        summary="A comedy horror film.",
        tags=("cinema", "comedy"),
        entity={
            "title": "Remain Calm",
            "subtitle": "Jake Lewis · Comedy",
            "attributes": {"Genre": "Horror", "Runtime": "13 min"}
        }
    )
    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)):
        store = LibraryStore(db)
        svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
        item_id = store.create(kind="video", title="Remain Calm", consumed_on="2026-10-18")
        store.update(item_id, text_source="caption")
        
        t_file = amethyst_home / "library" / f"{item_id:06d}-remain-calm.md"
        t_file.parent.mkdir(parents=True, exist_ok=True)
        t_file.write_text("People who laugh when they're nervous\n\nRemain Calm short film")
        store.update(item_id, text_path=str(t_file))

        await svc.enrich(item_id)
        saved = svc.store.get(item_id)
        assert saved["entity"] is not None
        entity_obj = json.loads(saved["entity"])
        assert entity_obj["title"] == "Remain Calm"


@pytest.mark.asyncio
async def test_service_enrich_thumbnail_url_pattern_no_nameerror(db, amethyst_home):
    mock_enrichment = Enrichment(
        category="design",
        summary="Design rules reel.",
        tags=("design", "rules"),
    )
    thumb_file = amethyst_home / "library" / "thumb.jpg"
    thumb_file.parent.mkdir(parents=True, exist_ok=True)
    thumb_file.write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 600)

    t_file = amethyst_home / "library" / "832258-design-rules.md"
    t_file.write_text("Design principles and visual rules for interfaces. " * 6)

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    item_id = store.create(kind="note", title="Design Rules", consumed_on="2026-11-28")
    store.update(
        item_id,
        text_source="caption",
        text_path=str(t_file),
        thumbnail_path=str(thumb_file),
    )

    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.runtime.vision.extract_visual_text", new=AsyncMock(return_value="Typography and layout rules")):
        await svc.enrich(item_id)
        saved = svc.store.get(item_id)
        assert saved["summary"] == "Design rules reel."


@pytest.mark.asyncio
async def test_summarizer_emits_suggested_title(db, amethyst_home):
    from types import SimpleNamespace
    from backend.library.enrichment.summarizer import LibrarySummarizer

    payload = {
        "title": "HTTP Cats — Visual HTTP Status Codes",
        "summary": "HTTP Cats maps HTTP status codes to playful cat photographs for developers.",
        "category": "tool",
        "tags": ["http", "cats", "reference"],
        "entities": [],
        "overview_block": {
            "type": "takeaways",
            "takeaways": ["Covers standard 1xx through 5xx HTTP status codes"],
        },
    }

    class _FakeClient:
        async def complete(self, messages, **kwargs):
            return SimpleNamespace(text=json.dumps(payload))

    summarizer = LibrarySummarizer()
    res = await summarizer.summarize_item(
        title="@dev: check https://t.co/xyz…",
        text="HTTP Cats maps every HTTP status code to a matching cat photo for developers and documentation.",
        kind="post",
        client=_FakeClient(),
        provider="fake",
        model="fake-1",
    )
    assert res["suggested_title"] == "HTTP Cats — Visual HTTP Status Codes"


@pytest.mark.asyncio
async def test_summarizer_rejects_cjk_hallucination_and_caps_suggested_title(db, amethyst_home):
    from types import SimpleNamespace
    from backend.library.enrichment.summarizer import LibrarySummarizer

    class _CjkClient:
        async def complete(self, messages, **kwargs):
            return SimpleNamespace(
                text=json.dumps({
                    "title": "这是一个幻觉标题",
                    "summary": "English developer tool summary.",
                    "category": "tool",
                    "tags": ["dev"],
                    "entities": [],
                    "overview_block": {"type": "takeaways", "takeaways": ["Useful tool"]},
                })
            )

    summarizer = LibrarySummarizer()
    res_cjk = await summarizer.summarize_item(
        title="Post by @dev",
        text="English developer tool documentation and reference guide for building APIs.",
        kind="post",
        client=_CjkClient(),
        provider="fake",
        model="fake-cjk",
    )
    assert res_cjk["suggested_title"] is None

    long_title = "A" * 150
    class _LongClient:
        async def complete(self, messages, **kwargs):
            return SimpleNamespace(
                text=json.dumps({
                    "title": long_title,
                    "summary": "Comprehensive engineering guide summary.",
                    "category": "tool",
                    "tags": ["engineering"],
                    "entities": [],
                    "overview_block": {"type": "takeaways", "takeaways": ["Detailed notes"]},
                })
            )

    res_long = await summarizer.summarize_item(
        title="Post by @dev",
        text="Comprehensive engineering guide covering API design and testing patterns in detail.",
        kind="post",
        client=_LongClient(),
        provider="fake",
        model="fake-long",
    )
    assert res_long["suggested_title"] is not None
    assert len(res_long["suggested_title"]) <= 120


@pytest.mark.asyncio
async def test_enrich_replaces_at_handle_title_with_suggested_title(db, amethyst_home):
    mock_enrichment = Enrichment(
        category="tool",
        summary="HTTP Cats maps status codes to cat photos.",
        tags=("http", "cats"),
        entity={"title": "HTTP Cats"},
    )
    sum_res = {
        "suggested_title": "HTTP Cats — Visual HTTP Status Codes",
        "summary": "HTTP Cats maps every HTTP status code to a matching cat photograph.",
        "executive_summary": "HTTP Cats maps every HTTP status code to a matching cat photograph.",
        "category": "tool",
        "tags": ["http", "cats"],
        "entities": [],
        "overview_block": {"type": "takeaways", "takeaways": ["Visual HTTP reference"]},
        "takeaways": ["Visual HTTP reference"],
        "provider": "fake",
        "model": "fake-1",
    }

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    item_id = store.create(
        kind="post",
        title="@dev: check https://t.co/xyz…",
        url="https://x.com/dev/status/12345",
        consumed_on="2026-12-05",
    )
    t_file = amethyst_home / "library" / f"{item_id:06d}-http-cats.md"
    t_file.parent.mkdir(parents=True, exist_ok=True)
    t_file.write_text("HTTP Cats maps every HTTP status code to a matching cat photograph for developers. " * 3)
    store.update(item_id, text_source="thread text", text_path=str(t_file))

    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item", new=AsyncMock(return_value=sum_res)):
        await svc.enrich(item_id)
        saved = svc.store.get(item_id)
        assert saved["title"] == "HTTP Cats — Visual HTTP Status Codes"
        from pathlib import Path
        md_on_disk = Path(saved["text_path"]).read_text(encoding="utf-8")
        assert md_on_disk.startswith("# HTTP Cats — Visual HTTP Status Codes")
        assert "# @dev: check" not in md_on_disk


@pytest.mark.asyncio
async def test_enrich_applies_long_130_char_suggested_title(db, amethyst_home):
    from types import SimpleNamespace

    long_130 = (
        "Comprehensive Architecture Guide for Building Reliable Offline First Sync Engines "
        "with Deterministic Conflict Resolution Today"
    )
    assert len(long_130) >= 125

    mock_enrichment = Enrichment(
        category="tool",
        summary="Offline first sync architecture guide.",
        tags=("sync", "architecture"),
        entity={"title": "Sync Engine"},
    )

    class _LongTitleClient:
        async def complete(self, messages, **kwargs):
            return SimpleNamespace(
                text=json.dumps({
                    "title": long_130,
                    "summary": "A comprehensive guide to offline-first sync engines and conflict resolution.",
                    "category": "tool",
                    "tags": ["sync", "architecture"],
                    "entities": [],
                    "overview_block": {"type": "takeaways", "takeaways": ["Deterministic HLC ordering"]},
                })
            )

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    item_id = store.create(
        kind="post",
        title="@dev: check https://t.co/xyz…",
        url="https://x.com/dev/status/54321",
        consumed_on="2026-12-05",
    )
    t_file = amethyst_home / "library" / f"{item_id:06d}-sync-guide.md"
    t_file.parent.mkdir(parents=True, exist_ok=True)
    t_file.write_text("Comprehensive architecture guide for building reliable offline first sync engines. " * 3)
    store.update(item_id, text_source="thread text", text_path=str(t_file))

    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.library.enrichment.summarizer.LibrarySummarizer._resolve_client", return_value=_LongTitleClient()):
        await svc.enrich(item_id)
        saved = svc.store.get(item_id)
        assert saved["title"] != "@dev: check https://t.co/xyz…"
        assert saved["title"] != "Sync Engine"
        assert saved["title"].startswith("Comprehensive Architecture Guide")
        assert not saved["title"].endswith("…")
        assert len(saved["title"]) <= 120


@pytest.mark.asyncio
async def test_enrich_preserves_user_edited_title(db, amethyst_home):
    mock_enrichment = Enrichment(
        category="tool",
        summary="HTTP Cats maps status codes to cat photos.",
        tags=("http", "cats"),
        entity={"title": "HTTP Cats"},
    )
    sum_res = {
        "suggested_title": "HTTP Cats — Visual HTTP Status Codes",
        "summary": "HTTP Cats maps every HTTP status code to a matching cat photograph.",
        "executive_summary": "HTTP Cats maps every HTTP status code to a matching cat photograph.",
        "category": "tool",
        "tags": ["http", "cats"],
        "entities": [],
        "overview_block": {"type": "takeaways", "takeaways": ["Visual HTTP reference"]},
        "takeaways": ["Visual HTTP reference"],
        "provider": "fake",
        "model": "fake-1",
    }

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    item_id = store.create(
        kind="post",
        title="My Custom Name",
        url="https://x.com/dev/status/99999",
        consumed_on="2026-12-05",
    )
    t_file = amethyst_home / "library" / f"{item_id:06d}-custom.md"
    t_file.parent.mkdir(parents=True, exist_ok=True)
    t_file.write_text("HTTP Cats maps every HTTP status code to a matching cat photograph for developers. " * 3)
    store.update(
        item_id,
        text_source="thread text",
        text_path=str(t_file),
        extra_data=json.dumps({"title_edited": True}),
    )

    with patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)), \
         patch("backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item", new=AsyncMock(return_value=sum_res)):
        await svc.enrich(item_id)
        saved = svc.store.get(item_id)
        assert saved["title"] == "My Custom Name"


def test_is_generic_social_or_url_title():
    from backend.library.service import is_generic_social_or_url_title

    assert is_generic_social_or_url_title("") is True
    assert is_generic_social_or_url_title("@dev: check https://t.co/xyz…") is True
    assert is_generic_social_or_url_title("Post by @dev") is True
    assert is_generic_social_or_url_title("X Post") is True
    assert is_generic_social_or_url_title("Reddit Post") is True
    assert is_generic_social_or_url_title("Reddit post in r/python") is True
    assert is_generic_social_or_url_title("Instagram Reel (abc123)") is True
    assert is_generic_social_or_url_title("x.com") is True
    assert is_generic_social_or_url_title("reddit.com") is True
    assert is_generic_social_or_url_title("Check https://t.co/abc123") is True
    assert is_generic_social_or_url_title("Some truncated post slice…") is True
    assert is_generic_social_or_url_title("https://example.com/post", "https://example.com/post") is True
    assert is_generic_social_or_url_title("HTTP Cats — Visual HTTP Status Codes") is False
    assert is_generic_social_or_url_title("My Custom Name") is False
    assert is_generic_social_or_url_title("Node.js Performance Guide") is False


def test_patch_library_item_title_sets_title_edited(db):
    from fastapi.testclient import TestClient
    from backend.api.main import app

    store = LibraryStore(db)
    item_id = store.create(
        kind="post",
        title="Post by @dev",
        url="https://x.com/dev/status/111",
        consumed_on="2026-12-05",
    )

    client = TestClient(app)
    note_res = client.patch(f"/api/library/{item_id}", json={"notes": "Interesting thread"})
    assert note_res.status_code == 200
    assert not (note_res.json().get("extra_data") or {}).get("title_edited")

    title_res = client.patch(f"/api/library/{item_id}", json={"title": "My Custom Name"})
    assert title_res.status_code == 200
    body = title_res.json()
    assert body["title"] == "My Custom Name"
    assert body["extra_data"]["title_edited"] is True


def test_post_library_preserves_caption_without_polluting_notes(db, monkeypatch):
    """POST /api/library with url + caption uses caption as text fallback without writing caption into notes."""
    from pathlib import Path
    from types import SimpleNamespace
    from fastapi.testclient import TestClient
    from backend.api.main import app
    from backend.library.service import LibraryService
    from backend.web.reader import FetchedPage

    async def fake_check_url_async(_url):
        return None

    async def fake_fetch(url):
        return FetchedPage(
            url=url,
            final_url=url,
            title="Blocked Page",
            text="",
            site="blocked.example",
            note="the page returned no readable text",
        )

    async def fake_x_oembed(url, **_):
        return {
            "title": "X Post",
            "author": "@dev",
            "site": "x.com",
            "text": "Post text could not be retrieved from X's public endpoints.",
            "external_links": [],
        }

    async def fake_wb_fetch(self, _url):
        return None

    async def fake_save_thumb(self, _item_id, _thumb_url):
        return None

    monkeypatch.setattr("backend.library.service.check_url_async", fake_check_url_async)
    monkeypatch.setattr("backend.mcp.ssrf.check_url_async", fake_check_url_async)
    monkeypatch.setattr("backend.library.service.fetch_readable", fake_fetch)
    monkeypatch.setattr("backend.library.service.x_oembed", fake_x_oembed)
    monkeypatch.setattr("backend.library.enrichment.wayback.WaybackClient.fetch_archived_content", fake_wb_fetch)
    monkeypatch.setattr(LibraryService, "_save_thumb", fake_save_thumb)
    monkeypatch.setattr("backend.config.load_library", lambda: SimpleNamespace(auto_enrich=False))

    client = TestClient(app)

    web_caption = "Mobile extracted article caption about building local-first sync engines."
    web_res = client.post("/api/library", json={
        "url": "https://blocked.example/article/sync",
        "title": "Local-first sync",
        "caption": web_caption,
    })
    assert web_res.status_code == 201
    web_item = web_res.json()
    assert web_item["text_source"] == "caption"
    assert web_item["notes"] is None
    assert web_caption in Path(web_item["text_path"]).read_text(encoding="utf-8")

    x_caption = "Mobile extracted X caption covering partial Postgres indexes for low p99 latency."
    x_res = client.post("/api/library", json={
        "url": "https://x.com/dev/status/190000999888777",
        "caption": x_caption,
    })
    assert x_res.status_code == 201
    x_item = x_res.json()
    assert x_item["text_source"] == "caption"
    assert x_item["notes"] is None
    assert x_caption in Path(x_item["text_path"]).read_text(encoding="utf-8")
