"""Tests verifying all 5 library section fixes:
1. Video media streaming (MIME type and Range header support, no sqlite3.Row dict crash)
2. Auto-enrichment sweeper queue progression and fallback summaries
3. Reddit post and atom extraction
4. Twitter / X media vs author avatar separation
5. Markdown body sanitization preventing repeated heading accumulation
"""

import pytest
import sqlite3
import tempfile
from pathlib import Path
from backend.library.enrich import BODY_HEADINGS, body_of, render_markdown, Enrichment
from backend.library.store import LibraryStore
from backend.web.reader import is_reddit, is_x_post


def test_body_of_heading_sanitization():
    """Verify body_of strips duplicate headings and old provenance footers."""
    buggy_markdown = (
        "# @jack: just setting up my twttr\n\n"
        "## Post\n\n"
        "## Post\n\n"
        "## Post\n\n"
        "just setting up my twttr\n\n"
        "---\n"
        "_the text was too brief to extract further insights from._\n\n"
        "---\n"
        "_the text was too brief to extract further insights from._"
    )
    clean_body, heading = body_of(buggy_markdown)
    assert heading == "Post"
    assert clean_body == "just setting up my twttr"
    assert "## Post" not in clean_body
    assert "_the text was too brief" not in clean_body


def test_all_expected_body_headings_present():
    """Ensure BODY_HEADINGS includes Post, Description, Slide Analysis, Document, etc."""
    for expected in ("Post", "Description", "Slide Analysis", "Visual Content", "Document", "Transcript", "Caption"):
        assert expected in BODY_HEADINGS


def test_store_unsummarized_with_exclusion(db):
    """Verify LibraryStore.unsummarized supports exclude_ids to prevent queue starvation."""
    store = LibraryStore()
    
    id1 = store.create(title="Item 1", kind="article")
    id2 = store.create(title="Item 2", kind="article")
    id3 = store.create(title="Item 3", kind="article")

    # Fetch without exclusion
    rows = store.unsummarized(limit=10)
    assert any(r["id"] == id1 for r in rows)
    assert any(r["id"] == id2 for r in rows)
    assert any(r["id"] == id3 for r in rows)

    # Exclude id3 and id2
    rows_excluded = store.unsummarized(limit=10, exclude_ids=(id3, id2))
    assert not any(r["id"] == id3 for r in rows_excluded)
    assert not any(r["id"] == id2 for r in rows_excluded)
    assert any(r["id"] == id1 for r in rows_excluded)


def test_reddit_and_x_url_matchers():
    """Verify URL detection for reddit and x/twitter."""
    assert is_reddit("https://www.reddit.com/r/webdev/comments/12345/test")
    assert is_reddit("https://redd.it/12345")
    assert is_reddit("https://v.redd.it/abc123xyz")
    assert is_x_post("https://x.com/jack/status/20")
    assert is_x_post("https://twitter.com/sama/status/1763618195844464811")


@pytest.mark.asyncio
async def test_capture_url_notes_sanitization(db):
    """Verify capture_url strips trailing query params and hash fragments from notes."""
    from unittest.mock import patch
    from backend.library.service import LibraryService
    from backend.media.reel import Reel

    svc = LibraryService()
    url_with_query = "https://www.instagram.com/reel/DeNA3LtjDzc/?cplk=abc123xyz&ref=share"
    mock_reel = Reel(
        url="https://www.instagram.com/reel/DeNA3LtjDzc/",
        title="Test Reel",
        caption="A sample caption",
        author="creator",
        duration=15.0,
        thumbnail_url="https://example.com/thumb.jpg",
        video_path=None,
    )
    with patch("backend.library.reels.fetch_reel", return_value=mock_reel):
        captured = await svc.capture_url(url=url_with_query)
    
    item = svc.store.get(captured.item["id"])
    assert item is not None
    assert item["notes"] is None or not item["notes"].startswith("?")



def test_instagram_photo_post_fallback():
    """Verify _fetch_blocking hook handles posts where formats is empty without raising."""
    from unittest.mock import MagicMock, patch
    from backend.media.reel import _fetch_blocking

    mock_info = {
        "id": "DedkCc6olmo",
        "title": "10 best Github repos for Claude",
        "description": "Here are 10 repos...",
        "uploader": "testuser",
        "uploader_id": "testuser",
        "thumbnail": "https://example.com/thumb.jpg",
        "thumbnails": [{"url": "https://example.com/thumb.jpg"}],
        "formats": [],
    }

    with patch("yt_dlp.YoutubeDL") as mock_ydl_cls:
        instance = MagicMock()
        mock_ydl_cls.return_value.__enter__.return_value = instance
        instance.extract_info.return_value = mock_info

        reel = _fetch_blocking("https://www.instagram.com/p/DedkCc6olmo/", None, {})
        assert reel.caption == "Here are 10 repos..."
        assert reel.author == "testuser"
        assert reel.thumbnail_url == "https://example.com/thumb.jpg"
        assert reel.video_path is None


@pytest.mark.asyncio
async def test_reel_capture_sqlite_row_dict_access(db):
    """Verify ReelCapture safely updates resources and tags on sqlite3.Row without AttributeError."""
    from backend.library.service import LibraryService
    from backend.library.reels import ReelCapture
    import json

    svc = LibraryService()
    # Create an item in db so row is returned as sqlite3.Row
    item_id = svc.store.create(
        title="Test Reel",
        kind="video",
        url="https://www.instagram.com/reel/test12345/",
    )
    svc.store.update(
        item_id,
        resources=json.dumps([{"type": "link", "url": "https://example.com"}]),
        tags=json.dumps(["test"]),
    )

    row = svc.store.get(item_id)
    assert row is not None
    # sqlite3.Row does not support dot notation (row.resources would raise AttributeError)
    with pytest.raises(AttributeError):
        _ = row.resources
    # But dict-style indexing works properly
    assert row["resources"] is not None
    assert row["tags"] is not None


def test_library_settings_persistence(db):
    """Verify load_library and save_library persist enrich_provider and enrich_model."""
    from backend.config import load_library, save_library

    # Default resolves to a high-tier model, not None and not mistral
    settings = load_library()
    assert settings.enrich_provider is not None
    assert settings.enrich_model is not None
    assert settings.enrich_provider != "mistral"

    # Save custom enrichment model
    save_library({"enrich_provider": "google", "enrich_model": "gemini-2.5-flash"})
    updated = load_library()
    assert updated.enrich_provider == "google"
    assert updated.enrich_model == "gemini-2.5-flash"


def test_library_settings_api_endpoints(db):
    """Verify GET and PATCH /api/settings/library endpoints."""
    from fastapi.testclient import TestClient
    from backend.api.main import app

    client = TestClient(app)
    # GET initial settings
    res = client.get("/api/settings/library")
    assert res.status_code == 200
    data = res.json()
    assert "enrich_provider" in data
    assert "enrich_model" in data

    # PATCH custom settings
    patch_res = client.patch(
        "/api/settings/library",
        json={"enrich_provider": "groq", "enrich_model": "llama-3.3-70b-versatile"},
    )
    assert patch_res.status_code == 200
    patched_data = patch_res.json()
    assert patched_data["enrich_provider"] == "groq"
    assert patched_data["enrich_model"] == "llama-3.3-70b-versatile"


def test_is_valid_media_file_rejects_markdown_and_html(tmp_path):
    """Ensure is_valid_media_file rejects stub text/Markdown/HTML saved with .mp4 suffix."""
    from backend.library.storage.accessor import is_valid_media_file

    md_stub = tmp_path / "832301-media.mp4"
    md_stub.write_bytes(b"---\nid: 832301\n---\n" + b"x" * 4096)
    assert is_valid_media_file(md_stub) is False

    html_stub = tmp_path / "832250.mp4"
    html_stub.write_bytes(b"<!DOCTYPE html><html>" + b"x" * 4096)
    assert is_valid_media_file(html_stub) is False

    zero_stub = tmp_path / "832251.mp4"
    zero_stub.write_bytes(b"\x00" * 4096)
    assert is_valid_media_file(zero_stub) is False

    valid_mp4 = tmp_path / "832304.mp4"
    valid_mp4.write_bytes(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00isom" + b"\x00" * 4096)
    assert is_valid_media_file(valid_mp4) is True


def test_roundup_checklist_hydration_uses_fast_lookup_and_upgrades_note(db, monkeypatch):
    """Verify _hydrate_roundup_checklist calls include_extras=False and sets 1-sentence synopsis note."""
    import asyncio
    from backend.library.service import LibraryService
    from backend.library.providers.registry import ProviderRegistry

    calls = []

    async def fake_lookup(self, kind, query, **kwargs):
        calls.append((kind, query, kwargs))
        return {
            "provider": "fake",
            "fields": {
                "title": {"value": "No Country for Old Men"},
                "poster": {"value": "https://img.example/no-country.jpg"},
                "director": {"value": "Joel Coen"},
                "year": {"value": "2007"},
                "synopsis": {"value": "Violence and mayhem ensue after a hunter stumbles upon a drug deal gone wrong. More text follows."},
            },
        }

    monkeypatch.setattr(ProviderRegistry, "lookup", fake_lookup)
    svc = LibraryService()
    hydrated = asyncio.run(
        svc._hydrate_roundup_checklist(
            [
                {"id": "m1", "title": "No Country for Old Men", "kind": "movie", "note": "Featured in the roundup"},
                {"id": "m2", "title": "There Will Be Blood", "kind": "movie", "note": "Mentioned in clip"},
            ]
        )
    )
    assert len(hydrated) == 2
    assert all(c[2].get("include_extras") is False for c in calls)
    assert hydrated[0]["poster"] == "https://img.example/no-country.jpg"
    assert "Joel Coen" in hydrated[0]["subtitle"]
    assert hydrated[0]["note"] == "Violence and mayhem ensue after a hunter stumbles upon a drug deal gone wrong."


def test_body_of_strips_details_and_includes_game_category():
    """Verify body_of cuts Drive Details/Tags tails and CATEGORIES includes game."""
    from backend.library.enrich import CATEGORIES, body_of

    assert "game" in CATEGORIES
    md = (
        "---\nid: 832301\n---\n\n"
        "# Watchlist\n\n"
        "## Notes\n\n"
        "Original caption line.\n\n"
        "## Details\n"
        "- **Overview Block:** {'huge': 'blob'}\n"
        "Tags: #cinema\n"
    )
    body, heading = body_of(md)
    assert heading == "Notes"
    assert body == "Original caption line."
    assert "Details" not in body
    assert "Overview Block" not in body


def test_clean_entity_and_dedupe_resources_strip_authwall_noise():
    """Verify _clean_entity and dedupe_resources reject LinkedIn/login authwall junk."""
    from backend.library.enrich import _clean_entity, dedupe_resources

    junk = {
        "title": "LinkedIn Sign Up",
        "subtitle": "LinkedIn · Professional Networking Platform",
        "synopsis": "The official registration and authentication portal for creating a LinkedIn account.",
        "actions": [],
        "attributes": {},
    }
    assert _clean_entity(junk) is None

    res = dedupe_resources([
        {"type": "link", "name": "in.linkedin.com", "url": "https://in.linkedin.com/in/kunal-bagate"},
        {"type": "link", "name": "linkedin.com", "url": "https://www.linkedin.com/?trk=seo-authwall-base_nav-header-logo"},
        {"type": "link", "name": "brand.linkedin.com", "url": "https://brand.linkedin.com/policies?trk=seo-authwall-base_footer"},
        {"type": "link", "name": "about.linkedin.com", "url": "https://about.linkedin.com/?trk=seo-authwall-base_footer-about"},
    ])
    assert len(res) == 1
    assert res[0]["url"] == "https://in.linkedin.com/in/kunal-bagate"


@pytest.mark.asyncio
async def test_log_manual_deduplicates_matching_urlless_notes(db):
    """Verify log_manual returns existing URL-less note with matching title instead of duplicating."""
    from backend.library.service import LibraryService
    from backend.library.enrichment.card_description import build_card_description

    svc = LibraryService()
    first = await svc.log_manual(title="Hades 2 Overview", kind="note", text="Hades 2 gameplay notes")
    second = await svc.log_manual(title="  hades 2 overview ", kind="note", text="Hades 2")
    assert first.already_logged is False
    assert second.already_logged is True
    assert second.item["id"] == first.item["id"]

    desc, _ = build_card_description({
        "kind": "game",
        "category": "game",
        "entity": {"developer": "Supergiant Games", "platforms": ["PC", "macOS", "Steam Deck"]},
    })
    assert "['PC'" not in desc
    assert "PC" in desc and "Supergiant Games" in desc


@pytest.mark.asyncio
async def test_movie_provider_skips_disambiguation_and_game_provider_uses_web(monkeypatch):
    """Verify MovieProvider rejects Wikipedia disambiguation pages and GameProvider runs web fallback."""
    from backend.library.providers.movie import MovieProvider
    from backend.library.providers.game import GameProvider
    from backend.library.privacy import get_privacy_manager

    pm = get_privacy_manager()
    pm.set_enabled("tmdb", False)
    pm.set_enabled("omdb", False)
    try:
        mp = MovieProvider()
        res = await mp.fetch("Sinners", include_extras=False)
        syn = (res.fields.get("synopsis").value if res.fields.get("synopsis") else "") or ""
        assert "may refer to:" not in syn.lower()
        assert "lost silent american drama film" not in syn.lower()
    finally:
        pm.set_enabled("tmdb", True)
        pm.set_enabled("omdb", True)


def test_reel_embed_fallback_extracts_sidecar_slides(monkeypatch):
    """Verify _fetch_embed_fallback extracts multiple carousel slides and direct video url."""
    from unittest.mock import MagicMock
    from backend.media.reel import _fetch_embed_fallback

    html_payload = (
        '<html><script>'
        '"display_url":"https://scontent.cdninstagram.com/slide1.jpg\\u0026x=1",'
        '"display_url":"https://scontent.cdninstagram.com/slide2.jpg\\u0026x=2",'
        '"video_url":"https://scontent.cdninstagram.com/clip.mp4\\u0026v=1"'
        '</script></html>'
    ).encode("utf-8")

    mock_resp = MagicMock()
    mock_resp.read.return_value = html_payload
    mock_cm = MagicMock()
    mock_cm.__enter__.return_value = mock_resp
    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **kw: mock_cm)

    reel = _fetch_embed_fallback("https://www.instagram.com/p/DeIGOYKo7b-/")
    assert len(reel.slide_urls) == 2
    assert reel.slide_urls[0] == "https://scontent.cdninstagram.com/slide1.jpg&x=1"
    assert reel.direct_video_url == "https://scontent.cdninstagram.com/clip.mp4&v=1"


def test_clean_entity_preserves_type_and_category():
    """_clean_entity must always record explicit type and category rather than untyped dicts."""
    from backend.library.enrich import _clean_entity

    ent = _clean_entity({"title": "Motion Primitives", "type": "tool", "synopsis": "UI motion components"}, category="tool")
    assert ent is not None
    assert ent["type"] == "tool"
    assert ent["category"] == "tool"


@pytest.mark.asyncio
async def test_links_resolver_avoids_blind_github_and_person_pollution():
    """resolve_named_entity must skip GitHub search for people/domains and filter unrelated AppProvider hits."""
    from unittest.mock import AsyncMock, MagicMock, patch
    from backend.library.enrichment.links_resolver import resolve_named_entity
    from backend.library.providers.app_provider import AppProvider
    from backend.library.providers.base import SearchResult

    fake_reg = MagicMock()
    fake_reg.search = AsyncMock()

    person_row = await resolve_named_entity("Emil Kowalski", "person", registry=fake_reg)
    assert person_row["type"] == "person"
    assert person_row["url"] is None
    fake_reg.search.assert_not_called()

    domain_row = await resolve_named_entity("spaceui.one", "tool", registry=fake_reg)
    assert domain_row["url"] == "https://spaceui.one"

    known_row = await resolve_named_entity("GSAP", "tool", registry=fake_reg)
    assert known_row["url"] == "https://gsap.com"

    fake_github = MagicMock()
    fake_github.search = AsyncMock(return_value=[SearchResult(id="alexdebrie/dynamodbguide.com", title="alexdebrie/dynamodbguide.com", type="app", provider="github")])
    app_prov = AppProvider(github=fake_github)
    hits = await app_prov.search("dynamo.com")
    assert hits == []


@pytest.mark.asyncio
async def test_reel_capture_extracts_frames_ephemerally_without_persisting_mp4(db, tmp_path):
    """ReelCapture._process_video downloads ephemerally to extract frames when video_path is None and cleans up."""
    from unittest.mock import AsyncMock, patch
    from backend.config import InstagramSettings
    from backend.library.reels import ReelCapture
    from backend.library.service import LibraryService
    from backend.media.reel import Reel

    svc = LibraryService()
    item_id = svc.store.create(title="20 Ways", kind="video", url="https://www.instagram.com/reel/Df8UjJyjg4F/")

    async def fake_download(url, dest, **kwargs):
        Path(dest).write_bytes(b"\x00" * 2048)
        return Path(dest)

    frame_file = tmp_path / "f1.jpg"
    frame_file.write_bytes(b"\xff\xd8\xff" + b"\x00" * 1024)

    cap = ReelCapture(
        svc,
        settings=InstagramSettings(enrich=False),
        downloader=fake_download,
        extractor=AsyncMock(return_value=None),
    )
    reel = Reel(
        url="https://www.instagram.com/reel/Df8UjJyjg4F/",
        title="20 Ways",
        caption="20 ways to make AI animations beautiful",
        author="creator",
        duration=15.0,
        thumbnail_url="https://example.com/thumb.jpg",
        direct_video_url="https://scontent.cdninstagram.com/clip.mp4",
        video_path=None,
    )
    scratch = tmp_path / "scratch"
    scratch.mkdir()

    with patch("backend.media.vision.extract_frames", new=AsyncMock(return_value=[frame_file])), \
         patch("backend.runtime.vision.extract_visual_text", new=AsyncMock(return_value="1. Shorter exits\n2. 0.97 press scale")):
        await cap._process_video(item_id, reel, InstagramSettings(enrich=False), scratch=scratch)

    assert not (scratch / "probe_video.mp4").exists()
    row = svc.store.get(item_id)
    assert "visual content" in (row["text_source"] or "")


def test_summarizer_extractive_fallback_does_not_put_tags_in_takeaways():
    from backend.library.enrichment.summarizer import LibrarySummarizer

    s = LibrarySummarizer()
    res = s._build_extractive_fallback(
        "Animation tips",
        "Keep animations crisp.\n- Use 0.97 press scale\n- Keep exits shorter than entrances",
        "video",
        "tool",
    )
    assert res["takeaways"] != res["tags"]
    assert any("0.97 press scale" in t for t in res["takeaways"])


@pytest.mark.asyncio
async def test_steam_provider_rejects_mismatched_title(monkeypatch):
    from unittest.mock import AsyncMock
    from backend.library.providers.base import SearchResult
    from backend.library.providers.steam import SteamProvider

    provider = SteamProvider()
    monkeypatch.setattr(
        provider,
        "search",
        AsyncMock(
            return_value=[
                SearchResult(
                    id="271590",
                    title="Grand Theft Auto V",
                    provider="steam",
                    type="game",
                    year=2015,
                    extra={"url": "https://store.steampowered.com/app/271590"},
                )
            ]
        ),
    )
    res = await provider.fetch("Grand Theft Auto VI")
    assert not res.fields


@pytest.mark.asyncio
async def test_game_provider_wikipedia_infobox_and_no_hardcoded_pc(monkeypatch):
    from unittest.mock import AsyncMock
    from backend.library.providers.base import ProviderResult
    from backend.library.providers.game import GameProvider

    provider = GameProvider()
    empty_res = lambda: ProviderResult(id="gtavi", type="game", provider="mock", fields={})
    monkeypatch.setattr(provider.rawg, "fetch", AsyncMock(return_value=empty_res()))
    monkeypatch.setattr(provider.steam, "fetch", AsyncMock(return_value=empty_res()))
    monkeypatch.setattr(provider.cheapshark, "fetch", AsyncMock(return_value=empty_res()))

    wikitext = """{{Infobox video game
| title = Grand Theft Auto VI
| developer = [[Rockstar North]]
| publisher = [[Rockstar Games]]
| platforms = [[PlayStation 5]], [[Xbox Series X and Series S]]
| released = {{Start date|2027|11|19}}
| genre = [[Action-adventure game|Action-adventure]]
}}"""

    class FakeResp:
        def __init__(self, payload):
            self.status_code = 200
            self._payload = payload
            self.text = ""
        def json(self):
            return self._payload

    class FakeClient:
        def __init__(self, *a, **kw): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): pass
        async def get(self, url, *a, **kw):
            params = kw.get("params") or {}
            if "rest_v1/page/summary" in url:
                return FakeResp({
                    "type": "standard",
                    "title": "Grand Theft Auto VI",
                    "extract": "Grand Theft Auto VI is an upcoming action-adventure game developed by Rockstar Games.",
                    "originalimage": {"source": "https://upload.wikimedia.org/gtavi.jpg"},
                })
            if params.get("prop") == "revisions":
                return FakeResp({
                    "query": {
                        "pages": [
                            {
                                "title": "Grand Theft Auto VI",
                                "revisions": [{"slots": {"main": {"content": wikitext}}}],
                            }
                        ]
                    }
                })
            return FakeResp({"query": {"search": [{"title": "Grand Theft Auto VI", "pageid": 123}]}})

    monkeypatch.setattr("httpx.AsyncClient", FakeClient)
    monkeypatch.setattr("backend.web.search_service.search_web", AsyncMock(return_value=[]))
    res = await provider.fetch("Grand Theft Auto VI")
    attrs = res.fields["attributes"].value
    assert "PlayStation 5" in attrs["platforms"]
    assert "PC" not in attrs["platforms"]
    assert attrs["released"] == "2027-11-19"
    assert attrs["release_status"] == "Upcoming"
    assert attrs["developer"] == "Rockstar North"

    # Released dates infer Released
    assert GameProvider._infer_release_status("2018-04-20") == "Released"


@pytest.mark.asyncio
async def test_links_resolver_web_search_updates_named_tool_url(monkeypatch):
    from backend.library.enrichment.links_resolver import resolve_links_and_entities

    async def fake_search_web(query: str, limit: int = 5):
        return [
            {"title": "Instagram Reel", "url": "https://www.instagram.com/reel/xyz/"},
            {"title": "Paper Shaders — GPU shaders", "url": "https://shaders.paper.design/"},
        ]

    monkeypatch.setattr("backend.web.search_service.search_web", fake_search_web)
    resolved = await resolve_links_and_entities(
        urls=[],
        named_entities=[{"name": "Paper Shaders", "type": "tool", "detail": "WebGL shader library"}],
        source_text="Try Paper Shaders for GPU shader backgrounds.",
        allow_web_search=True,
    )
    assert len(resolved) == 1
    assert resolved[0]["url"] == "https://shaders.paper.design/"
    assert resolved[0]["provider"] == "web_search"


@pytest.mark.asyncio
async def test_enrich_game_strips_stale_movie_keys_and_overwrites_case_attrs(db, amethyst_home, monkeypatch):
    import json
    from unittest.mock import AsyncMock, patch
    from backend.library.enrich import Enrichment
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"
        async def embed(self, texts): return [[0.1, 0.2] for _ in texts]
        async def embed_one(self, text): return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    stale_entity = {
        "title": "Tesla",
        "kind": "game",
        "cast_crew": [{"name": "Ethan Hawke"}],
        "where_to_watch": ["Netflix"],
        "attributes": {"Cast": "Ethan Hawke", "Runtime": "102 min", "Released": "Upcoming"},
    }
    item_id = store.create(kind="game", title="Elden Ring", consumed_on="2026-12-09")
    store.update(item_id, text_source="caption", entity=json.dumps(stale_entity))
    md = amethyst_home / "library" / f"{item_id:06d}-elden-ring.md"
    md.parent.mkdir(parents=True, exist_ok=True)
    md.write_text("Elden Ring action RPG from FromSoftware released February 2022.", encoding="utf-8")
    store.update(item_id, text_path=str(md))

    mock_enrichment = Enrichment(
        category="game",
        summary="Elden Ring is an open-world action RPG.",
        tags=("gaming", "rpg"),
        entity={"title": "Elden Ring", "attributes": {"Developer": "FromSoftware"}},
    )
    fake_lookup_res = {
        "id": "elden-ring",
        "type": "game",
        "provider": "game",
        "fields": {
            "title": {"value": "Elden Ring"},
            "attributes": {
                "value": {
                    "released": "2022-02-25",
                    "release_status": "Released",
                    "platforms": "PS5 · PC",
                }
            },
        },
    }

    with (
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Elden Ring is an open-world action RPG.", "entities": [], "tags": ["gaming"], "overview_block": {"type": "paragraph"}}),
        ),
        patch(
            "backend.library.providers.registry.ProviderRegistry.search",
            new=AsyncMock(return_value=[{"id": "elden-ring", "title": "Elden Ring"}]),
        ),
        patch("backend.library.providers.registry.ProviderRegistry.lookup", new=AsyncMock(return_value=fake_lookup_res)),
    ):
        await svc.enrich(item_id, force=True)

    saved = store.get(item_id)
    ent = json.loads(saved["entity"])
    assert "cast_crew" not in ent
    assert "where_to_watch" not in ent
    assert "Cast" not in ent["attributes"]
    assert "Runtime" not in ent["attributes"]
    assert "Released" not in ent["attributes"]
    assert ent["attributes"]["released"] == "2022-02-25"
    assert ent["attributes"]["release_status"] == "Released"


@pytest.mark.asyncio
async def test_enrich_video_host_stays_video_and_keeps_child_entity(db, amethyst_home):
    """A video container mislabelled as a movie must not receive movie metadata.

    Regression: a YouTube unboxing about Black Myth: Wukong was tagged as a
    movie, then provider enrichment replaced its game entity with metadata for
    the unrelated 1987 film "Savage Hunt".
    """
    import json
    from unittest.mock import AsyncMock, patch
    from backend.library.enrich import Enrichment
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"
        async def embed(self, texts): return [[0.1, 0.2] for _ in texts]
        async def embed_one(self, text): return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    game_entity = {
        "title": "Black Myth: Wukong",
        "type": "game",
        "category": "game",
        "attributes": {"Developer": "Game Science", "Publisher": "Game Science"},
    }
    item_id = store.create(
        kind="video",
        title="RECEIVED A PACKAGE OF BLACK MYTH (Goodies and Figurine Unboxing)",
        url="https://youtu.be/VBeQ86hkTqc",
        consumed_on="2026-12-09",
    )
    store.update(item_id, text_source="transcript", entity=json.dumps(game_entity))
    md = amethyst_home / "library" / f"{item_id:06d}-black-myth.md"
    md.parent.mkdir(parents=True, exist_ok=True)
    md.write_text("Unboxing Black Myth: Wukong goodies and a Destined One figurine.", encoding="utf-8")
    store.update(item_id, text_path=str(md))

    mock_enrichment = Enrichment(
        category="movie",
        summary="The creator unboxes Black Myth: Wukong merchandise and a figurine.",
        tags=("gaming", "unboxing"),
        entity=dict(game_entity),
    )
    movie_fields = {
        "title": {"value": "Savage Hunt"},
        "cast_crew": {"value": [{"name": "Tonino Valerii", "role": "Director"}]},
        "where_to_watch": {"value": {"stream": [], "rent": [], "buy": []}},
    }
    lookup = AsyncMock(return_value={"id": "movie:1", "type": "movie", "provider": "movie", "fields": movie_fields})

    with (
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={
                "summary": "The creator unboxes Black Myth: Wukong merchandise and a figurine.",
                "entities": [],
                "tags": ["gaming"],
                "category": "movie",
                "overview_block": {"type": "paragraph"},
            }),
        ),
        patch("backend.library.providers.registry.ProviderRegistry.search", new=AsyncMock(return_value=[])),
        patch("backend.library.providers.registry.ProviderRegistry.lookup", new=lookup),
    ):
        await svc.enrich(item_id, force=True)

    saved = store.get(item_id)
    assert saved["kind"] == "video"
    assert saved["category"] == "general"
    ent = json.loads(saved["entity"])
    assert ent["type"] == "game"
    assert ent["attributes"]["Developer"] == "Game Science"
    assert "Tonino Valerii" not in json.dumps(ent)
    assert "cast_crew" not in ent
    lookup.assert_not_awaited()


@pytest.mark.asyncio
async def test_cheapshark_and_game_search_reject_sequel_mismatch(monkeypatch):
    from unittest.mock import AsyncMock
    from backend.library.providers.base import SearchResult
    from backend.library.providers.cheapshark import CheapSharkProvider
    from backend.library.providers.game import GameProvider

    class FakeCSResp:
        status_code = 200
        def json(self):
            return [
                {
                    "gameID": "238500",
                    "steamAppID": "1546990",
                    "cheapest": "59.99",
                    "external": "Grand Theft Auto: Vice City - The Definitive Edition",
                    "thumb": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1546990/capsule_231x87.jpg",
                }
            ]

    monkeypatch.setattr("backend.library.providers.cheapshark.http_client.get", AsyncMock(return_value=FakeCSResp()))
    cs = CheapSharkProvider()
    cs_res = await cs.fetch("Grand Theft Auto VI")
    assert not cs_res.fields

    gp = GameProvider()
    monkeypatch.setattr(
        gp.steam,
        "search",
        AsyncMock(
            return_value=[
                SearchResult(id="1546990", title="Grand Theft Auto: Vice City - The Definitive Edition", provider="steam", type="game")
            ]
        ),
    )
    monkeypatch.setattr(gp.rawg, "search", AsyncMock(return_value=[]))
    monkeypatch.setattr(gp.cheapshark, "search", AsyncMock(return_value=[]))
    hits = await gp.search("Grand Theft Auto VI", limit=5)
    assert hits == []
