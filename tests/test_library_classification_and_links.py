"""Tests for Task 4: Contextual Classification Guards & Zero-Guessing Link Resolution."""

from __future__ import annotations

import json
import httpx
import pytest

from backend.library.enrich import (
    RESOURCE_TYPES,
    _resolve_working_resource_url,
    infer_category,
    infer_kind,
)
from backend.library.enrichment.classification import is_genuine_movie_context
from backend.library.enrichment.links_resolver import (
    SHORTENER_DOMAINS,
    resolve_named_entity,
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
