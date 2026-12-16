"""Lightweight live web research helper for Library enrichment.

Gathers verified, date-aware external context (official websites, mod hubs,
GitHub repos, Wikipedia summaries, release dates, creator details) so that
enrichment summaries and extracted resource links stay accurate and up to date.
"""

from __future__ import annotations

import asyncio
from datetime import date
import hashlib
import logging
import re
from typing import Any
from urllib.parse import urlparse

log = logging.getLogger(__name__)

_CACHE_TTL_SECONDS = 21_600  # 6 hours: keeps release status & links fresh
_NOISY_DOMAINS = frozenset({
    "instagram.com",
    "www.instagram.com",
    "tiktok.com",
    "www.tiktok.com",
    "facebook.com",
    "www.facebook.com",
    "fb.com",
    "www.fb.com",
    "x.com",
    "twitter.com",
    "pinterest.com",
    "www.pinterest.com",
    "urlscan.io",
    "semrush.com",
    "www.semrush.com",
    "trustpilot.com",
    "www.trustpilot.com",
    "beavercheck.com",
    "similarweb.com",
    "ahrefs.com",
    "sitechecker.pro",
    "quora.com",
    "www.quora.com",
})
_TECH_RE = re.compile(
    r"\b(?:github|repo|open[- ]source|library|framework|cli|sdk|api|plugin|extension|"
    r"react|typescript|javascript|python|rust|css|tailwind|shader|mcp|ai tool|mod|modrinth|curseforge)\b",
    re.I,
)
_WIKI_CATEGORIES = frozenset({"game", "movie", "series", "show", "book", "place", "music", "podcast"})
_URL_RE = re.compile(r"https?://[^\s<>\"]+", re.I)
_HANDLE_RE = re.compile(r"(?:^|[\s(])@([A-Za-z0-9_.]{2,30})\b")
_STOP_TITLE_PREFIX_RE = re.compile(
    r"^(?:part\s*\d+\s*[:|-]?|day\s*\d+\s*[:|-]?|wait\s+until\s+the\s+end\s*[:|-]?|"
    r"instagram\s+(?:post|reel)\s+by\s+|youtube\s+video\s*[:|-]?\s*)",
    re.I,
)
_DISCRIMINATORS_RE = re.compile(
    r"\b(minecraft|mod|shader|texture\s+pack|datapack|curseforge|modrinth|steam|hades|"
    r"nintendo|playstation|xbox|pc|blender|figma|react|tailwind|python|claude|gemini|"
    r"recipe|pasta|imdb|tmdb|netflix|anime)\b",
    re.I,
)


def clean_search_subject(title: str, body: str = "") -> str:
    """Normalize a noisy saved title into a crisp search subject."""
    text = (title or "").strip()
    text = _URL_RE.sub(" ", text)
    text = re.sub(r"#\w+", " ", text)
    text = re.sub(r"[\U00010000-\U0010ffff]+", " ", text)
    text = _STOP_TITLE_PREFIX_RE.sub("", text).strip()
    text = re.sub(r"\s+", " ", text).strip(" -|:,.\"'")
    if not text and body:
        for line in body.splitlines():
            line_clean = re.sub(r"^#+\s*", "", line).strip()
            line_clean = _URL_RE.sub("", line_clean)
            line_clean = re.sub(r"#\w+", "", line_clean).strip()
            if len(line_clean) >= 4 and not line_clean.lower().startswith(("caption", "slide analysis", "transcript", "source:")):
                text = line_clean[:100].strip()
                break
    return text[:120].strip()


def _extract_handles(text: str) -> list[str]:
    seen: list[str] = []
    for m in _HANDLE_RE.finditer(text or ""):
        handle = m.group(1).strip(".")
        if handle and handle.lower() not in {h.lower() for h in seen}:
            seen.append(handle)
        if len(seen) >= 3:
            break
    return seen


def _extract_discriminators(title: str, body: str, category: str, kind: str) -> list[str]:
    found: list[str] = []
    lower_title = (title or "").lower()
    combined = f"{title or ''}\n{(body or '')[:2500]}"
    for m in _DISCRIMINATORS_RE.finditer(combined):
        tok = m.group(1).lower()
        if tok not in lower_title and tok not in found:
            found.append(tok)
        if len(found) >= 3:
            break
    cat = (category or "").strip().lower()
    if cat in ("game", "movie", "book", "recipe") and cat not in lower_title and cat not in found:
        if cat == "game":
            found.append("game")
        elif cat == "movie":
            found.append("movie")
        elif cat == "book":
            found.append("book")
    elif (kind or "").lower() == "software" and "software" not in lower_title and "tool" not in lower_title:
        found.append("official website")
    return found[:3]


def _build_queries(title: str, body: str, category: str, kind: str) -> list[str]:
    subject = clean_search_subject(title, body)
    if len(subject) < 2:
        return []

    discriminators = _extract_discriminators(subject, body, category, kind)
    handles = _extract_handles(f"{title}\n{(body or '')[:2000]}")
    q1_parts = [subject]
    for d in discriminators[:2]:
        if d not in subject.lower():
            q1_parts.append(d)
    queries: list[str] = [" ".join(q1_parts).strip()]

    cat = (category or "").strip().lower()
    if handles:
        h = handles[0]
        if h.lower() not in subject.lower():
            queries.append(f'"{subject}" {h}')
    elif cat == "game":
        queries.append(f'"{subject}" release date update official')
    elif cat in ("movie", "series", "show"):
        queries.append(f'"{subject}" cast release IMDb')
    elif cat == "book":
        queries.append(f'"{subject}" author synopsis')
    elif _TECH_RE.search(f"{subject} {body[:1200]}"):
        queries.append(f'"{subject}" official site github docs')

    # Deduplicate preserving order
    deduped: list[str] = []
    seen: set[str] = set()
    for q in queries:
        norm = re.sub(r"\s+", " ", q).strip()
        if norm and norm.lower() not in seen:
            seen.add(norm.lower())
            deduped.append(norm)
    return deduped[:2]


def _cache_key(queries: list[str], category: str, kind: str) -> str:
    raw = f"v1|{(category or '').lower()}|{(kind or '').lower()}|" + "||".join(queries)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def _read_cache(key: str) -> dict[str, Any] | None:
    try:
        from backend.library.providers.cache import ProviderCache

        return ProviderCache().get("web_research", key)
    except Exception:
        return None


def _write_cache(key: str, payload: dict[str, Any]) -> None:
    try:
        from backend.library.providers.cache import ProviderCache

        ProviderCache().set("web_research", key, payload, ttl_seconds=_CACHE_TTL_SECONDS)
    except Exception:
        pass


def _domain_of(url: str) -> str:
    try:
        return urlparse(url).netloc.lower()
    except Exception:
        return ""


async def _fetch_search_results(
    queries: list[str],
    subject: str,
    body: str,
    category: str,
    timeout: float,
) -> list[dict[str, str]]:
    from backend.web.search_service import search_github, search_web, search_wikipedia

    tasks: list[Any] = [search_web(q, limit=5) for q in queries]
    want_wiki = (category or "").lower() in _WIKI_CATEGORIES or len(subject.split()) <= 5
    want_gh = bool(_TECH_RE.search(f"{subject}\n{(body or '')[:1500]}"))

    if want_wiki and len(subject) >= 3:
        tasks.append(search_wikipedia(subject))
    if want_gh and len(subject) >= 3:
        tasks.append(search_github(subject, limit=3))

    try:
        from backend.library.providers.registry import ProviderRegistry
        p_kind = category if category in ("game", "movie", "book") else ""
        if not p_kind and re.search(r"\b(?:hades|zelda|elden|game|steam|playstation|nintendo|xbox|roguelike)\b", f"{subject} {body[:400]}", re.I):
            p_kind = "game"
        if p_kind and len(subject) >= 3:
            reg = ProviderRegistry.get_instance()

            async def _fetch_catalog_fact() -> dict[str, str] | None:
                hits = await reg.search(p_kind, subject, limit=1)
                if not hits:
                    return None
                top = hits[0]
                item_id = top.get("id") if isinstance(top, dict) else getattr(top, "id", None)
                if not item_id:
                    return None
                looked = await reg.lookup(p_kind, str(item_id))
                fields = (looked or {}).get("fields") or {}
                fvals = {k: (v.get("value") if isinstance(v, dict) else v) for k, v in fields.items()}
                parts = []
                for fk in ("released", "release_status", "platforms", "developer", "director", "author", "genre", "score"):
                    if fvals.get(fk):
                        parts.append(f"{fk}: {fvals[fk]}")
                acts = fvals.get("actions") or []
                act_url = next((a.get("url") for a in acts if isinstance(a, dict) and a.get("url")), "")
                if not parts and not act_url:
                    return None
                return {
                    "title": f"Catalog ({p_kind}): {fvals.get('title') or subject}",
                    "url": act_url or "https://store.steampowered.com",
                    "domain": _domain_of(act_url) or p_kind,
                    "snippet": "; ".join(parts),
                    "source": "catalog",
                }

            tasks.append(_fetch_catalog_fact())
    except Exception:
        pass

    try:
        raw_batches = await asyncio.wait_for(
            asyncio.gather(*tasks, return_exceptions=True),
            timeout=max(1.5, timeout),
        )
    except asyncio.TimeoutError:
        log.debug("web_research timed out after %.1fs for %r", timeout, subject)
        return []
    except Exception as exc:
        log.debug("web_research failed for %r: %s", subject, exc)
        return []

    collected: list[dict[str, str]] = []
    seen_urls: set[str] = set()

    def _add(title: str, url: str, snippet: str, source: str) -> None:
        clean_url = (url or "").strip()
        if not clean_url or not clean_url.startswith(("http://", "https://")):
            return
        norm_url = clean_url.rstrip("/").lower()
        if norm_url in seen_urls:
            return
        dom = _domain_of(clean_url).removeprefix("www.")
        if not dom or any(dom == d or dom.endswith(f".{d}") for d in _NOISY_DOMAINS):
            return
        seen_urls.add(norm_url)
        collected.append({
            "title": re.sub(r"\s+", " ", (title or "").strip())[:140],
            "url": clean_url,
            "domain": dom,
            "snippet": re.sub(r"\s+", " ", (snippet or "").strip())[:320],
            "source": source,
        })

    # Order: catalog & wikipedia first, then web & github
    for idx, batch in enumerate(raw_batches):
        if isinstance(batch, BaseException) or not batch:
            continue
        if isinstance(batch, dict):
            if batch.get("source") == "catalog":
                _add(batch.get("title") or subject, batch.get("url") or "", batch.get("snippet") or "", "catalog")
            else:
                # search_wikipedia card
                wiki_url = batch.get("url") or ""
                wiki_extract = batch.get("extract") or batch.get("description") or ""
                _add(batch.get("title") or subject, wiki_url, wiki_extract, "wikipedia")
        elif isinstance(batch, list):
            for row in batch:
                if not isinstance(row, dict):
                    continue
                if "stars" in row and row.get("url"):
                    desc = row.get("description") or ""
                    lang = row.get("language") or ""
                    stars = row.get("stars")
                    extra = f"[{lang}, {stars} stars] {desc}".strip()
                    _add(row.get("name") or subject, row.get("url") or "", extra, "github")
                else:
                    _add(
                        row.get("title") or "",
                        row.get("url") or "",
                        row.get("snippet") or "",
                        "web" if idx == 0 else "web_secondary",
                    )

    collected.sort(key=lambda r: 0 if r.get("source") in ("catalog", "wikipedia", "github") else 1)
    return collected[:10]


def _format_context(today_iso: str, queries: list[str], results: list[dict[str, str]]) -> str:
    if not results:
        return ""
    lines = [
        f"Current date: {today_iso}",
        f"Web queries: {'; '.join(queries)}",
    ]
    for r in results[:8]:
        title = r.get("title") or r.get("domain") or "Result"
        url = r.get("url") or ""
        snippet = r.get("snippet") or ""
        line = f"- {title} ({url})"
        if snippet:
            line += f" — {snippet}"
        lines.append(line)
    return "\n".join(lines)


async def gather_web_research(
    title: str,
    url: str = "",
    body: str = "",
    category: str = "",
    kind: str = "",
    known_urls: list[str] | None = None,
    *,
    timeout: float = 8.0,
) -> dict[str, Any]:
    """Run targeted web searches to ground library enrichment in live facts & URLs."""
    today_iso = date.today().isoformat()
    cat_lower = (category or "").strip().lower()
    if cat_lower in ("food", "recipe") and re.search(r"\bingredients?\b|\btbsp\b|\btsp\b|\bmins?\b|\brecipe\b", f"{title}\n{body[:1200]}", re.I):
        return {
            "today_iso": today_iso,
            "queries": [],
            "results": [],
            "urls": [],
            "context_text": "",
        }
    subject = clean_search_subject(title, body)
    queries = _build_queries(title, body, category, kind)
    if not queries:
        return {
            "today_iso": today_iso,
            "queries": [],
            "results": [],
            "urls": [],
            "context_text": "",
        }

    key = _cache_key(queries, category, kind)
    cached = _read_cache(key)
    if cached and isinstance(cached.get("results"), list):
        results = cached["results"]
    else:
        results = await _fetch_search_results(queries, subject, body, category, timeout=timeout)
        if results:
            _write_cache(key, {"queries": queries, "results": results})

    known_set = {str(u).rstrip("/").lower() for u in (known_urls or []) if u}
    filtered_results = [
        r for r in results if str(r.get("url") or "").rstrip("/").lower() not in known_set or len(results) <= 3
    ]
    context_text = _format_context(today_iso, queries, filtered_results)
    return {
        "today_iso": today_iso,
        "queries": queries,
        "results": filtered_results,
        "urls": [r["url"] for r in filtered_results if r.get("url")],
        "context_text": context_text,
    }


__all__ = ["clean_search_subject", "gather_web_research"]
