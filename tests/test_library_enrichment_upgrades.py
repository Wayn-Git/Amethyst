"""Regression tests for enrichment web research, link resolution, sweep queue, and Drive sync reliability."""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

from backend.library.enrichment.links_resolver import _search_official_tool_url, resolve_named_entity
from backend.library.enrichment.web_research import clean_search_subject, gather_web_research
from backend.library.storage.base import StorageError
from backend.library.storage.migration import MigrationEngine
from backend.library.store import LibraryStore


def test_clean_search_subject_strips_social_noise():
    assert clean_search_subject("Part 1: #minecraft Weather Glass 🚀 https://instagram.com/reel/abc") == "Weather Glass"


@pytest.mark.asyncio
async def test_gather_web_research_skips_recipe_spam_and_filters_noisy_hosts():
    recipe_res = await gather_web_research(
        title="5 Mins Butter Garlic Pasta",
        body="Ingredients: 1 tbsp butter, garlic, pasta, chilli flakes. 5 mins.",
        category="food",
        kind="video",
    )
    assert recipe_res["queries"] == []
    assert recipe_res["urls"] == []

    fake_web = [
        {"title": "Scan", "url": "https://urlscan.io/result/123/", "snippet": "scan"},
        {"title": "FB", "url": "https://www.facebook.com/fb-answers/weather-glass", "snippet": "fb"},
        {"title": "Weather Glass Mod", "url": "https://www.curseforge.com/minecraft/mc-mods/weather-glass", "snippet": "Minecraft mod by DuffoPuffo"},
    ]
    with patch("backend.web.search_service.search_web", new=AsyncMock(return_value=fake_web)), \
         patch("backend.web.search_service.search_wikipedia", new=AsyncMock(return_value=None)), \
         patch("backend.web.search_service.search_github", new=AsyncMock(return_value=[])):
        mod_res = await gather_web_research(
            title="Weather Glass",
            body="Client-side Minecraft mod by DuffoPuffo",
            category="tool",
            kind="video",
        )
    assert mod_res["urls"] == ["https://www.curseforge.com/minecraft/mc-mods/weather-glass"]
    assert "curseforge.com" in mod_res["context_text"]
    assert "urlscan.io" not in mod_res["context_text"]


@pytest.mark.asyncio
async def test_search_official_tool_url_prefers_authoritative_hubs_and_drops_aggregators():
    hits = [
        {"title": "Weather Glass site", "url": "https://beavercheck.com/sites/weather-glass/content"},
        {"title": "Weather Glass - Minecraft Mods", "url": "https://www.curseforge.com/minecraft/mc-mods/weather-glass"},
    ]
    with patch("backend.web.search_service.search_web", new=AsyncMock(return_value=hits)):
        url, provider = await _search_official_tool_url("Weather Glass", detail_hint="Minecraft mod", ent_type="tool")
    assert url == "https://www.curseforge.com/minecraft/mc-mods/weather-glass"
    assert provider == "web_search"


@pytest.mark.asyncio
async def test_resolve_named_entity_searches_before_google_stub():
    with patch("backend.library.enrichment.links_resolver._search_official_tool_url", new=AsyncMock(return_value=("https://store.steampowered.com/app/1145350/Hades_II/", "web_search"))):
        row = await resolve_named_entity("Hades II", "game", registry=object(), detail_hint="Supergiant Games", allow_web_search=True)
    assert row["url"] == "https://store.steampowered.com/app/1145350/Hades_II/"
    assert row["provider"] == "web_search"


def test_unsummarized_include_stale_prioritizes_empty_then_local_or_lite_and_skips_notes(db):
    store = LibraryStore(db)
    id_good = store.create(kind="article", title="Good")
    store.update(id_good, summary="Comprehensive analytical synthesis " * 6, enrichment_model="google:gemini-3.5-flash")

    id_local = store.create(kind="post", title="Local")
    store.update(id_local, summary="Short local summary that needs full LLM enrichment.", enrichment_model="local:extractive")

    id_lite = store.create(kind="video", title="Lite")
    store.update(id_lite, summary="Lite model summary " * 8, enrichment_model="google:gemini-3.5-flash-lite")

    id_note = store.create(kind="note", title="Personal Note")
    store.update(id_note, summary="My private thoughts", text_source="note", enrichment_model=None)

    id_empty = store.create(kind="video", title="Empty")

    stale_rows = [r["id"] for r in store.unsummarized(limit=20, include_stale=True)]
    assert stale_rows[0] == id_empty
    assert id_local in stale_rows
    assert id_lite in stale_rows
    assert id_note not in stale_rows
    assert id_good not in stale_rows

    default_rows = [r["id"] for r in store.unsummarized(limit=20)]
    assert default_rows == [id_empty]


@pytest.mark.asyncio
async def test_migration_engine_skips_403_external_thumbnails_and_recovers_stale_in_progress(db, tmp_path: Path):
    store = LibraryStore(db)
    thumb = tmp_path / "832242-thumb.jpg"
    thumb.write_bytes(b"\xff\xd8\xff\xe0" + b"1" * 700)
    md = tmp_path / "832242.md"
    md.write_text("# Item\n\nContent", encoding="utf-8")

    item_id = store.create(kind="article", title="Wiki Item")
    store.update(
        item_id,
        thumbnail_url="https://upload.wikimedia.org/test.jpg",
        thumbnail_path=str(thumb),
        text_path=str(md),
    )

    db.execute(
        """
        INSERT INTO storage_migration_manifest (
            item_id, file_type, local_path, file_size, checksum, target_folder, status, updated_at
        ) VALUES (?, 'thumbnail', ?, 704, 'abc', 'media', 'in_progress', datetime('now', '-25 minutes'))
        """,
        (item_id, str(thumb)),
    )
    db.commit()

    mock_provider = AsyncMock()
    mock_provider.bridge = object()
    mock_provider.write.side_effect = StorageError(
        "Google Drive action GOOGLEDRIVE_UPLOAD_FROM_URL failed: Failed to download file from source URL. Forbidden - Access to this resource is denied"
    )

    eng = MigrationEngine(gdrive_provider=mock_provider)
    res = await eng.step(batch_size=5)
    assert res["failed"] == 0

    status_row = db.execute(
        "SELECT status FROM storage_migration_manifest WHERE item_id = ? AND file_type = 'thumbnail'",
        (item_id,),
    ).fetchone()
    assert status_row["status"] == "skipped"
    assert eng.get_status()["failed"] == 0
    assert eng.get_status()["in_progress"] == 0


def test_schedule_catalog_export_works_without_running_event_loop(monkeypatch):
    from backend.library.storage import sync_engine

    created: dict[str, object] = {}

    class _FakeTimer:
        def __init__(self, interval, fn):
            created["interval"] = interval
            created["fn"] = fn
            self.daemon = False
            self.started = False

        def cancel(self):
            pass

        def start(self):
            self.started = True
            created["started"] = True

    monkeypatch.setattr(sync_engine.threading, "Timer", _FakeTimer)
    monkeypatch.setattr("backend.library.storage.config.StorageConfigStore.get_config", lambda self: {"gdrive_root_id": "folder_123"})

    sync_engine.schedule_catalog_export(delay=1.5)
    assert created.get("started") is True
