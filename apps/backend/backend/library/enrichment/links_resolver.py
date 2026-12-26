"""Resolve URLs and named entities for the Links tab.

Every URL carries explicit provenance and `url_verified`:
- `True` only after explicit post URL extraction, known curated tool mapping,
  zero-key domain registry match, or verified HTTP (<400) + non-soft-404 web search.
- Otherwise `url` is `None`, `url_verified` is `False`, and `search_url` provides
  a clearly labeled fallback search link. Never guess TLDs blindly.
"""

from __future__ import annotations

import asyncio
import html as _html
import logging
import re
import time
import xml.etree.ElementTree as ET
from typing import Any
from urllib.parse import parse_qs, quote, quote_plus, unquote, urlparse

from backend.library.enrichment.classification import is_genuine_movie_context
from backend.library.enrichment.grounding import is_grounded
from backend.library.providers.registry import ProviderRegistry

log = logging.getLogger(__name__)


SHORTENER_DOMAINS = {
    "t.co", "bit.ly", "tinyurl.com", "buff.ly", "goo.gl",
    "ow.ly", "is.gd", "t.ly", "lnkd.in", "cutt.ly", "rb.gy",
    "l.instagram.com", "linktr.ee", "beacons.ai", "stan.store",
}

INTERNAL_MEDIA_DOMAINS = {
    "twimg.com", "video.twimg.com", "pbs.twimg.com",
    "cdninstagram.com", "fbcdn.net", "tiktokcdn.com",
    "googlevideo.com", "ytimg.com",
}

PLATFORM_HOSTS = {"x.com", "twitter.com", "instagram.com", "tiktok.com"}

_SKIP_SEARCH_HOSTS = PLATFORM_HOSTS | INTERNAL_MEDIA_DOMAINS | SHORTENER_DOMAINS | {
    "google.com", "duckduckgo.com", "bing.com", "yahoo.com",
    "facebook.com", "fb.com", "urlscan.io", "semrush.com",
    "trustpilot.com", "beavercheck.com", "similarweb.com",
    "ahrefs.com", "sitechecker.pro", "quora.com", "pinterest.com",
    "softonic.com",
}

_AUTHORITATIVE_HUBS = {
    "modrinth.com": 100,
    "curseforge.com": 95,
    "store.steampowered.com": 100,
    "pypi.org": 98,
    "npmjs.com": 98,
    "huggingface.co": 98,
    "arxiv.org": 98,
    "github.com": 92,
    "itch.io": 80,
    "imdb.com": 90,
    "themoviedb.org": 85,
    "goodreads.com": 85,
    "patreon.com": 65,
    "en.wikipedia.org": 70,
    "nexusmods.com": 85,
}

_MODRINTH_LOADERS = frozenset({
    "fabric", "forge", "neoforge", "quilt", "iris", "optifine",
    "bukkit", "paper", "spigot", "purpur", "velocity", "bungeecord",
    "liteloader", "rift", "modloader", "datapack",
})

_GENERIC_MATCH_WORDS = frozenset({
    "app", "tool", "mod", "mods", "shader", "shaders", "plugin", "plugins",
    "library", "repo", "code", "video", "movie", "show", "book", "game",
    "home", "index", "page", "site", "official", "web", "link", "docs",
    "resource", "other", "review", "guide", "tutorial", "pack",
})

_SOFT_404_TITLE_RE = re.compile(
    r"(?:\b404\b|page\s+not\s+found|site\s+not\s+found|deployment\s+not\s+found|"
    r"parked\s+domain|domain\s+is\s+for\s+sale|buy\s+this\s+domain|domain\s+parking|"
    r"account\s+suspended|access\s+denied|just\s+a\s+moment|attention\s+required|"
    r"\bnot\s+found\b)",
    re.IGNORECASE,
)

_SOFT_404_BODY_RE = re.compile(
    r"(?:this\s+domain\s+is\s+for\s+sale|this\s+domain\s+may\s+be\s+for\s+sale|"
    r"buy\s+this\s+domain|sedo\s+domain\s+parking|page\s+doesn['’]t\s+exist|"
    r"page\s+does\s+not\s+exist|couldn['’]t\s+find\s+that\s+page|"
    r"404\s*:\s*this\s+page\s+could\s+not\s+be\s+found|oops!\s+that\s+page|"
    r"nothing\s+found\s+here|domain\s+has\s+expired|account\s+has\s+been\s+suspended)",
    re.IGNORECASE,
)

_REGISTRY_CACHE_TTL = 3600.0
_REGISTRY_CACHE_MAX = 512
_REGISTRY_CACHE: dict[tuple[str, str, str], tuple[float, dict[str, Any] | None]] = {}


def clear_resolver_cache() -> None:
    """Clear the in-memory registry lookup cache."""
    _REGISTRY_CACHE.clear()


def _cache_get(key: tuple[str, str, str]) -> tuple[bool, dict[str, Any] | None]:
    entry = _REGISTRY_CACHE.get(key)
    if entry is None:
        return False, None
    ts, value = entry
    if time.monotonic() - ts > _REGISTRY_CACHE_TTL:
        _REGISTRY_CACHE.pop(key, None)
        return False, None
    return True, dict(value) if value is not None else None


def _cache_set(key: tuple[str, str, str], value: dict[str, Any] | None) -> None:
    if len(_REGISTRY_CACHE) >= _REGISTRY_CACHE_MAX:
        oldest = min(_REGISTRY_CACHE.items(), key=lambda item: item[1][0])[0]
        _REGISTRY_CACHE.pop(oldest, None)
    _REGISTRY_CACHE[key] = (time.monotonic(), dict(value) if value is not None else None)


def _norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").lower())


def _significant_tokens(text: str) -> list[str]:
    return [
        t for t in re.findall(r"[a-z0-9]{2,}", (text or "").lower())
        if t not in _GENERIC_MATCH_WORDS
    ]


def _titles_match(query_name: str, candidate_title: str, *, allow_slug_prefix: bool = False) -> bool:
    """Strict normalized match preventing unrelated fuzzy hits."""
    q_norm = _norm_key(query_name)
    c_norm = _norm_key(candidate_title)
    if not q_norm or not c_norm:
        return False
    if q_norm == c_norm:
        return True
    q_sig = _significant_tokens(query_name)
    c_sig = _significant_tokens(candidate_title)
    if q_sig and c_sig and q_sig == c_sig:
        return True
    if allow_slug_prefix and len(q_norm) >= 4:
        q_tokens = re.findall(r"[a-z0-9]+", query_name.lower())
        c_tokens = re.findall(r"[a-z0-9]+", candidate_title.lower())
        if q_tokens and c_tokens and q_tokens == c_tokens[: len(q_tokens)]:
            # Reject sequel/version suffixes (e.g. "Hades" must not match "Hades II").
            tail = c_tokens[len(q_tokens) :]
            if tail and all(t in ("shader", "shaders", "mod", "plugin", "pack", "edition", "reborn") for t in tail):
                return True
    return False


def build_search_url(name: str, entity_type: str = "", detail_hint: str = "") -> str:
    """Build a clearly labeled fallback search URL without guessing a domain."""
    clean = (name or "").strip()
    q = quote_plus(clean)
    etype = (entity_type or "").lower()
    hint_low = (detail_hint or "").lower()

    if etype == "shader":
        return f"https://modrinth.com/shaders?q={q}"
    if etype == "mod" or ("minecraft" in hint_low and etype in ("plugin", "resource", "pack")):
        return f"https://modrinth.com/mods?q={q}"
    if etype in ("repo", "code", "library"):
        return f"https://github.com/search?q={q}"
    if etype == "paper":
        return f"https://arxiv.org/search/?query={q}&searchtype=all"
    if etype == "model":
        return f"https://huggingface.co/models?search={q}"
    if etype == "dataset":
        return f"https://huggingface.co/datasets?search={q}"
    if etype == "game":
        return f"https://store.steampowered.com/search/?term={q}"
    if etype in ("movie", "show", "film", "series", "tv", "cinema"):
        return f"https://www.themoviedb.org/search?query={q}"
    if etype in ("book", "novel", "reading"):
        return f"https://www.goodreads.com/search?q={q}"
    if etype in ("place", "restaurant", "cafe", "food", "travel", "destination", "hotel"):
        return f"https://www.google.com/maps/search/?api=1&query={q}"
    if etype in ("music", "song", "album", "artist", "audio", "track", "podcast"):
        return f"https://open.spotify.com/search/{q}"
    return f"https://duckduckgo.com/?q={q}"


async def unshorten_url(url: str, client=None) -> str:
    """Follow redirects or unwrap link wrappers (t.co, bit.ly, l.instagram.com, etc.)."""
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if host == "l.instagram.com":
            qs = parse_qs(parsed.query)
            target = (qs.get("u") or [None])[0]
            if target:
                unwrapped = unquote(target).strip()
                if unwrapped.startswith(("http://", "https://")):
                    return unwrapped
            return url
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
        if final_url.startswith(("http://", "https://")):
            return final_url
        return url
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
    if any(h in u for h in ("modrinth.com/shader",)):
        return "shader"
    if any(h in u for h in ("modrinth.com/mod", "curseforge.com/minecraft", "nexusmods.com")):
        return "mod"
    if any(h in u for h in ("youtube.com", "youtu.be", "vimeo.com", "dailymotion.com", "/reel/", "/watch")):
        return "video"
    if any(h in u for h in ("steampowered.com", "rawg.io", "ign.com", "cheapshark.com")):
        return "game"
    if any(h in u for h in ("imdb.com", "themoviedb.org", "rottentomatoes.com", "letterboxd.com")):
        return "movie"
    if any(h in u for h in ("openlibrary.org", "books.google.com", "goodreads.com")):
        return "book"
    if "arxiv.org" in host:
        return "paper"
    if "huggingface.co/datasets" in u:
        return "dataset"
    if "huggingface.co/" in u:
        return "model"
    if (
        any(h in u for h in ("github.com", "gitlab.com", "npm.im", "npmjs.com", "pypi.org"))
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


def _match_known_url(name: str, known_urls: list[str] | None) -> str | None:
    """Return an explicit URL extracted from the source post that matches `name`."""
    if not name or not known_urls:
        return None
    name_norm = _norm_key(name)
    sig_tokens = _significant_tokens(name)
    if not name_norm or (len(name_norm) < 3 and not sig_tokens):
        return None
    if name_norm in _GENERIC_MATCH_WORDS:
        return None

    for raw in known_urls:
        u = (raw or "").strip()
        if not u.startswith(("http://", "https://")):
            continue
        try:
            parsed = urlparse(u)
            host = (parsed.hostname or "").lower().removeprefix("www.")
            if not host or any(host == d or host.endswith(f".{d}") for d in INTERNAL_MEDIA_DOMAINS | SHORTENER_DOMAINS):
                continue
            host_root = _norm_key(host.split(".")[0])
            path_segments = [s for s in re.split(r"[/]+", parsed.path.lower()) if s]
            seg_norms = [_norm_key(s) for s in path_segments]
            if name_norm == host_root or name_norm in seg_norms:
                return u
            if len(name_norm) >= 5 and (name_norm in host_root or any(name_norm in s for s in seg_norms)):
                return u
            if sig_tokens and len(sig_tokens) >= 2:
                hay = f"{host} {parsed.path.lower()}"
                if all(tok in hay for tok in sig_tokens):
                    return u
        except Exception:
            continue
    return None


def _registry_result(
    *,
    url: str,
    provider: str,
    specs: dict[str, Any] | None = None,
    source_urls: list[str] | None = None,
    detail: str | None = None,
) -> dict[str, Any]:
    srcs = list(dict.fromkeys([url, *(s for s in (source_urls or []) if s and s.startswith(("http://", "https://")))]))
    out: dict[str, Any] = {
        "url": url,
        "url_verified": True,
        "provider": provider,
        "source_urls": srcs,
        "specs": {k: v for k, v in (specs or {}).items() if v is not None and v != "" and v != []},
    }
    if detail:
        out["detail"] = detail
    return out


async def resolve_modrinth(
    name: str,
    entity_type: str = "",
    context_text: str = "",
    *,
    client=None,
) -> dict[str, Any] | None:
    """Resolve a Minecraft mod, shader, or plugin via Modrinth v2 public API."""
    if not name or not client:
        return None
    cache_key = ("modrinth", entity_type.lower(), name.strip().lower())
    try:
        resp = await client.get(
            "https://api.modrinth.com/v2/search",
            params={"query": name.strip(), "limit": 5},
            timeout=4.0,
        )
        if resp.status_code != 200:
            return None
        hits = (resp.json() or {}).get("hits") or []
    except Exception as exc:
        log.debug("modrinth lookup failed for %s: %s", name, exc)
        return None

    for hit in hits:
        if not isinstance(hit, dict):
            continue
        title = str(hit.get("title") or "")
        slug = str(hit.get("slug") or "")
        if not slug:
            continue
        if not (_titles_match(name, title, allow_slug_prefix=True) or _titles_match(name, slug, allow_slug_prefix=True)):
            continue
        proj_type = str(hit.get("project_type") or (entity_type if entity_type in ("mod", "shader", "modpack", "resourcepack") else "mod")).lower()
        canonical_url = f"https://modrinth.com/{proj_type}/{slug}"
        raw_loaders = list(hit.get("loaders") or [])
        cats = list(hit.get("categories") or []) + list(hit.get("display_categories") or [])
        loaders: list[str] = []
        for entry in [*raw_loaders, *cats]:
            val = str(entry).strip().lower()
            if val in _MODRINTH_LOADERS and val not in loaders:
                loaders.append(val)
        versions = [str(v) for v in (hit.get("versions") or []) if v]
        specs = {
            "project_type": proj_type,
            "slug": slug,
            "author": hit.get("author"),
            "loaders": loaders,
            "versions": versions[-10:] if len(versions) > 10 else versions,
            "downloads": hit.get("downloads"),
            "client_side": hit.get("client_side"),
            "server_side": hit.get("server_side"),
            "license": hit.get("license"),
        }
        result = _registry_result(url=canonical_url, provider="modrinth", specs=specs)
        _cache_set(cache_key, result)
        return result
    return None


async def resolve_pypi(name: str, *, client=None) -> dict[str, Any] | None:
    """Resolve a Python package via PyPI JSON API."""
    if not name or not client:
        return None
    base = name.strip().lower()
    candidates = list(dict.fromkeys([base, re.sub(r"[\s_]+", "-", base)]))
    for pkg in candidates:
        if not re.match(r"^[a-z0-9][a-z0-9._-]*$", pkg):
            continue
        try:
            resp = await client.get(f"https://pypi.org/pypi/{quote(pkg, safe='')}/json", timeout=4.0)
            if resp.status_code != 200:
                continue
            info = (resp.json() or {}).get("info") or {}
            pkg_name = str(info.get("name") or "")
            if not pkg_name or not _titles_match(name, pkg_name):
                continue
            canonical_url = str(info.get("project_url") or f"https://pypi.org/project/{pkg_name}/")
            extra_urls: list[str] = []
            proj_urls = info.get("project_urls") or {}
            if isinstance(proj_urls, dict):
                for key in ("Repository", "Source", "Homepage", "Code"):
                    u = proj_urls.get(key)
                    if isinstance(u, str) and u.startswith(("http://", "https://")):
                        extra_urls.append(u)
            specs = {
                "registry": "pypi",
                "version": info.get("version"),
                "summary": info.get("summary"),
                "license": info.get("license"),
                "requires_python": info.get("requires_python"),
            }
            return _registry_result(url=canonical_url, provider="pypi", specs=specs, source_urls=extra_urls)
        except Exception as exc:
            log.debug("pypi lookup failed for %s: %s", pkg, exc)
    return None


async def resolve_npm(name: str, *, client=None) -> dict[str, Any] | None:
    """Resolve a JavaScript/TypeScript package via npm registry API."""
    if not name or not client:
        return None
    pkg = name.strip().lower()
    if not re.match(r"^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$", pkg):
        return None
    try:
        resp = await client.get(f"https://registry.npmjs.org/{quote(pkg, safe='@')}", timeout=4.0)
        if resp.status_code != 200:
            return None
        data = resp.json() or {}
        pkg_name = str(data.get("name") or "")
        if not pkg_name or not _titles_match(name, pkg_name):
            return None
        canonical_url = f"https://www.npmjs.com/package/{pkg_name}"
        extra_urls: list[str] = []
        repo = data.get("repository")
        if isinstance(repo, dict):
            raw_repo = str(repo.get("url") or "").removeprefix("git+").removesuffix(".git")
            if raw_repo.startswith(("http://", "https://")):
                extra_urls.append(raw_repo)
        dist_tags = data.get("dist-tags") if isinstance(data.get("dist-tags"), dict) else {}
        specs = {
            "registry": "npm",
            "version": dist_tags.get("latest"),
            "description": data.get("description"),
            "license": data.get("license"),
        }
        return _registry_result(url=canonical_url, provider="npm", specs=specs, source_urls=extra_urls)
    except Exception as exc:
        log.debug("npm lookup failed for %s: %s", pkg, exc)
        return None


async def resolve_github(name: str, *, client=None) -> dict[str, Any] | None:
    """Resolve a repository via GitHub REST API with strict name matching."""
    if not name or not client:
        return None
    clean = name.strip()
    headers = {"Accept": "application/vnd.github+json"}
    try:
        if re.match(r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$", clean):
            resp = await client.get(f"https://api.github.com/repos/{clean}", headers=headers, timeout=4.0)
            if resp.status_code != 200:
                return None
            items = [resp.json()]
        else:
            resp = await client.get(
                "https://api.github.com/search/repositories",
                params={"q": clean, "per_page": 5},
                headers=headers,
                timeout=4.0,
            )
            if resp.status_code != 200:
                return None
            items = (resp.json() or {}).get("items") or []
    except Exception as exc:
        log.debug("github lookup failed for %s: %s", clean, exc)
        return None

    matched: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        html_url = str(item.get("html_url") or "")
        repo_name = str(item.get("name") or "")
        full_name = str(item.get("full_name") or "")
        if not html_url:
            continue
        if _titles_match(clean, full_name) or _titles_match(clean, repo_name):
            matched.append(item)
    if not matched:
        return None
    matched.sort(key=lambda r: int(r.get("stargazers_count") or 0), reverse=True)
    top = matched[0]
    lic = top.get("license")
    specs = {
        "full_name": top.get("full_name"),
        "stars": top.get("stargazers_count"),
        "language": top.get("language"),
        "license": lic.get("spdx_id") if isinstance(lic, dict) else None,
        "topics": list(top.get("topics") or [])[:6],
    }
    return _registry_result(url=str(top["html_url"]), provider="github", specs=specs)


async def resolve_huggingface(name: str, entity_type: str = "model", *, client=None) -> dict[str, Any] | None:
    """Resolve an ML model or dataset via HuggingFace public API."""
    if not name or not client:
        return None
    is_dataset = entity_type.lower() == "dataset"
    endpoint = "https://huggingface.co/api/datasets" if is_dataset else "https://huggingface.co/api/models"
    try:
        resp = await client.get(endpoint, params={"search": name.strip(), "limit": 5}, timeout=4.0)
        if resp.status_code != 200:
            return None
        items = resp.json() or []
    except Exception as exc:
        log.debug("huggingface lookup failed for %s: %s", name, exc)
        return None

    if not isinstance(items, list):
        return None
    for item in items:
        if not isinstance(item, dict):
            continue
        repo_id = str(item.get("id") or "")
        if not repo_id:
            continue
        tail = repo_id.split("/")[-1]
        if not (_titles_match(name, repo_id) or _titles_match(name, tail)):
            continue
        canonical_url = f"https://huggingface.co/datasets/{repo_id}" if is_dataset else f"https://huggingface.co/{repo_id}"
        specs = {
            "id": repo_id,
            "downloads": item.get("downloads"),
            "likes": item.get("likes"),
            "pipeline_tag": item.get("pipeline_tag"),
            "library_name": item.get("library_name"),
        }
        return _registry_result(url=canonical_url, provider="huggingface", specs=specs)
    return None


async def resolve_arxiv(name: str, *, client=None) -> dict[str, Any] | None:
    """Resolve a research paper via arXiv Atom API."""
    if not name or not client:
        return None
    try:
        resp = await client.get(
            "https://export.arxiv.org/api/query",
            params={"search_query": f'ti:"{name.strip()}"', "max_results": 3},
            timeout=5.0,
        )
        if resp.status_code != 200:
            return None
        root = ET.fromstring(resp.text)
    except Exception as exc:
        log.debug("arxiv lookup failed for %s: %s", name, exc)
        return None

    ns = {"atom": "http://www.w3.org/2005/Atom"}
    for entry in root.findall("atom:entry", ns):
        entry_id = (entry.findtext("atom:id", default="", namespaces=ns) or "").strip()
        title = re.sub(r"\s+", " ", (entry.findtext("atom:title", default="", namespaces=ns) or "")).strip()
        if not entry_id or not title:
            continue
        if not _titles_match(name, title):
            continue
        canonical_url = re.sub(r"^http://", "https://", entry_id)
        authors = [
            a.findtext("atom:name", default="", namespaces=ns).strip()
            for a in entry.findall("atom:author", ns)
        ]
        authors = [a for a in authors if a][:5]
        published = (entry.findtext("atom:published", default="", namespaces=ns) or "").strip() or None
        specs = {"authors": authors, "published": published}
        return _registry_result(url=canonical_url, provider="arxiv", specs=specs)
    return None


async def resolve_steam(name: str, *, client=None) -> dict[str, Any] | None:
    """Resolve a game via Steam public storesearch API with exact match check."""
    if not name or not client:
        return None
    try:
        resp = await client.get(
            "https://store.steampowered.com/api/storesearch/",
            params={"term": name.strip(), "l": "english", "cc": "US"},
            timeout=4.0,
        )
        if resp.status_code != 200:
            return None
        items = (resp.json() or {}).get("items") or []
    except Exception as exc:
        log.debug("steam lookup failed for %s: %s", name, exc)
        return None

    for item in items:
        if not isinstance(item, dict):
            continue
        app_id = item.get("id")
        title = str(item.get("name") or "")
        if not app_id or not _titles_match(name, title):
            continue
        canonical_url = f"https://store.steampowered.com/app/{app_id}/"
        price = item.get("price")
        specs: dict[str, Any] = {"steam_app_id": app_id}
        if isinstance(price, dict) and price.get("final") is not None:
            specs["price_cents"] = price.get("final")
            specs["currency"] = price.get("currency")
        return _registry_result(url=canonical_url, provider="steam", specs=specs)
    return None


async def resolve_via_registries(
    name: str,
    entity_type: str,
    context_text: str = "",
    *,
    client=None,
) -> dict[str, Any] | None:
    """Try relevant zero-key domain registries for an entity using `client`."""
    import httpx

    etype = (entity_type or "").lower()
    ctx = (context_text or "").lower()
    is_mc_ctx = any(w in ctx for w in ("minecraft", "modrinth", "curseforge", "fabric", "neoforge", "forge", "iris", "optifine", "shader"))
    is_py_ctx = any(w in ctx for w in ("python", "pypi", "pip ", "uv ", "pytest", "fastapi", "django", "httpx"))
    is_js_ctx = any(w in ctx for w in ("javascript", "typescript", "node", "npm", "pnpm", "react", "vite", "next.js", "tailwind"))
    is_hf_ctx = any(w in ctx for w in ("huggingface", "hugging face", "llm", "weights", "checkpoint", "transformers"))
    is_paper_ctx = any(w in ctx for w in ("arxiv", "paper", "preprint"))

    plan: list[str] = []
    if etype in ("mod", "shader") or (is_mc_ctx and etype in ("plugin", "extension", "resource", "tool", "other")):
        plan.append("modrinth")
    if etype == "game":
        plan.append("steam")
    if etype == "paper" or (is_paper_ctx and etype in ("article", "resource", "other")):
        plan.append("arxiv")
    if etype in ("model", "dataset") or (is_hf_ctx and etype in ("tool", "library", "resource", "other")):
        plan.append("huggingface")
    if etype in ("library", "package", "code", "tool", "framework"):
        if is_py_ctx and not is_js_ctx:
            plan.extend(["pypi", "npm"])
        elif is_js_ctx and not is_py_ctx:
            plan.extend(["npm", "pypi"])
        else:
            plan.extend(["pypi", "npm"])
    if etype in ("repo", "code", "library", "mod", "shader", "plugin", "extension", "framework", "workflow") or re.match(
        r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$", name.strip()
    ):
        plan.append("github")

    # Deduplicate preserving priority order
    ordered_plan = list(dict.fromkeys(plan))
    if not ordered_plan:
        return None

    close_client = False
    http_client = client
    if http_client is None:
        http_client = httpx.AsyncClient(timeout=4.0, follow_redirects=True, headers={"User-Agent": "Amethyst/1.0"})
        close_client = True

    try:
        for reg_name in ordered_plan:
            if client is None:
                hit, cached = _cache_get((reg_name, etype, name.strip().lower()))
                if hit:
                    if cached is not None:
                        return cached
                    continue
            res: dict[str, Any] | None = None
            if reg_name == "modrinth":
                res = await resolve_modrinth(name, etype, ctx, client=http_client)
            elif reg_name == "pypi":
                res = await resolve_pypi(name, client=http_client)
            elif reg_name == "npm":
                res = await resolve_npm(name, client=http_client)
            elif reg_name == "github":
                res = await resolve_github(name, client=http_client)
            elif reg_name == "huggingface":
                res = await resolve_huggingface(name, etype, client=http_client)
            elif reg_name == "arxiv":
                res = await resolve_arxiv(name, client=http_client)
            elif reg_name == "steam":
                res = await resolve_steam(name, client=http_client)
            if client is None:
                _cache_set((reg_name, etype, name.strip().lower()), res)
            if res is not None:
                return res
        return None
    finally:
        if close_client:
            await http_client.aclose()


def _extract_html_title_and_text(raw_html: str) -> tuple[str, str]:
    title_m = re.search(r"<title[^>]*>(.*?)</title>", raw_html, re.IGNORECASE | re.DOTALL)
    title = _html.unescape(re.sub(r"\s+", " ", title_m.group(1))).strip() if title_m else ""
    stripped = re.sub(r"<(?:script|style|noscript)[^>]*>.*?</(?:script|style|noscript)>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
    visible = _html.unescape(re.sub(r"<[^>]+>", " ", stripped))
    visible = re.sub(r"\s+", " ", visible).strip()
    return title, visible[:8000]


def _page_matches_entity(entity_name: str, page_title: str, page_text: str) -> bool:
    name_norm = _norm_key(entity_name)
    if not name_norm:
        return False
    combined = f"{page_title} {page_text}".lower()
    if name_norm in _norm_key(page_title) or (len(name_norm) >= 4 and entity_name.strip().lower() in combined):
        return True
    sig = _significant_tokens(entity_name)
    if sig and all(re.search(rf"\b{re.escape(tok)}\b", combined) for tok in sig):
        return True
    return False


def _is_soft_404_or_parked(page_title: str, page_text: str) -> bool:
    if page_title and _SOFT_404_TITLE_RE.search(page_title):
        return True
    if _SOFT_404_BODY_RE.search(page_text[:4000]):
        return True
    return False


async def search_verified_web_links(
    query: str,
    entity_name: str,
    *,
    client=None,
) -> list[dict[str, Any]]:
    """Search the web contextually and keep only HTTP<400, non-soft-404, name-matched pages."""
    import httpx
    from backend.mcp.ssrf import check_url_async
    from backend.web.search_service import search_web

    clean_name = (entity_name or "").strip()
    clean_query = (query or "").strip()
    if not clean_name or not clean_query:
        return []

    try:
        raw_hits = await asyncio.wait_for(search_web(clean_query, limit=6), timeout=8.5)
    except Exception as exc:
        log.debug("web search skipped for %s: %s", clean_name, exc)
        return []

    if not raw_hits:
        return []

    name_tokens = _significant_tokens(clean_name) or re.findall(r"[a-z0-9]{2,}", clean_name.lower())
    name_compact = _norm_key(clean_name)

    ranked_candidates: list[tuple[int, dict[str, Any]]] = []
    for hit in raw_hits:
        if not isinstance(hit, dict):
            continue
        candidate_url = (hit.get("url") or "").strip()
        if not candidate_url.startswith(("http://", "https://")):
            continue
        try:
            parsed = urlparse(candidate_url)
            host = (parsed.hostname or "").lower().removeprefix("www.")
        except Exception:
            continue
        if not host or any(host == d or host.endswith(f".{d}") for d in _SKIP_SEARCH_HOSTS):
            continue
        path_lower = (parsed.path or "").lower()
        if "/sites/" in path_lower or "/review/" in path_lower or "/website/" in path_lower:
            continue

        title_lower = (hit.get("title") or "").lower()
        snippet_lower = (hit.get("snippet") or "").lower()
        host_compact = _norm_key(host.split(".")[0])

        hub_score = next(
            (score for hub, score in _AUTHORITATIVE_HUBS.items() if host == hub or host.endswith(f".{hub}")),
            0,
        )
        host_matches = bool(
            "." not in clean_name
            and (
                (len(name_compact) >= 3 and (name_compact in _norm_key(host) or (len(host_compact) >= 3 and host_compact in name_compact)))
                or any(tok in host for tok in name_tokens if len(tok) >= 4)
            )
        )
        hub_matches = hub_score > 0 and any(tok in path_lower or tok in title_lower for tok in name_tokens[:2])
        title_or_snippet_matches = bool(
            name_tokens and all(tok in f"{title_lower} {snippet_lower}" for tok in name_tokens[:2])
        )
        if not (hub_matches or host_matches or title_or_snippet_matches):
            continue
        score = hub_score + (30 if host_matches else 0) + (20 if title_or_snippet_matches else 0)
        ranked_candidates.append((score, hit))

    if not ranked_candidates:
        return []
    ranked_candidates.sort(key=lambda pair: pair[0], reverse=True)

    close_client = False
    http_client = client
    if http_client is None:
        http_client = httpx.AsyncClient(
            timeout=4.0,
            follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0"},
        )
        close_client = True

    verified: list[dict[str, Any]] = []
    try:
        for score, hit in ranked_candidates[:4]:
            candidate_url = str(hit["url"]).strip()
            try:
                await check_url_async(candidate_url)
            except Exception as exc:
                log.debug("SSRF rejected %s: %s", candidate_url, exc)
                continue
            try:
                resp = await http_client.get(candidate_url, follow_redirects=True, timeout=4.0)
            except Exception as exc:
                log.debug("verification fetch failed for %s: %s", candidate_url, exc)
                continue
            if not (200 <= resp.status_code < 400):
                continue
            final_url = str(resp.url)
            try:
                final_host = (urlparse(final_url).hostname or "").lower().removeprefix("www.")
                if any(final_host == d or final_host.endswith(f".{d}") for d in _SKIP_SEARCH_HOSTS):
                    continue
            except Exception:
                continue
            ctype = (resp.headers.get("content-type") or "").lower()
            raw_body = (resp.text or "")[:65536]
            if "html" in ctype or "<title" in raw_body.lower() or "<html" in raw_body.lower():
                page_title, page_text = _extract_html_title_and_text(raw_body)
            else:
                page_title, page_text = str(hit.get("title") or ""), raw_body[:8000]
            if _is_soft_404_or_parked(page_title, page_text):
                continue
            if not _page_matches_entity(clean_name, page_title, page_text):
                continue
            verified.append({
                "url": final_url,
                "title": page_title or str(hit.get("title") or clean_name),
                "snippet": str(hit.get("snippet") or "")[:300],
                "url_verified": True,
                "source_urls": [final_url],
                "provider": "web_search",
                "status_code": resp.status_code,
                "score": score,
            })
    finally:
        if close_client:
            await http_client.aclose()

    return verified


def _build_contextual_query(clean_name: str, *, detail_hint: str = "", ent_type: str = "") -> str:
    hint_words = [w for w in re.findall(r"[a-zA-Z0-9_@.-]{3,}", detail_hint or "")[:5]]
    hint_tail = " ".join(w.lstrip("@") for w in hint_words if w.lower() not in clean_name.lower())
    etype = (ent_type or "").lower()
    hint_lower = (detail_hint or "").lower()

    if etype == "shader" or ("shader" in hint_lower and "minecraft" in hint_lower):
        return f'"{clean_name}" Minecraft shader modrinth OR curseforge'
    if "minecraft" in hint_lower or "modrinth" in hint_lower or "curseforge" in hint_lower or etype == "mod":
        return f'"{clean_name}" Minecraft mod modrinth OR curseforge'
    if etype in ("movie", "show", "film", "series", "tv", "cinema"):
        return f'"{clean_name}" movie IMDb OR TMDB'
    if etype == "game":
        return f'"{clean_name}" game steam OR official website'
    if etype in ("book", "novel", "reading"):
        return f'"{clean_name}" book goodreads OR wikipedia'
    if etype == "paper":
        return f'"{clean_name}" arxiv OR paper'
    if etype in ("model", "dataset"):
        return f'"{clean_name}" huggingface'
    if etype in ("person", "creator", "author", "director", "actor"):
        return f'"{clean_name}" {hint_tail}'.strip()
    if hint_tail:
        return f"{clean_name} {hint_tail} official website"
    return f"{clean_name} official website"


async def resolve_named_entity(
    name: str,
    entity_type: str,
    context: dict[str, Any] | None = None,
    known_urls: list[str] | None = None,
    *,
    registry=None,
    detail_hint: str = "",
    allow_web_search: bool = False,
    client=None,
) -> dict[str, Any]:
    """Resolve a single grounded named entity with strict URL provenance.

    Supports both the new 4-argument `(name, entity_type, context, known_urls)`
    call shape and legacy keyword calls `(name, entity_type, registry=...,
    detail_hint=..., allow_web_search=...)`.
    """
    ctx_dict: dict[str, Any] = {}
    if isinstance(context, dict):
        ctx_dict = context
    elif context is not None and hasattr(context, "search") and registry is None:
        registry = context

    reg = registry or ctx_dict.get("registry") or ProviderRegistry.get_instance()
    http_client = client if client is not None else ctx_dict.get("client")
    ent_type = (entity_type or "").lower()
    clean_name = (name or "").strip()

    detail = (detail_hint or str(ctx_dict.get("detail_hint") or ctx_dict.get("detail") or "")).strip()
    ctx_title = str(ctx_dict.get("title") or "")
    ctx_text = str(ctx_dict.get("text") or ctx_dict.get("source_text") or "")
    ctx_tags = ctx_dict.get("tags") or []
    combined_ctx = f"{ctx_title}\n{ctx_text}\n{detail}".strip()

    do_web_search = bool(allow_web_search or ctx_dict.get("allow_web_search", False))
    do_registry = bool(
        do_web_search
        or http_client is not None
        or (isinstance(context, dict) and ctx_dict.get("allow_registry", True))
    )

    search_url = build_search_url(clean_name, ent_type, detail_hint=combined_ctx)

    def _finish(
        *,
        out_type: str,
        url: str | None = None,
        url_verified: bool = False,
        provider: str | None = None,
        source_urls: list[str] | None = None,
        specs: dict[str, Any] | None = None,
        out_detail: str | None = None,
    ) -> dict[str, Any]:
        srcs = list(dict.fromkeys([s for s in (source_urls or ([url] if url and url_verified else [])) if s]))
        return {
            "name": clean_name,
            "type": out_type,
            "url": url,
            "url_verified": bool(url and url_verified),
            "source_urls": srcs,
            "specs": dict(specs or {}),
            "search_url": search_url,
            "favicon": favicon_for_url(url) if url else "",
            "detail": detail if out_detail is None else out_detail,
            "provider": provider,
            "grounded": True,
        }

    # 1. Explicit URL extracted from the source post
    matched_known = _match_known_url(clean_name, known_urls)
    if matched_known:
        return _finish(
            out_type=ent_type or detect_url_kind(matched_known),
            url=matched_known,
            url_verified=True,
            provider="explicit_post_url",
            source_urls=[matched_known],
        )

    # 2. People / creators are never software registries or GitHub repos
    if ent_type in ("person", "author", "creator", "director", "actor"):
        handle_m = re.search(r"@([a-zA-Z0-9_.]+)", clean_name)
        if handle_m:
            ig_url = f"https://www.instagram.com/{handle_m.group(1).rstrip('.')}/"
            return _finish(out_type="person", url=ig_url, url_verified=False, provider="instagram")
        if do_web_search:
            query = _build_contextual_query(clean_name, detail_hint=combined_ctx, ent_type=ent_type)
            hits = await search_verified_web_links(query, clean_name, client=http_client)
            if hits:
                top = hits[0]
                return _finish(
                    out_type="person",
                    url=top["url"],
                    url_verified=True,
                    provider="web_search",
                    source_urls=top.get("source_urls"),
                )
        return _finish(out_type="person")

    # 3. Curated known tool/library URLs and explicit domain-shaped names
    if ent_type in (
        "app", "tool", "software", "website", "repo", "code", "library",
        "framework", "mod", "shader", "plugin", "extension", "product",
        "model", "dataset", "workflow",
    ):
        from backend.library.enrich import KNOWN_TOOL_URLS, _NON_DOMAIN_EXTENSIONS

        name_clean = _norm_key(clean_name)
        for tool_key, tool_url in KNOWN_TOOL_URLS.items():
            if name_clean and name_clean == _norm_key(tool_key):
                return _finish(
                    out_type=ent_type,
                    url=tool_url,
                    url_verified=True,
                    provider="known_tool",
                    source_urls=[tool_url],
                )

        if (
            ent_type not in ("model", "dataset", "paper")
            and re.match(r"^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,15}$", clean_name, re.I)
            and clean_name.rsplit(".", 1)[-1].lower() not in _NON_DOMAIN_EXTENSIONS
        ):
            direct_url = f"https://{clean_name.lower()}"
            return _finish(
                out_type=ent_type,
                url=direct_url,
                url_verified=True,
                provider="direct",
                source_urls=[direct_url],
            )

    # 4. Zero-key domain registries (Modrinth, PyPI, npm, GitHub, HuggingFace, arXiv, Steam)
    if do_registry:
        reg_hit = await resolve_via_registries(clean_name, ent_type, combined_ctx, client=http_client)
        if reg_hit:
            return _finish(
                out_type=ent_type or "resource",
                url=reg_hit["url"],
                url_verified=True,
                provider=reg_hit["provider"],
                source_urls=reg_hit.get("source_urls"),
                specs=reg_hit.get("specs"),
                out_detail=reg_hit.get("detail") or detail,
            )

    # Explicit owner/repo slug fallback when offline (not marked verified without API confirmation)
    if ent_type in ("repo", "code", "library", "tool", "mod", "shader", "plugin", "extension") and re.match(
        r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$", clean_name
    ):
        return _finish(
            out_type=ent_type,
            url=f"https://github.com/{clean_name}",
            url_verified=False,
            provider="github",
        )

    # 5. Existing Phase 5/6 ProviderRegistry lookup for media/places/music/books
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
    # Guard against aesthetic non-film posts polluting movie provider lookups
    if ptype == "movie" and combined_ctx and not is_genuine_movie_context(ctx_title or clean_name, f"{ctx_text}\n{detail}", ctx_tags):
        ptype = None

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
                if resolved_url and resolved_url.startswith(("http://", "https://")):
                    out_det = f"({year})" if year and not detail else detail
                    return _finish(
                        out_type=ptype,
                        url=resolved_url,
                        url_verified=True,
                        provider=provider_name,
                        source_urls=[resolved_url],
                        out_detail=out_det,
                    )
        except Exception as exc:
            log.debug("entity lookup error for %s (%s): %s", clean_name, ptype, exc)

    # 6. Contextual verified web search (HTTP < 400 + non-soft-404 + entity name match)
    if do_web_search:
        query = _build_contextual_query(clean_name, detail_hint=combined_ctx, ent_type=ent_type)
        hits = await search_verified_web_links(query, clean_name, client=http_client)
        if hits:
            top = hits[0]
            return _finish(
                out_type=ptype or ent_type or "link",
                url=top["url"],
                url_verified=True,
                provider="web_search",
                source_urls=top.get("source_urls"),
            )

    # 7. Unverified fallback: NEVER guess TLDs or emit search stubs as `url`.
    return _finish(out_type=ptype or ent_type or "link", url=None, url_verified=False, provider=None)


async def resolve_links_and_entities(
    urls: list[str],
    named_entities: list[dict[str, Any]],
    source_text: str = "",
    registry=None,
    allow_web_search: bool = False,
) -> list[dict[str, Any]]:
    """Resolve full links tab items from direct URLs and grounded entity mentions."""
    import httpx

    resolved_rows: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    seen_names: set[str] = set()

    # 1. Direct URLs from content: unshorten/unwrap shorteners (e.g. t.co, l.instagram.com)
    unshortened_urls: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=3.0, follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"}) as http_client:
            tasks = [unshorten_url(u, client=http_client) for u in urls if u]
            unshortened_urls = await asyncio.gather(*tasks)
    except Exception as exc:
        log.debug("batch unshortening error: %s", exc)
        unshortened_urls = list(urls)

    clean_known_urls: list[str] = []
    for u in unshortened_urls:
        u = (u or "").strip()
        if not u or u.lower() in seen_urls:
            continue

        try:
            parsed = urlparse(u)
            host = (parsed.hostname or "").lower().removeprefix("www.")
        except Exception:
            continue

        if any(host.endswith(d) or host == d for d in INTERNAL_MEDIA_DOMAINS):
            continue

        if host in PLATFORM_HOSTS:
            if not parsed.path or parsed.path in ("/", "") or "/status/" in parsed.path or "/p/" in parsed.path or "/reel/" in parsed.path:
                continue

        seen_urls.add(u.lower())
        clean_known_urls.append(u)

        resolved_rows.append({
            "name": host,
            "type": detect_url_kind(u),
            "url": u,
            "url_verified": True,
            "source_urls": [u],
            "specs": {},
            "search_url": None,
            "favicon": favicon_for_url(u),
            "detail": u,
            "provider": "direct",
            "grounded": True,
        })

    # 2. Named entities resolved concurrently with bounded web searches
    pending_entities: list[tuple[str, str, str, bool]] = []
    web_budget = 8
    for ent in named_entities:
        name = (ent.get("name") or ent.get("title") or "").strip()
        ent_type = (ent.get("type") or "link").lower()
        if not name or name.lower() in seen_names:
            continue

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
                    {"detail_hint": detail_hint, "text": source_text, "allow_web_search": use_web, "allow_registry": use_web},
                    clean_known_urls,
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
