"""Tests for Task 4: Contextual Classification Guards & Zero-Guessing Link Resolution."""

from __future__ import annotations

import json
import httpx
import pytest

from backend.library.enrich import (
    RESOURCE_TYPES,
    _clean_resource,
    _resolve_working_resource_url,
    _verify_single_url,
    infer_category,
    infer_kind,
)
from backend.library.enrichment.classification import is_genuine_movie_context
from backend.library.enrichment.links_resolver import (
    BIO_HUB_DOMAINS,
    MAX_FETCH_BYTES,
    REDIRECT_SHORTENER_DOMAINS,
    SHORTENER_DOMAINS,
    _match_known_url,
    _page_matches_entity,
    clear_resolver_cache,
    resolve_links_and_entities,
    resolve_modrinth,
    resolve_named_entity,
    resolve_via_registries,
    safe_fetch_url,
    search_verified_web_links,
    unshorten_url,
)


def test_cinematic_aesthetic_posts_not_classified_as_movie():
    assert is_genuine_movie_context(
        "Cinematic Minecraft Mods😍🌅",
        "Visual shaders and Iris loader for 1.21.4",
        ["cinematic", "cinema"],
    ) is False
    assert is_genuine_movie_context(
        "Cinematic Color Grading Tutorial",
        "LUT workflow in DaVinci Resolve",
        ["cinema", "video-editing"],
    ) is False
    assert is_genuine_movie_context(
        "Cinematic Tokyo Travel Reel",
        "Sony FX3 camera settings, b-roll transitions, and ND filter tips",
        ["cinematic", "travel", "cinema"],
    ) is False
    assert is_genuine_movie_context(
        "Photorealistic Blender Lighting Preset",
        "How to render moody cinematography scenes in Cycles",
        ["blender", "cinematic"],
    ) is False
    assert is_genuine_movie_context(
        "Unreal Engine 5 Gameplay Showcase",
        "Custom plugin and shader graph for cinematic lighting",
        ["gaming", "cinematic"],
    ) is False
    assert is_genuine_movie_context(
        "Dune: Part Two — Official Trailer",
        "Directed by Denis Villeneuve, in theaters March",
        ["sci-fi", "movie"],
    ) is True
    assert is_genuine_movie_context(
        "Oppenheimer",
        "See full cast and trivia at https://www.imdb.com/title/tt15398776/",
        ["drama"],
    ) is True
    assert is_genuine_movie_context(
        "Parasite",
        "Logged on https://letterboxd.com/film/parasite-2019/",
        [],
    ) is True
    assert is_genuine_movie_context(
        "Past Lives",
        "A quiet drama about two childhood friends.",
        ["drama"],
        verified_tmdb_match=True,
    ) is True
    # Contradictory dominant non-film domain still blocks accidental TMDB match
    assert is_genuine_movie_context(
        "Cinematic Minecraft Mods",
        "Best Iris shaders and optimization mods for Fabric 1.21.4",
        ["cinematic", "cinema"],
        verified_tmdb_match=True,
    ) is False
    # Lowercase non-name words must not trigger "directed by <Proper Name>"
    assert is_genuine_movie_context(
        "Cinematic Travel Reel",
        "A visual diary directed by passion and caffeine",
        ["cinema", "travel"],
    ) is False


def test_infer_category_and_kind_apply_non_film_guards():
    assert infer_category(
        [{"type": "mod", "name": "Photon Shaders", "detail": "Cinematic Minecraft shader for Iris"}],
        ["cinematic", "cinema"],
        kind="video",
        title="Cinematic Minecraft Mods",
        text="Visual shaders and Iris loader for 1.21.4",
    ) != "movie"
    assert infer_category(
        [{"type": "movie", "name": "Dune: Part Two", "detail": "Feature film directed by Denis Villeneuve"}],
        ["sci-fi", "movie"],
        title="Dune: Part Two — Official Trailer",
        text="In theaters March, directed by Denis Villeneuve",
    ) == "movie"
    assert infer_category(
        [],
        ["cinema", "video-editing"],
        title="Cinematic Color Grading Tutorial",
        text="LUT workflow in DaVinci Resolve",
    ) != "movie"
    assert infer_kind(
        "https://example.com/post",
        title="Cinematic Color Grading Tutorial — Official LUT Pack",
        text="DaVinci Resolve LUT workflow and camera settings",
    ) != "movie"
    assert infer_kind(
        "https://example.com/trailer",
        title="Dune: Part Two — Official Trailer",
        text="Directed by Denis Villeneuve, in theaters March",
    ) == "movie"


def test_resource_types_contains_full_taxonomy():
    expected = {
        "tool", "library", "repo", "mod", "shader", "plugin", "extension",
        "model", "dataset", "app", "workflow", "book", "article", "paper",
        "movie", "show", "game", "music", "podcast", "video", "creator",
        "recipe", "ingredient", "place", "product", "course", "event",
        "technique", "resource", "other",
        # Backward compatibility aliases already relied on by existing tests
        "code", "travel", "destination", "food", "restaurant", "cafe",
        "person", "link",
    }
    assert expected.issubset(set(RESOURCE_TYPES))


@pytest.mark.asyncio
async def test_no_blind_tld_guessing_on_unverified_resource(monkeypatch):
    async def no_hits(*a, **kw):
        return []

    monkeypatch.setattr("backend.library.enrichment.links_resolver.search_verified_web_links", no_hits)
    res = await _resolve_working_resource_url({"name": "ZyxqNonexistent99123", "type": "tool"}, client=None)
    assert res["url"] in (None, "")
    assert res["url_verified"] is False
    assert "duckduckgo.com" in (res.get("search_url") or "") or res.get("search_url") is not None


@pytest.mark.asyncio
async def test_resolve_working_resource_url_never_probes_guessed_tlds(monkeypatch):
    probed_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        probed_urls.append(str(request.url))
        if request.url.host in ("faketool.com", "faketool.dev", "faketool.io", "faketool.org", "faketool.app"):
            return httpx.Response(200, text="<html><title>Fake parked page</title></html>")
        return httpx.Response(404, json={})

    async def no_hits(*a, **kw):
        return []

    monkeypatch.setattr("backend.library.enrichment.links_resolver.search_verified_web_links", no_hits)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await _resolve_working_resource_url({"name": "FakeTool", "type": "tool"}, client=client)

    guessed = [u for u in probed_urls if any(d in u for d in ("faketool.com", "faketool.dev", "faketool.io", "faketool.org", "faketool.app"))]
    assert guessed == []
    assert res["url"] in (None, "")
    assert res["url_verified"] is False
    assert "duckduckgo.com" in (res.get("search_url") or "")


@pytest.mark.asyncio
async def test_modrinth_registry_resolution_extracts_canonical_url_and_specs():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.modrinth.com" and request.url.path == "/v2/search":
            return httpx.Response(
                200,
                json={
                    "hits": [
                        {
                            "slug": "photon-shader",
                            "title": "Photon Shader",
                            "project_type": "shader",
                            "author": "sixthsurge",
                            "categories": ["iris", "optifine", "realistic"],
                            "versions": ["1.20.4", "1.21.1", "1.21.4"],
                            "downloads": 1234567,
                            "client_side": "required",
                            "server_side": "unsupported",
                            "license": "MIT",
                        }
                    ]
                },
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res = await resolve_named_entity(
            "Photon Shader",
            "shader",
            {"text": "Minecraft 1.21.4 shaders with Iris loader"},
            [],
            client=client,
        )

    assert res["url"] == "https://modrinth.com/shader/photon-shader"
    assert res["url_verified"] is True
    assert res["provider"] == "modrinth"
    assert "https://modrinth.com/shader/photon-shader" in res["source_urls"]
    specs = res["specs"]
    assert specs["downloads"] == 1234567
    assert specs["client_side"] == "required"
    assert specs["server_side"] == "unsupported"
    assert "1.21.4" in specs["versions"]
    assert "iris" in specs["loaders"]


@pytest.mark.asyncio
async def test_pypi_npm_github_huggingface_arxiv_steam_registry_resolution():
    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if host == "pypi.org" and path == "/pypi/httpx/json":
            return httpx.Response(
                200,
                json={
                    "info": {
                        "name": "httpx",
                        "version": "0.28.1",
                        "summary": "The next generation HTTP client.",
                        "license": "BSD-3-Clause",
                        "requires_python": ">=3.8",
                        "project_url": "https://pypi.org/project/httpx/",
                        "project_urls": {"Source": "https://github.com/encode/httpx"},
                    }
                },
            )
        if host == "registry.npmjs.org" and path == "/zod":
            return httpx.Response(
                200,
                json={
                    "name": "zod",
                    "description": "TypeScript-first schema validation",
                    "license": "MIT",
                    "dist-tags": {"latest": "3.24.1"},
                    "repository": {"url": "git+https://github.com/colinhacks/zod.git"},
                },
            )
        if host == "api.github.com" and path == "/search/repositories":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "name": "ripgrep",
                            "full_name": "BurntSushi/ripgrep",
                            "html_url": "https://github.com/BurntSushi/ripgrep",
                            "stargazers_count": 50000,
                            "language": "Rust",
                            "license": {"spdx_id": "MIT"},
                            "topics": ["cli", "search"],
                        },
                        {
                            "name": "unrelated-tool",
                            "full_name": "foo/unrelated-tool",
                            "html_url": "https://github.com/foo/unrelated-tool",
                            "stargazers_count": 99999,
                        },
                    ]
                },
            )
        if host == "huggingface.co" and path == "/api/models":
            return httpx.Response(
                200,
                json=[
                    {
                        "id": "Qwen/Qwen2.5-7B-Instruct",
                        "downloads": 800000,
                        "likes": 2500,
                        "pipeline_tag": "text-generation",
                        "library_name": "transformers",
                    }
                ],
            )
        if host == "export.arxiv.org" and path == "/api/query":
            xml = """<?xml version="1.0" encoding="UTF-8"?>
            <feed xmlns="http://www.w3.org/2005/Atom">
              <entry>
                <id>http://arxiv.org/abs/1706.03762v7</id>
                <title>Attention Is All You Need</title>
                <published>2017-06-12T17:57:34Z</published>
                <author><name>Ashish Vaswani</name></author>
                <author><name>Noam Shazeer</name></author>
              </entry>
            </feed>"""
            return httpx.Response(200, text=xml, headers={"content-type": "application/atom+xml"})
        if host == "store.steampowered.com" and path == "/api/storesearch/":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {"id": 1145360, "name": "Hades"},
                        {"id": 1145350, "name": "Hades II"},
                    ]
                },
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        pypi_res = await resolve_named_entity("httpx", "library", {"text": "Python async HTTP with pip"}, [], client=client)
        assert pypi_res["url"] == "https://pypi.org/project/httpx/"
        assert pypi_res["url_verified"] is True
        assert pypi_res["provider"] == "pypi"
        assert pypi_res["specs"]["version"] == "0.28.1"

        npm_res = await resolve_named_entity("zod", "library", {"text": "TypeScript validation via npm"}, [], client=client)
        assert npm_res["url"] == "https://www.npmjs.com/package/zod"
        assert npm_res["url_verified"] is True
        assert npm_res["provider"] == "npm"
        assert npm_res["specs"]["version"] == "3.24.1"

        gh_res = await resolve_named_entity("ripgrep", "repo", {"text": "Fast CLI grep alternative"}, [], client=client)
        assert gh_res["url"] == "https://github.com/BurntSushi/ripgrep"
        assert gh_res["url_verified"] is True
        assert gh_res["provider"] == "github"
        assert gh_res["specs"]["stars"] == 50000

        hf_res = await resolve_named_entity("Qwen2.5-7B-Instruct", "model", {"text": "Open-weights LLM on HuggingFace"}, [], client=client)
        assert hf_res["url"] == "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct"
        assert hf_res["url_verified"] is True
        assert hf_res["provider"] == "huggingface"

        arxiv_res = await resolve_named_entity("Attention Is All You Need", "paper", {"text": "Transformer paper"}, [], client=client)
        assert arxiv_res["url"].startswith("https://arxiv.org/abs/1706.03762")
        assert arxiv_res["url_verified"] is True
        assert arxiv_res["provider"] == "arxiv"
        assert "Ashish Vaswani" in arxiv_res["specs"]["authors"]

        steam_res = await resolve_named_entity("Hades II", "game", {"text": "Supergiant roguelike sequel"}, [], client=client)
        assert steam_res["url"] == "https://store.steampowered.com/app/1145350/"
        assert steam_res["url_verified"] is True
        assert steam_res["provider"] == "steam"


@pytest.mark.asyncio
async def test_search_verified_web_links_rejects_soft_404_and_parked_and_mismatch(monkeypatch):
    async def fake_search_web(query: str, limit: int = 6):
        return [
            {"title": "AcmeStudio Official", "url": "https://soft404.example.test/acmestudio", "snippet": "AcmeStudio app"},
            {"title": "AcmeStudio.com", "url": "https://parked.example.test/", "snippet": "Buy AcmeStudio"},
            {"title": "AcmeStudio Overview", "url": "https://wrong.example.test/page", "snippet": "AcmeStudio overview"},
            {"title": "AcmeStudio — Official Site", "url": "https://real.example.test/acmestudio", "snippet": "AcmeStudio desktop studio"},
        ]

    async def fake_check_url_async(url: str, *, allow_local: bool = False):
        return None

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        if host == "soft404.example.test":
            return httpx.Response(200, text="<html><title>404 - Page Not Found</title><body>Oops! That page doesn't exist.</body></html>", headers={"content-type": "text/html"})
        if host == "parked.example.test":
            return httpx.Response(200, text="<html><title>Parked Domain</title><body>This domain is for sale! Contact broker.</body></html>", headers={"content-type": "text/html"})
        if host == "wrong.example.test":
            return httpx.Response(200, text="<html><title>Garden Supply Store</title><body>Buy shovels and mulch here.</body></html>", headers={"content-type": "text/html"})
        if host == "real.example.test":
            return httpx.Response(200, text="<html><title>AcmeStudio — Official Desktop Studio</title><body>Download AcmeStudio for Linux and macOS.</body></html>", headers={"content-type": "text/html"})
        return httpx.Response(404)

    monkeypatch.setattr("backend.web.search_service.search_web", fake_search_web)
    monkeypatch.setattr("backend.mcp.ssrf.check_url_async", fake_check_url_async)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        hits = await search_verified_web_links("AcmeStudio official site", "AcmeStudio", client=client)

    assert len(hits) == 1
    assert hits[0]["url"] == "https://real.example.test/acmestudio"
    assert hits[0]["url_verified"] is True
    assert hits[0]["provider"] == "web_search"
    assert "https://real.example.test/acmestudio" in hits[0]["source_urls"]


@pytest.mark.asyncio
async def test_shortener_domains_and_explicit_known_url_provenance():
    for dom in ("bit.ly", "t.co", "l.instagram.com", "linktr.ee", "beacons.ai", "stan.store"):
        assert dom in SHORTENER_DOMAINS

    unwrapped = await unshorten_url("https://l.instagram.com/?u=https%3A%2F%2Fmodrinth.com%2Fshader%2Fphoton&e=AT123")
    assert unwrapped == "https://modrinth.com/shader/photon"

    res = await resolve_named_entity(
        "Photon",
        "shader",
        {"text": "Check Photon shaders"},
        ["https://modrinth.com/shader/photon"],
    )
    assert res["url"] == "https://modrinth.com/shader/photon"
    assert res["url_verified"] is True
    assert res["provider"] == "explicit_post_url"
    assert "https://modrinth.com/shader/photon" in res["source_urls"]


@pytest.mark.asyncio
async def test_redirect_ssrf_rejection_and_64kb_stream_cap(monkeypatch):
    from backend.mcp.ssrf import UnsafeURL

    async def strict_check(url: str, *, allow_local: bool = False):
        if any(bad in url for bad in ("127.0.0.1", "169.254.169.254", "localhost", "10.0.0.1")):
            raise UnsafeURL(f"blocked private url: {url}")

    monkeypatch.setattr("backend.mcp.ssrf.check_url_async", strict_check)

    fetched: list[str] = []
    oversized_body = "<html><title>AcmeStudio</title><body>" + ("A" * (MAX_FETCH_BYTES + 20000)) + "</body></html>"

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        fetched.append(url)
        if request.url.host == "hop1.example.test":
            return httpx.Response(302, headers={"Location": "http://127.0.0.1/admin"})
        if request.url.host == "short.example.test" or request.url.host == "t.co":
            return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data/"})
        if request.url.host == "loop.example.test":
            step = int(request.url.path.strip("/") or "0")
            return httpx.Response(302, headers={"Location": f"https://loop.example.test/{step + 1}"})
        if request.url.host == "huge.example.test":
            return httpx.Response(200, text=oversized_body, headers={"content-type": "text/html"})
        return httpx.Response(404)

    async def fake_search_web(query: str, limit: int = 6):
        return [{"title": "AcmeStudio", "url": "https://hop1.example.test/start", "snippet": "AcmeStudio"}]

    monkeypatch.setattr("backend.web.search_service.search_web", fake_search_web)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        # 1. search_verified_web_links rejects 302 hop to private IP before fetching it
        hits = await search_verified_web_links("AcmeStudio", "AcmeStudio", client=client)
        assert hits == []
        assert all("127.0.0.1" not in u for u in fetched)

        # 2. _verify_single_url rejects 302 hop to private IP
        assert await _verify_single_url("https://hop1.example.test/start", client) is False

        # 3. unshorten_url rejects 302 hop to metadata IP and l.instagram.com unsafe/non-http targets
        assert await unshorten_url("https://t.co/abc", client=client) == "https://t.co/abc"
        assert all("169.254.169.254" not in u for u in fetched)
        assert (
            await unshorten_url("https://l.instagram.com/?u=http%3A%2F%2F127.0.0.1%2Fsecret")
            == "https://l.instagram.com/?u=http%3A%2F%2F127.0.0.1%2Fsecret"
        )
        assert (
            await unshorten_url("https://l.instagram.com/?u=javascript%3Aalert(1)")
            == "https://l.instagram.com/?u=javascript%3Aalert(1)"
        )

        # 4. Hop limit stops redirect loops (>4 hops)
        assert await safe_fetch_url("https://loop.example.test/0", client=client) is None

        # 5. Streamed body read is strictly capped at 64 KB
        capped = await safe_fetch_url("https://huge.example.test/", client=client)
        assert capped is not None
        assert len(capped["content"]) == MAX_FETCH_BYTES
        assert capped["truncated"] is True


@pytest.mark.asyncio
async def test_domain_shaped_names_require_live_verification(monkeypatch):
    async def allow_check(url: str, *, allow_local: bool = False):
        return None

    async def no_hits(*a, **kw):
        return []

    monkeypatch.setattr("backend.mcp.ssrf.check_url_async", allow_check)
    monkeypatch.setattr("backend.library.enrichment.links_resolver.search_verified_web_links", no_hits)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "asp.net":
            return httpx.Response(404)
        if request.url.host == "acme.design":
            return httpx.Response(
                200,
                text="<html><title>Parked Domain</title><body>This domain is for sale.</body></html>",
                headers={"content-type": "text/html"},
            )
        if request.url.host == "foo.bar":
            return httpx.Response(
                200,
                text="<html><title>Totally Unrelated Gardening</title><body>Mulch and rakes.</body></html>",
                headers={"content-type": "text/html"},
            )
        if request.url.host == "realtool.dev":
            return httpx.Response(
                200,
                text="<html><title>RealTool — Official Site</title><body>Download RealTool.</body></html>",
                headers={"content-type": "text/html"},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        for bad_name in ("ASP.NET", "Acme.Design", "foo.bar"):
            res = await resolve_named_entity(bad_name, "tool", {"allow_registry": True}, [], client=client)
            assert res["url"] is None
            assert res["url_verified"] is False
            assert res["search_url"] is not None

        ok = await resolve_named_entity("realtool.dev", "tool", {"allow_registry": True}, [], client=client)
        assert ok["url"] == "https://realtool.dev"
        assert ok["url_verified"] is True
        assert ok["provider"] == "direct"


def test_lowercase_directed_by_fails_and_verified_tmdb_and_pass_order():
    # Lowercase phrase even WITHOUT non-film title terms must fail movie guard
    assert is_genuine_movie_context("Personal Diary", "A project directed by passion and grit", []) is False
    assert is_genuine_movie_context("Studio Note", "Directed by passion every day", []) is False
    # Proper name credit matches case-sensitively
    assert is_genuine_movie_context("Dune: Part Two", "directed by Denis Villeneuve", []) is True

    # Verified TMDB match with single title word ("Mod") and no domain conflict stays movie
    assert is_genuine_movie_context(
        "The Mod Squad",
        "1999 crime drama film starring Claire Danes",
        ["movie", "action"],
        verified_tmdb_match=True,
    ) is True
    # Secondary tag does not overturn verified TMDB match without title/body conflict
    assert is_genuine_movie_context(
        "The Social Network",
        "Drama about founding a social platform",
        ["movie", "software"],
        verified_tmdb_match=True,
    ) is True
    # Non-film aesthetic guards stay strict
    assert is_genuine_movie_context(
        "Cinematic Minecraft Mods",
        "Best Iris shaders and mods for Fabric 1.21.4",
        ["cinematic", "cinema"],
        verified_tmdb_match=True,
    ) is False
    assert is_genuine_movie_context(
        "Cinematic Color Grading",
        "LUT workflow",
        ["cinema"],
        verified_tmdb_match=True,
    ) is False
    assert is_genuine_movie_context(
        "Cinematic Travel Reel",
        "B-roll transitions",
        ["cinema"],
        verified_tmdb_match=True,
    ) is False

    # infer_category evaluates explicit rtype across all resources before fuzzy detail regexes
    assert infer_category(
        [
            {"type": "other", "name": "Note", "detail": "A film app companion"},
            {"type": "movie", "name": "The Social Network", "detail": "Drama about software", "verified_tmdb_match": True},
        ],
        ["movie"],
        title="The Social Network",
        text="Drama about founding a social network",
    ) == "movie"


def test_clean_resource_moves_search_stubs_to_search_url():
    cases = [
        ({"type": "movie", "name": "Margin Call", "url": ""}, "themoviedb.org/search?query=Margin+Call"),
        ({"type": "book", "name": "Atomic Habits", "url": ""}, "goodreads.com/search?q=Atomic+Habits"),
        ({"type": "place", "name": "Blue Bottle", "url": ""}, "google.com/maps/search/?api=1&query=Blue+Bottle"),
        ({"type": "music", "name": "Starboy", "url": ""}, "open.spotify.com/search/Starboy"),
        ({"type": "repo", "name": "unlisted-repo-xyz", "url": ""}, "github.com/search?q=unlisted-repo-xyz"),
        ({"type": "code", "name": "httpx", "url": "https://github.com/search?q=httpx"}, "github.com/search?q=httpx"),
    ]
    for raw, expected_substr in cases:
        cleaned = _clean_resource(raw)
        assert cleaned is not None
        assert cleaned["url"] is None
        assert cleaned["url_verified"] is False
        assert expected_substr in (cleaned.get("search_url") or "")

    # Free-text non-URL stays dropped as ""
    free_text = _clean_resource({"type": "place", "name": "A cafe", "url": "probably in Bristol"})
    assert free_text is not None
    assert free_text["url"] == ""
    assert free_text["url_verified"] is False

    # Known curated tool stays verified
    known = _clean_resource({"type": "tool", "name": "ChatGPT", "url": ""})
    assert known is not None
    assert known["url"] == "https://chatgpt.com"
    assert known["url_verified"] is True


@pytest.mark.asyncio
async def test_tool_skips_pypi_npm_without_context_and_registry_headers_and_facets():
    requests_seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests_seen.append(request)
        if request.url.host == "api.modrinth.com":
            return httpx.Response(200, json={"hits": []})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, text='<feed xmlns="http://www.w3.org/2005/Atom"></feed>')
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"items": []})
        if request.url.host == "pypi.org":
            return httpx.Response(200, json={"info": {"name": "blender", "version": "0.1"}})
        if request.url.host == "registry.npmjs.org":
            return httpx.Response(200, json={"name": "notion", "dist-tags": {"latest": "0.1"}})
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        for generic_tool in ("Blender", "Notion", "Obsidian"):
            res = await resolve_via_registries(generic_tool, "tool", "Great desktop app for creative work", client=client)
            assert res is None
        assert all(r.url.host not in ("pypi.org", "registry.npmjs.org") for r in requests_seen)

        # With explicit Python context, tool DOES query PyPI
        requests_seen.clear()
        await resolve_via_registries("rich", "tool", "Python CLI formatting library", client=client)
        assert any(r.url.host == "pypi.org" for r in requests_seen)

        # Modrinth sends project_type facet and User-Agent
        requests_seen.clear()
        await resolve_modrinth("Photon", "shader", client=client)
        mod_req = next(r for r in requests_seen if r.url.host == "api.modrinth.com")
        assert json.loads(mod_req.url.params["facets"]) == [["project_type:shader"]]
        assert mod_req.headers.get("user-agent")

        # GitHub sends explicit User-Agent
        requests_seen.clear()
        await resolve_via_registries("ripgrep", "repo", "", client=client)
        gh_req = next(r for r in requests_seen if r.url.host == "api.github.com")
        assert gh_req.headers.get("user-agent")

        # arXiv escapes embedded quotes
        requests_seen.clear()
        await resolve_via_registries('Attention "Is" All You Need', "paper", "", client=client)
        arxiv_req = next(r for r in requests_seen if r.url.host == "export.arxiv.org")
        sq = arxiv_req.url.params["search_query"]
        assert sq.startswith('ti:"') and sq.endswith('"')
        assert sq.count('"') == 2


@pytest.mark.asyncio
async def test_registry_cache_deepcopy_and_no_transient_negative_caching():
    clear_resolver_cache()
    calls = {"count": 0}
    mode = {"status": 429}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        if mode["status"] == 429:
            return httpx.Response(429, headers={"Retry-After": "30"})
        if mode["status"] == 500:
            return httpx.Response(500)
        if mode["status"] == 404:
            return httpx.Response(404)
        return httpx.Response(
            200,
            json={
                "hits": [
                    {
                        "slug": "cache-test-shader",
                        "title": "Cache Test Shader",
                        "project_type": "shader",
                        "categories": ["iris"],
                        "versions": ["1.21.4"],
                    }
                ]
            },
        )

    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            # 429 must NOT be negative-cached
            assert await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True) is None
            assert await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True) is None
            assert calls["count"] == 2

            # 500 must NOT be negative-cached
            mode["status"] = 500
            assert await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True) is None
            assert await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True) is None
            assert calls["count"] == 4

            # 200 IS cached and deepcopy protects cached dict from mutation
            mode["status"] = 200
            first = await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True)
            assert first is not None and calls["count"] == 5
            first["specs"]["loaders"].append("mutated")
            second = await resolve_modrinth("Cache Test Shader", "shader", client=client, use_cache=True)
            assert second is not None and calls["count"] == 5
            assert "mutated" not in second["specs"]["loaders"]

            # 404 IS negative-cached
            mode["status"] = 404
            assert await resolve_modrinth("Missing Mod 999", "mod", client=client, use_cache=True) is None
            assert await resolve_modrinth("Missing Mod 999", "mod", client=client, use_cache=True) is None
            assert calls["count"] == 6
    finally:
        clear_resolver_cache()


@pytest.mark.asyncio
async def test_verify_single_url_rejects_soft_404_and_parked(monkeypatch):
    async def allow_check(url: str, *, allow_local: bool = False):
        return None

    monkeypatch.setattr("backend.mcp.ssrf.check_url_async", allow_check)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "soft404.example.test":
            return httpx.Response(200, text="<html><title>404 Not Found</title><body>Page doesn't exist.</body></html>", headers={"content-type": "text/html"})
        if request.url.host == "parked.example.test":
            return httpx.Response(200, text="<html><title>Domain Parking</title><body>Buy this domain today.</body></html>", headers={"content-type": "text/html"})
        if request.url.host == "ok.example.test":
            return httpx.Response(200, text="<html><title>Real Docs</title><body>Documentation content.</body></html>", headers={"content-type": "text/html"})
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        assert await _verify_single_url("https://soft404.example.test/", client) is False
        assert await _verify_single_url("https://parked.example.test/", client) is False
        assert await _verify_single_url("https://ok.example.test/", client) is True


@pytest.mark.asyncio
async def test_resolve_links_decouples_registries_from_web_and_cleanup_guards():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.modrinth.com":
            return httpx.Response(
                200,
                json={
                    "hits": [
                        {
                            "slug": "photon-shader",
                            "title": "Photon Shader",
                            "project_type": "shader",
                            "categories": ["iris"],
                            "versions": ["1.21.4"],
                        }
                    ]
                },
            )
        return httpx.Response(404)

    # Zero-key registries still run when allow_web_search=False
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        rows = await resolve_links_and_entities(
            urls=[],
            named_entities=[{"name": "Photon Shader", "type": "shader", "detail": "Iris shader"}],
            source_text="Try Photon Shader for Minecraft 1.21.4",
            allow_web_search=False,
            title="Cinematic Minecraft Shaders",
            tags=["cinematic", "minecraft"],
            client=client,
        )
    assert len(rows) == 1
    assert rows[0]["url"] == "https://modrinth.com/shader/photon-shader"
    assert rows[0]["provider"] == "modrinth"

    # Cleanup guards: _page_matches_entity >= 3 chars, _match_known_url skips search stubs, bio hubs separated
    assert _page_matches_entity("ai", "AI", "AI tools") is False
    assert _match_known_url("fastapi", ["https://github.com/search?q=fastapi"]) is None
    assert "linktr.ee" in BIO_HUB_DOMAINS
    assert "linktr.ee" not in REDIRECT_SHORTENER_DOMAINS
    assert "beacons.ai" in BIO_HUB_DOMAINS
    assert "stan.store" in BIO_HUB_DOMAINS
    assert "bit.ly" in REDIRECT_SHORTENER_DOMAINS


def test_pc_port_video_rejects_movie_and_keeps_xbox_series_xs():
    from backend.library.enrichment.classification import is_genuine_movie_context
    import re as _re

    assert is_genuine_movie_context(
        "Best GTA 6 PC port? Tequila v1.0 DX12",
        "Native PC DX12 engine with Mod Manager, DLSS 5, Frame Gen, Smart VRAM",
        ["cinema", "streaming", "gta6"],
        verified_tmdb_match=True,
    ) is False

    parts = [p.strip() for p in _re.split(r"\s*,\s*|\s+/\s+", "PlayStation 5 / Xbox Series X/S") if p.strip()]
    assert parts == ["PlayStation 5", "Xbox Series X/S"]


@pytest.mark.asyncio
async def test_pypi_resolver_rejects_unrelated_context_collisions():
    from backend.library.enrichment.links_resolver import resolve_via_registries

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "pypi.org" and "/tequila/" in request.url.path:
            return httpx.Response(200, json={"info": {"name": "tequila", "summary": "A minecraft server manager", "version": "1.1.1"}})
        if request.url.host == "registry.npmjs.org":
            return httpx.Response(404)
        if request.url.host == "api.github.com":
            return httpx.Response(200, json={"items": []})
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        hit = await resolve_via_registries(
            "Tequila",
            "tool",
            "GTA VI native PC port DX12 renderer DLSS 5 Smart VRAM",
            client=client,
            use_cache=False,
        )
        assert hit is None

        py_hit = await resolve_via_registries(
            "Tequila",
            "tool",
            "Python CLI for Minecraft server manager",
            client=client,
            use_cache=False,
        )
        assert py_hit is not None
        assert py_hit["url"] == "https://pypi.org/project/tequila/"
