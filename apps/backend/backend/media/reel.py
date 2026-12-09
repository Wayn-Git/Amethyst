"""Getting a reel out of a permalink, when Meta's API will not give you one.

The API route (`backend/instagram/`) is the right one and stays the default the
moment it is available. It is not available on an unpublished Meta app: no
webhook fires, and `/me/conversations` answers `{"data": []}` rather than an
error, which is the worst shape a refusal can take. Publishing needs Business
verification, which has a multi-day clock on it.

So this is the other door. Instagram's own share sheet hands you a permalink;
yt-dlp turns that permalink into the video and its caption. What that buys over
the direct-message route is worth stating, because it is more rather than less:

| | DM'd reel, via the API | permalink, via here |
|---|---|---|
| caption | **none** | yes |
| permalink | **none** | yes, it is the input |
| author | none | yes |
| video | expiring CDN link | yes |

Two costs, both real:

* **This reads a public page rather than calling an API.** That is against
  Instagram's terms even for personal use. It is a deliberate choice made
  with that stated, not an oversight.
* **It needs the browser's cookies.** Instagram stopped serving reel pages
  anonymously; yt-dlp's own issue tracker is a long queue of people finding
  that out. `cookies_from_browser` names a browser this machine has, and the
  cookies are read at fetch time and never copied anywhere.

It breaks whenever Instagram changes their page. When it does, the failure is a
sentence on the item saying so -- the library's existing rule -- not a lost
capture.
"""

from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

#: A post, a reel or a TV permalink. Mirrors `webhook._PERMALINK`, which matches
#: the same thing inside a delivery payload.
PERMALINK = re.compile(
    r"^https?://(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|reels|tv|share)(?:/[A-Za-z0-9_\-]+)+/?",
    re.IGNORECASE,
)

#: Browsers yt-dlp can read a session out of. Anything else is refused rather
#: than passed through, so a typo is an error here and not a stack trace inside
#: yt-dlp four seconds later.
BROWSERS = ("firefox", "chrome", "chromium", "brave", "edge", "opera", "vivaldi", "safari")

DEFAULT_TIMEOUT = 180.0


class ReelError(RuntimeError):
    """The reel could not be fetched. Carries a sentence fit to show someone."""


@dataclass(frozen=True)
class Reel:
    """What a permalink gave up. Every field may be empty except `url`."""

    url: str
    title: str
    caption: str
    author: str
    duration: float | None
    thumbnail_url: str | None
    video_path: Path | None
    slide_urls: list[str] = field(default_factory=list)
    direct_video_url: str | None = None
    hashtags: list[str] = field(default_factory=list)
    tagged_location: str | None = None
    pinned_comment: str | None = None

    @property
    def has_text(self) -> bool:
        return bool(self.caption.strip())


def is_reel_url(url: str | None) -> bool:
    if not url:
        return False
    clean = str(url).strip()
    if not clean.startswith("http://") and not clean.startswith("https://"):
        clean = "https://" + clean.lstrip("/")
    base = clean.split("?")[0].split("#")[0]
    return bool(PERMALINK.match(base))


def yt_dlp_missing() -> str | None:
    """Why this cannot run, or None. Never raises -- it is asked on a status page."""
    try:
        import yt_dlp  # noqa: F401
        return None
    except ImportError:
        pass

    import sys
    from pathlib import Path

    # Check local workspace .venv if running outside the virtual environment
    venv_site = Path(__file__).resolve().parents[2] / ".venv" / "lib"
    if venv_site.is_dir():
        for sp in venv_site.glob("python*/site-packages"):
            if sp.is_dir() and str(sp) not in sys.path:
                sys.path.insert(0, str(sp))
                try:
                    import yt_dlp  # noqa: F401
                    return None
                except ImportError:
                    pass

    return "yt-dlp is not installed, so Instagram links cannot be opened"


def _options(dest: Path | None, cookies_from_browser: str | None,
             cookie_file: str | None) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        # Instagram serves a login wall to anonymous requests and yt-dlp falls
        # back to the embed page, which carries the video but drops the caption.
        # Better to get the poor version than nothing.
        "ignoreerrors": True,
        "socket_timeout": 30,
        "retries": 2,
    }
    if dest is None:
        opts["skip_download"] = True
    else:
        opts["outtmpl"] = str(dest.with_suffix("")) + ".%(ext)s"
        # One file. A reel is never a playlist and merging needs ffmpeg twice.
        opts["format"] = "mp4/best[ext=mp4]/best"
    if cookies_from_browser:
        if cookies_from_browser not in BROWSERS:
            raise ReelError(
                f"'{cookies_from_browser}' is not a browser yt-dlp can read."
                f" One of: {', '.join(BROWSERS)}"
            )
        opts["cookiesfrombrowser"] = (cookies_from_browser,)
    if cookie_file:
        opts["cookiefile"] = cookie_file
    return opts


def _describe(exc: Exception) -> str:
    """Turn yt-dlp's message into one somebody can act on."""
    text = str(exc)
    lowered = text.lower()
    if "login required" in lowered or "rate-limit" in lowered or "not available" in lowered:
        return (
            "Instagram would not serve this page without being signed in."
            " Set a browser in Settings so the reel can be opened with your own session."
        )
    if "cookies" in lowered and "database" in lowered:
        return (
            "the browser's cookie database could not be read."
            " Close the browser and try again, or export a cookies.txt instead."
        )
    if "private" in lowered:
        return "this account is private, so the reel cannot be opened"
    return f"Instagram did not give this up: {text[:200]}"


def _pick(info: dict[str, Any]) -> dict[str, Any]:
    """The one entry that matters. A carousel comes back as a playlist."""
    if info.get("_type") == "playlist" and info.get("entries"):
        entries = [e for e in info["entries"] if e]
        if entries:
            # In Instagram carousels, the caption (description) and author 
            # are on the playlist level, not the individual item.
            picked = dict(entries[0])
            picked["description"] = info.get("description") or picked.get("description")
            picked["title"] = info.get("title") or picked.get("title")
            picked["uploader"] = info.get("uploader") or picked.get("uploader")
            return picked
        return info
    return info


def _to_reel(
    url: str,
    info: dict[str, Any],
    raw_info: dict[str, Any] | None,
    video: Path | None,
) -> Reel:
    # `description` is the caption. `title` is often the caption's first line
    # with the username bolted on, so the caption is the better source and the
    # title is the fallback rather than the other way round.
    caption = (
        info.get("description")
        or (raw_info.get("description") if raw_info else None)
        or ""
    ).strip()
    raw_title = (
        info.get("title")
        or (raw_info.get("title") if raw_info else None)
        or ""
    ).strip()
    author = (
        info.get("uploader")
        or info.get("channel")
        or (raw_info.get("uploader") if raw_info else None)
        or (raw_info.get("channel") if raw_info else None)
        or info.get("uploader_id")
        or ""
    ).strip()

    def _best_thumb_url(thumbs: list[dict[str, Any]] | None) -> str | None:
        valid = [t for t in (thumbs or []) if isinstance(t, dict) and t.get("url")]
        if not valid:
            return None

        def _thumb_rank(item: tuple[int, dict[str, Any]]) -> tuple[int, int, int, int]:
            idx, t = item
            explicit_area = int(t.get("width") or 0) * int(t.get("height") or 0)
            url_str = str(t.get("url") or "")
            m_dim = re.search(r"(?:_|/)[sp](\d{2,5})x(\d{2,5})(?:[&_/.]|$)", url_str)
            is_cropped = bool(re.search(r"stp=c\d+\.\d+\.", url_str))
            if explicit_area > 0:
                area = explicit_area
            elif m_dim:
                area = int(m_dim.group(1)) * int(m_dim.group(2))
            else:
                # Instagram omits sWxH / pWxH on the full-resolution original URL.
                area = 100_000_000 if not is_cropped else 0
            return (
                area,
                0 if is_cropped else 1,
                int(t.get("preference") or 0),
                idx,
            )

        _, best = max(enumerate(valid), key=_thumb_rank)
        return best.get("url")

    # Collect slide URLs from raw_info or info
    slide_urls: list[str] = []
    source_for_slides = raw_info or info
    if source_for_slides.get("entries"):
        for entry in source_for_slides["entries"]:
            if not isinstance(entry, dict):
                continue
            best_entry_thumb = _best_thumb_url(entry.get("thumbnails"))
            if best_entry_thumb:
                slide_urls.append(best_entry_thumb)
            elif entry.get("url"):
                slide_urls.append(entry["url"])
            elif entry.get("thumbnail"):
                slide_urls.append(entry["thumbnail"])
    elif source_for_slides.get("thumbnails"):
        best_slide = _best_thumb_url(source_for_slides.get("thumbnails"))
        if best_slide:
            slide_urls.append(best_slide)

    best_info_thumb = _best_thumb_url(info.get("thumbnails")) or _best_thumb_url(
        raw_info.get("thumbnails") if raw_info else None
    )
    thumbnail_url = (
        best_info_thumb
        or (slide_urls[0] if slide_urls else None)
        or info.get("thumbnail")
        or (raw_info.get("thumbnail") if raw_info else None)
    )

    direct_video_url = None
    formats = (info.get("formats") if info else None) or (raw_info.get("formats") if raw_info else None) or []
    if formats:
        mp4_formats = [
            f.get("url") for f in formats
            if isinstance(f, dict) and f.get("url") and (f.get("ext") == "mp4" or "mp4" in str(f.get("format_id", "")))
        ]
        if mp4_formats:
            direct_video_url = mp4_formats[-1]

    title = _title_from(caption) or raw_title or "an Instagram post"
    duration = info.get("duration") or (raw_info.get("duration") if raw_info else None)

    # Extract hashtags, location and pinned comment
    raw_tags = (info.get("tags") if info else None) or (raw_info.get("tags") if raw_info else None) or []
    extracted_hashtags = [t.lstrip("#") for t in raw_tags if isinstance(t, str)]
    if not extracted_hashtags and caption:
        extracted_hashtags = re.findall(r"#([a-zA-Z0-9_\u00c0-\u017e]+)", caption)

    loc = (info.get("location") if info else None) or (raw_info.get("location") if raw_info else None)
    tagged_location = loc.get("name") if isinstance(loc, dict) else (str(loc) if loc else None)

    comments = (info.get("comments") if info else None) or (raw_info.get("comments") if raw_info else None) or []
    pinned_comment = None
    if comments and isinstance(comments, list):
        for c in comments:
            if isinstance(c, dict) and (c.get("is_pinned") or c.get("pinned")):
                pinned_comment = c.get("text") or c.get("comment")
                break
        if not pinned_comment and comments:
            top = comments[0]
            if isinstance(top, dict):
                pinned_comment = top.get("text") or top.get("comment")

    return Reel(
        url=info.get("webpage_url") or (raw_info.get("webpage_url") if raw_info else None) or url,
        title=title[:400],
        caption=caption,
        author=author,
        duration=float(duration) if isinstance(duration, (int, float)) else None,
        thumbnail_url=thumbnail_url,
        video_path=video,
        slide_urls=slide_urls,
        direct_video_url=direct_video_url,
        hashtags=extracted_hashtags,
        tagged_location=tagged_location,
        pinned_comment=pinned_comment,
    )


def _title_from(caption: str) -> str:
    """A title out of a caption: its first line, trimmed. Same rule as the API route."""
    first = caption.strip().splitlines()[0].strip() if caption.strip() else ""
    if len(first) <= 90:
        return first
    return first[:87].rsplit(" ", 1)[0] + "…"


def _found_file(dest: Path) -> Path | None:
    """What yt-dlp actually wrote. The extension is its decision, not ours."""
    stem = dest.with_suffix("").name
    for path in sorted(dest.parent.glob(f"{stem}.*")):
        if path.is_file() and path.stat().st_size > 0:
            return path
    return None


def _fetch_blocking(url: str, dest: Path | None, opts: dict[str, Any]) -> Reel:
    import yt_dlp
    from yt_dlp.extractor.instagram import InstagramIE

    # InstagramIE raises ExtractorError('There is no video in this post') for photo
    # posts and image carousels because formats is empty. We temporarily hook _real_extract
    # to provide a photo format fallback so metadata, captions, and slides extract cleanly.
    orig_extract = getattr(InstagramIE, "_real_extract", None)
    if orig_extract:
        def _extract_with_photos(self, ie_url: str):
            orig_raise = self.raise_no_formats
            self.raise_no_formats = lambda msg, expected=True, video_id=None: None
            try:
                res = orig_extract(self, ie_url)
                if res and not res.get("formats"):
                    thumb = res.get("thumbnail") or (
                        res["thumbnails"][-1]["url"] if res.get("thumbnails") else ""
                    )
                    res["formats"] = [{"format_id": "photo", "url": thumb, "ext": "jpg"}]
                return res
            finally:
                self.raise_no_formats = orig_raise

        InstagramIE._real_extract = _extract_with_photos

    raw_info: dict[str, Any] | None = None
    info: dict[str, Any] | None = None
    had_browser_cookies = bool(opts.get("cookiesfrombrowser"))

    def _run_extract(current_opts):
        nonlocal raw_info, info
        with yt_dlp.YoutubeDL(current_opts) as ydl:
            try:
                raw_info = ydl.extract_info(url, download=False, process=False)
            except Exception as exc:
                log.debug("raw extraction failed for %s: %s", url, exc)

            try:
                info = ydl.extract_info(url, download=dest is not None)
            except Exception as exc:
                if not raw_info:
                    raise exc
                log.debug("processed download failed for %s: %s", url, exc)

    try:
        try:
            _run_extract(opts)
        except Exception as exc:
            if had_browser_cookies:
                log.info("browser cookies failed for %s (%s); retrying anonymously", url, exc)
                anon_opts = {k: v for k, v in opts.items() if k != "cookiesfrombrowser"}
                try:
                    _run_extract(anon_opts)
                except Exception as retry_exc:
                    raise ReelError(_describe(retry_exc)) from retry_exc
            else:
                raise ReelError(_describe(exc)) from exc
    except ReelError:
        raise
    except Exception as exc:
        raise ReelError(_describe(exc)) from exc
    finally:
        if orig_extract:
            InstagramIE._real_extract = orig_extract

    if not info and not raw_info:
        raise ReelError("Instagram returned nothing for this link")

    picked = _pick(info) if info else (raw_info or {})
    found_media = _found_file(dest) if dest is not None else None
    video_path = (
        found_media
        if (found_media and found_media.suffix.lower() in (".mp4", ".mov", ".webm", ".mkv"))
        else None
    )
    return _to_reel(url, picked, raw_info, video_path)


def _fetch_embed_fallback(url: str, dest: Path | None = None) -> Reel:
    """Fallback extractor using Instagram's public captioned embed endpoint."""
    import html
    import json
    import urllib.request

    clean = url.strip()
    if not clean.startswith("http://") and not clean.startswith("https://"):
        clean = "https://" + clean.lstrip("/")

    base = clean.split("?")[0].split("#")[0]
    m = re.search(r"/(?:reel|reels|p|tv|share)(?:/(?:reel|p|tv))?/([A-Za-z0-9_-]+)", base)
    if not m:
        raise ReelError("Could not parse Instagram shortcode")
    shortcode = m.group(1)
    embed_url = f"https://www.instagram.com/p/{shortcode}/embed/captioned/"

    req = urllib.request.Request(
        embed_url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
                "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            content = resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        raise ReelError(f"Instagram embed could not be reached: {exc}") from exc

    caption = ""
    m_cap = re.search(
        r'"edge_media_to_caption":\s*\{"edges":\s*\[\{"node":\s*\{"text":\s*"(.*?)"\}\}\]',
        content,
    )
    if m_cap:
        try:
            caption = json.loads('"' + m_cap.group(1) + '"')
        except Exception:
            caption = m_cap.group(1)

    if not caption:
        m_div = re.search(r'<div class="Caption">(.*?)</div>', content, re.DOTALL)
        if m_div:
            c_text = re.sub(r"<[^>]+>", " ", m_div.group(1))
            caption = html.unescape(c_text).strip()

    author = ""
    m_user = re.search(r'class="CaptionUsername"[^>]*>([^<]+)</a>', content)
    if m_user:
        author = m_user.group(1).strip()
    if not author:
        m_owner = re.search(r'"owner":\s*\{[^}]*"username":\s*"([^"]+)"', content)
        if m_owner:
            author = m_owner.group(1).strip()

    thumb = ""
    slide_urls: list[str] = []
    seen_slides: set[str] = set()
    for m_s in re.finditer(r'"display_url":\s*"([^"]+)"', content):
        s_url = m_s.group(1).replace(r"\u0026", "&").replace(r"\/", "/")
        if s_url.startswith("http") and s_url not in seen_slides:
            seen_slides.add(s_url)
            slide_urls.append(s_url)
    if slide_urls:
        thumb = slide_urls[0]
    else:
        for m_img in re.finditer(r'<img [^>]*class="EmbeddedMediaImage"[^>]*src="([^"]+)"', content):
            s_url = html.unescape(m_img.group(1))
            if s_url.startswith("http") and s_url not in seen_slides:
                seen_slides.add(s_url)
                slide_urls.append(s_url)
        if slide_urls:
            thumb = slide_urls[0]

    video_url = ""
    m_video = re.search(r'"video_url":\s*"([^"]+)"', content)
    if m_video:
        video_url = m_video.group(1).replace(r"\u0026", "&").replace(r"\/", "/")

    clean_caption = caption.strip()
    if author and clean_caption.lower().startswith(author.lower()):
        clean_caption = clean_caption[len(author) :].strip()

    first_line = clean_caption.splitlines()[0].strip() if clean_caption else f"Instagram Reel {shortcode}"
    title = (
        first_line[:90]
        if len(first_line) <= 90
        else first_line[:87].rsplit(" ", 1)[0] + "…"
    )

    if dest is not None and thumb:
        try:
            t_req = urllib.request.Request(thumb, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(t_req, timeout=12) as t_resp:
                dest.write_bytes(t_resp.read())
        except Exception as exc:
            log.debug("downloading fallback thumbnail failed: %s", exc)

    return Reel(
        url=f"https://www.instagram.com/reel/{shortcode}/",
        title=title or f"Instagram Reel {shortcode}",
        caption=clean_caption,
        author=author,
        duration=None,
        thumbnail_url=thumb or None,
        video_path=None,
        slide_urls=slide_urls,
        direct_video_url=video_url or None,
        hashtags=re.findall(r"#(\w+)", clean_caption),
    )


async def fetch_reel(
    url: str,
    dest: Path | None = None,
    *,
    cookies_from_browser: str | None = None,
    cookie_file: str | None = None,
    timeout: float = DEFAULT_TIMEOUT,
) -> Reel:
    """Open a permalink. `dest` None means metadata only, no download.

    Tries yt-dlp first; if yt-dlp encounters errors or is missing, seamlessly
    falls back to Instagram's public captioned embed extraction.
    """
    clean_url = url.strip()
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = "https://" + clean_url.lstrip("/")

    if not is_reel_url(clean_url):
        raise ReelError("that is not an Instagram post or reel link")

    if not yt_dlp_missing():
        opts = _options(dest, cookies_from_browser, cookie_file)
        try:
            return await asyncio.wait_for(
                asyncio.to_thread(_fetch_blocking, clean_url, dest, opts), timeout=timeout
            )
        except Exception as exc:
            log.info("yt-dlp extraction failed for %s (%s); trying captioned embed", clean_url, exc)

    try:
        return await asyncio.wait_for(
            asyncio.to_thread(_fetch_embed_fallback, clean_url, dest), timeout=timeout
        )
    except Exception as exc:
        raise ReelError(f"Instagram did not answer: {exc}") from exc
