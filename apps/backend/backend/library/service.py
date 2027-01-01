"""The library: what you read, watched and listened to, and how to find it again.

One service, three thin callers -- the HTTP routes, the agent tools, and the
share endpoint -- following `backend/tasks/service.py`. The callers translate
arguments in and phrase results out; the decisions live here.

**The text is a real file.** AMETHYST stores an index that points at the filesystem
and treats the file as the source of truth (ADR-0004), so a captured article is
written to `~/.amethyst/library/{id}-{slug}.md` and indexed by the ordinary
`Indexer`. Nothing about search had to be taught the library exists: a saved
article is found by `search_documents` exactly as a vault note is, ranked by the
same hybrid index, and the user can open the file.

**A capture that goes wrong still logs the item.** A paywall, a 403, a video
with no transcript, an embedder that is not running -- each of those loses some
of what the item could have been, and none of them should lose the fact that you
read it. Every partial outcome writes `capture_note` saying which one happened,
because an item with no text and no explanation is indistinguishable from a bug.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import shutil
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from urllib.parse import quote_plus, urlparse

from backend.db.connection import get_connection
from backend.library.store import KINDS, LibraryStore, app_tag_for_url, media_path, opt_thumbnail_path, slide_path, text_path, thumbnail_path
from backend.mcp.ssrf import UnsafeURL, check_url_async
from backend.media.reel import is_reel_url
from backend.retrieval import store as index_store
from backend.retrieval.embeddings import forget_unreachable
from backend.retrieval.indexer import Indexer
from backend.retrieval.search import SearchService
from backend.web.reader import (
    FetchError,
    fetch_readable,
    is_pinterest,
    is_reddit,
    is_threads,
    is_x_post,
    is_youtube,
    pinterest_oembed,
    reddit_post,
    threads_oembed,
    x_oembed,
    youtube_oembed,
)

log = logging.getLogger(__name__)
_ACTIVE_ENRICHMENTS: set[int] = set()

#: Background enrichment tasks, held so the event loop's weak reference to an
#: unreferenced task cannot be the reason enrichment silently vanishes.
_BACKGROUND_TASKS: set[asyncio.Task] = set()
_SWEEP_ATTEMPTS: dict[int, float] = {}

#: Below this, the "text" is a cookie banner or a paywall stub rather than an
#: article, and indexing it would pollute the index with a page nobody read.
MIN_INDEXABLE_CHARS = 200

_GENERIC_EXACT_TITLES = frozenset({
    "instagram",
    "reel",
    "an instagram post",
    "instagram reel",
    "saved link",
    "x post",
    "twitter post",
    "reddit post",
    "threads post",
    "tiktok video",
    "youtube video",
    "pinterest pin",
    "x",
    "twitter",
    "reddit",
    "tiktok",
    "youtube",
    "threads",
    "pinterest",
    "post",
    "untitled",
})

_GENERIC_TITLE_PREFIXES = (
    "post by ",
    "video by ",
    "thread by ",
    "instagram reel ",
    "instagram reel (",
    "post on ",
    "reddit post in r/",
    "http://",
    "https://",
)

_COMMON_DOMAIN_TLDS = frozenset({
    "com", "org", "net", "io", "dev", "co", "me", "app", "ai",
    "ly", "it", "tv", "fm", "gg", "xyz", "edu", "gov",
    "uk", "de", "fr", "jp", "ca", "au", "in",
})

_SOCIAL_DOMAINS = (
    "instagram.com",
    "instagr.am",
    "x.com",
    "twitter.com",
    "t.co",
    "reddit.com",
    "redd.it",
    "tiktok.com",
    "youtube.com",
    "youtu.be",
    "threads.net",
    "threads.com",
    "pinterest.com",
    "pin.it",
)


def is_generic_social_or_url_title(title: str, url: str = "") -> bool:
    """Return True when title is a placeholder, social handle/prefix, bare URL/domain, or truncated slice."""
    t = (title or "").strip()
    if not t:
        return True
    lower = t.lower()
    clean_url = (url or "").strip()
    if clean_url and (t == clean_url or lower == clean_url.lower()):
        return True
    if lower in _GENERIC_EXACT_TITLES:
        return True
    if lower.startswith(_GENERIC_TITLE_PREFIXES):
        return True
    if re.match(r"^@[a-z0-9_.-]+(?:\s*:|\s+on\s+x\b|\s*$)", lower):
        return True
    if "t.co/" in lower or "instagram.com" in lower:
        return True
    if any(f"{dom}/" in lower for dom in _SOCIAL_DOMAINS):
        return True
    if " " not in lower:
        domain_m = re.match(r"^(?:www\.|m\.|old\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:/\S*)?$", lower)
        if domain_m:
            host = domain_m.group(1)
            tld = host.rsplit(".", 1)[-1]
            if "/" in lower or host in _SOCIAL_DOMAINS or tld in _COMMON_DOMAIN_TLDS:
                return True
    if t.endswith("…") or t.endswith("..."):
        return True
    return False

_KIND_BY_HOST = {
    "youtube.com": "video",
    "www.youtube.com": "video",
    "m.youtube.com": "video",
    "youtu.be": "video",
    "music.youtube.com": "music",
    "podcasts.apple.com": "podcast",
    # X links are posts, not articles: they have an author and a body of a
    # handful of sentences, and filing them as articles put every one of them
    # in the wrong bucket of the library.
    "x.com": "post",
    "twitter.com": "post",
    "mobile.twitter.com": "post",
    "pinterest.com": "post",
    "www.pinterest.com": "post",
    "pin.it": "post",
    "reddit.com": "post",
    "www.reddit.com": "post",
    "old.reddit.com": "post",
    "redd.it": "post",
    "v.redd.it": "video",
    "arxiv.org": "paper",
    "www.arxiv.org": "paper",
    # Music platforms
    "music.apple.com": "music",
    "soundcloud.com": "music",
    "www.soundcloud.com": "music",
    # Social video & post platforms
    "instagram.com": "video",
    "www.instagram.com": "video",
    "instagr.am": "video",
    "threads.net": "post",
    "www.threads.net": "post",
    "threads.com": "post",
    "tiktok.com": "video",
    "www.tiktok.com": "video",
    # Books
    "openlibrary.org": "book",
    "www.openlibrary.org": "book",
    "books.google.com": "book",
    "goodreads.com": "book",
    "www.goodreads.com": "book",
    # Games
    "steampowered.com": "game",
    "store.steampowered.com": "game",
    "rawg.io": "game",
    "www.rawg.io": "game",
    # Movies & Shows
    "themoviedb.org": "movie",
    "www.themoviedb.org": "movie",
    "imdb.com": "movie",
    "www.imdb.com": "movie",
    # Apps & Tools
    "github.com": "app",
    "www.github.com": "app",
}

#: Spotify mixes music (/track, /album, /artist) with podcasts (/show,
#: /episode) on the same host, so a flat host map picks the wrong bucket
#: half the time.  A path prefix check after the map miss decides.
_SPOTIFY_PODCAST_PREFIXES = ("/show", "/episode")


def _external_link_resources(
    external_links: list[dict] | None,
    *,
    existing: list[dict] | None = None,
) -> list[dict]:
    """Convert social external_links dicts into deduplicated resource entries."""
    seen: set[str] = {
        str(r.get("url") or "").strip().rstrip("/").lower()
        for r in (existing or [])
        if isinstance(r, dict) and r.get("url")
    }
    resources: list[dict] = []
    for link in external_links or []:
        if not isinstance(link, dict):
            continue
        link_url = str(link.get("url") or "").strip()
        if not link_url:
            continue
        key = link_url.rstrip("/").lower()
        if key in seen:
            continue
        seen.add(key)
        display = str(link.get("display_url") or "").strip()
        name = str(link.get("title") or "").strip() or display or link_url
        resources.append({
            "type": "link",
            "name": name[:120],
            "detail": display[:200] if display else "Link from post",
            "url": link_url,
        })
    return resources


class LibraryError(ValueError):
    """Something the caller can fix, phrased for whoever asked."""


@dataclass
class Captured:
    item: dict
    already_logged: bool = False


def kind_for(url: str | None) -> str:
    if not url:
        return "note"
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()

    # Spotify: path-aware — /track, /album, /artist → music; /show, /episode → podcast
    if host in ("open.spotify.com", "spotify.com"):
        path = (parsed.path or "").lower()
        if any(path.startswith(p) for p in _SPOTIFY_PODCAST_PREFIXES):
            return "podcast"
        return "music"

    # Bandcamp subdomains: *.bandcamp.com
    if host.endswith(".bandcamp.com") or host == "bandcamp.com":
        return "music"

    return _KIND_BY_HOST.get(host, "article")



def _json_list(raw) -> list:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return []
    return parsed if isinstance(parsed, list) else []


def _json_dict(raw) -> dict | None:
    if not raw:
        return None
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def as_dict(
    row,
    *,
    include_content: bool = True,
    store=None,
    collections_map: dict | None = None,
) -> dict:
    """One item, as the interface and the model both see it."""
    from backend.library.enrich import infer_category
    from backend.library.tag_utils import normalize_tags, parse_raw_tags

    data = dict(row)
    data["indexed"] = data.get("document_id") is not None
    # Stored as JSON so the columns stay simple; handed out as lists so nothing
    # above this line has to know that.
    tags = normalize_tags(parse_raw_tags(data.get("tags")), apply_synonyms=False, max_tags=50)
    resources = _json_list(data.get("resources"))
    for r in resources:
        if isinstance(r, dict) and r.get("resolved_url") and str(r.get("url", "")).startswith("https://t.co/"):
            r["url"] = r["resolved_url"]
    data["entity"] = _json_dict(data.get("entity"))
    data["checklist"] = _json_list(data.get("checklist"))

    app_tag = app_tag_for_url(data.get("url"))
    if app_tag and app_tag not in tags:
        tags.append(app_tag)

    data["tags"] = tags
    data["resources"] = resources
    data["app"] = app_tag

    cat = data.get("category")
    _kind_low = str(data.get("kind") or "").strip().lower()
    if not cat or cat == "general":
        inferred = infer_category(
            resources,
            tags,
            kind=_kind_low,
            title=data.get("title") or "",
            text=f"{data.get('summary') or ''}\n{data.get('notes') or ''}",
        )
        # Video/reel/post hosts whose DB category was clamped to "general" should
        # keep "general" unless they are culinary recipes or an allowed non-catalog domain.
        if _kind_low in ("video", "reel", "post") and inferred in ("movie", "game", "book", "podcast", "product"):
            cat = "general"
        else:
            cat = inferred
    data["category"] = cat or "general"

    # Explicit lifecycle status: 'received' | 'processing' | 'enriching' | 'ready' | 'failed'
    status = data.get("status")
    item_id = data.get("id")
    if item_id is not None and int(item_id) in _ACTIVE_ENRICHMENTS:
        status = "enriching"
    if not status or status not in ("received", "processing", "enriching", "ready", "failed"):
        status = "ready"
    data["status"] = status
    data["is_enriching"] = (status == "enriching")
    data["save_state"] = status

    from backend.library.query import map_to_canonical_state
    data["state"] = map_to_canonical_state(data.get("progress"))

    # 1. Fallback & resolution for text content
    text_p = None
    if data.get("text_path"):
        text_p = Path(data["text_path"])
        if not text_p.is_file():
            if ".psok" in str(text_p):
                alt = Path(str(text_p).replace(".psok", ".amethyst"))
                if alt.is_file():
                    text_p = alt
            elif ".amethyst" in str(text_p):
                alt = Path(str(text_p).replace(".amethyst", ".psok"))
                if alt.is_file():
                    text_p = alt
        if not text_p.is_file() and item_id:
            from backend.config import paths
            cand1 = paths().library_dir / text_p.name
            if cand1.is_file():
                text_p = cand1
            else:
                for match in paths().library_dir.glob(f"{item_id:06d}-*.md"):
                    if match.is_file():
                        text_p = match
                        break

        # Fallback to local cache for cloud-backed or migrated items
        if not text_p or not text_p.is_file():
            from backend.config import paths
            cache_cand = paths().home / "cache" / "library" / f"{item_id:06d}-text.md"
            if cache_cand.is_file():
                text_p = cache_cand

    if text_p and text_p.is_file():
        data["text_path"] = str(text_p)
        if include_content:
            try:
                raw = text_p.read_text(encoding="utf-8", errors="replace")
                data["content"] = raw
                if not data.get("excerpt"):
                    from backend.library.enrich import body_of
                    body, _ = body_of(raw)
                    data["excerpt"] = body.strip()[:1000]
            except Exception:
                pass
        elif not data.get("excerpt") and not data.get("summary"):
            try:
                with text_p.open("r", encoding="utf-8", errors="replace") as f:
                    raw_head = f.read(2048)
                from backend.library.enrich import body_of
                body, _ = body_of(raw_head)
                data["excerpt"] = body.strip()[:1000]
            except Exception:
                pass

    # 2. Fallback & resolution for thumbnail path
    thumb_p = Path(data["thumbnail_path"]) if data.get("thumbnail_path") else None
    if thumb_p and not thumb_p.is_file():
        if ".psok" in str(thumb_p):
            alt = Path(str(thumb_p).replace(".psok", ".amethyst"))
            if alt.is_file():
                thumb_p = alt
        elif ".amethyst" in str(thumb_p):
            alt = Path(str(thumb_p).replace(".amethyst", ".psok"))
            if alt.is_file():
                thumb_p = alt

    if (not thumb_p or not thumb_p.is_file()) and item_id:
        cand = thumbnail_path(item_id)
        if cand.is_file():
            thumb_p = cand
        else:
            for ext in (".jpg", ".jpeg", ".png", ".webp"):
                alt_cand = cand.parent / f"{item_id:06d}-thumb{ext}"
                if alt_cand.is_file():
                    thumb_p = alt_cand
                    break
        if (not thumb_p or not thumb_p.is_file()):
            from backend.config import paths
            cache_thumb = paths().home / "cache" / "library" / f"{item_id:06d}-thumb.jpg"
            if cache_thumb.is_file():
                thumb_p = cache_thumb
    if thumb_p and thumb_p.is_file():
        data["thumbnail_path"] = str(thumb_p)
        data["has_thumbnail"] = True
        data["thumbnail_url"] = f"/api/library/{item_id}/thumbnail"
    elif data.get("has_thumbnail") and item_id:
        data["thumbnail_url"] = f"/api/library/{item_id}/thumbnail"

    # Strip base64 payloads: return thumbnail_url only
    if isinstance(data.get("thumbnail_url"), str) and data["thumbnail_url"].startswith("data:"):
        data["thumbnail_url"] = f"/api/library/{item_id}/thumbnail" if item_id else None
    if isinstance(data.get("thumbnail"), str) and data["thumbnail"].startswith("data:"):
        data.pop("thumbnail", None)

    # 3. Fallback & resolution for media path
    media_p = Path(data["media_path"]) if data.get("media_path") else None
    if media_p and not media_p.is_file():
        if ".psok" in str(media_p):
            alt = Path(str(media_p).replace(".psok", ".amethyst"))
            if alt.is_file():
                media_p = alt
        elif ".amethyst" in str(media_p):
            alt = Path(str(media_p).replace(".amethyst", ".psok"))
            if alt.is_file():
                media_p = alt

    if (not media_p or not media_p.is_file()) and item_id:
        for ext in (".mp4", ".webm", ".mov", ".mkv"):
            cand = media_path(item_id, ext)
            if cand.is_file() and cand.stat().st_size > 1000:
                media_p = cand
                break
        if not media_p or not media_p.is_file():
            from backend.config import paths
            for cache_med in (paths().home / "cache" / "library").glob(f"{item_id:06d}-media.*"):
                if cache_med.is_file():
                    media_p = cache_med
                    break
    if media_p and media_p.is_file():
        data["media_path"] = str(media_p)
        data["media_url"] = f"/api/library/{item_id}/media"
    elif item_id and (data.get("kind") in ("video", "reel") or data.get("is_reel")):
        data["media_url"] = f"/api/library/{item_id}/media"

    if not data.get("excerpt") and not data.get("summary") and data.get("enriched_at"):
        data["excerpt"] = data.get("notes") or data.get("title") or ""

    data["progress"] = data.get("progress") or "unstarted"
    data["is_pinned"] = bool(data.get("is_pinned"))
    data["favorite"] = bool(data.get("is_favorite") or data.get("is_pinned"))
    data["is_favorite"] = bool(data.get("is_favorite") or data.get("is_pinned"))
    data["deleted_at"] = data.get("deleted_at") or None
    data["latitude"] = data.get("latitude")
    data["longitude"] = data.get("longitude")
    data["extra_data"] = _json_dict(data.get("extra_data")) or {}
    data["summary_fields"] = _json_dict(data.get("summary_fields")) or {}

    from backend.library.enrichment.card_description import build_card_description
    desc_line, sum_fields = build_card_description(data)
    data["description"] = desc_line
    data["card_description"] = desc_line
    if not data["summary_fields"]:
        data["summary_fields"] = sum_fields

    extra = data["extra_data"]
    raw_overview = extra.get("overview_block")
    overview = raw_overview if isinstance(raw_overview, dict) else (_json_dict(raw_overview) or {})
    data["overview_block"] = overview
    raw_ingredients = overview.get("ingredients") if isinstance(overview.get("ingredients"), list) else []
    ingredient_names = [
        (ing.get("name") if isinstance(ing, dict) else str(ing)).strip()
        for ing in raw_ingredients
        if (ing.get("name") if isinstance(ing, dict) else str(ing or "").strip())
    ]
    takeaways = (
        overview.get("takeaways")
        or extra.get("key_points")
        or extra.get("takeaways")
        or ingredient_names
        or overview.get("tips")
        or overview.get("pros")
        or []
    )
    if not takeaways and data.get("summary"):
        lines = [l.strip() for l in str(data["summary"]).split("\n") if l.strip()]
        takeaways = [re.sub(r"^[-*•]\s*", "", l) for l in lines if re.match(r"^[-*•]\s*", l)]
    data["takeaways"] = takeaways
    data["key_points"] = extra.get("key_points") or takeaways
    data["sections"] = extra.get("sections") if isinstance(extra.get("sections"), list) else []
    data["entities"] = extra.get("entities") if isinstance(extra.get("entities"), list) else []
    data["what_it_is"] = extra.get("what_it_is") or None
    data["content_domain"] = extra.get("content_domain") or None
    data["items"] = extra.get("items") or []
    data["layout_type"] = extra.get("layout_type") or ("principles" if data["items"] else "takeaways")
    data["summary_model"] = data.get("enrichment_model")

    data["position"] = int(data.get("position") or 0)
    data["remind_at"] = data.get("remind_at") or None
    data["remind_action"] = data.get("remind_action") or "revisit"
    data["reminded_at"] = data.get("reminded_at") or None
    data["private_notes"] = data.get("private_notes") or None

    if item_id:
        try:
            if collections_map is not None:
                cols = collections_map.get(item_id, [])
            elif store is not None:
                cols = store.get_item_collections(item_id)
            else:
                from backend.library.store import LibraryStore
                cols = LibraryStore().get_item_collections(item_id)
            data["collections"] = [c["title"] for c in cols]
            data["collection_details"] = cols
        except Exception:
            data["collections"] = []
            data["collection_details"] = []
    else:
        data["collections"] = []
        data["collection_details"] = []

    return data


async def _rendered_if_empty(url: str, page):
    """Try a renderer when the page itself gave up nothing.

    A single-page app returns markup with no words in it, and the honest note
    `fetch_readable` writes -- "the page returned no readable text" -- is what a
    library item full of nothing looks like. Only reached after the ordinary
    fetch has already failed to produce text, so a page AMETHYST can read itself is
    never sent to a third party. Off if the user switched it off.
    """
    if page is not None and page.text.strip():
        return page

    from backend.config import load_social

    if not load_social().reader_fallback:
        return page

    from backend.web.jina import fetch_rendered

    rendered = await fetch_rendered(url)
    return rendered if rendered is not None else page


def _extract_youtube_info(url: str) -> dict | None:
    """Extract YouTube metadata (title, uploader, description, thumbnail) via yt-dlp.

    Runs with skip_download=True so no video media is fetched. Returns None on failure.
    """
    try:
        import yt_dlp

        opts = {
            "skip_download": True,
            "quiet": True,
            "no_warnings": True,
            "extract_flat": True,
        }
        with yt_dlp.YoutubeDL(opts) as ydl:
            return ydl.extract_info(url, download=False)
    except Exception as exc:
        log.debug("yt-dlp extraction failed for %s: %s", url, exc)
        return None


class LibraryService:
    #: Why the last `search` ran without its vector half, if it did.
    last_search_degraded: str | None = None

    def __init__(self, store: LibraryStore | None = None, indexer=None, fetcher=None):
        # Injected so a test never reaches the network or an embedding server,
        # and so the share endpoint and the tool share one implementation.
        self.store = store or LibraryStore()
        self._indexer = indexer
        self._fetch = fetcher or fetch_readable

    @property
    def indexer(self) -> Indexer:
        if self._indexer is None:
            self._indexer = Indexer()
        return self._indexer

    # -- capture ---------------------------------------------------------

    async def stage_skeleton(
        self,
        url: str,
        *,
        title: str | None = None,
        kind: str | None = None,
        category: str | None = None,
        notes: str | None = None,
        caption: str | None = None,
        source_ref: str | None = None,
        tags: list[str] | None = None,
        force: bool = False,
    ) -> Captured:
        """Immediately create a lightweight skeleton card (<1s) and enrich asynchronously."""
        from backend.library.enrich import normalize_url, infer_kind
        from backend.mcp.ssrf import check_url_async, UnsafeURL
        from backend.library.events import get_event_bus
        from backend.library.capture_jobs import classify_failure_reason

        raw_input = str(url or "").strip()
        clean_caption = caption.strip() if isinstance(caption, str) and caption.strip() else None
        url = normalize_url(raw_input)
        if not url:
            raise LibraryError("a url is needed")

        try:
            await check_url_async(url)
        except UnsafeURL as exc:
            raise LibraryError(str(exc)) from exc

        existing = None
        if source_ref:
            existing = self.store.by_source_ref(source_ref)
        if existing is None:
            existing = self.store.by_url(url)

        if existing is not None and not force:
            is_skeleton = (
                existing["status"] in ("received", "processing", "failed")
                or (existing["title"] == existing["url"] and not existing["text_path"] and not existing["thumbnail_path"])
            )
            if not is_skeleton and not existing["deleted_at"]:
                return Captured(as_dict(existing), already_logged=True)
            item_id = existing["id"]
            self.store.update(
                item_id,
                title=(title or existing["title"] or url)[:400],
                status="received",
                notes=notes or existing["notes"],
            )
        else:
            inferred_kind = kind or infer_kind(url, title or "", notes or clean_caption or "")
            if inferred_kind not in KINDS:
                inferred_kind = "article"
            item_id = self.store.create(
                kind=inferred_kind,
                title=(title or url)[:400],
                url=url,
                category=category,
                notes=notes,
                source_ref=source_ref,
            )
            self.store.update(item_id, status="received")

        if tags:
            try:
                self.store.bulk_tag([item_id], tags)
            except Exception:
                pass

        bus = get_event_bus()
        bus.publish(
            "item_created",
            item_id,
            status="received",
            data={"item_id": item_id, "title": title or url, "url": url, "status": "received"},
        )

        async def _background_process() -> None:
            bus.publish(
                "item_state_changed",
                item_id,
                status="processing",
                data={"item_id": item_id, "status": "processing"},
            )
            self.store.update(item_id, status="processing")
            try:
                await self.capture_url(
                    url,
                    kind=kind,
                    category=category,
                    notes=notes,
                    caption=clean_caption,
                    title=title,
                    source_ref=source_ref,
                    existing_id=item_id,
                    force=True,
                )
            except Exception as exc:
                reason = classify_failure_reason(exc)
                self.store.update(item_id, status="failed", capture_note=f"{reason}: {exc}")
                bus.publish(
                    "item_failed",
                    item_id,
                    status="failed",
                    data={"item_id": item_id, "status": "failed", "reason": reason, "error": str(exc)},
                )

        try:
            task = asyncio.get_running_loop().create_task(_background_process())
            _BACKGROUND_TASKS.add(task)
            task.add_done_callback(_BACKGROUND_TASKS.discard)
        except RuntimeError:
            pass

        return Captured(as_dict(self.store.get(item_id)), already_logged=False)

    async def capture_url(
        self,
        url: str,
        *,
        kind: str | None = None,
        category: str | None = None,
        consumed_on: str | None = None,
        notes: str | None = None,
        caption: str | None = None,
        title: str | None = None,
        source_ref: str | None = None,
        existing_id: int | None = None,
        force: bool = False,
    ) -> Captured:
        """Log a URL, fetching whatever text it will give up.

        `source_ref` names where the link came from -- a browser bookmark's guid,
        say -- and is checked before the URL is. The two answer different
        questions: the URL catches the same page arriving twice, the ref catches
        the same *bookmark* arriving twice after its page was moved or renamed.
        """
        from backend.library.enrich import normalize_url

        raw_input = str(url or "").strip()
        clean_caption = caption.strip() if isinstance(caption, str) and caption.strip() else None
        url = normalize_url(raw_input)
        if not url:
            raise LibraryError("a url is needed")
        if not notes and raw_input != url:
            surrounding = raw_input.replace(url, "").strip()
            surrounding = re.sub(r"^(check out|look what i found|found on|shared from)[^:\n]*:?\s*", "", surrounding, flags=re.I).strip()
            # Strip query strings, hash fragments, and raw links from being treated as notes
            if surrounding and not re.match(r"^[?&#/]", surrounding) and not surrounding.startswith("http"):
                notes = surrounding[:2000]
        if not kind:
            from backend.library.enrich import infer_kind
            kind = infer_kind(url, title or "", notes or clean_caption or "")
        if kind and kind not in KINDS:
            raise LibraryError(f"unknown kind '{kind}'. One of: {', '.join(KINDS)}")

        existing = None
        if source_ref:
            existing = self.store.by_source_ref(source_ref)
        if existing is None:
            existing = self.store.by_url(url)

        try:
            await check_url_async(url)
        except UnsafeURL as exc:
            raise LibraryError(str(exc)) from exc

        if existing_id is None and existing is not None:
            is_skeleton = (
                existing["status"] in ("received", "processing", "failed")
                or (existing["title"] == existing["url"] and not existing["text_path"] and not existing["thumbnail_path"])
            )
            if is_skeleton or force:
                existing_id = existing["id"]
            else:
                return Captured(as_dict(existing), already_logged=True)

        # An Instagram permalink is not a page anybody can read: Instagram
        # serves a login wall, so `fetch_readable` would log a title-less item
        # with a note where the content should be. `backend/library/reels.py`
        # opens it properly -- caption, author, video, transcript -- and every
        # door into the library gets that by hooking it here rather than at each
        # caller.
        capture_note = ""
        if is_reel_url(url):
            from backend.library.reels import ReelCapture, ReelError

            try:
                capture_kwargs: dict[str, object] = {
                    "notes": notes,
                    "requested_kind": kind,
                    "existing_id": existing_id,
                }
                if clean_caption:
                    capture_kwargs["caption"] = clean_caption
                return await ReelCapture(self).capture(url, **capture_kwargs)
            except (ReelError, Exception) as exc:
                capture_note = str(exc)
                log.info("reel capture could not open %s: %s", url, exc)
                # Parse shortcode from reel URL for an honest, informative title
                m_code = re.search(r"/(?:reel|reels|p)/([A-Za-z0-9_-]+)", url)
                shortcode = m_code.group(1) if m_code else ""
                fallback_title = title or (f"Instagram Reel {shortcode}" if shortcode else "Instagram Reel")
                fallback_text = clean_caption or ""
                fallback_source = "caption" if clean_caption else "none"
                return await self.capture_media(
                    title=fallback_title,
                    kind=kind or "video",
                    category=category,
                    url=url,
                    site="instagram.com",
                    consumed_on=consumed_on,
                    notes=notes,
                    source_ref=url,
                    text=fallback_text,
                    text_source=fallback_source,
                    capture_note=capture_note,
                    existing_id=existing_id,
                )

        # An X link is a three-rung ladder, because the top rung needs setup a
        # fresh machine will not have and the bottom rung is nothing. X serves
        # a JavaScript shell to AMETHYST's user agent and the third-party renderer
        # fallback is usually blocked, so without this the row landed as a
        # bare URL: no text, no document, invisible to search.
        #
        # Rung 1 -- the reader in `backend/web/social.py`, which acts as the
        # signed-in user and reads the whole thread. It was wired to the
        # agent's social tool but never consulted here, which is the gap this
        # fills. It needs `amethyst social allow x`, a `twitter` binary and two
        # cookies in the keychain; every one of those is a deliberate opt-in,
        # so its absence reads as a note, never an exception.
        #
        # Rung 2 -- the public oEmbed endpoint, used the way YouTube's is
        # below. One post, no thread, no credentials: the honest zero-config
        # answer.
        #
        # Rung 3 -- fall through to the ordinary fetch, which will fail
        # against X's shell, and say so in the capture note.
        if is_x_post(url):
            x_note: str | None = None
            from backend.config import load_social
            from backend.web.social import SocialError, reader_for
            from backend.web.social import read as social_read

            social = load_social()
            reader = reader_for(url)
            reader_text = None
            if social.allows("x") and reader is not None:
                from backend.config import paths as config_paths

                try:
                    # A workspace the reader may write in. The library itself
                    # is the workspace here: the reader is only ever going to
                    # write scratch files, and a capture has no tool context
                    # to name a better one.
                    workspace = str(config_paths().home)
                    reader_text, _reader = await social_read(
                        url, workspace=workspace, allowed=social.allow
                    )
                except SocialError as exc:
                    x_note = str(exc)
                except Exception as exc:  # a reader crash is not a lost capture
                    x_note = f"the {reader.source} reader failed: {exc}"
                    log.info("social reader failed for %s: %s", url, exc)
            if reader_text:
                meta = await x_oembed(url)
                x_r1_text = clean_caption if (clean_caption and len(reader_text.strip()) < 15) else reader_text
                x_r1_source = "caption" if (clean_caption and len(reader_text.strip()) < 15) else "page"
                captured = await self.capture_media(
                    title=(meta or {}).get("title") or url,
                    kind=kind or kind_for(url),
                    category=category,
                    url=url,
                    author=(meta or {}).get("author"),
                    site="x.com",
                    consumed_on=consumed_on,
                    notes=notes,
                    source_ref=source_ref,
                    text=x_r1_text,
                    text_source=x_r1_source,
                    capture_note="",
                    existing_id=existing_id,
                )
                raw_ext_links = (meta or {}).get("external_links")
                if not captured.already_logged and raw_ext_links:
                    item_id = captured.item["id"]
                    existing_res = _json_list(captured.item.get("resources"))
                    new_ext_res = _external_link_resources(raw_ext_links, existing=existing_res)
                    if new_ext_res:
                        merged = existing_res + new_ext_res
                        self.store.update(item_id, resources=json.dumps(merged))
                        with contextlib.suppress(Exception):
                            from backend.library.links import harvest_and_store_links
                            harvest_and_store_links(self.store, item_id, reader_text, merged)
                        return Captured(as_dict(self.store.get(item_id)))
                return captured
            meta = await x_oembed(url)
            if meta:
                title = title or meta["title"]
                author = meta.get("author") or None
                site = meta.get("site")
                raw_meta_text = meta.get("text") or ""
                use_caption_fallback = bool(clean_caption) and (
                    not raw_meta_text.strip()
                    or len(raw_meta_text.strip()) < 15
                    or "could not be retrieved from x's public endpoints" in raw_meta_text.lower()
                )
                text = clean_caption if use_caption_fallback else raw_meta_text
                x_text_source = "caption" if use_caption_fallback else "thread text"
                published_on = None
                # oEmbed answered, so the capture is complete; the reader's
                # failure (a stale cookie, say) is a detail, and it is logged.
                if x_note:
                    log.info("x reader rung failed for %s: %s", url, x_note)
                capture_note = "x.com post: the post text via oEmbed, no thread context"
                if existing_id is not None:
                    item_id = existing_id
                    self.store.update(
                        item_id,
                        kind=kind or kind_for(url),
                        title=(title or url)[:400],
                        category=category,
                        url=url,
                        author=author,
                        site=site,
                        published_on=published_on,
                        consumed_on=consumed_on or date.today().isoformat(),
                        notes=notes,
                        source_ref=source_ref,
                    )
                else:
                    item_id = self.store.create(
                        kind=kind or kind_for(url),
                        title=(title or url)[:400],
                        category=category,
                        url=url,
                        author=author,
                        site=site,
                        published_on=published_on,
                        consumed_on=consumed_on or date.today().isoformat(),
                        notes=notes,
                        source_ref=source_ref,
                    )
                note = await self._store_text(item_id, title or url, text, capture_note)
                app_tag = app_tag_for_url(url)
                can_enrich = False
                try:
                    from backend.config import load_library
                    can_enrich = bool(load_library().auto_enrich)
                except Exception:
                    can_enrich = False
                initial_status = "enriching" if (can_enrich and len(text.strip()) >= 15) else "ready"
                updates = {
                    "capture_note": note or None,
                    "text_source": x_text_source,
                    "status": initial_status,
                }
                if app_tag:
                    updates["tags"] = json.dumps([app_tag])
                all_resources = []
                if meta.get("slide_urls"):
                    all_resources.extend([
                        {"type": "slide", "name": f"Photo {i + 1}", "url": u, "index": i}
                        for i, u in enumerate(meta["slide_urls"])
                    ])
                if meta.get("video_url"):
                    video_item = {"type": "video", "name": "Video", "url": meta["video_url"]}
                    all_resources.insert(0, video_item)
                    updates["kind"] = "video"
                all_resources.extend(
                    _external_link_resources(meta.get("external_links"), existing=all_resources)
                )
                if all_resources:
                    updates["resources"] = json.dumps(all_resources)
                if meta.get("video_url"):
                    async def _cache_video(i_id: int, v_u: str):
                        try:
                            import httpx
                            from backend.library.store import media_path
                            target = media_path(i_id, ".mp4")
                            if not target.is_file():
                                async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as c:
                                    r = await c.get(v_u)
                                    if r.status_code == 200 and len(r.content) > 1000:
                                        target.parent.mkdir(parents=True, exist_ok=True)
                                        target.write_bytes(r.content)
                                        self.store.update(i_id, media_path=str(target))
                        except Exception:
                            pass
                    try:
                        asyncio.create_task(_cache_video(item_id, meta["video_url"]))
                    except Exception:
                        pass
                self.store.update(item_id, **updates)
                if all_resources:
                    with contextlib.suppress(Exception):
                        from backend.library.links import harvest_and_store_links
                        harvest_and_store_links(self.store, item_id, text, all_resources)
                from backend.library.events import get_event_bus
                bus = get_event_bus()
                if initial_status == "enriching":
                    bus.publish("item_state_changed", item_id, status="enriching", data={"item_id": item_id, "status": "enriching"})
                elif initial_status == "ready":
                    bus.publish("item_ready", item_id, status="ready", data={"item_id": item_id, "status": "ready"})
                thumb_url = meta.get("thumbnail_url")
                if thumb_url:
                    await self._save_thumb(item_id, thumb_url)
                if initial_status == "enriching":
                    self._enrich_later(item_id)
                with contextlib.suppress(Exception):
                    from backend.library.storage.sync import trigger_auto_sync
                    trigger_auto_sync(item_id)
                return Captured(as_dict(self.store.get(item_id)))
            # Rung 3: the note names whichever rung was the last one tried.
            if x_note:
                capture_note = x_note

        page = None
        author: str | None = None
        site: str | None = None
        text = ""
        published_on = None
        text_source = "none"
        duration_seconds = None
        thumb_url: str | None = None
        threads_slides: list[str] | None = None
        external_links: list[dict] | None = None
        if is_youtube(url):
            info = None
            try:
                info = await asyncio.wait_for(
                    asyncio.to_thread(_extract_youtube_info, url), timeout=10.0
                )
            except (asyncio.TimeoutError, Exception) as exc:
                log.debug("youtube extraction timeout or error for %s: %s", url, exc)

            if info:
                title = title or info.get("title")
                author = info.get("uploader") or info.get("channel") or None
                site = "youtube.com"
                thumb_url = info.get("thumbnail") or None
                duration_seconds = int(info.get("duration")) if info.get("duration") else None
                text = (info.get("description") or "").strip()
                if text:
                    text_source = "video description"
                capture_note = ""
            else:
                meta = await youtube_oembed(url)
                if meta:
                    title = title or meta["title"]
                    author = meta.get("author") or None
                    site = meta.get("site")
                    thumb_url = meta.get("thumbnail_url") or None
                else:
                    author = None
                    site = None
                    thumb_url = None
                    capture_note = "YouTube did not answer for this video's title"
                capture_note = capture_note or "video: title and channel only, no transcript available"
                text = ""
            published_on = None
        elif is_pinterest(url):
            site = "Pinterest"
            meta = await pinterest_oembed(url)
            if meta:
                title = title or meta.get("title")
                author = meta.get("author") or None
                thumb_url = meta.get("thumbnail_url")
            try:
                page = await self._fetch(url)
                if page:
                    title = title or page.title
                    author = author or page.author
                    site = site or page.site
                    published_on = page.published_on
                    text = page.text if page else ""
                    if not thumb_url and page.image:
                        thumb_url = page.image
            except Exception as exc:
                log.debug("pinterest page fetch failed for %s: %s", url, exc)
                text = ""
                published_on = None
            if not text and title:
                text = title
                text_source = "title"
            capture_note = ""
        elif is_threads(url):
            site = "Threads"
            meta = await threads_oembed(url)
            if meta:
                title = title or meta.get("title")
                author = meta.get("author") or None
                text = meta.get("text") or ""
                thumb_url = meta.get("thumbnail_url")
                if meta.get("slide_urls"):
                    threads_slides = meta["slide_urls"]
                if text:
                    text_source = "thread text"
            if not text:
                try:
                    page = await self._fetch(url)
                    if page:
                        title = title or page.title
                        author = author or page.author
                        text = page.text if page else ""
                        if not thumb_url and page.image:
                            thumb_url = page.image
                        if text:
                            text_source = "thread text"
                except Exception as exc:
                    log.debug("threads page fetch fallback failed for %s: %s", url, exc)
            if not text and title:
                text = title
                text_source = "title"
            capture_note = ""
            published_on = None
        elif is_reddit(url):
            site = "reddit.com"
            meta = await reddit_post(url)
            if meta:
                title = title or meta.get("title")
                author = author or meta.get("author")
                text = meta.get("text") or ""
                thumb_url = meta.get("thumbnail_url")
                if meta.get("slide_urls"):
                    threads_slides = meta["slide_urls"]
                if meta.get("external_links"):
                    external_links = meta["external_links"]
                if meta.get("video_url"):
                    kind = "video"
                    threads_slides = threads_slides or []
                is_thin_reddit = (
                    not text.strip()
                    or text.strip() == (title or "").strip()
                    or bool(re.fullmatch(r"Subreddit:\s*r/\S+", text.strip(), re.I))
                )
                if text and not (clean_caption and is_thin_reddit):
                    text_source = "post"
            capture_note = ""
            published_on = None
        else:
            try:
                page = await self._fetch(url)
            except UnsafeURL as exc:
                raise LibraryError(str(exc)) from exc
            except FetchError as exc:
                capture_note = str(exc)
            page = await _rendered_if_empty(url, page)
            from backend.web.reader import is_authwall_text, is_generic_brand_icon, linkedin_slug_title
            raw_page_text = page.text if page else ""
            raw_page_title = page.title if page else None
            authwall_reason = is_authwall_text(raw_page_text, url)
            if authwall_reason:
                log.info("Detected authwall (%s) for %s; discarding login-wall chrome", authwall_reason, url)
                raw_page_text = ""
                if raw_page_title and any(
                    bad in raw_page_title.lower()
                    for bad in ("agree & join", "sign in", "log in", "security verification", "just a moment", "skip to main content")
                ):
                    raw_page_title = None
                if "linkedin.com" in (urlparse(url).hostname or "").lower() and not title:
                    title = linkedin_slug_title(url) or title
            title = title or raw_page_title
            author = (None if authwall_reason else (page.author if page else None))
            site = page.site if page else None
            published_on = page.published_on if page else None
            text = raw_page_text
            if text:
                text_source = "page"
            if page and page.image:
                if not (authwall_reason and is_generic_brand_icon(page.image)) and not is_generic_brand_icon(page.image):
                    thumb_url = page.image
            if authwall_reason:
                capture_note = "Page requires login/auth — saved link metadata"
            elif page and page.note:
                capture_note = page.note

            # Wayback Machine fallback for dead, deleted, or paywalled articles
            if not text or authwall_reason or (page and getattr(page, "note", None) and any(w in str(page.note).lower() for w in ("empty", "paywall", "blocked", "forbidden", "not found"))):
                from backend.library.enrichment.wayback import WaybackClient
                try:
                    wb = WaybackClient()
                    snapshot = await wb.fetch_archived_content(url)
                    if snapshot and snapshot.get("html"):
                        from backend.web.reader import FetchedPage, extract_metadata, reduce_html, _title_from_url
                        meta = extract_metadata(snapshot["html"])
                        wb_text = reduce_html(snapshot["html"])
                        if wb_text and wb_text.strip() and not is_authwall_text(wb_text, url):
                            page = FetchedPage(
                                url=url,
                                final_url=snapshot.get("url") or url,
                                title=meta.get("title") or (page.title if page else None) or _title_from_url(url),
                                text=wb_text,
                                site=meta.get("site") or (page.site if page else None),
                                author=meta.get("author") or (page.author if page else None),
                                published_on=meta.get("published_on"),
                                image=meta.get("image") or (page.image if page else None),
                                note=f"retrieved from Wayback Machine ({snapshot.get('timestamp')})",
                            )
                            title = page.title
                            author = page.author
                            site = page.site
                            if page.image and not is_generic_brand_icon(page.image):
                                thumb_url = page.image
                            text = page.text
                            text_source = "wayback machine"
                            capture_note = page.note
                except Exception as wb_exc:
                    log.debug("wayback fallback for %s failed: %s", url, wb_exc)

        if clean_caption and (
            not text
            or not text.strip()
            or text_source in ("none", "title")
            or len(text.strip()) < 15
            or (
                page
                and getattr(page, "note", None)
                and any(
                    w in str(page.note).lower()
                    for w in ("empty", "paywall", "blocked", "forbidden", "not found", "error", "failed", "403", "401", "login", "sign in", "no readable text")
                )
            )
        ):
            text = clean_caption
            text_source = "caption"

        if existing_id is not None:
            item_id = existing_id
            self.store.update(
                item_id,
                kind=kind or kind_for(url),
                title=(title or url)[:400],
                category=category,
                url=url,
                author=author,
                site=site,
                published_on=published_on,
                consumed_on=consumed_on or date.today().isoformat(),
                notes=notes,
                source_ref=source_ref,
            )
        else:
            item_id = self.store.create(
                kind=kind or kind_for(url),
                title=(title or url)[:400],
                category=category,
                url=url,
                author=author,
                site=site,
                published_on=published_on,
                consumed_on=consumed_on or date.today().isoformat(),
                notes=notes,
                source_ref=source_ref,
            )

        note = await self._store_text(item_id, title or url, text, capture_note)
        can_enrich = False
        try:
            from backend.config import load_library
            can_enrich = bool(load_library().auto_enrich)
        except Exception:
            can_enrich = False
        initial_status = "enriching" if (can_enrich and (is_youtube(url) or (text and len(text.strip()) >= 15))) else "ready"
        updates = {"capture_note": note or None, "status": initial_status}
        if text_source != "none":
            updates["text_source"] = text_source
        if duration_seconds is not None:
            updates["duration_seconds"] = duration_seconds
        resource_items: list[dict] = []
        if threads_slides:
            resource_items.extend([
                {"type": "slide", "name": f"Photo {i + 1}", "url": u, "index": i}
                for i, u in enumerate(threads_slides)
            ])
        if external_links:
            resource_items.extend(
                _external_link_resources(external_links, existing=resource_items)
            )
        if resource_items:
            updates["resources"] = json.dumps(resource_items)
        if threads_slides:
            try:
                asyncio.create_task(self.fetch_slides_for_item(item_id))
            except Exception:
                pass

        # Automatically tag item according to originating app/platform
        app_tag = app_tag_for_url(url)
        if app_tag:
            updates["tags"] = json.dumps([app_tag])

        self.store.update(item_id, **updates)
        if resource_items:
            with contextlib.suppress(Exception):
                from backend.library.links import harvest_and_store_links
                harvest_and_store_links(self.store, item_id, text, resource_items)

        from backend.library.events import get_event_bus
        get_event_bus().publish("item_ready", item_id, status="ready", data={"item_id": item_id, "status": "ready"})

        # Save the thumbnail to disk so the card shows an image across all websites
        if thumb_url:
            await self._save_thumb(item_id, thumb_url)

        if initial_status == "enriching":
            self._enrich_later(item_id)
        with contextlib.suppress(Exception):
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(item_id)
        return Captured(as_dict(self.store.get(item_id)))

    def _enrich_later(self, item_id: int) -> None:
        """Summarise and tag a fresh capture, out of band.

        Every other door into the library enriches inline -- the reel path, the
        bookmark path -- because a person or a runner is already doing the
        slow work there. `capture_url` is different in the one way that
        matters: the relay poll calls it on a fifteen-second loop, and inline
        enrichment would hold that loop for a model call while more shares
        pile up. Backgrounded instead, so the row lands fast and the summary
        lands when it lands.

        Gated on `library.auto_enrich` so a machine with no provider key can
        turn it off rather than log a refusal per share. The task is held in a
        module-level set with a done-callback: asyncio keeps only weak
        references, so an unreferenced task can be garbage-collected mid-run,
        which is a nondeterministic way for enrichment to vanish without even
        the logged failure. `enrich` can always be re-run from the Library view.
        """
        try:
            from backend.config import load_library

            if not load_library().auto_enrich:
                self.store.update(item_id, status="ready")
                return
        except Exception:
            self.store.update(item_id, status="ready")
            return

        async def run() -> None:
            try:
                await self.enrich(item_id)
            except Exception as exc:  # the item is captured and searchable already
                log.info("auto-enrichment failed for library item %s: %s", item_id, exc)
                try:
                    from backend.library import enrich as enrichment
                    self.store.update(
                        item_id,
                        status="ready",
                        enrichment_note=f"Enrichment note: {exc}",
                        enriched_at=enrichment.stamp(),
                    )
                except Exception:
                    pass

        try:
            task = asyncio.get_running_loop().create_task(run())
        except RuntimeError:  # no loop: a sync caller gets no enrichment
            log.debug("no loop to enrich library item %s on", item_id)
            self.store.update(item_id, status="ready")
            return
        _BACKGROUND_TASKS.add(task)
        task.add_done_callback(_BACKGROUND_TASKS.discard)

    async def log_manual(
        self,
        *,
        title: str,
        kind: str = "note",
        category: str | None = None,
        text: str | None = None,
        url: str | None = None,
        author: str | None = None,
        notes: str | None = None,
        consumed_on: str | None = None,
        rating: int | None = None,
        source_ref: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
    ) -> Captured:
        """Log something with no URL to fetch -- a book, a talk, a conversation."""
        title = (title or "").strip()
        if not title:
            raise LibraryError("a title is needed")
        if kind not in KINDS:
            raise LibraryError(f"unknown kind '{kind}'. One of: {', '.join(KINDS)}")

        clean_url = (url or "").strip() or None
        parsed_site = (urlparse(clean_url).hostname or "").removeprefix("www.") if clean_url else None
        existing = self.store.by_source_ref(source_ref) if source_ref else None
        if not existing and not clean_url and kind == "note":
            existing_note = self.store.conn.execute(
                "SELECT * FROM library_items WHERE kind = 'note' AND (url IS NULL OR url = '') "
                "AND LOWER(TRIM(title)) = LOWER(TRIM(?)) AND deleted_at IS NULL LIMIT 1",
                (title[:400],),
            ).fetchone()
            if existing_note:
                return Captured(as_dict(existing_note, store=self.store), already_logged=True)
        item_id = existing["id"] if existing else self.store.create(
            source_ref=source_ref,
            kind=kind,
            title=title[:400],
            category=category,
            url=clean_url,
            author=author,
            site=parsed_site or None,
            consumed_on=consumed_on or date.today().isoformat(),
            notes=notes,
            rating=_rating(rating),
            tags=tags,
        )
        if existing and tags is not None:
            self.store.update(item_id, tags=tags)
        # Notes are the text when there is no body: what you wrote about a book
        # is the only searchable thing about it.
        body = (text or "").strip() or (notes or "").strip()
        note = await self._store_text(item_id, title, body, "", fetched=False)
        can_enrich = False
        try:
            from backend.config import load_library
            can_enrich = bool(load_library().auto_enrich)
        except Exception:
            can_enrich = False
        text_source = "manual" if body else "none"
        initial_status = "enriching" if (can_enrich and len(body) >= 15) else "ready"
        self.store.update(item_id, capture_note=note or None, text_source=text_source, status=initial_status)
        if initial_status == "enriching":
            self._enrich_later(item_id)
        with contextlib.suppress(Exception):
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(item_id)
        return Captured(as_dict(self.store.get(item_id)))

    async def capture_media_file(
        self,
        media_path_src: str,
        *,
        title: str | None = None,
        kind: str | None = None,
        category: str | None = None,
        notes: str | None = None,
        consumed_on: str | None = None,
        rating: int | None = None,
        author: str | None = None,
    ) -> Captured:
        """Log a local media file (video, audio, image, document) uploaded to the platform."""
        src = Path(media_path_src).resolve()
        if not src.is_file():
            raise LibraryError(f"file not found: {media_path_src}")

        ext = src.suffix.lower()
        if not kind or kind not in KINDS:
            if ext in (".mp4", ".mov", ".webm", ".mkv", ".avi"):
                kind = "video"
            elif ext in (".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"):
                kind = "podcast"
            elif ext in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"):
                kind = "image"
            elif ext in (".pdf", ".epub"):
                kind = "book"
            else:
                kind = "note"

        clean_title = (title or src.stem).replace("_", " ").strip() or "Uploaded File"

        item_id = self.store.create(
            kind=kind,
            title=clean_title[:400],
            category=category,
            url=None,
            author=author,
            site=None,
            consumed_on=consumed_on or date.today().isoformat(),
            notes=notes,
            rating=_rating(rating),
        )

        dest_media = media_path(item_id, ext or ".bin")
        dest_media.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(src, dest_media)
        except Exception as exc:
            log.warning("failed to copy media to library storage for %s: %s", item_id, exc)
            dest_media = src

        thumb_saved = None
        duration_seconds = None
        text = ""
        text_source = "none"

        if kind == "video":
            t_target = thumbnail_path(item_id)
            from backend.media.audio import _run, ffmpeg_missing
            if not ffmpeg_missing():
                try:
                    code, _ = await _run(["ffmpeg", "-y", "-ss", "00:00:01", "-i", str(dest_media), "-vframes", "1", "-q:v", "3", str(t_target)])
                    if code == 0 and t_target.is_file() and t_target.stat().st_size > 500:
                        thumb_saved = str(t_target)
                except Exception as exc:
                    log.debug("ffmpeg thumbnail generation failed for %s: %s", item_id, exc)

            try:
                from backend.media.audio import extract_audio
                from backend.runtime.transcribe import resolve_transcriber, transcribe
                audio_dest = media_path(item_id, ".audio")
                audio_file = await extract_audio(dest_media, audio_dest)
                if audio_file and resolve_transcriber() is not None:
                    res = await transcribe(audio_file)
                    if res.text and res.text.strip():
                        text = res.text.strip()
                        text_source = "transcript"
            except Exception as exc:
                log.debug("transcription for uploaded video %s failed: %s", item_id, exc)

        elif kind in ("podcast", "audio", "music"):
            try:
                from backend.runtime.transcribe import resolve_transcriber, transcribe
                if resolve_transcriber() is not None:
                    res = await transcribe(dest_media)
                    if res.text and res.text.strip():
                        text = res.text.strip()
                        text_source = "transcript"
            except Exception as exc:
                log.debug("audio transcription for %s failed: %s", item_id, exc)

        elif kind == "image":
            t_target = thumbnail_path(item_id)
            try:
                shutil.copy2(dest_media, t_target)
                thumb_saved = str(t_target)
                text_source = "image"
            except Exception:
                pass

        elif ext in (".txt", ".md"):
            try:
                text = dest_media.read_text(encoding="utf-8", errors="replace")[:50000]
                text_source = "document"
            except Exception:
                pass

        elif ext == ".pdf":
            try:
                from pypdf import PdfReader
                reader = PdfReader(str(dest_media))
                pages = [p.extract_text() for p in reader.pages[:20] if p.extract_text()]
                text = "\n\n".join(pages)
                if text:
                    text_source = "document"
            except Exception:
                pass

        body = (text or "").strip() or (notes or "").strip() or clean_title
        if text_source == "none" and body:
            text_source = "manual" if notes else "title"

        note = await self._store_text(item_id, clean_title, body, "", fetched=False)

        can_enrich = False
        try:
            from backend.config import load_library
            can_enrich = bool(load_library().auto_enrich)
        except Exception:
            can_enrich = False

        initial_status = "enriching" if (can_enrich and clean_kind != "note" and len(body.strip()) >= 15) else "ready"
        updates = {
            "capture_note": note or None,
            "text_source": text_source,
            "media_path": str(dest_media),
            "thumbnail_path": thumb_saved,
            "status": initial_status,
        }
        if duration_seconds:
            updates["duration_seconds"] = duration_seconds
        self.store.update(item_id, **updates)

        from backend.library.events import get_event_bus
        get_event_bus().publish("item_ready", item_id, status="ready", data={"item_id": item_id, "status": "ready"})

        if initial_status == "enriching":
            self._enrich_later(item_id)

        with contextlib.suppress(Exception):
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(item_id)

        return Captured(as_dict(self.store.get(item_id)))

    async def _save_thumb(self, item_id: int, thumb_url: str, base_url: str | None = None) -> None:
        """Download a thumbnail and attach it to the library item.

        Best-effort — a failure is logged but never raised, because the item
        is already saved and a missing image is better than a missing row.
        """
        if not thumb_url:
            return
        if base_url and not thumb_url.startswith(("http://", "https://")):
            from urllib.parse import urljoin
            thumb_url = urljoin(base_url, thumb_url)
        import httpx as _httpx
        from backend.web.reader import DEFAULT_HEADERS

        headers = dict(DEFAULT_HEADERS)
        if any(h in thumb_url for h in ("cdninstagram.com", "fbcdn.net", "instagram.com")) or (base_url and "instagram.com" in base_url):
            headers["Referer"] = "https://www.instagram.com/"
            headers["Origin"] = "https://www.instagram.com"

        target = thumbnail_path(item_id)
        try:
            async with _httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                resp = await client.get(thumb_url, headers=headers)
            if resp.status_code == 200 and resp.content and len(resp.content) >= 300:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(resp.content)
                with contextlib.suppress(Exception):
                    opt_thumbnail_path(item_id).unlink(missing_ok=True)
                self.store.update(item_id, thumbnail_path=str(target))
            else:
                log.debug("thumbnail fetch returned %s (bytes: %d) for item %s", resp.status_code, len(resp.content) if resp.content else 0, item_id)
        except Exception as exc:
            log.debug("could not save thumbnail for item %s: %s", item_id, exc)

    async def _save_youtube_thumb(self, item_id: int, thumb_url: str) -> None:
        await self._save_thumb(item_id, thumb_url)

    async def fetch_thumbnail_for_item(self, item_id: int) -> bool:
        """Fetch or backfill thumbnail for an item that currently lacks one."""
        raw = self.store.get(item_id)
        if not raw:
            return False
        row = dict(raw)

        # Rung 0: If video file exists on disk, extract frame directly using ffmpeg
        if row.get("media_path"):
            vpath = Path(row["media_path"])
            if vpath.is_file():
                target = thumbnail_path(item_id)
                target.parent.mkdir(parents=True, exist_ok=True)
                from backend.media.audio import _run, ffmpeg_missing
                if not ffmpeg_missing():
                    try:
                        code, _ = await _run(
                            ["ffmpeg", "-y", "-ss", "00:00:01", "-i", str(vpath), "-vframes", "1", "-q:v", "3", str(target)],
                            timeout=30.0,
                            workspace=str(target.parent),
                        )
                        if code == 0 and target.is_file() and target.stat().st_size > 500:
                            with contextlib.suppress(Exception):
                                opt_thumbnail_path(item_id).unlink(missing_ok=True)
                            self.store.update(item_id, thumbnail_path=str(target))
                            return True
                    except Exception as exc:
                        log.debug("frame extract failed for item %s: %s", item_id, exc)

        url = row.get("url")
        thumb_url = None
        if row.get("thumbnail_url") and isinstance(row["thumbnail_url"], str) and row["thumbnail_url"].startswith("http"):
            thumb_url = row["thumbnail_url"]

        if not thumb_url and url:
            if is_reel_url(url):
                from backend.media.reel import fetch_reel
                try:
                    reel = await fetch_reel(url, None)
                    thumb_url = reel.thumbnail_url or (reel.slide_urls[0] if reel.slide_urls else None)
                except Exception as exc:
                    log.debug("reel thumbnail fetch failed for %s: %s", url, exc)
            elif is_youtube(url):
                try:
                    info = await asyncio.to_thread(_extract_youtube_info, url)
                    if info and info.get("thumbnail"):
                        thumb_url = info.get("thumbnail")
                except Exception:
                    pass
                if not thumb_url:
                    meta = await youtube_oembed(url)
                    if meta and meta.get("thumbnail_url"):
                        thumb_url = meta.get("thumbnail_url")
            elif is_reddit(url):
                meta = await reddit_post(url)
                if meta and meta.get("thumbnail_url"):
                    thumb_url = meta.get("thumbnail_url")
            elif is_x_post(url):
                meta = await x_oembed(url)
                if meta and meta.get("thumbnail_url"):
                    thumb_url = meta.get("thumbnail_url")
            elif is_pinterest(url):
                meta = await pinterest_oembed(url)
                if meta and meta.get("thumbnail_url"):
                    thumb_url = meta.get("thumbnail_url")
                if not thumb_url:
                    try:
                        page = await self._fetch(url)
                        if page and page.image:
                            thumb_url = page.image
                    except Exception:
                        pass
            elif is_threads(url):
                meta = await threads_oembed(url)
                if meta and meta.get("thumbnail_url"):
                    thumb_url = meta.get("thumbnail_url")
                if not thumb_url:
                    try:
                        page = await self._fetch(url)
                        if page and page.image:
                            thumb_url = page.image
                    except Exception:
                        pass
            else:
                try:
                    page = await self._fetch(url)
                    if page and page.image:
                        thumb_url = page.image
                except Exception:
                    pass

            from backend.web.reader import is_generic_brand_icon
            if thumb_url and is_generic_brand_icon(thumb_url):
                thumb_url = None

        # Check resources or entity for image/poster/cover
        if not thumb_url and row.get("resources"):
            try:
                import json as _json
                res_list = _json.loads(row["resources"]) if isinstance(row["resources"], str) else (row["resources"] or [])
                for r in res_list:
                    if isinstance(r, dict) and r.get("type") in ("image", "slide", "poster", "cover"):
                        u = r.get("url") or r.get("remote_url") or r.get("thumbnail")
                        if u and isinstance(u, str) and u.startswith("http"):
                            thumb_url = u
                            break
            except Exception:
                pass

        if not thumb_url:
            for field in ("entity", "extra_data"):
                raw_f = row.get(field)
                if raw_f:
                    try:
                        import json as _json
                        data = _json.loads(raw_f) if isinstance(raw_f, str) else raw_f
                        if isinstance(data, dict):
                            for key in ("cover", "poster", "image", "backdrop", "thumbnail"):
                                val = data.get(key)
                                if val and isinstance(val, str) and val.startswith("http"):
                                    thumb_url = val
                                    break
                        if thumb_url:
                            break
                    except Exception:
                        pass

        # Kind-specific open metadata providers (zero-key: TheMealDB, Wikipedia, OpenLibrary, Steam)
        title = (row.get("title") or "").strip()
        kind = row.get("kind") or "article"

        if not thumb_url and (kind == "recipe" or "recipe" in (row.get("tags") or "") or "recipe" in title.lower()):
            try:
                from backend.library.providers.themealdb import TheMealDBProvider
                prov = TheMealDBProvider()
                clean_title = re.sub(r"[^\w\s]", "", title).strip()
                res = await prov.fetch(clean_title)
                if res and res.fields.get("cover") and res.fields["cover"].value:
                    thumb_url = res.fields["cover"].value
                if not thumb_url:
                    first_word = clean_title.split()[0] if clean_title else "pasta"
                    search_res = await prov.search(first_word, limit=1)
                    if search_res and search_res[0].image:
                        thumb_url = search_res[0].image
            except Exception as exc:
                log.debug("TheMealDB recipe thumbnail fetch failed: %s", exc)

        if not thumb_url and kind == "movie" and title:
            try:
                clean_title = re.sub(r"[^\w\s:.-]", "", title).strip()
                import urllib.parse, httpx
                wiki_url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(clean_title)}"
                async with httpx.AsyncClient(timeout=5.0) as client:
                    resp = await client.get(wiki_url, headers={"User-Agent": "Amethyst/1.0"})
                    if resp.status_code == 200:
                        data = resp.json()
                        thumb_url = data.get("thumbnail", {}).get("source")
            except Exception as exc:
                log.debug("Wikipedia movie poster fetch failed: %s", exc)

        if not thumb_url and kind == "book" and title:
            try:
                from backend.library.providers.openlibrary import OpenLibraryProvider
                prov = OpenLibraryProvider()
                res = await prov.search(title, limit=1)
                if res and res[0].image:
                    thumb_url = res[0].image
            except Exception as exc:
                log.debug("OpenLibrary book cover fetch failed: %s", exc)

        if not thumb_url and kind == "game" and title:
            try:
                from backend.library.providers.steam import SteamProvider
                prov = SteamProvider()
                res = await prov.search(title, limit=1)
                if res and res[0].image:
                    thumb_url = res[0].image
            except Exception as exc:
                log.debug("Steam game cover fetch failed: %s", exc)

        if thumb_url:
            await self._save_thumb(item_id, thumb_url)
            updated = self.store.get(item_id)
            return bool(updated and updated["thumbnail_path"])
        return False

    async def fetch_slides_for_item(self, item_id: int) -> list[str]:
        """Fetch and cache carousel slides for an item on-demand."""
        import json as _json
        import httpx
        from backend.library.store import slide_path, thumbnail_path
        from backend.media.reel import fetch_reel, is_reel_url

        raw = self.store.get(item_id)
        if not raw:
            return []
        row = dict(raw)
        url = row.get("url")
        slide_urls: list[str] = []
        if url and is_reel_url(url):
            try:
                reel = await fetch_reel(url, None)
                if reel and reel.slide_urls:
                    slide_urls = list(reel.slide_urls)
            except Exception as exc:
                log.debug("on-demand reel fetch failed for item %s: %s", item_id, exc)

        if not slide_urls and row.get("resources"):
            try:
                existing_res = _json.loads(row["resources"])
                for r in existing_res:
                    if isinstance(r, dict) and r.get("type") in ("slide", "image"):
                        u = r.get("remote_url") or r.get("url")
                        if u and u.startswith("http"):
                            slide_urls.append(u)
            except Exception:
                pass

        if not slide_urls and url and "x.com" in url.lower():
            try:
                from backend.web.reader import x_oembed
                xm = await x_oembed(url)
                if xm and xm.get("slide_urls"):
                    slide_urls = [u for u in xm["slide_urls"] if isinstance(u, str) and u.startswith("http")]
            except Exception as exc:
                log.debug("x_oembed slide fetch failed for %s: %s", item_id, exc)

        if not slide_urls:
            return []

        saved_paths: list[str] = []
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            for i, s_url in enumerate(slide_urls[:30]):
                target = slide_path(item_id, i)
                if not (target.is_file() and target.stat().st_size > 500):
                    try:
                        resp = await client.get(
                            s_url,
                            headers={
                                "User-Agent": (
                                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
                                )
                            },
                        )
                        if resp.status_code == 200 and resp.content:
                            target.parent.mkdir(parents=True, exist_ok=True)
                            target.write_bytes(resp.content)
                            saved_paths.append(str(target))
                            if i == 0:
                                t_target = thumbnail_path(item_id)
                                if not t_target.is_file() or t_target.stat().st_size < 500:
                                    t_target.parent.mkdir(parents=True, exist_ok=True)
                                    t_target.write_bytes(resp.content)
                                    with contextlib.suppress(Exception):
                                        opt_thumbnail_path(item_id).unlink(missing_ok=True)
                                    self.store.update(item_id, thumbnail_path=str(t_target))
                    except Exception as exc:
                        log.debug("could not fetch slide %d for item %s: %s", i, item_id, exc)
                else:
                    saved_paths.append(str(target))
                    if i == 0:
                        t_target = thumbnail_path(item_id)
                        if not t_target.is_file() or t_target.stat().st_size < 500:
                            t_target.parent.mkdir(parents=True, exist_ok=True)
                            t_target.write_bytes(target.read_bytes())
                            with contextlib.suppress(Exception):
                                opt_thumbnail_path(item_id).unlink(missing_ok=True)
                            self.store.update(item_id, thumbnail_path=str(t_target))

        # Update resources to reflect local slide endpoints while keeping remote_url
        slide_items = [
            {
                "type": "slide",
                "name": f"Slide {idx + 1}",
                "url": f"/api/library/{item_id}/slides/{idx}",
                "remote_url": slide_urls[idx] if idx < len(slide_urls) else None,
                "index": idx,
            }
            for idx in range(len(slide_urls))
        ]
        existing_res = []
        if row.get("resources"):
            try:
                existing_res = _json.loads(row["resources"])
            except Exception:
                existing_res = []
        non_slides = [r for r in existing_res if isinstance(r, dict) and r.get("type") not in ("slide", "image")]
        self.store.update(item_id, resources=_json.dumps(non_slides + slide_items))

        return saved_paths

    async def _store_text(
        self,
        item_id: int,
        title: str,
        text: str,
        note: str,
        *,
        fetched: bool = True,
        rendered: bool = False,
    ) -> str:
        """Write the text to disk and index it. Returns the note to record.

        `fetched` says whether there was a page to read. A book logged with two
        lines of your own notes is complete; a *page* that returned two lines is
        a paywall, and only the second is worth a note.

        `rendered` says `text` is already the whole document, heading and all --
        which is how `enrich` hands back a file carrying a summary, tags and a
        transcript under their own headings. Without it the title would be
        written twice.
        """
        text = (text or "").strip()
        if not text:
            return note or (
                "no text was captured, so this is findable by its title and notes only"
            )
        if fetched and len(text) < MIN_INDEXABLE_CHARS and not note:
            note = "the page gave up very little text"

        path = text_path(item_id, title)
        document_text = text if rendered else f"# {title}\n\n{text}\n"
        try:
            # Atomic: this file is indexed the line below, and a crash mid-write
            # would index a truncated capture that then reads as unchanged on
            # every later scan.
            from backend.config import write_atomic

            write_atomic(path, document_text)
        except OSError as exc:
            log.warning("could not write library text for %s: %s", item_id, exc)
            return f"the text could not be saved: {exc}"

        report = await self.indexer.index_file(
            path, source="library", title=title, require_embeddings=False
        )
        document = get_connection().execute(
            "SELECT id FROM documents WHERE path = ?", (str(path.resolve()),)
        ).fetchone()
        self.store.update(
            item_id,
            document_id=document["id"] if document else None,
            text_path=str(path),
            word_count=len(text.split()),
        )
        with contextlib.suppress(Exception):
            from backend.library.links import harvest_and_store_links
            import json as _json
            res_list = None
            row = self.store.get(item_id)
            if row and row["resources"]:
                try:
                    res_list = _json.loads(row["resources"])
                except Exception:
                    res_list = None
            harvest_and_store_links(self.store, item_id, text, res_list)

        if report == 0 and document is None:
            return note or "the text could not be indexed"
        return note

    async def capture_media(
        self,
        *,
        title: str,
        kind: str = "video",
        category: str | None = None,
        url: str | None = None,
        author: str | None = None,
        site: str | None = None,
        published_on: str | None = None,
        consumed_on: str | None = None,
        notes: str | None = None,
        source_ref: str | None = None,
        text: str = "",
        text_source: str = "none",
        capture_note: str = "",
        thumbnail_path: str | None = None,
        media_path: str | None = None,
        duration_seconds: int | None = None,
        existing_id: int | None = None,
    ) -> Captured:
        """Log something whose text AMETHYST fetched itself, not through a page fetch.

        A reel is neither `capture_url` nor `log_manual`: there was something to
        fetch, but it did not come from `fetch_readable` and there may be no text
        at all. This is that third case, and it goes through the same
        `_store_text` so the "the text is a real file" invariant keeps one owner.
        """
        title = (title or "").strip()
        if not title:
            raise LibraryError("a title is needed")
        if kind not in KINDS:
            raise LibraryError(f"unknown kind '{kind}'. One of: {', '.join(KINDS)}")

        if existing_id is None:
            existing = None
            if source_ref:
                existing = self.store.by_source_ref(source_ref)
            if existing is None and url:
                existing = self.store.by_url(url)
            if existing is not None:
                is_skeleton = (
                    existing["status"] in ("received", "processing", "failed")
                    or (existing["title"] == existing["url"] and not existing["text_path"] and not existing["thumbnail_path"])
                )
                if is_skeleton:
                    existing_id = existing["id"]
                else:
                    return Captured(as_dict(existing), already_logged=True)

        if existing_id is not None:
            item_id = existing_id
            self.store.update(
                item_id,
                kind=kind,
                title=title[:400],
                category=category,
                url=url,
                author=author,
                site=site,
                published_on=published_on,
                consumed_on=consumed_on or date.today().isoformat(),
                notes=notes,
                source_ref=source_ref,
                status="ready",
            )
        else:
            item_id = self.store.create(
                kind=kind,
                title=title[:400],
                category=category,
                url=url,
                author=author,
                site=site,
                published_on=published_on,
                consumed_on=consumed_on or date.today().isoformat(),
                notes=notes,
                source_ref=source_ref,
            )
        note = await self._store_text(item_id, title, text, capture_note, fetched=False)
        app_tag = app_tag_for_url(url)
        updates = {
            "capture_note": note or None,
            "text_source": text_source,
            "thumbnail_path": thumbnail_path,
            "media_path": media_path,
            "duration_seconds": duration_seconds,
            "status": "ready",
        }
        if url and (site == "instagram.com" or "instagram.com" in url or "instagr.am" in url):
            m_code = re.search(r"/(?:reel|reels|p)/([A-Za-z0-9_-]+)", url)
            shortcode = m_code.group(1) if m_code else ""
            embed_url = f"https://www.instagram.com/reel/{shortcode}/embed/" if shortcode else url
            updates["resources"] = json.dumps([{
                "type": "video",
                "name": "Instagram Video",
                "url": url,
                "embed_url": embed_url,
                "platform": "instagram",
            }])
        if app_tag:
            updates["tags"] = json.dumps([app_tag])
        self.store.update(item_id, **updates)

        from backend.library.events import get_event_bus
        get_event_bus().publish("item_ready", item_id, status="ready", data={"item_id": item_id, "status": "ready"})
        with contextlib.suppress(Exception):
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(item_id)
        return Captured(as_dict(self.store.get(item_id)))

    async def replace_text(
        self,
        item_id: int,
        text: str,
        *,
        note: str = "",
        text_source: str | None = None,
        rendered: bool = False,
    ) -> dict:
        """Rewrite an item's text and its index entries.

        The transcript arrives minutes after the row does, and the summary later
        still. Appending to the file without dropping the old chunks first leaves
        the caption indexed twice, so one reel comes back as two hits.
        """
        row = self.store.get(item_id)
        if row is None:
            raise LibraryError(f"no library item {item_id}")

        if row["document_id"]:
            self._drop_chunks(row["document_id"])
            # Load-bearing, and not obvious. The indexer skips a file whose
            # content hash is unchanged, so dropping the chunks and then writing
            # the same bytes back leaves the item with *no* index at all -- worse
            # than the double-indexing this method exists to prevent. Marking it
            # stale is what makes the re-index actually happen.
            self.indexer.mark_stale(text_path(item_id, row["title"]))
        stored = await self._store_text(
            item_id, row["title"], text, note, fetched=False, rendered=rendered
        )
        fields: dict = {"capture_note": stored or None}
        if text_source:
            fields["text_source"] = text_source
        self.store.update(item_id, **fields)
        return as_dict(self.store.get(item_id))

    async def _hydrate_roundup_checklist(
        self,
        items: list[dict],
        existing_items: list[dict] | None = None,
    ) -> list[dict]:
        """Hydrate entity_checklist entries concurrently while preserving check/save state."""
        from backend.library.providers.registry import ProviderRegistry

        prev_by_key: dict[tuple[str, str], dict] = {}
        for old in existing_items or []:
            if not isinstance(old, dict):
                continue
            o_title = str(old.get("title") or "").strip().lower()
            o_kind = str(old.get("kind") or "").strip().lower()
            if o_title:
                prev_by_key[(o_kind, o_title)] = old

        reg = ProviderRegistry.get_instance()
        import inspect as _inspect
        _lookup_params = _inspect.signature(reg.lookup).parameters
        _supports_include_extras = "include_extras" in _lookup_params or any(
            p.kind == _inspect.Parameter.VAR_KEYWORD for p in _lookup_params.values()
        )

        async def _call_lookup(l_kind: str, ident: str):
            if _supports_include_extras:
                return await asyncio.wait_for(reg.lookup(l_kind, ident, include_extras=False), timeout=12.0)
            return await asyncio.wait_for(reg.lookup(l_kind, ident), timeout=12.0)

        sem = asyncio.Semaphore(5)

        def _norm_cmp(s: str) -> str:
            s = re.sub(r"\s*\([^)]*\)", "", s or "").strip().lower()
            s = re.sub(r"^the\s+", "", s)
            return re.sub(r"[^a-z0-9]", "", s)

        async def _hydrate_one(entry: dict, idx: int) -> dict:
            item_copy = dict(entry)
            title = str(item_copy.get("title") or "").strip()
            kind = str(item_copy.get("kind") or "movie").strip().lower()
            prev = prev_by_key.get((kind, title.lower())) or {}
            if prev.get("checked"):
                item_copy["checked"] = True
            if prev.get("saved_item_id") and not item_copy.get("saved_item_id"):
                item_copy["saved_item_id"] = prev["saved_item_id"]
            if prev.get("id") and not item_copy.get("id"):
                item_copy["id"] = prev["id"]
            if prev.get("poster") and not item_copy.get("poster"):
                item_copy["poster"] = prev["poster"]
            if prev.get("entity_data") and not item_copy.get("entity_data"):
                item_copy["entity_data"] = prev["entity_data"]
            if not item_copy.get("rank"):
                item_copy["rank"] = idx + 1

            existing_ed = item_copy.get("entity_data") if isinstance(item_copy.get("entity_data"), dict) else {}
            already_rich = bool(item_copy.get("poster") and existing_ed.get("synopsis"))
            if already_rich or idx >= 150 or not title or kind not in ("movie", "book", "game", "product", "place"):
                return item_copy

            async with sem:
                try:
                    p_res = None
                    url_hint = str(item_copy.get("url") or "").strip()
                    if url_hint.startswith(("http://", "https://")):
                        p_res = await _call_lookup(kind, url_hint)
                    if not p_res or not p_res.get("fields"):
                        search_queries = [title]
                        split_primary = re.split(r"\s*(?:&|/|\band\b)\s*", title, maxsplit=1)[0].strip()
                        if split_primary and split_primary.lower() != title.lower() and len(split_primary) >= 3:
                            search_queries.append(split_primary)
                        chosen = None
                        for sq in search_queries:
                            hits = await asyncio.wait_for(reg.search(kind, sq, limit=5), timeout=8.0)
                            if hits:
                                sq_norm = _norm_cmp(sq)
                                for h in hits:
                                    h_id = h["id"] if isinstance(h, dict) else getattr(h, "id", "")
                                    h_title = (h.get("title") if isinstance(h, dict) else getattr(h, "title", "")) or ""
                                    if any(b in str(h_id).lower() for b in ("(film series)", "franchise", "soundtrack", "list of ")):
                                        continue
                                    if sq_norm and (_norm_cmp(str(h_title)) == sq_norm or _norm_cmp(str(h_id)) == sq_norm or sq.lower() in str(h_id).lower()):
                                        chosen = h_id
                                        break
                                if not chosen:
                                    valid_h = next(
                                        (
                                            h for h in hits
                                            if not any(b in str(h["id"] if isinstance(h, dict) else getattr(h, "id", "")).lower() for b in ("soundtrack", "list of ", "(film series)"))
                                        ),
                                        hits[0],
                                    )
                                    chosen = valid_h["id"] if isinstance(valid_h, dict) else getattr(valid_h, "id", "")
                                if chosen:
                                    break
                        if chosen:
                            p_res = await _call_lookup(kind, str(chosen))
                        if (not p_res or not p_res.get("fields")) and kind == "movie":
                            p_res = await _call_lookup(kind, title)
                    if p_res and p_res.get("fields"):
                        f_map = {
                            k: (v.get("value") if isinstance(v, dict) else v)
                            for k, v in p_res["fields"].items()
                        }
                        e_data = dict(item_copy.get("entity_data") or {})
                        for k, v in f_map.items():
                            if v is not None and v != "":
                                e_data[k] = v
                        poster = f_map.get("cover") or f_map.get("poster") or item_copy.get("poster")
                        if poster:
                            item_copy["poster"] = poster
                            e_data["poster"] = poster
                        if f_map.get("rating") and not item_copy.get("rating"):
                            item_copy["rating"] = f_map["rating"]
                        if not item_copy.get("url"):
                            actions = f_map.get("actions") or []
                            if isinstance(actions, list):
                                preferred = next(
                                    (
                                        a for a in actions
                                        if isinstance(a, dict)
                                        and a.get("url")
                                        and str(a.get("kind") or "").lower() != "trailer"
                                        and not ("youtube.com" in str(a.get("url")).lower() and "trailer" in str(a.get("label") or "").lower())
                                    ),
                                    None,
                                )
                                if preferred:
                                    item_copy["url"] = preferred.get("url")
                            if not item_copy.get("url") and f_map.get("url"):
                                item_copy["url"] = f_map["url"]
                        if not item_copy.get("subtitle"):
                            attrs = f_map.get("attributes") if isinstance(f_map.get("attributes"), dict) else {}
                            attrs_ci = {str(k).lower(): v for k, v in attrs.items()}
                            creator_val = (
                                attrs_ci.get("director")
                                or attrs_ci.get("creator")
                                or attrs_ci.get("author")
                                or attrs_ci.get("developer")
                                or attrs_ci.get("publisher")
                                or attrs_ci.get("location")
                                or f_map.get("director")
                                or f_map.get("author")
                                or f_map.get("developer")
                            )
                            meta_val = (
                                attrs_ci.get("released")
                                or attrs_ci.get("year")
                                or attrs_ci.get("release_date")
                                or attrs_ci.get("price")
                                or f_map.get("year")
                                or f_map.get("price")
                            )
                            item_copy["subtitle"] = " · ".join(str(p) for p in (creator_val, meta_val) if p)
                        cur_note = str(item_copy.get("note") or "").strip()
                        if not cur_note or cur_note.lower().startswith(("featured in ", "mentioned in ")):
                            raw_desc = str(
                                f_map.get("synopsis")
                                or f_map.get("description")
                                or f_map.get("overview")
                                or ""
                            ).strip()
                            if raw_desc:
                                first_sent = re.split(r"(?<=[.!?])\s+|\n", raw_desc, maxsplit=1)[0].strip()
                                if len(first_sent) > 140:
                                    first_sent = first_sent[:137].rstrip(" ,;:-") + "…"
                                if first_sent:
                                    item_copy["note"] = first_sent
                        item_copy["entity_data"] = e_data
                except Exception as exc:
                    log.debug("roundup checklist hydration skipped for %r (%s): %s", title, kind, exc)

            return item_copy

        hydrated = await asyncio.gather(
            *(_hydrate_one(entry, idx) for idx, entry in enumerate(items) if isinstance(entry, dict))
        )
        return list(hydrated)

    async def enrich(
        self,
        item_id: int,
        *,
        client=None,
        provider: str | None = None,
        model: str | None = None,
        force: bool = False,
        re_extract: bool = False,
    ) -> dict:
        """Say what this item is about, from the text it actually has.

        Rewrites the item's file so the summary, the tags and the mentioned
        things are indexed alongside the source text -- which is what lets "that
        video about coffee grind" find a reel whose transcript never says the
        phrase. The source text is read back out of the file first, so
        re-enriching summarises the transcript again and never the last summary.
        """
        raw_row = self.store.get(item_id)
        if raw_row is None:
            raise LibraryError(f"no library item {item_id}")
        row = dict(raw_row)
        _ACTIVE_ENRICHMENTS.add(int(item_id))
        with contextlib.suppress(Exception):
            self.store.update(item_id, status="enriching")
        try:
            return await self._enrich_inner(
                item_id,
                row,
                client=client,
                provider=provider,
                model=model,
                force=force,
                re_extract=re_extract,
            )
        finally:
            _ACTIVE_ENRICHMENTS.discard(int(item_id))
            curr = self.store.get(item_id)
            if curr and curr["status"] == "enriching":
                self.store.update(item_id, status="ready")

    async def _enrich_inner(
        self,
        item_id: int,
        row: dict,
        *,
        client=None,
        provider: str | None = None,
        model: str | None = None,
        force: bool = False,
        re_extract: bool = False,
    ) -> dict:
        from backend.library import enrich as enrichment
        from backend.library.markdown_utils import (
            merge_frontmatter_preserving_body,
            split_frontmatter,
            strip_frontmatter,
        )

        def _looks_like_yaml_pollution(text: str) -> bool:
            trimmed = (text or "").lstrip()
            if not trimmed:
                return False
            if trimmed.startswith("---"):
                return True
            fm_keys = (
                "id", "uuid", "kind", "category", "title", "url",
                "author", "site", "consumed_on", "saved_at", "created_at",
                "tags", "media_type",
            )
            hits = 0
            for line in trimmed.splitlines()[:6]:
                if re.match(rf"^(?:{'|'.join(fm_keys)})\s*:", line.strip(), re.IGNORECASE):
                    hits += 1
            return hits >= 2

        raw_markdown = ""
        body, heading = "", "Text"
        if row["text_path"]:
            try:
                raw_markdown = Path(row["text_path"]).read_text(encoding="utf-8")
                body, heading = enrichment.body_of(raw_markdown)
            except OSError as exc:
                log.warning("could not read library text for %s: %s", item_id, exc)

        stripped_raw = strip_frontmatter(raw_markdown) if raw_markdown else ""
        raw_body = stripped_raw.strip()
        was_yaml_polluted = _looks_like_yaml_pollution(body)
        if was_yaml_polluted:
            body = strip_frontmatter(body).strip()

        _SOURCE_SECTION_RE = re.compile(
            r"^##\s+(?:Caption|Visual Content|Transcript|Slide Analysis|Pinned Comment|Content)\b",
            re.MULTILINE,
        )
        if row.get("text_path") and not _SOURCE_SECTION_RE.search(raw_markdown or ""):
            try:
                cur_md_path = Path(row["text_path"])
                for sib in sorted(cur_md_path.parent.glob(f"{item_id}-*.md")):
                    if sib == cur_md_path:
                        continue
                    sib_raw = sib.read_text(encoding="utf-8")
                    if _SOURCE_SECTION_RE.search(sib_raw):
                        sib_body, sib_heading = enrichment.body_of(sib_raw)
                        if sib_body.strip():
                            raw_markdown = sib_raw
                            stripped_raw = strip_frontmatter(sib_raw)
                            raw_body = stripped_raw.strip()
                            body = sib_body
                            heading = sib_heading
                            was_yaml_polluted = False
                            break
            except Exception as exc:
                log.debug("sibling capture recovery check failed for %s: %s", item_id, exc)

        has_media_file = bool(row.get("media_path") and Path(row["media_path"]).is_file())
        has_media_or_url = has_media_file or bool(row.get("url"))
        effective_re_extract = bool(re_extract) or (
            has_media_or_url
            and (
                not body.strip()
                or (bool(raw_markdown.strip()) and not stripped_raw.strip())
                or was_yaml_polluted
            )
        )

        text_source = row["text_source"] or ("page" if row["url"] else "note")

        # Detect Instagram reel or post in url, title, notes, or body
        reel_url = None
        for cand in (row.get("url"), row.get("title"), row.get("notes"), body):
            if not cand:
                continue
            cand_str = str(cand).strip()
            if is_reel_url(cand_str):
                if not cand_str.startswith("http://") and not cand_str.startswith("https://"):
                    cand_str = "https://" + cand_str.lstrip("/")
                reel_url = cand_str
                break
            m = re.search(r"https?://(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|reels|tv|share)/[A-Za-z0-9_\-]+/?(?:\?[^\s\"'<>]*)?", cand_str, re.IGNORECASE)
            if not m:
                m = re.search(r"(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|reels|tv|share)/[A-Za-z0-9_\-]+/?(?:\?[^\s\"'<>]*)?", cand_str, re.IGNORECASE)
            if m:
                matched = m.group(0).strip()
                if not matched.startswith("http://") and not matched.startswith("https://"):
                    matched = "https://" + matched.lstrip("/")
                reel_url = matched
                break

        src_lower = (text_source or "").lower()
        has_rich_reel_content = any(
            marker in src_lower for marker in ("slide analysis", "visual content", "transcript")
        )
        # When manually re-enriching (`force=True`) or re-extracting an Instagram item,
        # upgrade stale captures without wiping full extractions.
        video_refreshed = False
        if (force or effective_re_extract) and reel_url:
            slide0 = slide_path(item_id, 0)
            needs_slide_refresh = "/p/" in reel_url.lower() and (
                effective_re_extract
                or "slide analysis" not in src_lower
                or not slide0.is_file()
                or slide0.stat().st_size < 12_000
            )
            frame_hits = len(re.findall(r"Slide/Frame\s+\d+", body or ""))
            needs_video_refresh = (
                not needs_slide_refresh
                and ("/reel/" in reel_url.lower() or "/reels/" in reel_url.lower())
                and (effective_re_extract or frame_hits < 2)
            )
            if needs_slide_refresh or needs_video_refresh:
                try:
                    import tempfile as _tf
                    from backend.config import load_instagram
                    from backend.library.reels import ReelCapture
                    from backend.media.reel import fetch_reel

                    reels_cap = ReelCapture(self)
                    ig_settings = load_instagram()
                    if needs_slide_refresh:
                        reel = await fetch_reel(reel_url, dest=None)
                        if reel.caption and not body.strip():
                            await self.replace_text(item_id, reel.caption, text_source="caption")
                        if reel.slide_urls:
                            await reels_cap._process_slides(item_id, reel)
                    else:
                        with _tf.TemporaryDirectory(prefix=f"amethyst-reenrich-{item_id}-") as tmpdir:
                            reel = await fetch_reel(reel_url, dest=Path(tmpdir) / str(item_id))
                            if reel.caption and not body.strip():
                                await self.replace_text(item_id, reel.caption, text_source="caption")
                            await reels_cap._process_video(item_id, reel, ig_settings, scratch=Path(tmpdir))
                            video_refreshed = True
                    refreshed_row = self.store.get(item_id)
                    if refreshed_row and refreshed_row["text_path"]:
                        row = dict(refreshed_row)
                        text_source = row["text_source"] or text_source
                        src_lower = (text_source or "").lower()
                        has_rich_reel_content = any(
                            marker in src_lower for marker in ("slide analysis", "visual content", "transcript")
                        )
                        raw_markdown = Path(row["text_path"]).read_text(encoding="utf-8")
                        raw_body = strip_frontmatter(raw_markdown).strip()
                        body, heading = enrichment.body_of(raw_markdown)
                except Exception as exc:
                    log.debug("force reel media refresh failed for %s: %s", item_id, exc)

        needs_reel_backfill = bool(reel_url) and not has_rich_reel_content and (
            src_lower in ("", "none", "title", "link", "page")
            or not body.strip()
            or "instagram.com" in body.lower()
            or not row.get("thumbnail_path")
            or not row.get("title")
            or "instagram.com" in (row.get("title") or "").lower()
        )

        if needs_reel_backfill:
            row["url"] = reel_url
            row["kind"] = "video"
            row["site"] = "instagram.com"
            self.store.update(item_id, url=reel_url, kind="video", site="instagram.com")

            from backend.media.reel import fetch_reel
            try:
                reel = await fetch_reel(reel_url)
                if reel:
                    ig_updates = {}
                    if reel.author and not row.get("author"):
                        ig_updates["author"] = reel.author
                        row["author"] = reel.author
                    if reel.title and (
                        not row.get("title")
                        or "instagram.com" in (row.get("title") or "").lower()
                        or row.get("title") in ("Instagram", "reel", reel_url)
                    ):
                        ig_updates["title"] = reel.title
                        row["title"] = reel.title
                    if (
                        reel.caption
                        and not has_rich_reel_content
                        and (not body.strip() or len(reel.caption.strip()) > len(body.strip()))
                    ):
                        body = reel.caption
                        heading = "Caption"
                        text_source = "caption"
                        ig_updates["text_source"] = "caption"
                        await self.replace_text(item_id, body, text_source="caption")
                    if reel.thumbnail_url and not row.get("thumbnail_path"):
                        try:
                            await self._save_thumb(item_id, reel.thumbnail_url)
                            saved_thumb = self.store.get(item_id)
                            if saved_thumb and saved_thumb["thumbnail_path"]:
                                row["thumbnail_path"] = saved_thumb["thumbnail_path"]
                        except Exception as e:
                            log.debug("could not save reel thumb: %s", e)
                    if ig_updates:
                        self.store.update(item_id, **ig_updates)
                        refreshed = self.store.get(item_id)
                        if refreshed:
                            row = dict(refreshed)
            except Exception as exc:
                log.warning("fetch_reel failed for %s during enrich: %s", item_id, exc)

        def _upsert_section(existing_body: str, existing_heading: str, section_name: str, extra: str, *, replace_existing: bool = False) -> str:
            addition = extra.strip()
            if not addition:
                return (existing_body or "").strip()
            cleaned = (existing_body or "").strip()
            block = f"## {section_name}\n\n{addition}"
            if not cleaned:
                return block
            if replace_existing:
                pattern = re.compile(
                    rf"(?ims)^##\s+{re.escape(section_name)}\s*\n.*?(?=^##\s+|\Z)"
                )
                if pattern.search(cleaned):
                    return pattern.sub(lambda _: f"{block}\n\n", cleaned).strip()
            base_heading = existing_heading if existing_heading in enrichment.BODY_HEADINGS else "Caption"
            if cleaned.lstrip().startswith("## ") or cleaned.lstrip().startswith("# "):
                prefix = cleaned
            else:
                prefix = f"## {base_heading}\n\n{cleaned}"
            return f"{prefix}\n\n{block}"

        def _append_section(existing_body: str, existing_heading: str, section_name: str, extra: str) -> str:
            return _upsert_section(existing_body, existing_heading, section_name, extra, replace_existing=False)

        async def _save_raw_body_update(new_raw_body: str, new_source: str) -> None:
            nonlocal raw_markdown, raw_body, body, heading, text_source, row
            existing_meta, _ = split_frontmatter(raw_markdown)
            body_to_write = new_raw_body.strip()
            if existing_meta:
                doc = merge_frontmatter_preserving_body("", existing_meta, body_sections=[body_to_write])
                await self.replace_text(item_id, doc, text_source=new_source, rendered=True)
            else:
                if body_to_write.startswith("# "):
                    await self.replace_text(item_id, f"{body_to_write}\n", text_source=new_source, rendered=True)
                else:
                    await self.replace_text(item_id, body_to_write, text_source=new_source)
            updated_row = self.store.get(item_id)
            if updated_row and updated_row["text_path"]:
                raw_markdown = Path(updated_row["text_path"]).read_text(encoding="utf-8")
                raw_body = strip_frontmatter(raw_markdown).strip()
                body, heading = enrichment.body_of(raw_markdown)
                text_source = updated_row["text_source"] or new_source
                row = dict(updated_row)

        if has_media_file and not video_refreshed:
            if (
                effective_re_extract
                or "transcript" not in text_source
                or "visual content" not in text_source
            ):
                try:
                    import tempfile
                    from backend.library.reels import extract_reel_text

                    with tempfile.TemporaryDirectory(prefix=f"amethyst-media-enrich-{item_id}-") as tmpdir:
                        extracted = await extract_reel_text(
                            video_path=Path(row["media_path"]),
                            caption=body,
                            scratch=Path(tmpdir),
                            item_id=item_id,
                        )
                    updated_raw_body = raw_body
                    updated_source = text_source
                    if extracted.speech_text and (effective_re_extract or "transcript" not in text_source):
                        updated_raw_body = _upsert_section(
                            updated_raw_body, heading, "Transcript", extracted.speech_text, replace_existing=effective_re_extract
                        )
                        if "transcript" not in (updated_source or ""):
                            updated_source = (
                                f"{updated_source} and transcript"
                                if updated_source not in ("none", "")
                                else "transcript"
                            )
                    if extracted.visual_text and (effective_re_extract or "visual content" not in text_source):
                        updated_raw_body = _upsert_section(
                            updated_raw_body, heading, "Visual Content", extracted.visual_text, replace_existing=effective_re_extract
                        )
                        if "visual content" not in (updated_source or ""):
                            updated_source = (
                                f"{updated_source} and visual content"
                                if updated_source not in ("none", "")
                                else "visual content"
                            )
                    if updated_raw_body != raw_body:
                        await _save_raw_body_update(updated_raw_body, updated_source)
                except Exception as exc:
                    log.debug("multimodal media extraction during enrich failed: %s", exc)

        # Extract full carousel slides via vision when item has multiple slides and lacks full Slide Analysis
        slide_bytes_list: list[bytes] = []
        slide_res_count = sum(
            1 for r in _json_list(row.get("resources"))
            if isinstance(r, dict) and r.get("type") in ("slide", "image")
        )
        has_second_cached = slide_path(item_id, 1).is_file()
        is_ig_or_threads_post = bool(
            row.get("url")
            and (
                ("instagram.com/p/" in row["url"].lower())
                or ("threads.com/" in row["url"].lower())
                or ("threads.net/" in row["url"].lower())
            )
        )
        has_carousel_slides = slide_res_count >= 2 or has_second_cached or (is_ig_or_threads_post and slide_res_count == 0)
        needs_slide_ocr = (
            "## slide analysis" not in body.lower()
            or "slide 2" not in body.lower()
            or (force and len(body.strip()) < max(350, slide_res_count * 60))
        )
        if has_carousel_slides and needs_slide_ocr:
            if not has_second_cached or slide_res_count == 0:
                with contextlib.suppress(Exception):
                    await self.fetch_slides_for_item(item_id)
            for idx in range(20):
                sp = slide_path(item_id, idx)
                if sp.is_file() and sp.stat().st_size > 500:
                    slide_bytes_list.append(sp.read_bytes())
        if slide_bytes_list:
            try:
                from backend.runtime.vision import extract_visual_text
                slide_prompt = (
                    f"You are inspecting a {len(slide_bytes_list)}-slide carousel post. "
                    "Read EVERY slide carefully from Slide 1 to Slide "
                    f"{len(slide_bytes_list)} in order. Extract ALL visible text, headings, section categories, "
                    "numbered items, creator handles, names, versions, commands, code snippets, links/URLs/domains, "
                    "prices, ingredients, quantities, specs, tools/products/media/places, and details shown across EVERY slide "
                    "(never summarize a subset or skip titles). Label them clearly as `Slide 1: ...`, `Slide 2: ...`, etc."
                )
                vtext = await extract_visual_text(slide_bytes_list, prompt=slide_prompt)
                if vtext and vtext.strip():
                    new_raw_body = _upsert_section(raw_body, heading, "Slide Analysis", vtext.strip(), replace_existing=True)
                    new_source = f"{text_source} and slide analysis" if text_source not in ("none", "") and "slide analysis" not in text_source else (text_source or "slide analysis")
                    await _save_raw_body_update(new_raw_body, new_source)
            except Exception as exc:
                log.debug("carousel slide visual extraction during enrich failed for %s: %s", item_id, exc)

        # If visual content has not been extracted, but thumbnail exists, extract visual text from thumbnail
        if (
            "visual content" not in (text_source or "")
            and "slide analysis" not in (text_source or "")
            and row.get("thumbnail_path")
            and Path(row["thumbnail_path"]).is_file()
            and (row.get("kind") in ("video", "post", "article") or len(body.strip()) < 200 or not enrichment.URL_PATTERN.search(body))
        ):
            try:
                from backend.runtime.vision import extract_visual_text
                t_bytes = Path(row["thumbnail_path"]).read_bytes()
                if len(t_bytes) > 500:
                    vtext = await extract_visual_text([t_bytes])
                    if vtext and vtext.strip():
                        new_raw_body = _append_section(raw_body, heading, "Visual Content", vtext.strip())
                        new_source = f"{text_source} and visual content" if text_source not in ("none", "") else "visual content"
                        await _save_raw_body_update(new_raw_body, new_source)
            except Exception as exc:
                log.debug("thumbnail visual extraction during enrich failed for %s: %s", item_id, exc)

        # If body is still empty (or explicit re_extract on a non-media URL), re-fetch page/post
        if (not body.strip() or (re_extract and not reel_url and not has_media_file)) and row["url"]:
            try:
                await self.capture_url(row["url"], existing_id=item_id, force=True)
                updated_row = self.store.get(item_id)
                if updated_row:
                    row = dict(updated_row)
                    if row["text_path"] and Path(row["text_path"]).is_file():
                        body, heading = enrichment.body_of(
                            Path(row["text_path"]).read_text(encoding="utf-8")
                        )
                    text_source = row["text_source"] or "page"
            except Exception as exc:
                log.debug("re-fetching link during enrich for item %s failed: %s", item_id, exc)

        if (
            not body.strip()
            and row.get("notes")
            and not re.match(r"^[?&#]", row["notes"].strip())
            and not row["notes"].strip().startswith("http")
        ):
            body = row["notes"]
            heading = "Notes"
            text_source = "notes"
        elif not body.strip() and row.get("title") and len(row["title"].strip()) >= 5 and row["title"].strip() not in ("Instagram", "YouTube", "Twitter", "X", "TikTok", "Reddit"):
            body = row["title"]
            heading = "Title"
            text_source = "title"

        if text_source == "transcript":
            heading = "Transcript"
        elif text_source == "caption":
            heading = "Caption"
        elif text_source == "caption and transcript":
            heading = "Caption and Transcript"
        elif "slide analysis" in text_source:
            heading = "Slide Analysis"
        elif "visual content" in text_source:
            heading = "Visual Content"
        elif text_source in ("video description", "description"):
            heading = "Description"
        elif text_source in ("notes", "note", "manual"):
            heading = "Notes"
        elif text_source in ("thread text", "tweet", "social post"):
            heading = "Post"
        elif text_source == "document":
            heading = "Document"

        self.store.update(item_id, status="enriching")
        try:
            known_urls = []
            if row.get("url"):
                known_urls.append(row["url"])
            _JUNK_HOSTS = {
                "facebook.com", "fb.com", "urlscan.io", "semrush.com",
                "trustpilot.com", "beavercheck.com", "similarweb.com",
                "ahrefs.com", "sitechecker.pro", "quora.com", "pinterest.com",
            }
            from backend.library.enrichment.links_resolver import is_search_stub_url

            def _is_polluted_url(u: str) -> bool:
                if is_search_stub_url(u):
                    return True
                try:
                    h = urlparse(u).netloc.lower().removeprefix("www.")
                    return any(h == j or h.endswith(f".{j}") for j in _JUNK_HOSTS)
                except Exception:
                    return False

            if not force and row.get("resources"):
                try:
                    for r in _json_list(row["resources"]):
                        if isinstance(r, dict):
                            if r.get("url") and r["url"].startswith("http") and not _is_polluted_url(r["url"]):
                                known_urls.append(r["url"])
                            if r.get("remote_url") and r["remote_url"].startswith("http") and not _is_polluted_url(r["remote_url"]):
                                known_urls.append(r["remote_url"])
                except Exception:
                    pass
            known_urls.extend(u for u in enrichment.extract_urls(body) if not _is_polluted_url(u))
            if row.get("notes"):
                known_urls.extend(u for u in enrichment.extract_urls(row["notes"]) if not _is_polluted_url(u))
            if row.get("text_content"):
                known_urls.extend(u for u in enrichment.extract_urls(row["text_content"]) if not _is_polluted_url(u))
            known_urls = list(dict.fromkeys(u for u in known_urls if u))

            web_context = ""
            research_urls: list[str] = []
            try:
                from backend.library.enrichment.web_research import gather_web_research
                research_bundle = await gather_web_research(
                    title=row.get("title") or "",
                    url=row.get("url") or "",
                    body=body,
                    category=row.get("category") or "",
                    kind=row.get("kind") or "",
                    known_urls=known_urls,
                    timeout=8.5,
                )
                web_context = (research_bundle.get("context_text") or "").strip()
                research_urls = [u for u in (research_bundle.get("urls") or []) if u and u.startswith("http")]
            except Exception as wr_exc:
                log.debug("web_research gather skipped for item %s: %s", item_id, wr_exc)

            import inspect as _inspect
            enrich_kwargs: dict[str, Any] = {
                "title": row["title"],
                "kind": row["kind"],
                "text_source": text_source,
                "client": client,
                "provider": provider,
                "model": model,
                "known_urls": known_urls,
            }
            with contextlib.suppress(Exception):
                if web_context and "web_research" in _inspect.signature(enrichment.enrich_text).parameters:
                    enrich_kwargs["web_research"] = web_context

            result = await enrichment.enrich_text(body, **enrich_kwargs)

            existing_tags = _json_list(row["tags"])
            app_tag = app_tag_for_url(row["url"])
            raw_tags = list(result.tags or [])
            if not raw_tags and existing_tags:
                raw_tags = existing_tags
            canon = enrichment.canonicalize_tags(raw_tags)
            if not canon and raw_tags:
                clean_tags = [t.strip().lower() for t in raw_tags if isinstance(t, str) and t.strip()]
                canon = clean_tags[:enrichment.MAX_TAGS]
            combined_tags = []
            for t in canon:
                if t != app_tag and t not in combined_tags:
                    combined_tags.append(t)
            if app_tag and app_tag not in combined_tags:
                combined_tags.append(app_tag)
            combined_tags = combined_tags[:enrichment.MAX_TAGS + 1]

            existing_resources = _json_list(row.get("resources"))
            merged_resources = list(result.resources) if result.resources else []
            for r in existing_resources:
                if isinstance(r, dict) and r.get("type") in ("slide", "image", "music", "song", "video"):
                    if not any(mr.get("url") == r.get("url") for mr in merged_resources if isinstance(mr, dict)):
                        merged_resources.append(r)

            clean_summary = result.summary
            if not clean_summary and not result.note and text_source not in ("none", "") and body.strip() and 10 <= len(body.strip()) <= 400:
                clean_summary = body.strip()
            if not clean_summary and row.get("summary"):
                clean_summary = row.get("summary")

            from backend.library.enrichment.summarizer import LibrarySummarizer
            from backend.library.enrichment.links_resolver import (
                is_search_stub_url,
                resolve_links_and_entities,
            )
            from backend.library.enrichment.card_description import build_card_description

            summarizer = LibrarySummarizer()
            sum_kwargs: dict[str, Any] = {
                "title": row["title"],
                "text": body,
                "kind": row["kind"],
                "category": result.category if result else (row.get("category") or "general"),
                "text_source": text_source,
                "client": client,
                "provider": provider,
                "model": model,
                "bypass_cache": force,
            }
            with contextlib.suppress(Exception):
                if web_context and "web_research" in _inspect.signature(summarizer.summarize_item).parameters:
                    sum_kwargs["web_research"] = web_context
            sum_res = await summarizer.summarize_item(**sum_kwargs)

            grounded_entities = sum_res.get("entities") or (list(result.entities) if getattr(result, "entities", None) else []) or []
            grounding_source = f"{body}\n{web_context}".strip() if web_context else body
            resolved_links = await resolve_links_and_entities(
                urls=known_urls,
                named_entities=grounded_entities,
                source_text=grounding_source,
                allow_web_search=True,
                title=row.get("title") or "",
                tags=combined_tags,
            )
            for r in resolved_links:
                if not isinstance(r, dict):
                    continue
                r_url = r.get("url")
                r_name = (r.get("name") or "").strip().lower()
                is_r_search = is_search_stub_url(r_url)
                existing_same_name = next(
                    (
                        mr
                        for mr in merged_resources
                        if isinstance(mr, dict)
                        and r_name
                        and (mr.get("name") or "").strip().lower() == r_name
                    ),
                    None,
                )
                if existing_same_name is not None:
                    mr_url = existing_same_name.get("url")
                    mr_is_stub = is_search_stub_url(mr_url)
                    if r_url and (not mr_url or (not is_r_search and mr_is_stub)):
                        existing_same_name["url"] = r_url
                    elif mr_is_stub and not r_url and r.get("search_url"):
                        existing_same_name["url"] = None
                    for prov_key in ("favicon", "provider", "url_verified", "source_urls", "specs", "search_url", "detail", "poster", "entity"):
                        if prov_key in r and r[prov_key] is not None:
                            if prov_key == "detail" and existing_same_name.get("detail"):
                                continue
                            if prov_key == "url_verified" and existing_same_name.get("url_verified") is True and r[prov_key] is False:
                                continue
                            existing_same_name[prov_key] = r[prov_key]
                elif r_url and not any(mr.get("url") == r_url for mr in merged_resources if isinstance(mr, dict)):
                    merged_resources.append(r)
                elif r_name:
                    merged_resources.append(r)

            # Ensure underlying referenced game/movie work (e.g. "GTA 6" in a PC port or mod post)
            # also surfaces under Found in this post with real cover art and store/platform specs.
            if (row.get("kind") or "").strip().lower() in ("video", "reel", "post"):
                _existing_catalog_types = {
                    str(e.get("type") or "").strip().lower()
                    for e in [*grounded_entities, *merged_resources]
                    if isinstance(e, dict)
                }
                if not (_existing_catalog_types & {"game", "movie", "film", "show", "book"}):
                    _ref_corpus = "\n".join(
                        p
                        for p in (
                            sum_res.get("suggested_title") or "",
                            row.get("title") or "",
                            body[:1600],
                            " ".join(str(t) for t in combined_tags),
                        )
                        if p
                    )
                    _has_game_cues = bool(
                        re.search(
                            r"\b(?:pc\s+port|recomp(?:ilation)?|mod\s+manager|modpack|mods?\b|shaders?\b|ps5|xbox|nintendo|switch|steam|video\s+game|gameplay)\b",
                            _ref_corpus,
                            re.I,
                        )
                    )
                    _cand_refs: list[str] = []
                    for _pat in (
                        r"\b(?:for|of|in)\s+([A-Z0-9][A-Za-z0-9\s:.'-]{2,36}?)(?=\s+(?:pc\s+port|modpack|mods?\b|shaders?\b|remake|launcher|plugin|dlc|edition|guide)|[,.;!?#\n]|$)",
                        r"\b(?:best|new|this|the)\s+([A-Za-z0-9][A-Za-z0-9\s:.'-]{2,32}?)\s+(?:pc\s+port|modpack|mods?\b|shaders?\b|remake)\b",
                    ):
                        for _m in re.finditer(_pat, _ref_corpus, re.I):
                            _c = re.sub(r"\s+", " ", _m.group(1)).strip(" -|:,.'\"")
                            if _c and len(_c) >= 3 and _c.lower() not in {"this", "that", "your", "every", "best", "native"}:
                                _cand_refs.append(_c)
                    for _hm in re.finditer(r"#([A-Za-z0-9_]{3,40})", _ref_corpus):
                        _ht = _hm.group(1)
                        _hs = re.sub(r"(?i)(grandtheftauto)(\d+|vi|v|iv)?", r"Grand Theft Auto \2", _ht)
                        _hs = re.sub(r"(?i)(eldenring|cyberpunk|reddead|minecraft|gta)(\d+|vi|v)?", r"\1 \2", _hs)
                        _hs = re.sub(r"[_-]+", " ", _hs).strip()
                        if _hs and len(_hs) >= 4:
                            _cand_refs.append(_hs)
                    _cand_refs = list(dict.fromkeys(_cand_refs))
                    if _has_game_cues and _cand_refs:
                        try:
                            from backend.library.providers.registry import ProviderRegistry
                            _reg = ProviderRegistry.get_instance()
                            for _cand in _cand_refs[:3]:
                                _p = await asyncio.wait_for(_reg.lookup("game", _cand, include_extras=False), timeout=5.0)
                                _fields = (_p or {}).get("fields") or {}
                                _fvals = {k: (v.get("value") if isinstance(v, dict) else v) for k, v in _fields.items()}
                                _gtitle = str(_fvals.get("title") or "").strip()
                                _gcover = _fvals.get("cover") or _fvals.get("poster")
                                _gsyn = str(_fvals.get("synopsis") or "").strip()
                                _gattrs = _fvals.get("attributes") if isinstance(_fvals.get("attributes"), dict) else {}
                                if _gtitle and (_gcover or _gsyn):
                                    _existing_names = {
                                        str(mr.get("name") or mr.get("title") or "").strip().lower()
                                        for mr in [*grounded_entities, *merged_resources]
                                        if isinstance(mr, dict)
                                    }
                                    if _gtitle.lower() not in _existing_names:
                                        _acts = _fvals.get("actions") if isinstance(_fvals.get("actions"), list) else []
                                        _gurl = next((a.get("url") for a in _acts if isinstance(a, dict) and a.get("url")), None)
                                        merged_resources.append({
                                            "name": _gtitle,
                                            "type": "game",
                                            "detail": _gsyn[:180] if _gsyn else f"{_gtitle} video game",
                                            "url": _gurl,
                                            "url_verified": bool(_gurl),
                                            "search_url": f"https://store.steampowered.com/search/?term={quote_plus(_gtitle)}",
                                            "poster": _gcover,
                                            "provider": "game",
                                            "grounded": True,
                                            "specs": {
                                                **({"Developer": _gattrs["developer"]} if _gattrs.get("developer") else {}),
                                                **({"Release": _gattrs["released"]} if _gattrs.get("released") else {}),
                                            },
                                            "entity": {
                                                "title": _gtitle,
                                                "type": "game",
                                                "category": "game",
                                                **({"poster": _gcover} if _gcover else {}),
                                                **({"synopsis": _gsyn} if _gsyn else {}),
                                                **({"attributes": _gattrs} if _gattrs else {}),
                                                **({"actions": _acts} if _acts else {}),
                                                **({"rating": _fvals.get("rating")} if _fvals.get("rating") else {}),
                                            },
                                        })
                                    break
                        except Exception as _ref_exc:
                            log.debug("referenced game discovery skipped: %s", _ref_exc)

            # Drop null / search-stub duplicates when a real direct URL exists for that same name
            _real_names = {
                (mr.get("name") or "").strip().lower()
                for mr in merged_resources
                if isinstance(mr, dict)
                and mr.get("url")
                and not is_search_stub_url(str(mr.get("url")))
                and (mr.get("name") or "").strip()
            }
            if _real_names:
                merged_resources = [
                    mr
                    for mr in merged_resources
                    if not (
                        isinstance(mr, dict)
                        and (mr.get("name") or "").strip().lower() in _real_names
                        and (
                            not mr.get("url")
                            or is_search_stub_url(str(mr.get("url")))
                        )
                    )
                ]

            from backend.library.enrichment.links_resolver import (
                INTERNAL_MEDIA_DOMAINS,
                PLATFORM_HOSTS,
                SHORTENER_DOMAINS,
            )

            def _is_clean_resource(r: dict) -> bool:
                u = r.get("url") or ""
                if _is_polluted_url(u):
                    return False
                try:
                    host = urlparse(u).netloc.replace("www.", "").lower()
                    if any(host.endswith(d) or host == d for d in INTERNAL_MEDIA_DOMAINS):
                        return False
                    if any(host.endswith(d) or host == d for d in SHORTENER_DOMAINS):
                        return False
                    if host in PLATFORM_HOSTS and ("/status/" in u or "/reel/" in u or "/p/" in u):
                        return False
                except Exception:
                    pass
                return True

            merged_resources = [r for r in merged_resources if isinstance(r, dict) and _is_clean_resource(r)]

            merged_resources = enrichment.dedupe_resources(merged_resources)

            extra_dict = _json_dict(row.get("extra_data")) or {}
            prev_overview_block = extra_dict.get("overview_block") if isinstance(extra_dict.get("overview_block"), dict) else {}
            prev_checklist_items = prev_overview_block.get("items") if isinstance(prev_overview_block.get("items"), list) else []
            raw_ob = sum_res.get("overview_block")
            result_ob = getattr(result, "overview_block", None) if result else None
            if (
                not isinstance(raw_ob, dict)
                or (
                    isinstance(result_ob, dict)
                    and result_ob
                    and not (raw_ob.get("items") or raw_ob.get("steps") or raw_ob.get("ingredients") or raw_ob.get("places") or raw_ob.get("takeaways"))
                )
            ):
                if isinstance(result_ob, dict) and result_ob:
                    raw_ob = result_ob
            if isinstance(raw_ob, dict) and raw_ob:
                ob = dict(raw_ob)
                new_items = ob.get("items") if isinstance(ob.get("items"), list) else []
                # Never overwrite a richer existing checklist with a partial caption-only subset
                if (
                    prev_overview_block.get("type") == "entity_checklist"
                    and len(prev_checklist_items) >= 2
                    and (ob.get("type") != "entity_checklist" or len(prev_checklist_items) > len(new_items))
                ):
                    merged_items = list(prev_checklist_items)
                    seen_keys = {
                        (
                            str(it.get("kind") or prev_overview_block.get("list_kind") or "").lower(),
                            str(it.get("title") or "").strip().lower(),
                        )
                        for it in merged_items
                        if isinstance(it, dict) and it.get("title")
                    }
                    for cand in new_items:
                        if not isinstance(cand, dict) or not cand.get("title"):
                            continue
                        k = (
                            str(cand.get("kind") or ob.get("list_kind") or "").lower(),
                            str(cand.get("title") or "").strip().lower(),
                        )
                        if k not in seen_keys:
                            seen_keys.add(k)
                            merged_items.append(cand)
                    ob = {
                        **prev_overview_block,
                        "type": "entity_checklist",
                        "list_kind": prev_overview_block.get("list_kind") or ob.get("list_kind"),
                        "list_title": ob.get("list_title") or prev_overview_block.get("list_title"),
                        "items": merged_items,
                    }
                if ob.get("type") == "entity_checklist" and isinstance(ob.get("items"), list) and len(ob.get("items")) >= 2:
                    ob["items"] = await self._hydrate_roundup_checklist(ob["items"], existing_items=prev_checklist_items)
                extra_dict["overview_block"] = ob

            llm_unavailable = bool(
                result
                and result.note
                and not result.summary
                and not sum_res.get("provider")
                and sum_res.get("note")
            )
            if not llm_unavailable:
                if not clean_summary or clean_summary == body.strip():
                    if sum_res.get("summary"):
                        clean_summary = sum_res["summary"]
                elif sum_res.get("summary") and not sum_res.get("note") and len(sum_res["summary"]) > len(clean_summary):
                    clean_summary = sum_res["summary"]

            # Ensure clean_summary includes key takeaways and preserve sections/entities/key_points cleanly
            ob_takeaways = [str(t).strip() for t in (extra_dict.get("overview_block", {}).get("takeaways") or sum_res.get("takeaways") or []) if str(t).strip()]
            raw_key_points = sum_res.get("key_points") or (list(result.key_points) if getattr(result, "key_points", None) else []) or ob_takeaways
            clean_key_points = [str(p).strip() for p in raw_key_points if str(p).strip()]
            if clean_key_points:
                extra_dict["key_points"] = clean_key_points
            if ob_takeaways:
                extra_dict["takeaways"] = ob_takeaways
            elif clean_key_points:
                extra_dict["takeaways"] = clean_key_points
            sections_val = sum_res.get("sections") or (list(result.sections) if getattr(result, "sections", None) else []) or []
            if sections_val:
                extra_dict["sections"] = sections_val
            if grounded_entities:
                extra_dict["entities"] = grounded_entities
            what_it_is_val = sum_res.get("what_it_is") or getattr(result, "what_it_is", None)
            if what_it_is_val:
                extra_dict["what_it_is"] = what_it_is_val
            content_domain_val = sum_res.get("content_domain") or getattr(result, "content_domain", None)
            if content_domain_val:
                extra_dict["content_domain"] = content_domain_val
            clean_str = (clean_summary or "").strip()
            has_bullets = any(re.match(r"^[-*•]\s*", l.strip()) for l in clean_str.splitlines())
            if ob_takeaways and not has_bullets and not sum_res.get("note") and "Takeaways" not in clean_str and "Key Points" not in clean_str and "Breakdown" not in clean_str:
                if clean_str:
                    clean_summary = f"{clean_str}\n\nKey Takeaways:\n" + "\n".join(f"- {t}" for t in ob_takeaways)
                else:
                    clean_summary = "Key Takeaways:\n" + "\n".join(f"- {t}" for t in ob_takeaways)

            active_ob_early = extra_dict.get("overview_block") if isinstance(extra_dict.get("overview_block"), dict) else {}
            ob_kind_early = (active_ob_early.get("list_kind") or "").strip().lower()
            sum_cat = (sum_res.get("category") or "").strip().lower() if isinstance(sum_res, dict) else ""
            if active_ob_early.get("type") == "entity_checklist" and ob_kind_early in enrichment.CATEGORIES:
                resolved_category = ob_kind_early
            elif result.category in ("general", "tool") and sum_cat in enrichment.CATEGORIES:
                resolved_category = sum_cat
            else:
                resolved_category = result.category

            # A video, reel, or post is a container, not the movie or game its
            # subject happens to be. If the summarizer labels the container as a
            # catalog item, provider enrichment would replace the real video with
            # metadata for an unrelated match (a game unboxing became the 1987
            # film "Savage Hunt"). Keep the container neutral; its child entities
            # carry the catalog category and render under "Found in this post".
            _is_video_host = (row.get("kind") or "").strip().lower() in ("video", "reel", "post")
            _is_curated_roundup = (
                active_ob_early.get("type") == "entity_checklist"
                and len(active_ob_early.get("items") or []) >= 2
            )
            if (
                _is_video_host
                and not _is_curated_roundup
                and resolved_category in ("movie", "game", "book", "podcast", "product", "app")
            ):
                log.info(
                    "clamping category %s to general for %s host %s",
                    resolved_category,
                    row.get("kind"),
                    item_id,
                )
                resolved_category = "general"

            desc_line, sum_fields = build_card_description({
                **row,
                "kind": row["kind"],
                "category": resolved_category or (result.category if result else row.get("category", "general")),
                "summary": clean_summary,
                "extra_data": extra_dict,
                "entity": result.entity if (result and getattr(result, "entity", None)) else row.get("entity"),
            })
            extra_dict["description_line"] = desc_line

            resolved_enrich_model = (
                f"{result.provider}:{result.model}" if result.provider and result.model and result.provider != "local"
                else (f"{sum_res.get('provider')}:{sum_res.get('model')}" if sum_res.get("provider") and sum_res.get("model") and sum_res.get("provider") != "local"
                else (f"{provider}:{model}" if provider and model
                else (f"{result.provider}:{result.model}" if result.provider and result.model else "local")))
            )

            _cjk_re = re.compile(r"[\u4e00-\u9fff]")
            _source_has_cjk = bool(_cjk_re.search(body or ""))
            if not _source_has_cjk and clean_summary and len(_cjk_re.findall(clean_summary)) >= 4:
                clean_summary = (row.get("notes") or "").strip() or None

            update_fields = {
                "status": "ready",
                "kind": row.get("kind") or "article",
                "site": row.get("site"),
                "category": resolved_category,
                "summary": clean_summary,
                "tags": json.dumps(combined_tags) if combined_tags else None,
                "resources": json.dumps(merged_resources) if merged_resources else None,
                "extra_data": json.dumps(extra_dict),
                "summary_fields": json.dumps(sum_fields),
                "enrichment_note": result.note,
                "enrichment_model": resolved_enrich_model,
                "enriched_at": enrichment.stamp(),
            }
            if row.get("author") and not update_fields.get("author"):
                update_fields["author"] = row["author"]

            active_overview_block = extra_dict.get("overview_block") if isinstance(extra_dict.get("overview_block"), dict) else {}
            is_roundup = (
                active_overview_block.get("type") == "entity_checklist"
                and len(active_overview_block.get("items") or []) >= 2
            )

            existing_title = (row.get("title") or "").strip()
            existing_lower = existing_title.lower()
            prev_entity_dict = _json_dict(row.get("entity")) or {}
            prev_entity_title = (prev_entity_dict.get("title") or "").strip().lower()
            is_hijacked_roundup_title = bool(
                is_roundup and prev_entity_title and existing_lower == prev_entity_title
            )
            is_hijacked_video_title = bool(
                _is_video_host and prev_entity_title and existing_lower == prev_entity_title
            )
            is_generic_title = (
                is_generic_social_or_url_title(existing_title, row.get("url") or "")
                or is_hijacked_roundup_title
                or is_hijacked_video_title
                or (not _source_has_cjk and len(_cjk_re.findall(existing_title)) >= 3)
            )
            used_chosen_title = False
            if is_generic_title and not extra_dict.get("title_edited"):
                chosen_title = None
                cand_suggested = (sum_res.get("suggested_title") or "").strip() if isinstance(sum_res, dict) else ""
                cand_check = (
                    cand_suggested.rstrip("…").rstrip()
                    if len(cand_suggested.split()) >= 2
                    else cand_suggested
                )
                if (
                    cand_suggested
                    and (_source_has_cjk or len(_cjk_re.findall(cand_suggested)) < 3)
                    and not is_generic_social_or_url_title(cand_check, row.get("url") or "")
                ):
                    chosen_title = cand_suggested

                if not chosen_title:
                    if is_roundup:
                        roundup_title = (active_overview_block.get("list_title") or "").strip()
                        if roundup_title:
                            chosen_title = roundup_title
                    elif result and isinstance(getattr(result, "entity", None), dict):
                        cand = (result.entity.get("title") or "").strip()
                        if cand and (_source_has_cjk or len(_cjk_re.findall(cand)) < 3):
                            chosen_title = cand

                if chosen_title:
                    update_fields["title"] = chosen_title
                    used_chosen_title = True
                elif clean_summary:
                    first_sentence = re.split(r"(?<=[.!?])\s+|\n", clean_summary.strip(), maxsplit=1)[0].strip()
                    first_sentence = re.sub(r"\s+", " ", first_sentence).rstrip(".,;:")
                    if 6 <= len(first_sentence) <= 84:
                        update_fields["title"] = first_sentence
                    elif len(first_sentence) > 84:
                        update_fields["title"] = first_sentence[:80].rstrip() + "…"
            elif row.get("title"):
                update_fields["title"] = row["title"]
            # Authoritative Provider Registry enrichment for all structured media types
            # (movie, game, book, podcast, recipe, product, place, app)
            target_kind = None
            cat = resolved_category or (result.category if result else None) or row.get("category")
            kind = row.get("kind")
            if cat in ("movie", "game", "book", "podcast", "recipe", "place", "product", "app"):
                target_kind = cat
            elif kind in ("movie", "game", "book", "podcast", "recipe", "place", "product", "app"):
                target_kind = kind
            elif grounded_entities and cat != "tool" and not _is_video_host:
                _is_social_kind = kind in ("video", "post", "reel")
                for ent in grounded_entities:
                    e_type = (ent.get("type") if isinstance(ent, dict) else "").lower()
                    if e_type in ("movie", "film", "show"):
                        target_kind = "movie"
                        break
                    elif e_type in ("book", "podcast", "recipe", "place", "product"):
                        target_kind = e_type
                        break
                    elif e_type == "game" and not _is_social_kind:
                        target_kind = "game"
                        break
                    elif e_type == "app":
                        e_name = (ent.get("name") or "").strip()
                        if "/" in e_name and " " not in e_name:
                            target_kind = "app"
                            break

            base_entity = {} if is_roundup else (dict(result.entity) if (result and getattr(result, "entity", None)) else {})
            if not base_entity and not is_roundup:
                # A failed or unavailable summarizer must not block authoritative
                # provider enrichment. Reuse the stored entity so movies, games,
                # books, and other structured items still get live metadata.
                prev_entity = _json_dict(row.get("entity")) or {}
                if isinstance(prev_entity, dict) and prev_entity:
                    base_entity = dict(prev_entity)
            if base_entity:
                if not base_entity.get("category") and resolved_category:
                    base_entity["category"] = resolved_category
                if not base_entity.get("type"):
                    base_entity["type"] = base_entity.get("category") or resolved_category or row.get("kind") or "article"
            provider_matched = False
            if base_entity and target_kind == "app":
                _app_cand = (row.get("url") or base_entity.get("title") or "").strip()
                if "github.com" not in _app_cand.lower() and not ("/" in _app_cand and " " not in _app_cand):
                    target_kind = None
            if is_roundup:
                update_fields["entity"] = None
            elif target_kind:
                try:
                    from backend.library.providers.registry import ProviderRegistry
                    reg = ProviderRegistry.get_instance()
                    lookup_target = row.get("url") or row.get("title") or ""
                    p_res = None
                    _is_social_src = any(
                        sh in lookup_target.lower()
                        for sh in ("instagram.com", "tiktok.com", "x.com", "twitter.com", "reddit.com", "threads.com", "threads.net", "youtube.com", "youtu.be")
                    )
                    if (lookup_target.startswith("http://") or lookup_target.startswith("https://")) and not _is_social_src:
                        p_res = await reg.lookup(target_kind, lookup_target)

                    if not p_res or not p_res.get("fields"):
                        # Search by recognized entity name or title
                        search_target = ""
                        # Priority 1: Grounded entity matching target_kind
                        if grounded_entities:
                            for ent in grounded_entities:
                                e_name = (ent.get("name") if isinstance(ent, dict) else str(ent)).strip()
                                e_type = (ent.get("type") if isinstance(ent, dict) else "").lower()
                                if e_name and (e_type in (target_kind, "movie", "film", "show") or target_kind in ("movie", "recipe", "book")):
                                    search_target = e_name
                                    break

                        # Priority 2: base_entity title
                        if not search_target and base_entity.get("title"):
                            search_target = str(base_entity["title"]).strip()

                        # Priority 3: current row title if not generic social filler
                        if not search_target and row.get("title"):
                            rt = str(row["title"]).strip()
                            if rt not in ("Instagram", "YouTube", "TikTok", "Reddit", "Reel", row.get("url")) and "instagram.com" not in rt.lower():
                                search_target = rt

                        # Priority 4: first grounded entity
                        if not search_target and grounded_entities:
                            first_e = grounded_entities[0]
                            search_target = (first_e.get("name") if isinstance(first_e, dict) else str(first_e)).strip()

                        if search_target:
                            search_target = re.sub(r"^(watch|review|clip of|scene from|how to make)\s+", "", search_target, flags=re.IGNORECASE).strip()
                            s_items = await reg.search(target_kind, search_target, limit=5)
                            if s_items:
                                chosen_id = None
                                q_tokens = re.findall(r"[a-z0-9]+", search_target.lower())
                                for itm in s_items:
                                    i_id = itm["id"] if isinstance(itm, dict) else getattr(itm, "id", "")
                                    i_title = (itm.get("title") if isinstance(itm, dict) else getattr(itm, "title", "")) or ""
                                    if "(film series)" in str(i_id).lower() or "franchise" in str(i_id).lower():
                                        continue
                                    if search_target.lower() in (str(i_id).lower(), str(i_title).lower()):
                                        chosen_id = i_id
                                        break
                                if not chosen_id and q_tokens:
                                    for itm in s_items:
                                        i_id = itm["id"] if isinstance(itm, dict) else getattr(itm, "id", "")
                                        i_title = (itm.get("title") if isinstance(itm, dict) else getattr(itm, "title", "")) or ""
                                        if "(film series)" in str(i_id).lower() or "franchise" in str(i_id).lower():
                                            continue
                                        c_tokens = re.findall(r"[a-z0-9]+", f"{i_title} {i_id}".lower())
                                        if all(t in c_tokens for t in q_tokens):
                                            chosen_id = i_id
                                            break
                                if not chosen_id and target_kind not in ("game", "movie"):
                                    for itm in s_items:
                                        i_id = itm["id"] if isinstance(itm, dict) else getattr(itm, "id", "")
                                        if "(film series)" not in str(i_id).lower() and "franchise" not in str(i_id).lower():
                                            chosen_id = i_id
                                            break
                                if not chosen_id and s_items and target_kind not in ("game", "movie"):
                                    first_itm = s_items[0]
                                    chosen_id = first_itm["id"] if isinstance(first_itm, dict) else getattr(first_itm, "id", "")
                                if chosen_id:
                                    p_res = await reg.lookup(target_kind, str(chosen_id))
                            if (not p_res or not p_res.get("fields")) and target_kind in ("game", "movie"):
                                p_res = await reg.lookup(target_kind, search_target)

                    if p_res and p_res.get("fields"):
                        provider_matched = True
                        f_map = {}
                        for k, f_val in p_res["fields"].items():
                            f_map[k] = f_val.get("value") if isinstance(f_val, dict) else f_val

                        if target_kind != "movie":
                            for _movie_only in ("cast_crew", "where_to_watch", "ratings", "trailers"):
                                base_entity.pop(_movie_only, None)
                            if isinstance(base_entity.get("attributes"), dict):
                                for _mk in ("Cast", "Runtime", "Director"):
                                    base_entity["attributes"].pop(_mk, None)

                        for k, v in f_map.items():
                            if v is not None and v != "":
                                if k == "attributes" and isinstance(v, dict) and isinstance(base_entity.get("attributes"), dict):
                                    merged_attrs = dict(base_entity["attributes"])
                                    lower_new = {str(nk).strip().lower() for nk in v}
                                    for old_k in list(merged_attrs.keys()):
                                        if str(old_k).strip().lower() in lower_new:
                                            merged_attrs.pop(old_k, None)
                                    merged_attrs.update(v)
                                    base_entity["attributes"] = merged_attrs
                                elif k == "actions" and isinstance(v, list):
                                    existing_actions = base_entity.get("actions") or []
                                    existing_urls = {a.get("url") for a in existing_actions if isinstance(a, dict)}
                                    new_actions = list(existing_actions)
                                    for act in v:
                                        if isinstance(act, dict) and act.get("url") not in existing_urls:
                                            new_actions.append(act)
                                            existing_urls.add(act.get("url"))
                                    base_entity["actions"] = new_actions
                                elif k == "where_to_watch" and isinstance(v, dict):
                                    # Provider payload is authoritative for the region and
                                    # includes every bucket, so replace instead of merging
                                    # stale availability from an older enrichment.
                                    base_entity["where_to_watch"] = v
                                    extra_dict["where_to_watch"] = v
                                    update_fields["extra_data"] = json.dumps(extra_dict)
                                elif k not in base_entity or not base_entity[k]:
                                    base_entity[k] = v
                                elif k in ("poster", "cover", "backdrop") and v:
                                    base_entity[k] = v

                        # Cover/poster download: NEVER overwrite an existing captured thumbnail
                        # on social reels/posts/tools with third-party provider search art,
                        # while still recording the entity's official cover art onto entity.poster.
                        cover_url = f_map.get("cover") or f_map.get("poster")
                        _has_existing_thumb = bool(
                            row.get("thumbnail_path") and Path(str(row["thumbnail_path"])).is_file()
                        )
                        _has_slides = any(
                            isinstance(r, dict) and str(r.get("type") or "").lower() in ("slide", "image", "video")
                            for r in merged_resources
                        )
                        _allow_cover_replace = (
                            not _has_existing_thumb
                            or (not _is_social_src and not _has_slides and target_kind in ("movie", "book", "game"))
                        )
                        if cover_url and isinstance(cover_url, str) and cover_url.startswith("http"):
                            base_entity["poster"] = cover_url
                            if _allow_cover_replace:
                                try:
                                    await self._save_thumb(item_id, cover_url)
                                    saved_t = self.store.get(item_id)
                                    if saved_t and saved_t["thumbnail_path"]:
                                        update_fields["thumbnail_path"] = saved_t["thumbnail_path"]
                                except Exception as th_err:
                                    log.debug("saving high-res provider cover failed: %s", th_err)

                        # Sync trailers into resources
                        if f_map.get("trailers"):
                            base_entity["trailers"] = f_map["trailers"]
                            for tr in f_map["trailers"]:
                                if isinstance(tr, dict) and tr.get("url"):
                                    if not any(isinstance(r, dict) and r.get("url") == tr["url"] for r in merged_resources):
                                        merged_resources.append({
                                            "type": "video",
                                            "name": tr.get("title") or "Trailer",
                                            "url": tr["url"],
                                            "detail": "Official Trailer",
                                        })
                                        update_fields["resources"] = json.dumps(merged_resources)

                        # For recipes: update checklist & overview_block if extracted
                        if target_kind == "recipe":
                            ob = extra_dict.get("overview_block") or {}
                            if f_map.get("ingredients") or f_map.get("steps"):
                                ob["type"] = "ingredients_and_steps"
                                if f_map.get("ingredients"):
                                    ob["ingredients"] = f_map["ingredients"]
                                    cl = [{"text": ing, "done": False} for ing in f_map["ingredients"]]
                                    update_fields["checklist"] = json.dumps(cl)
                                if f_map.get("steps"):
                                    ob["steps"] = f_map["steps"]
                                extra_dict["overview_block"] = ob
                                update_fields["extra_data"] = json.dumps(extra_dict)

                except Exception as p_exc:
                    log.debug("provider registry lookup during enrich failed: %s", p_exc)

            if base_entity:
                base_entity, merged_resources = enrichment.consolidate_single_product_links(
                    base_entity, merged_resources, category=resolved_category
                )
                update_fields["resources"] = json.dumps(merged_resources) if merged_resources else None
                update_fields["entity"] = json.dumps(base_entity)
                if base_entity.get("title"):
                    cur_title = (row.get("title") or "").strip()
                    is_social_or_generic = (
                        is_generic_social_or_url_title(cur_title, row.get("url") or "")
                        or len(cur_title) > 40
                        or any(w in cur_title.lower() for w in ("funniest", "scene", "scenes", "clip", "pov", "wait for it", "watch till", "crazy", "unbelievable", "reel", "post"))
                    )
                    already_improved_title = (
                        used_chosen_title
                        and bool(update_fields.get("title"))
                        and update_fields["title"] != row.get("title")
                    )
                    if (
                        not _is_video_host
                        and not extra_dict.get("title_edited")
                        and (
                            (provider_matched and target_kind in ("movie", "book", "game", "recipe"))
                            or (not already_improved_title and (is_social_or_generic or target_kind in ("movie", "book", "game", "recipe")))
                        )
                    ):
                        update_fields["title"] = base_entity["title"]
            else:
                update_fields["entity"] = None

            self.store.update(item_id, **update_fields)

            if body.strip():
                from dataclasses import replace as dc_replace
                prov = resolved_enrich_model.split(":")[0] if ":" in resolved_enrich_model else result.provider
                mod = resolved_enrich_model.split(":")[1] if ":" in resolved_enrich_model else result.model
                if clean_summary:
                    try:
                        result = dc_replace(result, summary=clean_summary, provider=prov, model=mod)
                    except Exception:
                        pass
                latest_raw = ""
                latest_row = self.store.get(item_id)
                if latest_row and latest_row["text_path"] and Path(latest_row["text_path"]).is_file():
                    with contextlib.suppress(OSError):
                        latest_raw = Path(latest_row["text_path"]).read_text(encoding="utf-8")
                has_fm = bool(latest_raw and split_frontmatter(latest_raw)[0])
                raw_section_hits = (
                    re.findall(
                        r"^##\s+(Caption|Pinned Comment|Transcript|Visual Content|Slide Analysis|Content)\s*$",
                        latest_raw,
                        re.MULTILINE,
                    )
                    if latest_raw
                    else []
                )
                has_protected_section = (
                    len(raw_section_hits) >= 2
                    or any(s.lower() != heading.lower() for s in raw_section_hits)
                    or any(
                        s.lower() in ("pinned comment", "slide analysis", "content")
                        for s in raw_section_hits
                    )
                )
                if has_fm or has_protected_section:
                    meta: dict[str, Any] = {
                        "id": item_id,
                        "kind": update_fields.get("kind") or row.get("kind") or "article",
                        "category": resolved_category,
                        "title": update_fields.get("title") or row["title"],
                        "tags": combined_tags,
                    }
                    if row.get("uuid"):
                        meta["uuid"] = row["uuid"]
                    if row.get("url"):
                        meta["url"] = row["url"]
                    if row.get("author"):
                        meta["author"] = row["author"]
                    if row.get("site"):
                        meta["site"] = row["site"]
                    if row.get("consumed_on"):
                        meta["consumed_on"] = row["consumed_on"]
                    existing_meta_body = split_frontmatter(latest_raw)[1].strip()
                    sections: list[str] = [f"# {meta['title']}"]
                    if clean_summary:
                        sections.append(f"## Summary\n\n{clean_summary}")
                    _has_captured_section = any(
                        hdr in existing_meta_body
                        for hdr in ("## Caption", "## Visual Content", "## Transcript", "## Slide Analysis")
                    )
                    if (not existing_meta_body or not _has_captured_section) and body.strip():
                        if body.lstrip().startswith("## "):
                            sections.append(body.strip())
                        else:
                            sections.append(f"## {heading}\n\n{body.strip()}")
                    if result.resources:
                        mentioned_lines = ["## Mentioned"]
                        for m_item in result.resources:
                            line = f"- {m_item['type']} — {m_item['name']}"
                            if m_item.get("detail"):
                                line += f": {m_item['detail']}"
                            if m_item.get("url"):
                                line += f" ({m_item['url']})"
                            mentioned_lines.append(line)
                        sections.append("\n".join(mentioned_lines))
                    rendered = merge_frontmatter_preserving_body(latest_raw, meta, body_sections=sections)
                else:
                    rendered = enrichment.render_markdown(
                        title=update_fields.get("title") or row["title"],
                        body=body,
                        body_heading=heading,
                        enrichment=result,
                        capture_note=row["capture_note"],
                    )
                await self.replace_text(
                    item_id, rendered, note=row["capture_note"] or "", rendered=True
                )
        except Exception as exc:
            log.warning("enrichment failed for library item %s: %s", item_id, exc)
            self.store.update(
                item_id,
                status="ready",
                enrichment_note=f"Enrichment note: {exc}",
                enriched_at=enrichment.stamp(),
            )
            raise
        finally:
            curr = self.store.get(item_id)
            if curr and curr["status"] == "enriching":
                self.store.update(item_id, status="ready", enriched_at=enrichment.stamp())

        _ACTIVE_ENRICHMENTS.discard(int(item_id))
        curr = self.store.get(item_id)
        if curr and curr["status"] == "enriching":
            self.store.update(item_id, status="ready", enriched_at=enrichment.stamp())

        try:
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(item_id)
        except Exception as sync_exc:
            log.debug("post-enrich auto-sync trigger skipped for %s: %s", item_id, sync_exc)

        return as_dict(self.store.get(item_id))

    # -- maintenance -----------------------------------------------------

    async def reindex(self, item_id: int) -> dict:
        """Index an item's text again, first forgetting a refused embedder.

        `_UNREACHABLE` is cached for the life of the process, so an item captured
        while Ollama was down stays keyword-only until something clears it. This
        is that something: starting Ollama and pressing re-index is enough, and
        restarting AMETHYST is not required.
        """
        row = self.store.get(item_id)
        if row is None:
            raise LibraryError(f"no library item {item_id}")
        if not row["text_path"]:
            raise LibraryError("there is no captured text for this item to index")
        path = Path(row["text_path"])
        if not path.exists():
            raise LibraryError(f"the captured text is missing from {path}")

        forget_unreachable()
        # Force a re-embed rather than trusting the content hash: the text has
        # not changed, the index is what was incomplete.
        self.indexer.mark_stale(path)
        if row["document_id"]:
            self._drop_chunks(row["document_id"])
        await self.indexer.index_file(
            path, source="library", title=row["title"], require_embeddings=True
        )
        document = get_connection().execute(
            "SELECT id FROM documents WHERE path = ?", (str(path.resolve()),)
        ).fetchone()
        self.store.update(
            item_id,
            document_id=document["id"] if document else None,
            capture_note=None,
        )
        return as_dict(self.store.get(item_id))

    def _drop_chunks(self, document_id: int) -> None:
        conn = get_connection()
        chunk_ids = [
            row["id"]
            for row in conn.execute(
                "SELECT id FROM document_chunks WHERE document_id = ?", (document_id,)
            ).fetchall()
        ]
        index_store.remove_chunks(conn, chunk_ids)
        conn.execute("DELETE FROM document_chunks WHERE document_id = ?", (document_id,))
        conn.commit()

    def remove(self, item_id: int) -> bool:
        """Delete an item, its text, its chunks and its index entries."""
        row = self.store.get(item_id)
        if row is None:
            return False
        conn = get_connection()
        if row["document_id"]:
            self._drop_chunks(row["document_id"])
            conn.execute("DELETE FROM documents WHERE id = ?", (row["document_id"],))
            conn.commit()
        # Every file the item owns, not just the text. A thumbnail is small and
        # a video is not, and an orphaned mp4 under ~/.amethyst/library/media with
        # no row pointing at it is one nothing will ever clean up.
        for field in ("text_path", "thumbnail_path", "media_path"):
            if row[field]:
                Path(row[field]).unlink(missing_ok=True)
        try:
            from backend.library.storage.drive_cleanup import schedule_drive_cleanup

            schedule_drive_cleanup(item_id, row["external_id"])
        except Exception as exc:
            log.warning("Could not schedule drive cleanup for item %s: %s", item_id, exc)
        return self.store.delete(item_id)

    # -- reading ---------------------------------------------------------

    @staticmethod
    def _sort_items(items: list[dict], *, sort: str | None = None, order: str = "desc") -> list[dict]:
        sort_norm = str(sort or "").strip().lower()
        if sort_norm == "a_to_z":
            items.sort(key=lambda i: int(i.get("id") or 0), reverse=True)
            items.sort(key=lambda i: str(i.get("title") or "").lower())
        elif sort_norm == "manual":
            items.sort(key=lambda i: (i.get("consumed_on") or "", int(i.get("id") or 0)), reverse=True)
            items.sort(key=lambda i: (i.get("sort_order") is None, int(i.get("sort_order") or 0)))
        elif sort_norm == "last_opened":
            items.sort(
                key=lambda i: (i.get("last_opened_at") or "", i.get("consumed_on") or "", int(i.get("id") or 0)),
                reverse=True,
            )
        else:
            if sort_norm == "oldest":
                reverse = False
            elif sort_norm == "newest":
                reverse = True
            else:
                reverse = str(order or "desc").lower() != "asc"
            items.sort(key=lambda i: (i.get("consumed_on") or "", int(i.get("id") or 0)), reverse=reverse)
        items.sort(key=lambda i: bool(i.get("is_pinned")), reverse=True)
        return items

    def recent(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        category: str | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        order: str = "desc",
        since: str | None = None,
        status: str | None = None,
        sort: str | None = None,
        include_deleted: bool = False,
        limit: int | None = 50,
        offset: int = 0,
        include_content: bool = False,
    ) -> list[dict]:
        # The store does the filtering.
        if not category:
            rows = self.store.list(
                kind=kind,
                kinds=kinds,
                tag=tag,
                tags=tags,
                list_id=list_id,
                order=order,
                since=since,
                status=status,
                sort=sort,
                include_deleted=include_deleted,
                limit=limit,
                offset=offset,
            )
            item_ids = [r["id"] for r in rows if "id" in r.keys()]
            cols_map = self.store.get_items_collections_batch(item_ids)
            return [as_dict(row, include_content=include_content, store=self.store, collections_map=cols_map) for row in rows]

        rows = list(
            self.store.list(
                kind=kind,
                kinds=kinds,
                tag=tag,
                tags=tags,
                list_id=list_id,
                category=category,
                order=order,
                since=since,
                status=status,
                sort=sort,
                include_deleted=include_deleted,
                limit=None,
            )
        )
        rows += self.store.unfiled(
            kind=kind,
            kinds=kinds,
            tag=tag,
            tags=tags,
            list_id=list_id,
            since=since,
            status=status,
            include_deleted=include_deleted,
            order=order,
        )
        item_ids = [r["id"] for r in rows if "id" in r.keys()]
        cols_map = self.store.get_items_collections_batch(item_ids)
        items: list[dict] = []
        seen: set[int] = set()
        for row in rows:
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            item = as_dict(row, include_content=include_content, store=self.store, collections_map=cols_map)
            if item.get("category") == category:
                items.append(item)
        self._sort_items(items, sort=sort, order=order)
        return items[offset:] if limit is None else items[offset : offset + limit]

    def count_recent(
        self,
        *,
        kind: str | None = None,
        kinds: list[str] | tuple[str, ...] | None = None,
        category: str | None = None,
        tag: str | None = None,
        tags: list[str] | tuple[str, ...] | str | None = None,
        list_id: int | None = None,
        since: str | None = None,
        status: str | None = None,
        include_deleted: bool = False,
    ) -> int:
        """Count total matching items before limit/offset pagination."""
        if not category:
            return self.store.count_query(
                kind=kind,
                kinds=kinds,
                tag=tag,
                tags=tags,
                list_id=list_id,
                since=since,
                status=status,
                include_deleted=include_deleted,
            )
        return len(
            self.recent(
                kind=kind,
                kinds=kinds,
                category=category,
                tag=tag,
                tags=tags,
                list_id=list_id,
                since=since,
                status=status,
                include_deleted=include_deleted,
                limit=None,
                offset=0,
            )
        )

    def category_counts(self) -> dict[str, int]:
        """How many items sit under each category.

        Counted in SQL. This used to read the first 500 rows and tally them in
        Python, so on a library of any size it reported the composition of the
        most recent 500 items as though it were the whole shelf -- and the
        interface's category chips, which read this, were quietly wrong.
        Items with no category are still reported under 'general', which is
        what the interface calls them.
        """
        counts = {
            name: n
            for name, n in self.store.category_counts().items()
            if name and name != "general"
        }
        # The unfiled rows are the only ones that need Python. `infer_category`
        # infers a category for an item stored as null or 'general', computed
        # directly from row columns in-memory without hitting disk for text files.
        unfiled = self.store.conn.execute(
            "SELECT kind, title, summary, notes, tags, resources FROM library_items "
            "WHERE (category IS NULL OR category = '' OR category = 'general') "
            "  AND (deleted_at IS NULL OR deleted_at = '')"
        ).fetchall()
        from backend.library.enrich import infer_category
        for row in unfiled:
            tags = _json_list(row["tags"])
            resources = _json_list(row["resources"])
            name = infer_category(
                resources,
                tags,
                kind=row["kind"] or "",
                title=row["title"] or "",
                text=f"{row['summary'] or ''}\n{row['notes'] or ''}",
            ) or "general"
            counts[name] = counts.get(name, 0) + 1
        return counts

    def tag_counts(self) -> dict[str, int]:
        from backend.library.tag_utils import parse_raw_tags

        try:
            rows = self.store.conn.execute(
                "SELECT DISTINCT it.item_id AS item_id, t.name AS tag "
                "FROM library_tags t "
                "JOIN library_item_tags it ON it.tag_id = t.id "
                "JOIN library_items i ON i.id = it.item_id "
                "WHERE (i.deleted_at IS NULL OR i.deleted_at = '')"
            ).fetchall()
            tag_items: dict[str, set[int]] = {}
            for row in rows:
                for key in parse_raw_tags(row["tag"]):
                    tag_items.setdefault(key.lower(), set()).add(int(row["item_id"]))
            sorted_counts = sorted(
                ((tag, len(ids)) for tag, ids in tag_items.items() if ids),
                key=lambda pair: (-pair[1], pair[0]),
            )[:100]
            return dict(sorted_counts)
        except Exception:
            return {}

    def app_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        try:
            rows = self.store.conn.execute(
                "SELECT url FROM library_items WHERE url IS NOT NULL "
                "  AND (deleted_at IS NULL OR deleted_at = '')"
            ).fetchall()
            for row in rows:
                app = app_tag_for_url(row["url"])
                if app:
                    counts[app] = counts.get(app, 0) + 1
        except Exception:
            pass
        return counts

    def consolidate_tags(self) -> dict[str, int]:
        """Normalize and consolidate all existing tags in SQLite to canonical topics."""
        from backend.library.enrich import canonicalize_tags
        from backend.library.tag_utils import parse_raw_tags

        rows = self.store.list(limit=5000)
        updated = 0
        for row in rows:
            raw = parse_raw_tags(row["tags"])
            if not raw:
                continue
            canonical = canonicalize_tags(raw)
            if not canonical and raw:
                canonical = [r.strip().lower() for r in raw[:2]]
            if canonical != _json_list(row["tags"]):
                self.store.update(row["id"], tags=json.dumps(canonical))
                updated += 1
        return {"updated_items": updated, "distinct_tags": len(self.tag_counts())}

    def counts(self) -> dict[str, int]:
        return self.store.counts()

    def reorder(self, item_ids: list[int]) -> None:
        """Set manual order for library items."""
        self.store.reorder(item_ids)

    def merge_lists(self, source: str, destination: str, list_type: str = "tag") -> int:
        """Combine two lists (tags or categories) into one."""
        source = (source or "").strip()
        destination = (destination or "").strip()
        if not source or not destination or source.lower() == destination.lower():
            return 0

        affected = 0
        if list_type == "category":
            cursor = self.store.conn.execute(
                "UPDATE library_items SET category = ? WHERE LOWER(category) = LOWER(?)",
                (destination, source),
            )
            self.store.conn.commit()
            affected = cursor.rowcount
        else:
            rows = self.store.list(limit=10000)
            for row in rows:
                raw_tags = _json_list(row["tags"])
                has_source = any(t.lower() == source.lower() for t in raw_tags)
                if has_source:
                    new_tags = [t for t in raw_tags if t.lower() != source.lower()]
                    if not any(t.lower() == destination.lower() for t in new_tags):
                        new_tags.append(destination)
                    self.store.update(row["id"], tags=json.dumps(new_tags))
                    affected += 1
            try:
                self.store.conn.execute(
                    "UPDATE dashboard_library_collections SET tag = ? WHERE LOWER(tag) = LOWER(?)",
                    (destination, source),
                )
                self.store.conn.commit()
            except Exception:
                pass

        return affected

    def purge_legacy_video_files(self, media_dir: Path | None = None) -> dict[str, int]:
        """Purge all legacy video files (.mp4, .webm, .mov, .mkv) and reset media_path to None."""
        from backend.config import paths
        scan_dir = media_dir or (paths().home / "library" / "media")
        deleted_count = 0
        if scan_dir.is_dir():
            for ext in ("*.mp4", "*.webm", "*.mov", "*.mkv"):
                for p in scan_dir.glob(ext):
                    try:
                        p.unlink(missing_ok=True)
                        deleted_count += 1
                    except Exception as exc:
                        log.debug("could not unlink legacy video file %s: %s", p, exc)

        cursor = self.store.conn.execute(
            "UPDATE library_items SET media_path = NULL WHERE media_path IS NOT NULL"
        )
        self.store.conn.commit()
        cleared_count = cursor.rowcount

        return {"deleted_files": deleted_count, "cleared_rows": cleared_count}

    async def search(self, query: str, *, limit: int | None = 50) -> list[dict]:
        """Find library items by meaning and by keyword, ranked together.

        Searches across titles, notes, private notes, tags, summaries, authors, and URLs,
        blended with vector index matches.
        """
        from backend.library.query import parse_search_query

        query = (query or "").strip()
        if not query:
            return []

        tag_filters, text_tokens = parse_search_query(query)
        out: list[dict] = []
        seen: set[int] = set()

        # 1. SQL keyword search across all library item metadata
        try:
            text_rows = self.store.search_text(query, limit=limit)
            item_ids = [r["id"] for r in text_rows if "id" in r.keys()]
            cols_map = self.store.get_items_collections_batch(item_ids)
            for r in text_rows:
                seen.add(r["id"])
                out.append({
                    **as_dict(r, include_content=False, store=self.store, collections_map=cols_map),
                    "excerpt": r["private_notes"] or r["notes"] or r["summary"] or r["title"],
                    "score": 1.0,
                })
        except Exception:
            pass

        # 2. Vector semantic search (skip on pure #tag queries; enforce active & #tag constraints)
        if text_tokens and (limit is None or len(out) < limit):
            try:
                searcher = SearchService()
                semantic_query = " ".join(text_tokens)
                vec_limit = 1000 if limit is None else max(limit * 2, 10)
                hits = await searcher.search(semantic_query, limit=vec_limit, source="library")
                self.last_search_degraded = searcher.degraded
                if hits:
                    conn = get_connection()
                    placeholders = ",".join("?" * len(hits))
                    rows = conn.execute(
                        "SELECT c.id AS chunk_id, c.document_id FROM document_chunks c"
                        f" WHERE c.id IN ({placeholders})",
                        [hit.chunk_id for hit in hits],
                    ).fetchall()
                    document_for = {row["chunk_id"]: row["document_id"] for row in rows}
                    items = self.store.by_document_ids(sorted({row["document_id"] for row in rows}))
                    active_items = {
                        doc_id: it
                        for doc_id, it in items.items()
                        if not (it["deleted_at"] if "deleted_at" in it.keys() else None)
                    }
                    candidate_ids = [int(it["id"]) for it in active_items.values() if "id" in it.keys()]
                    allowed_tag_ids = (
                        self.store.filter_ids_by_tags(candidate_ids, tag_filters)
                        if tag_filters
                        else None
                    )
                    cols_map = self.store.get_items_collections_batch(candidate_ids)

                    for hit in hits:
                        document_id = document_for.get(hit.chunk_id)
                        item = active_items.get(document_id) if document_id else None
                        if item is None or item["id"] in seen:
                            continue
                        if allowed_tag_ids is not None and item["id"] not in allowed_tag_ids:
                            continue
                        seen.add(item["id"])
                        out.append({
                            **as_dict(item, include_content=False, store=self.store, collections_map=cols_map),
                            "excerpt": _excerpt(hit.content),
                            "score": hit.score,
                        })
                        if limit is not None and len(out) >= limit:
                            break
            except Exception:
                pass

        return out if limit is None else out[:limit]

    async def sweep_unsummarized(self, max_items: int = 50, force: bool = False) -> int:
        """Find items that lack summaries and enrich them sequentially.

        Returns the number of items processed.
        """
        try:
            from backend.config import load_library
            if not load_library().auto_enrich:
                return 0
        except Exception:
            return 0

        from backend.library.enrichment.quota import (
            clear_quota_state,
            is_quota_error,
            is_sweep_paused,
            pause_sweep,
        )

        if force:
            _SWEEP_ATTEMPTS.clear()
            clear_quota_state()
        elif is_sweep_paused():
            return 0

        import time
        now = time.time()

        # Clean up attempts older than 30 minutes so retryable items can be revisited
        expired = [item_id for item_id, t in _SWEEP_ATTEMPTS.items() if now - t > 1800]
        for item_id in expired:
            _SWEEP_ATTEMPTS.pop(item_id, None)

        recent_ids = tuple(_SWEEP_ATTEMPTS.keys())
        rows = self.store.unsummarized(limit=max_items, exclude_ids=recent_ids, include_stale=True)
        if not rows:
            return 0

        processed = 0
        for row in rows:
            if is_sweep_paused():
                log.info("halting auto-enrichment sweep: LLM quota exhausted")
                break
            item_id = row["id"]
            _SWEEP_ATTEMPTS[item_id] = now
            try:
                log.info("auto-enriching library item %d: %s", item_id, row["title"] or "")
                res = await self.enrich(item_id, force=force)
                processed += 1
                note = res.get("enrichment_note") if isinstance(res, dict) else None
                if note and is_quota_error(note):
                    pause_sweep(note)
                    log.warning("halting auto-enrichment sweep on item %d due to quota error: %s", item_id, note)
                    break
            except Exception as exc:
                log.warning("auto-enrichment sweep failed for item %d: %s", item_id, exc)
                if is_quota_error(exc):
                    pause_sweep(exc)
                    log.warning("halting auto-enrichment sweep due to 429 quota error")
                    break
            if is_sweep_paused():
                log.info("halting auto-enrichment sweep: LLM quota exhausted")
                break
            # Gentle throttle between items to prevent rate limiting
            await asyncio.sleep(0.8)

        return processed

    def browse_tags(self, limit: int = 40, cursor: str | None = None, q: str | None = None) -> dict[str, Any]:
        import base64
        from backend.library.query import encode_cursor, escape_like
        from backend.library.tag_utils import parse_raw_tags

        limit = max(1, min(limit, 100))
        where = ["(i.deleted_at IS NULL OR i.deleted_at = '')"]
        params: list[Any] = []
        if q and q.strip():
            q_clean = q.strip().lstrip("#").strip().lower()
            if q_clean:
                where.append("LOWER(t.name) LIKE ? ESCAPE '\\'")
                params.append(f"%{escape_like(q_clean)}%")

        where_clause = " WHERE " + " AND ".join(where)
        sql = f"""
            SELECT MIN(t.id) AS id, LOWER(TRIM(t.name)) AS name, COUNT(DISTINCT i.id) as item_count
            FROM library_tags t
            JOIN library_item_tags it ON it.tag_id = t.id
            JOIN library_items i ON i.id = it.item_id
            {where_clause}
            GROUP BY LOWER(TRIM(t.name))
            HAVING item_count > 0
            ORDER BY item_count DESC, name ASC
        """
        raw_rows = self.store.conn.execute(sql, params).fetchall()
        rows = [r for r in raw_rows if parse_raw_tags(r["name"]) == [r["name"]]]

        cur_data = None
        if cursor and cursor.strip():
            try:
                cur_data = json.loads(base64.urlsafe_b64decode(cursor.strip().encode("ascii")).decode("utf-8"))
            except Exception:
                pass

        start_idx = 0
        if cur_data and cur_data.get("browse") == "tags":
            cur_c = cur_data.get("c", 0)
            cur_n = cur_data.get("n", "")
            for idx, r in enumerate(rows):
                if (r["item_count"] < cur_c) or (r["item_count"] == cur_c and r["name"] > cur_n):
                    start_idx = idx
                    break
            else:
                start_idx = len(rows)

        page = rows[start_idx : start_idx + limit]
        has_more = (start_idx + limit) < len(rows)
        next_cursor = None
        if has_more and page:
            last = page[-1]
            next_cursor = encode_cursor({"browse": "tags", "c": last["item_count"], "n": last["name"]})

        result_items = []
        for r in page:
            tid, tname, cnt = r["id"], r["name"], r["item_count"]
            sample_rows = self.store.conn.execute(
                """
                SELECT i.id, i.thumbnail_path, i.url
                FROM library_item_tags it
                JOIN library_tags lt ON lt.id = it.tag_id
                JOIN library_items i ON i.id = it.item_id
                WHERE LOWER(TRIM(lt.name)) = ? AND (i.deleted_at IS NULL OR i.deleted_at = '')
                ORDER BY COALESCE(i.saved_at, i.created_at) DESC LIMIT 3
                """,
                (tname,),
            ).fetchall()
            samples = [{"item_id": sr[0], "thumbnail_url": f"/api/library/{sr[0]}/thumbnail"} for sr in sample_rows]
            result_items.append({"name": tname, "count": cnt, "sample_items": samples})

        return {"items": result_items, "has_more": has_more, "next_cursor": next_cursor, "total": len(rows)}

    def browse_creators(self, limit: int = 40, cursor: str | None = None, q: str | None = None) -> dict[str, Any]:
        import base64
        from backend.library.query import encode_cursor, escape_like

        limit = max(1, min(limit, 100))
        where = ["(i.deleted_at IS NULL OR i.deleted_at = '')"]
        params: list[Any] = []
        if q and q.strip():
            where.append("LOWER(c.name) LIKE ? ESCAPE '\\'")
            params.append(f"%{escape_like(q.strip().lower())}%")

        where_clause = " WHERE " + " AND ".join(where)
        sql = f"""
            SELECT c.id, c.name, c.platform, c.avatar_url, COUNT(DISTINCT i.id) as item_count
            FROM library_creators c
            JOIN library_items i ON i.creator_id = c.id
            {where_clause}
            GROUP BY c.id
            HAVING item_count > 0
            ORDER BY item_count DESC, LOWER(c.name) ASC, c.id ASC
        """
        rows = self.store.conn.execute(sql, params).fetchall()

        cur_data = None
        if cursor and cursor.strip():
            try:
                cur_data = json.loads(base64.urlsafe_b64decode(cursor.strip().encode("ascii")).decode("utf-8"))
            except Exception:
                pass

        start_idx = 0
        if cur_data and cur_data.get("browse") == "creators":
            cur_c = cur_data.get("c", 0)
            cur_n = str(cur_data.get("n") or "").lower()
            cur_id = cur_data.get("id", 0)
            for idx, r in enumerate(rows):
                r_n = str(r["name"] or "").lower()
                if (r["item_count"] < cur_c) or (
                    r["item_count"] == cur_c and (r_n > cur_n or (r_n == cur_n and r["id"] > cur_id))
                ):
                    start_idx = idx
                    break
            else:
                start_idx = len(rows)

        page = rows[start_idx : start_idx + limit]
        has_more = (start_idx + limit) < len(rows)
        next_cursor = None
        if has_more and page:
            last = page[-1]
            next_cursor = encode_cursor(
                {"browse": "creators", "c": last["item_count"], "n": last["name"], "id": last["id"]}
            )

        result_items = []
        for r in page:
            cid = r["id"]
            sample_rows = self.store.conn.execute(
                """
                SELECT i.id, i.thumbnail_path, i.url
                FROM library_items i
                WHERE i.creator_id = ? AND (i.deleted_at IS NULL OR i.deleted_at = '')
                ORDER BY COALESCE(i.saved_at, i.created_at) DESC LIMIT 3
                """,
                (cid,),
            ).fetchall()
            samples = [{"item_id": sr[0], "thumbnail_url": f"/api/library/{sr[0]}/thumbnail"} for sr in sample_rows]
            result_items.append({
                "id": cid,
                "name": r["name"],
                "platform": r["platform"],
                "avatar_url": r["avatar_url"],
                "count": r["item_count"],
                "sample_items": samples,
            })

        return {"items": result_items, "has_more": has_more, "next_cursor": next_cursor, "total": len(rows)}

    def browse_sources(self, limit: int = 40, cursor: str | None = None, q: str | None = None) -> dict[str, Any]:
        import base64
        from backend.library.query import encode_cursor, escape_like

        limit = max(1, min(limit, 100))
        where = ["(i.deleted_at IS NULL OR i.deleted_at = '')"]
        params: list[Any] = []
        if q and q.strip():
            q_escaped = f"%{escape_like(q.strip().lower())}%"
            where.append("(LOWER(s.host) LIKE ? ESCAPE '\\' OR LOWER(s.name) LIKE ? ESCAPE '\\')")
            params.extend([q_escaped, q_escaped])

        where_clause = " WHERE " + " AND ".join(where)
        sql = f"""
            SELECT s.id, s.host, s.name, s.icon_url, COUNT(DISTINCT i.id) as item_count
            FROM library_sources s
            JOIN library_items i ON i.source_id = s.id
            {where_clause}
            GROUP BY s.id
            HAVING item_count > 0
            ORDER BY item_count DESC, LOWER(s.host) ASC, s.id ASC
        """
        rows = self.store.conn.execute(sql, params).fetchall()

        cur_data = None
        if cursor and cursor.strip():
            try:
                cur_data = json.loads(base64.urlsafe_b64decode(cursor.strip().encode("ascii")).decode("utf-8"))
            except Exception:
                pass

        start_idx = 0
        if cur_data and cur_data.get("browse") == "sources":
            cur_c = cur_data.get("c", 0)
            cur_h = str(cur_data.get("h") or "").lower()
            cur_id = cur_data.get("id", 0)
            for idx, r in enumerate(rows):
                r_h = str(r["host"] or "").lower()
                if (r["item_count"] < cur_c) or (
                    r["item_count"] == cur_c and (r_h > cur_h or (r_h == cur_h and r["id"] > cur_id))
                ):
                    start_idx = idx
                    break
            else:
                start_idx = len(rows)

        page = rows[start_idx : start_idx + limit]
        has_more = (start_idx + limit) < len(rows)
        next_cursor = None
        if has_more and page:
            last = page[-1]
            next_cursor = encode_cursor(
                {"browse": "sources", "c": last["item_count"], "h": last["host"], "id": last["id"]}
            )

        result_items = []
        for r in page:
            sid = r["id"]
            sample_rows = self.store.conn.execute(
                """
                SELECT i.id, i.thumbnail_path, i.url
                FROM library_items i
                WHERE i.source_id = ? AND (i.deleted_at IS NULL OR i.deleted_at = '')
                ORDER BY COALESCE(i.saved_at, i.created_at) DESC LIMIT 3
                """,
                (sid,),
            ).fetchall()
            samples = [{"item_id": sr[0], "thumbnail_url": f"/api/library/{sr[0]}/thumbnail"} for sr in sample_rows]
            result_items.append({
                "id": sid,
                "host": r["host"],
                "name": r["name"],
                "icon_url": r["icon_url"],
                "count": r["item_count"],
                "sample_items": samples,
            })

        return {"items": result_items, "has_more": has_more, "next_cursor": next_cursor, "total": len(rows)}

    def browse_dates(self, limit: int = 40, cursor: str | None = None, tz: str | None = None) -> dict[str, Any]:
        import base64
        from collections import defaultdict
        from datetime import datetime, timezone
        import json
        from zoneinfo import ZoneInfo
        from backend.library.query import encode_cursor

        limit = max(1, min(limit, 100))
        rows = self.store.conn.execute(
            """
            SELECT id, saved_at, created_at, thumbnail_path, url
            FROM library_items
            WHERE (deleted_at IS NULL OR deleted_at = '')
            ORDER BY COALESCE(saved_at, created_at) DESC
            """
        ).fetchall()

        target_tz = None
        if tz and tz.strip():
            try:
                target_tz = ZoneInfo(tz.strip())
            except Exception:
                pass

        groups: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            ts_val = r["saved_at"] or r["created_at"] or "2026-01-01 00:00:00"
            clean = str(ts_val).strip()
            if clean.endswith("Z"):
                clean = clean[:-1] + "+00:00"
            try:
                dt = datetime.fromisoformat(clean)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                if target_tz:
                    dt = dt.astimezone(target_tz)
                period = dt.strftime("%Y-%m")
            except Exception:
                period = clean[:7] if len(clean) >= 7 else "Unknown"

            groups[period].append({
                "item_id": r["id"],
                "thumbnail_url": f"/api/library/{r['id']}/thumbnail",
            })

        sorted_periods = sorted(groups.keys(), reverse=True)

        cur_data = None
        if cursor and cursor.strip():
            try:
                cur_data = json.loads(base64.urlsafe_b64decode(cursor.strip().encode("ascii")).decode("utf-8"))
            except Exception:
                pass

        start_idx = 0
        if cur_data and cur_data.get("browse") == "dates":
            cur_p = cur_data.get("p", "")
            for idx, p in enumerate(sorted_periods):
                if p < cur_p:
                    start_idx = idx
                    break
            else:
                start_idx = len(sorted_periods)

        page_periods = sorted_periods[start_idx : start_idx + limit]
        has_more = (start_idx + limit) < len(sorted_periods)
        next_cursor = None
        if has_more and page_periods:
            next_cursor = encode_cursor({"browse": "dates", "p": page_periods[-1]})

        result_items = []
        for p in page_periods:
            item_list = groups[p]
            try:
                dt_label = datetime.strptime(p, "%Y-%m").strftime("%B %Y")
            except Exception:
                dt_label = p
            result_items.append({
                "period": p,
                "label": dt_label,
                "count": len(item_list),
                "sample_items": item_list[:3],
            })

        return {"items": result_items, "has_more": has_more, "next_cursor": next_cursor, "total": len(sorted_periods)}



def _rating(value: object) -> int | None:
    if value in (None, ""):
        return None
    try:
        number = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return min(5, max(1, number))


def _excerpt(content: str, *, limit: int = 320) -> str:
    text = " ".join(content.split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def describe(item: dict) -> str:
    """One line about an item, for a model reading a tool result.

    Category and tags are part of the line because they are what the user
    asks in. "Which movies have I saved" is answered by `category=movie` or
    `tag=cinema`, and a result that printed neither left the model unable to
    see the classification it had just filtered on -- or to group by it when
    it had not. Half this library's titles are an emoji and nothing else; the
    tags are the only readable thing about those rows.
    """
    bits = [item["title"]]
    if item.get("author"):
        bits.append(f"by {item['author']}")
    facts = [item["kind"]]
    if item.get("category"):
        facts.append(item["category"])
    facts.append(f"logged {item['consumed_on']}")
    bits.append(f"({', '.join(facts)})")
    tags = item.get("tags")
    if tags:
        bits.append(f"[{', '.join(tags)}]")
    if item.get("capture_note"):
        bits.append(f"-- {item['capture_note']}")
    return " ".join(bits)
