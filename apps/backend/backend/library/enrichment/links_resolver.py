"""Resolve URLs and named entities for the Links tab.

Every URL is resolved with title, favicon, and detected kind.
Every grounded named entity (movie, show, book, game, place, app, or website)
is resolved through Phase 5 & 6 providers (TMDB, Steam, Open Library, OSM,
GitHub, etc.), with a fallback Search link when no match is found.
"""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import quote_plus, urlparse

from backend.library.enrichment.grounding import is_grounded
from backend.library.providers.registry import ProviderRegistry

log = logging.getLogger(__name__)


SHORTENER_DOMAINS = {
    "t.co", "bit.ly", "tinyurl.com", "buff.ly", "goo.gl",
    "ow.ly", "is.gd", "t.ly", "lnkd.in", "cutt.ly", "rb.gy",
}

INTERNAL_MEDIA_DOMAINS = {
    "twimg.com", "video.twimg.com", "pbs.twimg.com",
    "cdninstagram.com", "fbcdn.net", "tiktokcdn.com",
    "googlevideo.com", "ytimg.com",
}

PLATFORM_HOSTS = {"x.com", "twitter.com", "instagram.com", "tiktok.com"}


async def unshorten_url(url: str, client=None) -> str:
    """Follow redirects for URL shorteners (t.co, bit.ly, etc.) to reveal destination URL."""
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if host not in SHORTENER_DOMAINS:
            return url
    except Exception:
        return url

    import httpx
    close_client = False
    if client is None:
        client = httpx.AsyncClient(timeout=3.0, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"})
        close_client = True
    try:
        resp = await client.head(url)
        final_url = str(resp.url)
        if resp.status_code in (405, 501) or final_url == url:
            resp = await client.get(url)
            final_url = str(resp.url)
        return final_url
    except Exception as exc:
        log.debug("unshortening %s failed: %s", url, exc)
        return url
    finally:
        if close_client:
            await client.aclose()


def favicon_for_url(url: str) -> str:
    """Generate a high-res favicon URL for a given domain."""
    try:
        host = urlparse(url).hostname or ""
        clean_host = host.removeprefix("www.").strip()
        if clean_host:
            return f"https://www.google.com/s2/favicons?domain={clean_host}&sz=64"
    except Exception:
        pass
    return ""


def detect_url_kind(url: str) -> str:
    """Detect resource kind from URL host and path."""
    u = url.lower()
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    if any(h in u for h in ("youtube.com", "youtu.be", "vimeo.com", "dailymotion.com", "/reel/", "/watch")):
        return "video"
    if any(h in u for h in ("steampowered.com", "rawg.io", "ign.com", "cheapshark.com")):
        return "game"
    if any(h in u for h in ("imdb.com", "themoviedb.org", "rottentomatoes.com", "letterboxd.com")):
        return "movie"
    if any(h in u for h in ("openlibrary.org", "books.google.com", "goodreads.com")):
        return "book"
    if (
        any(h in u for h in ("github.com", "gitlab.com", "npm.im", "pypi.org"))
        or host.endswith(".dev")
        or host.endswith(".app")
        or "/docs" in u
    ):
        return "tool"
    if any(h in u for h in ("apple.com/app", "play.google.com/store/apps")):
        return "app"
    if any(h in u for h in ("spotify.com", "apple.com/music", "odesli.co", "song.link")):
        return "music"
    if any(h in u for h in ("openstreetmap.org", "maps.google.com", "goo.gl/maps")):
        return "place"
    return "website"


async def resolve_named_entity(
    name: str,
    entity_type: str,
    registry=None,
) -> dict[str, Any]:
    """Resolve a single grounded named entity through providers or search fallback."""
    reg = registry or ProviderRegistry.get_instance()
    ent_type = entity_type.lower()
    clean_name = name.strip()

    resolved_url: str | None = None
    provider_name: str | None = None
    detail: str = ""

    # Map entity_type to provider search types
    provider_type_map = {
        "movie": "movie",
        "film": "movie",
        "show": "movie",
        "tv": "movie",
        "game": "game",
        "book": "book",
        "novel": "book",
        "place": "place",
        "restaurant": "place",
        "cafe": "place",
        "app": "app",
        "tool": "app",
        "software": "app",
        "music": "music",
        "song": "music",
        "album": "music",
    }

    ptype = provider_type_map.get(ent_type)
    if ptype and hasattr(reg, "search"):
        try:
            results = await reg.search(ptype, clean_name, limit=1)
            items = results.get("items") if isinstance(results, dict) else results
            if items and len(items) > 0:
                top = items[0]
                if isinstance(top, dict):
                    resolved_url = (
                        top.get("url")
                        or top.get("extra", {}).get("url")
                        or (top.get("actions", [{}])[0].get("url") if top.get("actions") else None)
                    )
                    provider_name = top.get("provider") or ptype
                    year = top.get("year")
                else:
                    resolved_url = getattr(top, "url", None) or getattr(top, "extra", {}).get("url")
                    provider_name = getattr(top, "provider", ptype)
                    year = getattr(top, "year", None)
                if year:
                    detail = f"({year})"
        except Exception as exc:
            log.debug("entity lookup error for %s (%s): %s", clean_name, ptype, exc)

    # Fallback to search query link if provider did not return direct URL
    if not resolved_url:
        resolved_url = f"https://www.google.com/search?q={quote_plus(clean_name)}"
        provider_name = "google_search"

    favicon = favicon_for_url(resolved_url)
    return {
        "name": clean_name,
        "type": ptype or ent_type or "link",
        "url": resolved_url,
        "favicon": favicon,
        "detail": detail or f"Search for {clean_name}",
        "provider": provider_name,
        "grounded": True,
    }


async def resolve_links_and_entities(
    urls: list[str],
    named_entities: list[dict[str, Any]],
    source_text: str = "",
    registry=None,
) -> list[dict[str, Any]]:
    """Resolve full links tab items from direct URLs and grounded entity mentions."""
    import asyncio
    import httpx

    resolved_rows: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    seen_names: set[str] = set()

    # 1. Direct URLs from content: unshorten shorteners (e.g. t.co -> chatcn.dev)
    unshortened_urls: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"}) as http_client:
            tasks = [unshorten_url(u, client=http_client) for u in urls if u]
            unshortened_urls = await asyncio.gather(*tasks)
    except Exception as exc:
        log.debug("batch unshortening error: %s", exc)
        unshortened_urls = list(urls)

    for u in unshortened_urls:
        u = (u or "").strip()
        if not u or u.lower() in seen_urls:
            continue

        try:
            parsed = urlparse(u)
            host = (parsed.hostname or "").lower().removeprefix("www.")
        except Exception:
            continue

        # Filter out internal CDN and media asset URLs (twimg, fbcdn, etc.)
        if any(host.endswith(d) or host == d for d in INTERNAL_MEDIA_DOMAINS):
            continue

        # Filter out platform self-links pointing to the current post/status
        if host in PLATFORM_HOSTS:
            if not parsed.path or parsed.path in ("/", "") or "/status/" in parsed.path or "/p/" in parsed.path or "/reel/" in parsed.path:
                continue

        seen_urls.add(u.lower())

        domain_name = host
        kind = detect_url_kind(u)
        favicon = favicon_for_url(u)

        resolved_rows.append({
            "name": domain_name,
            "type": kind,
            "url": u,
            "favicon": favicon,
            "detail": u,
            "provider": "direct",
            "grounded": True,
        })

    # 2. Named entities (verified against source_text)
    for ent in named_entities:
        name = (ent.get("name") or ent.get("title") or "").strip()
        ent_type = (ent.get("type") or "link").lower()
        if not name or name.lower() in seen_names:
            continue

        # Check grounding if source_text is available
        if source_text and not is_grounded(name, source_text):
            log.debug("dropping ungrounded entity: %s", name)
            continue

        seen_names.add(name.lower())
        row = await resolve_named_entity(name, ent_type, registry=registry)
        if row["url"] and row["url"].lower() not in seen_urls:
            seen_urls.add(row["url"].lower())
            resolved_rows.append(row)

    return resolved_rows
