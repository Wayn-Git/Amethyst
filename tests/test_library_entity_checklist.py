"""Tests for adaptive entity_checklist overview blocks and roundup enrichment."""

from __future__ import annotations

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


class _MockResp:
    def __init__(self, payload: dict):
        self.text = __import__("json").dumps(payload)


class _MockClient:
    def __init__(self, payload: dict):
        self._payload = payload

    async def complete(self, messages, tools=None):
        return _MockResp(self._payload)


async def test_summarizer_emits_entity_checklist_for_movie_roundup(db):
    from backend.library.enrichment.summarizer import LibrarySummarizer

    summarizer = LibrarySummarizer()
    client = _MockClient({
        "summary": "A curated sci-fi watchlist covering two standout films.",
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
                {"title": "Unmentioned Phantom Movie", "kind": "movie", "note": "Hallucinated"},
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
    assert len(res["takeaways"]) == 2


async def test_summarizer_downgrades_app_fixes_list_to_takeaways(db):
    from backend.library.enrichment.summarizer import LibrarySummarizer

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


async def test_service_enrich_roundup_preserves_title_hydrates_items_and_keeps_checks(db, monkeypatch):
    import json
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
    )
    store.update(
        item_id,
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
                    {"id": "ent-3", "rank": 3, "title": "Solaris", "kind": "movie", "subtitle": "", "note": "Classic sci-fi", "checked": False},
                ],
            },
            "takeaways": ["Arrival — Linguistics sci-fi", "Dune — Desert epic", "Solaris — Classic sci-fi"],
            "provider": "fake",
            "model": "fake-1",
        }

    class _FakeReg:
        async def search(self, kind, query, limit=5):
            if query.lower() == "solaris":
                raise RuntimeError("provider timeout")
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
    assert len(ob["items"]) == 3
    assert ob["items"][0]["checked"] is True
    assert ob["items"][0]["saved_item_id"] == 99
    assert ob["items"][0]["poster"] == "https://img.example.com/arrival.jpg"
    assert ob["items"][1]["entity_data"]["rating"] == "8.1/10 TMDB"
    assert ob["items"][2]["title"] == "Solaris"


def test_roundup_allows_real_titles_starting_with_imperative_words():
    """Important #6a: real movie/book titles like 'Don't Look Up' or 'Run Lola Run' survive."""
    raw = {
        "type": "entity_checklist",
        "list_title": "Great Films",
        "items": [
            {"title": "Don't Look Up", "kind": "movie"},
            {"title": "Run Lola Run", "kind": "movie"},
            {"title": "Never Let Me Go", "kind": "book"},
        ],
    }
    block = build_overview_block(
        "entity_checklist",
        raw,
        source_attribution="caption",
        source_text="Watch Don't Look Up and Run Lola Run, and read Never Let Me Go.",
    )
    assert block["type"] == "entity_checklist"
    assert [it["title"] for it in block["items"]] == [
        "Don't Look Up",
        "Run Lola Run",
        "Never Let Me Go",
    ]


def test_roundup_rejects_noun_phrase_and_numbered_fix_lists():
    """Important #6b: numbered fix items and noun-phrase fix lists under 'things to fix' downgrade."""
    raw = {
        "type": "entity_checklist",
        "list_title": "10 things in this app to fix",
        "items": [
            {"title": "1. Fix thumbnail cache", "kind": "product"},
            {"title": "Slow thumbnail loading", "kind": "product"},
            {"title": "Missing error boundary", "kind": "product"},
        ],
    }
    block = build_overview_block(
        "entity_checklist",
        raw,
        source_attribution="caption",
        source_text="Here are 10 things in this app to fix: 1. Fix thumbnail cache, Slow thumbnail loading, Missing error boundary.",
    )
    assert block["type"] == "takeaways"


async def test_service_enrich_roundup_with_generic_title_does_not_hijack_and_hydrates_lowercase(db, monkeypatch):
    """Critical #2 & Important #4: generic title uses list_title not single entity; trailer skipped for url; lowercase attrs used."""
    from backend.db.connection import get_connection
    from backend.library import enrich as enrichment_mod
    from backend.library.enrichment.summarizer import LibrarySummarizer
    from backend.library.providers.registry import ProviderRegistry
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore

    conn = get_connection()
    store = LibraryStore(conn)
    service = LibraryService(store)
    item_id = store.create(
        title="Instagram",
        kind="video",
        url="https://instagram.com/reel/generic_roundup/",
    )
    await service.replace_text(item_id, "Top 2 Sci-Fi Movies: Arrival and Dune.", note="")

    async def _fake_enrich_text(*args, **kwargs):
        return enrichment_mod.Enrichment(
            category="movie",
            summary="Sci-fi roundup.",
            tags=("cinema",),
            entity={"title": "Arrival", "category": "movie"},
            resources=(),
        )

    async def _fake_summarize(self, **kwargs):
        return {
            "summary": "Sci-fi roundup.",
            "executive_summary": "Sci-fi roundup.",
            "category": "movie",
            "tags": ["cinema"],
            "entities": [{"name": "Arrival", "type": "movie"}, {"name": "Dune", "type": "movie"}],
            "overview_block": {
                "type": "entity_checklist",
                "list_kind": "movie",
                "list_title": "Top 2 Sci-Fi Movies",
                "items": [
                    {"id": "ent-1", "rank": 1, "title": "Arrival", "kind": "movie", "subtitle": "", "note": "Linguistic sci-fi", "checked": False},
                    {"id": "ent-2", "rank": 2, "title": "Dune", "kind": "movie", "subtitle": "", "note": "Desert epic", "checked": False},
                ],
            },
            "takeaways": ["Arrival", "Dune"],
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
                    "rating": {"value": "8.0/10 TMDB"},
                    "actions": {"value": [
                        {"label": "Watch Trailer", "url": "https://www.youtube.com/watch?v=abc12345678", "kind": "trailer"},
                        {"label": "TMDB", "url": f"https://www.themoviedb.org/movie/{ident}", "kind": "details"},
                    ]},
                    "attributes": {"value": {"director": "Denis Villeneuve", "year": "2016"}},
                }
            }

    monkeypatch.setattr(enrichment_mod, "enrich_text", _fake_enrich_text)
    monkeypatch.setattr(LibrarySummarizer, "summarize_item", _fake_summarize)
    monkeypatch.setattr(ProviderRegistry, "get_instance", classmethod(lambda cls: _FakeReg()))

    updated = await service.enrich(item_id)
    assert updated["title"] != "Arrival"
    assert updated["title"] == "Top 2 Sci-Fi Movies"
    ob = updated["overview_block"]
    assert ob["items"][0]["url"] == "https://www.themoviedb.org/movie/arrival"
    assert "Denis Villeneuve" in ob["items"][0]["subtitle"]
    assert "2016" in ob["items"][0]["subtitle"]


async def test_summarizer_cache_version_misses_legacy_entries(db):
    """Important #5: legacy cache entries without schema version do not block entity_checklist upgrade."""
    import hashlib
    from backend.library.enrichment.summarizer import LibrarySummarizer

    summarizer = LibrarySummarizer()
    text = "Top 2 Sci-Fi Movies: Arrival and Dune."
    legacy_key = hashlib.sha256(f"Top 2:{text[:4000]}:fake-1".encode("utf-8")).hexdigest()
    summarizer.cache.set("summarizer", legacy_key, {"summary": "legacy", "overview_block": {"type": "takeaways", "takeaways": ["old"]}}, ttl_seconds=3600)

    client = _MockClient({
        "summary": "Upgraded roundup.",
        "category": "movie",
        "tags": ["cinema"],
        "entities": [{"name": "Arrival", "type": "movie"}, {"name": "Dune", "type": "movie"}],
        "overview_block": {
            "type": "entity_checklist",
            "list_title": "Top 2",
            "items": [
                {"title": "Arrival", "kind": "movie"},
                {"title": "Dune", "kind": "movie"},
            ],
        },
    })
    res = await summarizer.summarize_item(title="Top 2", text=text, kind="video", client=client, provider="fake", model="fake-1")
    assert res["overview_block"]["type"] == "entity_checklist"


def test_post_library_persists_prefetched_entity_and_thumbnail(db, monkeypatch):
    """Important #8: POST /api/library accepts entity and thumbnail_url for saved checklist entries."""
    import io
    from fastapi.testclient import TestClient
    from PIL import Image
    from backend.api.main import app

    buf = io.BytesIO()
    Image.new("RGB", (400, 600), (10, 120, 200)).save(buf, "JPEG")
    img_bytes = buf.getvalue()

    class _FakeResp:
        status_code = 200
        content = img_bytes

    class _FakeClient:
        def __init__(self, *a, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, headers=None):
            return _FakeResp()

    import httpx
    monkeypatch.setattr(httpx, "AsyncClient", _FakeClient)

    client = TestClient(app)
    res = client.post("/api/library", json={
        "title": "Arrival",
        "kind": "movie",
        "notes": "Linguistics sci-fi",
        "thumbnail_url": "https://img.example.com/arrival.jpg",
        "entity": {"title": "Arrival", "poster": "https://img.example.com/arrival.jpg", "rating": "7.9/10 TMDB"},
    })
    assert res.status_code == 201
    created = res.json()
    assert created["entity"]["rating"] == "7.9/10 TMDB"
    assert created["has_thumbnail"] is True
