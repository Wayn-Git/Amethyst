"""Resolve URLs and named entities for the Links tab.

Every URL is resolved with title, favicon, and detected kind.
Every grounded named entity (movie, show, book, game, place, app, or website)
is resolved through Phase 5 & 6 providers (TMDB, Steam, Open Library, OSM,
GitHub, etc.), with a fallback Search link when no match is found.
"""

from __future__ import annotations

import logging
import re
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


async def _search_official_tool_url(
    clean_name: str,
    *,
    detail_hint: str = "",
    ent_type: str = "",
) -> tuple[str | None, str | None]:
    """Discover an official website, mod page, store page, or repo URL via live web search."""
    import asyncio

    hint_words = [w for w in re.findall(r"[a-zA-Z0-9_@.-]{3,}", detail_hint or "")[:5]]
    hint_tail = " ".join(w.lstrip("@") for w in hint_words if w.lower() not in clean_name.lower())
    etype = (ent_type or "").lower()
    hint_lower = (detail_hint or "").lower()

    if "minecraft" in hint_lower or "modrinth" in hint_lower or "curseforge" in hint_lower or etype == "mod":
        query = f'"{clean_name}" Minecraft mod curseforge OR modrinth'
    elif etype in ("movie", "show", "film", "series", "tv", "cinema"):
        query = f'"{clean_name}" movie IMDb OR TMDB'
    elif etype == "game":
        query = f'"{clean_name}" game steam OR official website'
    elif etype in ("book", "novel", "reading"):
        query = f'"{clean_name}" book goodreads OR wikipedia'
    elif etype in ("person", "creator", "author", "director", "actor"):
        query = f'"{clean_name}" {hint_tail}'.strip()
    elif hint_tail:
        query = f"{clean_name} {hint_tail} official website"
    else:
        query = f"{clean_name} official website"

    try:
        from backend.web.search_service import search_web
        results = await asyncio.wait_for(search_web(query, limit=6), timeout=8.5)
        if not results and query != f"{clean_name} official website":
            results = await asyncio.wait_for(search_web(f"{clean_name} {hint_tail}".strip(), limit=5), timeout=6.0)
    except Exception as exc:
        log.debug("web search skipped for %s: %s", clean_name, exc)
        return None, None

    if not results:
        return None, None

    skip_hosts = PLATFORM_HOSTS | INTERNAL_MEDIA_DOMAINS | SHORTENER_DOMAINS | {
        "google.com",
        "duckduckgo.com",
        "bing.com",
        "yahoo.com",
        "facebook.com",
        "fb.com",
        "urlscan.io",
        "semrush.com",
        "trustpilot.com",
        "beavercheck.com",
        "similarweb.com",
        "ahrefs.com",
        "sitechecker.pro",
        "quora.com",
        "pinterest.com",
        "softonic.com",
    }
    if etype not in ("movie", "show", "film", "series", "tv", "cinema", "game", "book", "novel", "person", "place"):
        skip_hosts = skip_hosts | {"wikipedia.org"}

    authoritative_hubs = {
        "curseforge.com": 100,
        "modrinth.com": 95,
        "store.steampowered.com": 100,
        "github.com": 90,
        "itch.io": 80,
        "imdb.com": 90,
        "themoviedb.org": 85,
        "goodreads.com": 85,
        "patreon.com": 65,
        "en.wikipedia.org": 70,
        "nexusmods.com": 85,
    }
    name_tokens = [tok for tok in re.findall(r"[a-z0-9]{2,}", clean_name.lower())]
    name_compact = re.sub(r"[^a-z0-9]", "", clean_name.lower())

    ranked_hits: list[tuple[int, str]] = []
    for hit in results:
        if not isinstance(hit, dict):
            continue
        candidate_url = (hit.get("url") or "").strip()
        if not candidate_url.startswith(("http://", "https://")):
            continue
        try:
            host = (urlparse(candidate_url).hostname or "").lower().removeprefix("www.")
        except Exception:
            continue
        if not host or any(host == d or host.endswith(f".{d}") for d in skip_hosts):
            continue
        host_compact = re.sub(r"[^a-z0-9]", "", host.split(".")[0])
        title_lower = (hit.get("title") or "").lower()
        path_lower = (urlparse(candidate_url).path or "").lower()
        # Reject aggregator paths masquerading under another site's domain (e.g. /sites/example.com/)
        if "/sites/" in path_lower or "/review/" in path_lower or "/website/" in path_lower:
            continue

        hub_score = next(
            (score for hub, score in authoritative_hubs.items() if host == hub or host.endswith(f".{hub}")),
            0,
        )
        host_matches = bool(
            "." not in clean_name
            and (
                (name_compact and len(name_compact) >= 3 and (name_compact in re.sub(r"[^a-z0-9]", "", host) or host_compact in name_compact))
                or any(tok in host for tok in name_tokens if len(tok) >= 4)
            )
        )
        hub_matches = hub_score > 0 and any(tok in path_lower or tok in title_lower for tok in name_tokens[:2])
        github_matches = host == "github.com" and any(tok in path_lower or tok in title_lower for tok in name_tokens)
        title_matches = bool(name_tokens and all(tok in title_lower for tok in name_tokens[:2]))
        if hub_matches or github_matches or host_matches or title_matches:
            score = hub_score + (30 if host_matches else 0) + (20 if title_matches else 0)
            ranked_hits.append((score, candidate_url))
    if ranked_hits:
        ranked_hits.sort(key=lambda pair: pair[0], reverse=True)
        return ranked_hits[0][1], "web_search"
    return None, None


async def resolve_named_entity(
    name: str,
    entity_type: str,
    registry=None,
    detail_hint: str = "",
    allow_web_search: bool = False,
) -> dict[str, Any]:
    """Resolve a single grounded named entity through providers or verified URLs."""
    reg = registry or ProviderRegistry.get_instance()
    ent_type = entity_type.lower()
    clean_name = name.strip()

    resolved_url: str | None = None
    provider_name: str | None = None
    detail: str = detail_hint.strip()

    # People / creators are never software apps or GitHub repos
    if ent_type in ("person", "author", "creator", "director", "actor"):
        handle_m = re.search(r"@([a-zA-Z0-9_.]+)", clean_name)
        if handle_m:
            resolved_url = f"https://www.instagram.com/{handle_m.group(1).rstrip('.')}/"
            provider_name = "instagram"
        elif allow_web_search:
            resolved_url, provider_name = await _search_official_tool_url(
                clean_name, detail_hint=detail, ent_type=ent_type
            )
        return {
            "name": clean_name,
            "type": "person",
            "url": resolved_url,
            "favicon": favicon_for_url(resolved_url) if resolved_url else "",
            "detail": detail,
            "provider": provider_name,
            "grounded": True,
        }

    # Known curated tool/library URLs take priority over search
    if ent_type in ("app", "tool", "software", "website", "repo", "library", "framework", "mod", "plugin", "product"):
        from backend.library.enrich import KNOWN_TOOL_URLS

        name_clean = re.sub(r"[^a-z0-9]", "", clean_name.lower())
        for tool_key, tool_url in KNOWN_TOOL_URLS.items():
            if name_clean and name_clean == re.sub(r"[^a-z0-9]", "", tool_key):
                resolved_url = tool_url
                provider_name = "known_tool"
                break

        # Domain-shaped names (e.g. spaceui.one, userinterface.wiki) resolve directly
        if not resolved_url and re.match(r"^[a-z0-9-]+(?:\.[a-z0-9-]+)+$", clean_name, re.I):
            resolved_url = f"https://{clean_name.lower()}"
            provider_name = "direct"

        # Explicit GitHub slug (owner/repo)
        if not resolved_url and re.match(r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$", clean_name):
            resolved_url = f"https://github.com/{clean_name}"
            provider_name = "github"

        if not resolved_url and allow_web_search:
            resolved_url, provider_name = await _search_official_tool_url(
                clean_name, detail_hint=detail, ent_type=ent_type
            )

    # Map entity_type to provider search types (never blind-search GitHub for generic tools/websites)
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
        "music": "music",
        "song": "music",
        "album": "music",
    }

    ptype = provider_type_map.get(ent_type)
    if not resolved_url and ptype and hasattr(reg, "search"):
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
                if year and not detail:
                    detail = f"({year})"
        except Exception as exc:
            log.debug("entity lookup error for %s (%s): %s", clean_name, ptype, exc)

    # Live web search before falling back to a generic Google search stub
    if not resolved_url and allow_web_search and ptype in ("movie", "game", "book", "place", "music"):
        resolved_url, provider_name = await _search_official_tool_url(
            clean_name, detail_hint=detail, ent_type=ptype
        )

    # Curated search fallback only for media/place types; keep tools/websites free of Google stubs
    if not resolved_url and ptype in ("movie", "game", "book", "place", "music"):
        resolved_url = f"https://www.google.com/search?q={quote_plus(clean_name)}"
        provider_name = "google_search"

    favicon = favicon_for_url(resolved_url) if resolved_url else ""
    out_type = ptype or ent_type or "link"
    return {
        "name": clean_name,
        "type": out_type,
        "url": resolved_url,
        "favicon": favicon,
        "detail": detail,
        "provider": provider_name,
        "grounded": True,
    }


async def resolve_links_and_entities(
    urls: list[str],
    named_entities: list[dict[str, Any]],
    source_text: str = "",
    registry=None,
    allow_web_search: bool = False,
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

    # 2. Named entities (verified against source_text) resolved concurrently with bounded web searches
    pending_entities: list[tuple[str, str, str, bool]] = []
    web_budget = 8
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
        ent_detail = str(ent.get("detail") or ent.get("note") or "").strip()
        use_web = bool(allow_web_search and web_budget > 0)
        if use_web:
            web_budget -= 1
        pending_entities.append((name, ent_type, ent_detail, use_web))

    if pending_entities:
        sem = asyncio.Semaphore(4)

        async def _resolve_one(name: str, ent_type: str, detail_hint: str, use_web: bool) -> dict[str, Any]:
            async with sem:
                return await resolve_named_entity(
                    name,
                    ent_type,
                    registry=registry,
                    detail_hint=detail_hint,
                    allow_web_search=use_web,
                )

        try:
            ent_rows = await asyncio.wait_for(
                asyncio.gather(
                    *[_resolve_one(n, t, d, w) for n, t, d, w in pending_entities],
                    return_exceptions=True,
                ),
                timeout=22.0,
            )
        except Exception as exc:
            log.debug("concurrent entity link resolution timed out: %s", exc)
            ent_rows = []

        for row in ent_rows:
            if not isinstance(row, dict):
                continue
            if not row.get("url"):
                resolved_rows.append(row)
            elif row["url"].lower() not in seen_urls:
                seen_urls.add(row["url"].lower())
                resolved_rows.append(row)

    return resolved_rows
