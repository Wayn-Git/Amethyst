"""Phase 4 Acceptance Tests: Provider Layer.

1. Provider interface contract: fetch(identifier) -> fields (value, source, fetched_at, status).
2. Shared HTTP client: User-Agent, timeouts, rate limiter, and retry backoff.
3. Provider cache in provider_cache: first lookup caches; second identical lookup is served from cache.
4. Provider health tracker: last_success, last_error, rate_limit_count, and /api/library/providers/health.
5. Graceful empty states: rate limits and failures return empty state and never 500.
6. Lookup endpoints: GET /api/library/lookup/{type}?id=... and GET /api/library/lookup/search?type=...&q=... capped at 5 results.
7. Link router: matches each pattern in the spec (IMDb, TMDB, Steam, OpenLibrary, ISBN, Spotify, Maps, Recipe, Amazon, GitHub, YouTube) to the right provider type.
"""

from __future__ import annotations

import asyncio
import os
import sqlite3
import time
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.db.connection import get_connection, reset_connection
from backend.library.providers.base import FieldResult, ProviderResult, SearchResult
from backend.library.providers.cache import ProviderCache, TTL_AVAILABILITY_PRICES, TTL_RATINGS
from backend.library.providers.fake import FakeProvider
from backend.library.providers.health import ProviderHealthTracker, health_tracker
from backend.library.providers.http import DEFAULT_USER_AGENT, ProviderHttpClient, RateLimiter
from backend.library.providers.registry import ProviderRegistry
from backend.library.providers.router import detect_link_type, route_link


@pytest.fixture(autouse=True)
def clean_db_env(tmp_path: Path):
    """Isolate database for each test in a temporary directory."""
    db_file = tmp_path / "test_amethyst.db"
    with patch.dict(os.environ, {"AMETHYST_DB_PATH": str(db_file), "AMETHYST_HOME": str(tmp_path)}):
        reset_connection()
        yield db_file
        reset_connection()


@pytest.mark.asyncio
async def test_provider_interface_contract():
    """1. Test that provider fetch and search adhere to the spec contract."""
    provider = FakeProvider(name="fakemovie", type="movie")
    provider.set_item(
        "tt15239678",
        {"title": "Dune: Part Two", "year": 2024, "rating": 8.6, "summary": "Paul Atreides unites with Chani."},
    )

    # 1. Fetch contract
    res = await provider.fetch("tt15239678")
    assert isinstance(res, ProviderResult)
    assert res.id == "tt15239678"
    assert res.type == "movie"
    assert res.provider == "fakemovie"
    assert "title" in res.fields
    assert "rating" in res.fields

    field_title = res.fields["title"]
    assert isinstance(field_title, FieldResult)
    assert field_title.name == "title"
    assert field_title.value == "Dune: Part Two"
    assert field_title.source == "fakemovie"
    assert field_title.status == "ok"
    assert len(field_title.fetched_at) > 0

    # 2. Search contract
    candidates = await provider.search("Dune", limit=5)
    assert len(candidates) <= 5
    assert all(isinstance(c, SearchResult) for c in candidates)
    assert candidates[0].title == "Dune: Part Two"
    assert candidates[0].year == 2024
    assert candidates[0].type == "movie"


@pytest.mark.asyncio
async def test_shared_http_client_and_rate_limiter():
    """2. Test shared HTTP client headers, rate limiting interval, and timeout handling."""
    # Test rate limiter interval
    limiter = RateLimiter(rate_per_second=10.0)  # interval = 0.1s
    t0 = time.monotonic()
    await limiter.acquire()
    await limiter.acquire()
    t1 = time.monotonic()
    assert (t1 - t0) >= 0.08  # Enforced spacing

    # Test HTTP client User-Agent and timeout
    client = ProviderHttpClient(user_agent=DEFAULT_USER_AGENT, timeout=0.5, max_retries=1)
    assert client.user_agent == DEFAULT_USER_AGENT

    # Unreachable / invalid port returns None cleanly without throwing
    res = await client.get("http://127.0.0.1:54321/nonexistent", provider="test_prov")
    assert res is None
    await client.close()


def test_provider_cache_sqlite_and_ttl(clean_db_env):
    """3. Test provider_cache table persistence, TTL expiration, and cache hits."""
    conn = get_connection()
    cache = ProviderCache(conn)

    # 1. Set and get
    payload = {"title": "Interstellar", "year": 2014, "ratings": 8.7}
    cache.set("tmdb", "movie:157336", payload, ttl_seconds=TTL_RATINGS)

    cached = cache.get("tmdb", "movie:157336")
    assert cached is not None
    assert cached["title"] == "Interstellar"
    assert cached["year"] == 2014

    # 2. Expiration behavior (insert with past expires_at)
    conn.execute(
        """
        INSERT OR REPLACE INTO provider_cache (provider, key, response, fetched_at, expires_at)
        VALUES ('tmdb', 'expired:1', '{"title": "Old"}', '2026-01-01 00:00:00', '2026-01-02 00:00:00')
        """
    )
    conn.commit()

    assert cache.get("tmdb", "expired:1") is None
    cleared = cache.clear_expired()
    assert cleared >= 1


def test_provider_health_tracker():
    """4. Test health tracker records success, error, and rate-limiting."""
    tracker = ProviderHealthTracker()
    tracker.record_success("steam")
    st = tracker.get_health("steam")
    assert st["status"] == "healthy"
    assert st["call_count"] == 1
    assert st["error_count"] == 0
    assert st["last_success"] is not None

    tracker.record_error("steam", "429 Too Many Requests", is_rate_limit=True)
    st_err = tracker.get_health("steam")
    assert st_err["status"] == "rate_limited"
    assert st_err["error_count"] == 1
    assert st_err["rate_limit_count"] == 1
    assert "429" in st_err["last_error"]


@pytest.mark.asyncio
async def test_registry_caching_and_error_isolation(clean_db_env):
    """5. Test registry coordinated lookup: second lookup served from cache; failures return empty."""
    conn = get_connection()
    cache = ProviderCache(conn)
    registry = ProviderRegistry(cache=cache)

    fake_movie = FakeProvider(name="fakemovie", type="movie")
    fake_movie.set_item("dune-2", {"title": "Dune: Part Two", "year": 2024})
    registry.register(fake_movie)

    # 1. First lookup hits provider
    res1 = await registry.lookup("movie", "dune-2")
    assert res1["fields"]["title"]["value"] == "Dune: Part Two"
    assert res1.get("cached") is False
    assert fake_movie.fetch_call_count == 1

    # 2. Second lookup served from cache
    res2 = await registry.lookup("movie", "dune-2")
    assert res2["fields"]["title"]["value"] == "Dune: Part Two"
    assert res2.get("cached") is True
    assert fake_movie.fetch_call_count == 1  # Provider not called again

    # 3. Provider failure returns empty state, never crashes
    failing_prov = FakeProvider(name="broken", type="broken")
    failing_prov.should_fail = True
    registry.register(failing_prov)

    fail_res = await registry.lookup("broken", "item-123")
    assert fail_res["id"] == "item-123"
    assert fail_res["fields"] == {}

    # 4. Search failure returns empty list, never crashes
    fail_search = await registry.search("broken", "query", limit=5)
    assert fail_search == []


@pytest.mark.asyncio
async def test_registry_does_not_cache_empty_lookups(clean_db_env):
    """An empty provider result (missing key, upstream miss) must not be cached."""
    conn = get_connection()
    cache = ProviderCache(conn)
    registry = ProviderRegistry(cache=cache)

    fake = FakeProvider(name="emptymovie", type="emptymovie")

    calls = {"n": 0}

    async def empty_fetch(identifier):
        calls["n"] += 1
        return ProviderResult(id=identifier, type="emptymovie", provider=fake.name, fields={})

    fake.fetch = empty_fetch
    registry.register(fake)

    first = await registry.lookup("emptymovie", "missing-id")
    assert first["fields"] == {}
    second = await registry.lookup("emptymovie", "missing-id")
    assert second["fields"] == {}
    assert calls["n"] == 2  # not served from a cached empty payload

    # Legacy empty cache rows are evicted instead of blocking a fresh lookup.
    cache.set("lookup", "emptymovie:stale-id", {"id": "stale-id", "fields": {}, "cached": False}, ttl_seconds=86400)
    third = await registry.lookup("emptymovie", "stale-id")
    assert third["fields"] == {}
    assert calls["n"] == 3
    assert cache.get("lookup", "emptymovie:stale-id") is None

    # A field map whose keys exist but whose values are all blank is still an
    # empty lookup and must not be cached or served.
    blank = FakeProvider(name="blankmovie", type="blankmovie")
    blank_calls = {"n": 0}

    async def blank_fetch(identifier):
        blank_calls["n"] += 1
        return ProviderResult(
            id=identifier,
            type="blankmovie",
            provider=blank.name,
            fields={"title": FieldResult(name="title", value="", source=blank.name)},
        )

    blank.fetch = blank_fetch
    registry.register(blank)

    first_blank = await registry.lookup("blankmovie", "blank-id")
    assert first_blank["fields"]["title"]["value"] == ""
    second_blank = await registry.lookup("blankmovie", "blank-id")
    assert second_blank["fields"]["title"]["value"] == ""
    assert blank_calls["n"] == 2

    cache.set(
        "lookup",
        "blankmovie:stale-blank",
        {"id": "stale-blank", "fields": {"title": {"name": "title", "value": ""}}, "cached": False},
        ttl_seconds=86400,
    )
    third_blank = await registry.lookup("blankmovie", "stale-blank")
    assert third_blank["fields"]["title"]["value"] == ""
    assert blank_calls["n"] == 3
    assert cache.get("lookup", "blankmovie:stale-blank") is None


def test_lookup_and_health_api_endpoints(clean_db_env):
    """6. Test GET /api/library/lookup/{type}, /lookup/search, and /providers/health."""
    from backend.library.providers.registry import registry

    fake_book = FakeProvider(name="fakebook", type="book")
    fake_book.set_item("isbn:9780143127741", {"title": "Sapiens", "year": 2015})
    registry.register(fake_book)

    client = TestClient(app)

    # 1. Lookup item by ID
    res = client.get("/api/library/lookup/book?id=isbn:9780143127741")
    assert res.status_code == 200
    data = res.json()
    assert data["id"] == "isbn:9780143127741"
    assert data["type"] == "book"
    assert data["fields"]["title"]["value"] == "Sapiens"

    # 2. Search lookup (max 5 results)
    search_res = client.get("/api/library/lookup/search?type=book&q=Sapiens&limit=5")
    assert search_res.status_code == 200
    s_data = search_res.json()
    assert len(s_data["items"]) <= 5
    assert s_data["items"][0]["title"] == "Sapiens"

    # 3. Missing provider returns clean empty state
    missing_res = client.get("/api/library/lookup/unknown_type?id=123")
    assert missing_res.status_code == 200
    assert missing_res.json()["fields"] == {}

    # 4. Providers health endpoint
    health_res = client.get("/api/library/providers/health")
    assert health_res.status_code == 200
    assert "providers" in health_res.json()


def test_link_router_spec_coverage():
    """7. Test link router matches all patterns in the spec table to the right type."""
    # Movies & TV
    assert route_link("https://www.imdb.com/title/tt15239678/") == "movie"
    assert route_link("https://www.themoviedb.org/movie/693134-dune-part-two") == "movie"
    assert route_link("https://letterboxd.com/film/dune-part-two/") == "movie"
    assert route_link("https://www.rottentomatoes.com/m/dune_part_two") == "movie"

    # Games
    assert route_link("https://store.steampowered.com/app/1145360/Hades_II/") == "game"
    assert route_link("https://steamcommunity.com/app/1145360") == "game"
    assert route_link("https://www.igdb.com/games/hades-ii") == "game"
    assert route_link("https://rawg.io/games/hades-ii") == "game"

    # Books
    assert route_link("https://openlibrary.org/works/OL82563W/Dune") == "book"
    assert route_link("https://books.google.com/books?id=f28wDwAAQBAJ") == "book"
    assert route_link("https://www.goodreads.com/book/show/234225.Dune") == "book"
    assert route_link("978-0-441-17271-9") == "book"

    # Podcasts
    assert route_link("https://open.spotify.com/episode/7makk4oTQel546B0PZlDM5") == "podcast"
    assert route_link("https://podcasts.apple.com/us/podcast/the-daily/id1200361736") == "podcast"
    assert route_link("https://overcast.fm/+AbC123") == "podcast"

    # Music
    assert route_link("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT") == "music"
    assert route_link("https://music.apple.com/us/album/starboy/1440871441") == "music"
    assert route_link("https://tycho.bandcamp.com/track/awake") == "music"

    # Places
    assert route_link("https://maps.google.com/?q=Taj+Mahal") == "place"
    assert route_link("https://goo.gl/maps/xyz123") == "place"
    assert route_link("https://maps.apple.com/?address=India") == "place"

    # Recipes
    assert route_link("https://cooking.nytimes.com/recipes/1020453-crispy-parmesan-chicken") == "recipe"
    assert route_link("https://www.allrecipes.com/recipe/219164/the-best-lemon-bars/") == "recipe"

    # Products
    assert route_link("https://www.amazon.com/dp/B08N5WRWNW") == "product"
    assert route_link("https://www.flipkart.com/apple-macbook-air-m1/p/itm123456") == "product"

    # Apps
    assert route_link("https://github.com/astral-sh/uv") == "app"
    assert route_link("https://apps.apple.com/us/app/flightradar24-flight-tracker/id382233851") == "app"
    assert route_link("https://play.google.com/store/apps/details?id=com.spotify.music") == "app"

    # Videos
    assert route_link("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "video"
    assert route_link("https://youtu.be/dQw4w9WgXcQ") == "video"
    assert route_link("https://www.instagram.com/reel/C-xyz123/") == "video"
    assert route_link("https://www.tiktok.com/@user/video/7123456789012345678") == "video"
