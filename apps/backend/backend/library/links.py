from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING
from urllib.parse import urlparse

from backend.library.enrich import URL_PATTERN, normalize_url

if TYPE_CHECKING:
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore

log = logging.getLogger(__name__)

MARKDOWN_LINK_PATTERN = re.compile(r'\[([^\]]+)\]\(((?:https?://|[a-z0-9-]+\.[a-z]{2,})[^\s\)]+)\)', re.IGNORECASE)

TRACKING_PARAMS = {
    "igsh", "xtok", "mdxt", "cplk", "vrfl", "dlrf", "psln",
    "fbclid", "gclid", "dpr", "ref", "ref_src", "source", "obrf",
    "t", "s", "si", "feature", "context", "mibextid", "sender_device"
}


_CDN_HOST_RE = re.compile(r"(?:^|\.)(?:fbcdn\.net|scontent[^.]*\.|cdninstagram\.com|igsonar\.com)", re.IGNORECASE)
_CDN_ASSET_EXT_RE = re.compile(r"\.(?:mp4|mov|webm|mkv|avi|jpg|jpeg|png|gif|webp|avif)(?:\?|$)", re.IGNORECASE)
_SEARCH_STUB_RE = re.compile(
    r"^https?://(?:www\.)?(?:google\.[a-z.]+/search|bing\.com/search|duckduckgo\.com/\?q=|search\.yahoo\.com|imdb\.com/find)",
    re.IGNORECASE,
)
_LOW_VALUE_SPAM_HOSTS = {
    "trustpilot.com",
    "semrush.com",
    "urlscan.io",
    "urlebird.com",
    "socialcounts.org",
    "similarweb.com",
    "scamadviser.com",
    "isitdownrightnow.com",
}
_BARE_ROOT_ONLY_HOSTS = {
    "github.com",
    "youtube.com",
    "youtu.be",
    "instagram.com",
    "facebook.com",
    "x.com",
    "twitter.com",
    "reddit.com",
    "tiktok.com",
    "threads.com",
    "threads.net",
    "imdb.com",
    "google.com",
    "patreon.com",
    "curseforge.com",
    "modrinth.com",
    "mcmod.cn",
    "pinterest.com",
    "linkedin.com",
    "urlebird.com",
}


def is_useful_link_url(raw: str | None) -> bool:
    """Return False for internal paths, CDN media blobs, search stubs, SEO clutter, or bare platform roots."""
    if not raw or not isinstance(raw, str):
        return False
    clean = raw.strip()
    if not clean or clean.startswith("/api/"):
        return False
    if _SEARCH_STUB_RE.match(clean):
        return False
    try:
        parsed = urlparse(clean)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.netloc or "").lower().removeprefix("www.")
    if not host or host in ("localhost", "127.0.0.1"):
        return False
    if _CDN_HOST_RE.search(host):
        return False
    if host in _LOW_VALUE_SPAM_HOSTS or any(host.endswith(f".{sp}") for sp in _LOW_VALUE_SPAM_HOSTS):
        return False
    if host == "facebook.com" and "/fb-answers" in parsed.path.lower():
        return False
    path = (parsed.path or "").strip()
    if path in ("", "/") and not parsed.query and host in _BARE_ROOT_ONLY_HOSTS:
        return False
    if _CDN_ASSET_EXT_RE.search(path) and (
        "/v/" in path or "/o1/" in path or "thumbnail" in path.lower()
    ):
        return False
    return True


def clean_and_normalize_url(raw: str) -> str:
    """Normalize URL, prefer https, remove tracking query params, and canonicalize path."""
    url = normalize_url(raw)
    if not url:
        return ""
    try:
        from urllib.parse import parse_qsl, urlencode, urlunparse
        parsed = urlparse(url)
        clean_query = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
            if not k.startswith("utm_") and k.lower() not in TRACKING_PARAMS
        ]
        path = parsed.path.rstrip("/") if parsed.path != "/" else "/"
        cleaned = parsed._replace(
            scheme="https" if parsed.scheme in ("http", "https") else parsed.scheme,
            netloc=parsed.netloc.lower().removeprefix("www."),
            path=path,
            query=urlencode(clean_query) if clean_query else "",
            fragment="",
        )
        return urlunparse(cleaned)
    except Exception:
        return url


def curate_extracted_links(rows: list[dict]) -> list[dict]:
    """Filter junk/bare/CDN extracted links, deduplicate canonically, and sort highest signal first."""
    by_url: dict[str, dict] = {}
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        raw_url = row.get("normalized_url") or row.get("url") or ""
        norm = clean_and_normalize_url(raw_url)
        if not is_useful_link_url(norm):
            continue
        key = norm.lower()
        row_title = str(row.get("title") or "").strip()
        row_dom = str(row.get("domain") or "").lower().removeprefix("www.")
        has_real_title = bool(row_title and row_title.lower() != row_dom and row_title.lower() != "link from content")
        existing = by_url.get(key)
        if not existing:
            by_url[key] = {**row, "normalized_url": norm}
        elif has_real_title:
            cur_title = str(existing.get("title") or "").strip()
            cur_dom = str(existing.get("domain") or "").lower().removeprefix("www.")
            if not cur_title or cur_title.lower() == cur_dom or cur_title.lower() == "link from content":
                existing["title"] = row_title
    cleaned = list(by_url.values())

    deep_hosts = set()
    for row in cleaned:
        try:
            p = urlparse(str(row.get("normalized_url") or row.get("url") or ""))
            if (p.path or "").strip() not in ("", "/") or p.query:
                deep_hosts.add(p.netloc.lower().removeprefix("www."))
        except Exception:
            pass

    filtered_roots: list[dict] = []
    for row in cleaned:
        try:
            p = urlparse(str(row.get("normalized_url") or row.get("url") or ""))
            h = p.netloc.lower().removeprefix("www.")
            if (p.path or "").strip() in ("", "/") and not p.query and h in deep_hosts:
                continue
        except Exception:
            pass
        filtered_roots.append(row)

    def _score(r: dict) -> tuple[int, int]:
        u = str(r.get("normalized_url") or r.get("url") or "").lower()
        title = str(r.get("title") or "").strip()
        dom = str(r.get("domain") or "").lower().removeprefix("www.")
        s = 0
        if any(p in u for p in ("curseforge.com/minecraft/mc-mods/", "modrinth.com/mod/", "github.com/")):
            s += 45
            if "/files/" in u:
                s -= 12
        elif "minecraft.net" in dom:
            s += 25
        if title and title.lower() != dom and title.lower() != "link from content":
            s += 25
        if "youtube.com/watch" in u or "patreon.com/" in u:
            s += 15
        return (-s, -int(r.get("id") or 0))

    filtered_roots.sort(key=_score)
    return filtered_roots


def harvest_and_store_links(
    store: LibraryStore,
    item_id: int,
    text: str | None = None,
    resources: list[dict] | None = None,
) -> list[dict]:
    """Extract, normalize, deduplicate, and persist outbound links for an item."""
    if not item_id:
        return []

    discovered: dict[str, dict] = {}

    # 1. Markdown link format: [title](url)
    if text:
        for match in MARKDOWN_LINK_PATTERN.finditer(text):
            title, raw_url = match.group(1).strip(), match.group(2).strip()
            norm = clean_and_normalize_url(raw_url)
            if is_useful_link_url(norm):
                parsed = urlparse(norm)
                domain = parsed.netloc.lower()
                discovered[norm.lower()] = {
                    "url": norm,
                    "normalized_url": norm,
                    "domain": domain,
                    "title": title[:200] if title else None,
                }

        # 2. Plain text URLs
        for m in URL_PATTERN.finditer(text):
            raw = m.group(0)
            norm = clean_and_normalize_url(raw)
            if is_useful_link_url(norm) and norm.lower() not in discovered:
                parsed = urlparse(norm)
                domain = parsed.netloc.lower()
                discovered[norm.lower()] = {
                    "url": norm,
                    "normalized_url": norm,
                    "domain": domain,
                    "title": None,
                }

    # 3. Resources list (skip media assets like slides/videos/avatars)
    if resources:
        for res in resources:
            if not isinstance(res, dict):
                continue
            r_type = str(res.get("type") or "").lower().strip()
            if r_type in ("slide", "image", "photo", "avatar", "video", "mp4"):
                continue
            u = res.get("url")
            if u and isinstance(u, str) and u.startswith("http"):
                norm = clean_and_normalize_url(u)
                if is_useful_link_url(norm) and norm.lower() not in discovered:
                    parsed = urlparse(norm)
                    domain = parsed.netloc.lower()
                    discovered[norm.lower()] = {
                        "url": norm,
                        "normalized_url": norm,
                        "domain": domain,
                        "title": str(res.get("name") or "")[:200] or None,
                    }

    stored: list[dict] = []
    for entry in discovered.values():
        try:
            link_id = store.save_extracted_link(
                source_item_id=item_id,
                url=entry["url"],
                normalized_url=entry["normalized_url"],
                domain=entry["domain"],
                title=entry["title"],
            )
            if link_id:
                stored.append({**entry, "id": link_id, "source_item_id": item_id})
        except Exception as exc:
            log.debug("could not save extracted link %s: %s", entry["url"][:60], exc)

    return stored


def backfill_all_links(service: LibraryService) -> dict[str, int]:
    """Harvest outbound links from all existing library items."""
    from pathlib import Path
    import json as _json

    rows = service.store.list(limit=100000)
    items_processed = 0
    links_harvested = 0

    for row in rows:
        item_id = row["id"]
        text = ""
        if row["text_path"] and Path(row["text_path"]).is_file():
            try:
                text = Path(row["text_path"]).read_text(encoding="utf-8")
            except Exception:
                text = ""

        resources = None
        if row["resources"]:
            try:
                resources = _json.loads(row["resources"])
            except Exception:
                resources = None

        links = harvest_and_store_links(service.store, item_id, text, resources)
        items_processed += 1
        links_harvested += len(links)

    return {"items_processed": items_processed, "links_harvested": links_harvested}
