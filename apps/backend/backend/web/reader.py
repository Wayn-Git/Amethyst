"""Fetching a page and reducing it to text and metadata.

This used to live inside the `fetch_url` tool. It moved out when a second caller
appeared -- capturing an article into the library -- because the two must not
drift: the tool and the capture path should agree about what a page says, what
it is called, and which addresses are refused.

Two things are fixed here that the tool got wrong on its own:

**Redirects are followed by hand.** `fetch_url` validated the URL and then
handed httpx `follow_redirects=True`, which checks nothing after the first hop.
A public address that answers `302 Location: http://169.254.169.254/…` was
fetched and its body handed to the model. Every hop is checked here.

**The text is bounded before it is chunked, not only before it is stored.** A
2MB page is roughly 1,250 chunks and 40 embedding batches; a capture that takes
minutes inside one POST is indistinguishable from a hang.

What this is not: a readability algorithm. It strips a page to its text and
keeps line structure. It does not score paragraphs, find the "main" article, or
guess at anything the page did not say about itself -- a missing author is
missing, not inferred.
"""

from __future__ import annotations

import asyncio
import html
import json
import logging
import re
from dataclasses import dataclass
from urllib.parse import quote, unquote, urljoin, urlparse

import httpx

from backend.mcp.ssrf import UnsafeURL, check_url_async

log = logging.getLogger(__name__)

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Ch-Ua": '"Chromium";v="131", "Not_A Brand";v="24"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"Windows"',
}
MAX_PAGE_BYTES = 2_000_000
#: The text kept after reduction. Well above a long article or documentation page,
#: well below the point where scraping explodes model context and rate limit quotas.
MAX_TEXT_CHARS = 24_000
MAX_REDIRECTS = 10
DEFAULT_TIMEOUT = 25.0

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "music.youtube.com"}
OEMBED_URL = "https://www.youtube.com/oembed?url={url}&format=json"


class FetchError(RuntimeError):
    """The page could not be read. Carries a sentence fit to show someone."""


@dataclass(frozen=True)
class FetchedPage:
    url: str
    final_url: str
    title: str
    text: str
    site: str | None = None
    author: str | None = None
    published_on: str | None = None
    content_type: str = ""
    truncated: bool = False
    image: str | None = None
    #: Why the text is thin or absent, when it is. Empty when nothing is amiss.
    note: str = ""

    @property
    def word_count(self) -> int:
        return len(self.text.split())


_SCRIPTS = re.compile(
    r"<(script|style|noscript|template|svg|head)[^>]*>.*?</\1>", re.DOTALL | re.IGNORECASE
)
_CHROME = re.compile(r"<(nav|header|footer|aside|form)[^>]*>.*?</\1>", re.DOTALL | re.IGNORECASE)
_BLOCK_END = re.compile(r"</(p|div|section|article|li|h[1-6]|tr|blockquote)>", re.IGNORECASE)
_BR = re.compile(r"<br\s*/?>", re.IGNORECASE)
_TAGS = re.compile(r'<(?:[^>"\']+|"[^"\r\n]*"|\'[^\'\r\n]*\')+>|[^>]*>')
_DANGLING_TAG_ATTR = re.compile(r'(?:^|\n)[^\n]{0,120}(?:\[&>svg\]|data-layout-|supports-\[height:1cap\])[^\n]*', re.IGNORECASE)
_COMMENTS = re.compile(r"<!--.*?-->", re.DOTALL)
_BLANK_RUN = re.compile(r"\n{3,}")

_AUTHWALL_MARKERS = (
    "agree & join linkedin",
    "new to linkedin? join now",
    "linkedin password (6+ characters)",
    "security verification continue with google",
    "sign in to view more",
    "just a moment...\nenable javascript and cookies",
    "verify you are human",
    "anthropic pbc | 사업자등록번호",
    "continue with google\ncontinue with email\nclaude",
)


def is_authwall_text(text: str, url: str = "") -> str | None:
    """Return a short reason string when scraped text is an auth/bot wall, else None."""
    low = (text or "").lower()
    if not low.strip():
        return None
    for marker in _AUTHWALL_MARKERS:
        if marker in low:
            return marker
    host = (urlparse(url).hostname or "").lower() if url else ""
    if "linkedin.com" in host and ("skip to main content" in low or "user agreement" in low and "cookie policy" in low):
        return "linkedin_authwall"
    return None


def linkedin_slug_title(url: str) -> str | None:
    """Derive a clean readable name or title from a LinkedIn URL slug."""
    parsed = urlparse(url or "")
    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) >= 2 and parts[0] in ("in", "company", "school", "showcase"):
        slug = unquote(parts[1])
        slug = re.sub(r"-[0-9a-f]{6,}$", "", slug)
        slug = re.sub(r"-\d{5,}$", "", slug)
        words = [w.capitalize() if w.islower() else w for w in slug.split("-") if w]
        if words:
            return " ".join(words)
    return None


def is_generic_brand_icon(image_url: str | None) -> bool:
    """True when an image URL is only a small generic site icon/favicon rather than content media."""
    low = (image_url or "").lower()
    if not low:
        return False
    return any(
        tok in low
        for tok in (
            "google.com/s2/favicons",
            "favicon.ico",
            "favicon-",
            "/favicons/",
            "static.licdn.com/aero-v1/sc/h/",
            "static.licdn.com/scds/",
            "apple-touch-icon",
        )
    )


def reduce_html(page: str) -> str:
    """Strip a page down to its text, keeping line structure."""
    text = _COMMENTS.sub(" ", page)
    text = _SCRIPTS.sub(" ", text)
    # Navigation and footers are the same words on every page of a site, so they
    # dominate a keyword index and say nothing about the article.
    text = _CHROME.sub(" ", text)
    text = _BLOCK_END.sub("\n", text)
    text = _BR.sub("\n", text)
    text = _TAGS.sub("", text)
    text = html.unescape(text)
    text = _DANGLING_TAG_ATTR.sub("", text)
    lines = [line.strip() for line in text.splitlines()]
    return _BLANK_RUN.sub("\n\n", "\n".join(line for line in lines if line))


_TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.DOTALL | re.IGNORECASE)
_META = re.compile(r"<meta\s+([^>]+?)/?>", re.IGNORECASE)
_ATTR = re.compile(r"""(\w[\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))""")

#: meta keys worth reading, mapped to the field they answer. Only what a page
#: states about itself: nothing here is inferred from the body.
_META_KEYS = {
    "og:title": "title",
    "twitter:title": "title",
    "og:site_name": "site",
    "author": "author",
    "article:author": "author",
    "og:article:author": "author",
    "twitter:creator": "author",
    "citation_author": "author",
    "article:published_time": "published_on",
    "og:article:published_time": "published_on",
    "citation_publication_date": "published_on",
    "date": "published_on",
    "og:description": "description",
    "description": "description",
    "og:image": "image",
    "og:image:url": "image",
    "og:image:secure_url": "image",
    "twitter:image": "image",
    "twitter:image:src": "image",
    "image": "image",
    "thumbnail": "image",
}

_LINK_IMG = re.compile(
    r"""<link\s+[^>]*rel=["'](?:image_src|apple-touch-icon|icon)["'][^>]*href=["']([^"']+)["']""",
    re.IGNORECASE,
)
_LINK_IMG2 = re.compile(
    r"""<link\s+[^>]*href=["']([^"']+)["'][^>]*rel=["'](?:image_src|apple-touch-icon|icon)["']""",
    re.IGNORECASE,
)
_ISO_DAY = re.compile(r"(\d{4}-\d{2}-\d{2})")


def extract_metadata(page: str) -> dict[str, str]:
    """Title, site, author and publication date, as the page declares them."""
    found: dict[str, str] = {}

    for raw in _META.findall(page[:400_000]):
        attrs = {
            m.group(1).lower(): html.unescape(m.group(2) or m.group(3) or m.group(4) or "")
            for m in _ATTR.finditer(raw)
        }
        key = (attrs.get("property") or attrs.get("name") or attrs.get("itemprop") or "").lower()
        value = (attrs.get("content") or "").strip()
        field = _META_KEYS.get(key)
        if field and value and field not in found:
            found[field] = value

    if "title" not in found:
        match = _TITLE.search(page)
        if match:
            found["title"] = html.unescape(_TAGS.sub("", match.group(1))).strip()

    if "published_on" in found:
        # Keep the day only. A page states a timestamp in whatever zone it likes,
        # and converting one we were not told the zone of would be a guess.
        day = _ISO_DAY.search(found["published_on"])
        found["published_on"] = day.group(1) if day else ""
        if not found["published_on"]:
            del found["published_on"]

    if "image" not in found:
        m_img = _LINK_IMG.search(page[:200_000]) or _LINK_IMG2.search(page[:200_000])
        if m_img:
            found["image"] = html.unescape(m_img.group(1)).strip()

    return {k: v for k, v in found.items() if v}


def is_youtube(url: str) -> bool:
    return (urlparse(url).hostname or "").lower() in YOUTUBE_HOSTS


PINTEREST_HOSTS = {"pinterest.com", "www.pinterest.com", "pin.it"}
PINTEREST_OEMBED_URL = "https://www.pinterest.com/oembed.json?url={url}"


def is_pinterest(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    return host == "pin.it" or host == "pinterest.com" or host.endswith(".pinterest.com") or "pinterest." in host


async def pinterest_oembed(url: str, *, timeout: float = 10.0) -> dict[str, str] | None:
    """Fetch pin title, author, and high-res thumbnail via Pinterest's public oEmbed."""
    try:
        async with httpx.AsyncClient(headers=DEFAULT_HEADERS, timeout=timeout, follow_redirects=True) as client:
            resp = await client.get(PINTEREST_OEMBED_URL.format(url=quote(url, safe="")))
            if resp.status_code == 200:
                data = resp.json()
                title = (data.get("title") or "").strip()
                author = (data.get("author_name") or "").strip()
                thumb = (data.get("thumbnail_url") or "").strip()
                if thumb:
                    thumb = thumb.replace("/236x/", "/736x/")
                return {
                    "title": title or "Pinterest Pin",
                    "author": author or None,
                    "site": "Pinterest",
                    "thumbnail_url": thumb or None,
                }
    except Exception as exc:
        log.debug("Pinterest oEmbed failed for %s: %s", url, exc)
    return None


THREADS_HOSTS = {"threads.net", "www.threads.net", "threads.com", "www.threads.com"}
THREADS_OEMBED_URLS = (
    "https://graph.threads.com/oembed?url={url}",
    "https://graph.threads.net/oembed?url={url}",
)


def is_threads(url: str) -> bool:
    """A threads.net or threads.com link."""
    host = (urlparse(url).hostname or "").lower()
    return host in THREADS_HOSTS or any(host.endswith(f".{h}") for h in THREADS_HOSTS)


async def threads_oembed(url: str, *, timeout: float = 10.0) -> dict[str, Any] | None:
    """Fetch post text, author, and embed metadata via Threads' oEmbed API or rendered reader fallback."""
    clean_url = re.sub(r"^https?://(?:www\.)?threads\.com", "https://www.threads.net", url)
    author = None
    m_author = re.search(r"/@([A-Za-z0-9_.-]+)", clean_url)
    if m_author:
        author = m_author.group(1)

    clean_text = ""
    thumb: str | None = None
    slide_urls: list[str] = []

    # Attempt 1: Tokenless public oEmbed API
    for endpoint in (
        "https://graph.threads.net/v1.0/oembed?url={url}",
        "https://graph.threads.com/v1.0/oembed?url={url}",
        *THREADS_OEMBED_URLS,
    ):
        try:
            target = endpoint.format(url=quote(clean_url, safe=""))
            async with httpx.AsyncClient(timeout=min(timeout, 6.0), follow_redirects=True) as client:
                resp = await client.get(target, headers=DEFAULT_HEADERS)
            if resp.status_code == 200:
                data = resp.json()
                raw_html = data.get("html") or ""
                # Strip HTML tags
                raw_extracted = re.sub(r"<[^>]+>", " ", raw_html)
                raw_extracted = " ".join(raw_extracted.split())
                raw_extracted = re.sub(r"\s*View on Threads\s*", "", raw_extracted, flags=re.IGNORECASE).strip()
                if raw_extracted:
                    clean_text = raw_extracted
                if not author and data.get("author_name"):
                    author = str(data["author_name"]).strip()
                if data.get("thumbnail_url"):
                    thumb = str(data["thumbnail_url"]).strip()
                if clean_text:
                    break
        except Exception as exc:
            log.debug("Threads oEmbed failed for %s via %s: %s", clean_url, endpoint, exc)

    # Attempt 2: Rendered Reader fallback when oEmbed provides no text (only SVG logo)
    if not clean_text or len(clean_text) < 5:
        try:
            from backend.web.jina import fetch_rendered
            rendered_page = await fetch_rendered(clean_url, timeout=timeout)
            if rendered_page and rendered_page.text:
                full_md = rendered_page.text
                # Match post text right under date link or # [Thread]
                m_post = re.search(
                    r"\[\d{2}/\d{2}/\d{2,4}\]\(https?://[^\)]+/post/[^\)]+\)\s*\n\s*\n(.*?)(?:\n\s*\n\d+(?:\.\d+)?[KMBkmb]?|\Z)",
                    full_md,
                    re.DOTALL,
                )
                if m_post:
                    clean_text = m_post.group(1).strip()
                else:
                    m2 = re.search(r"#\s*\[Thread\][^\n]*\n(.*?)(?:\n\s*\n\d+(?:\.\d+)?[KMBkmb]?|\Z)", full_md, re.DOTALL)
                    if m2:
                        lines = [l.strip() for l in m2.group(1).splitlines() if l.strip() and not l.startswith("![") and not l.startswith("[")]
                        clean_text = " ".join(lines[:6])

                # Extract post images
                all_imgs = re.findall(r"!\[(.*?)\]\((https?://[^\)]+)\)", full_md)
                post_imgs = [img for alt, img in all_imgs if "profile picture" not in alt.lower() and "profile_pic" not in img and "rsrc.php" not in img]
                if post_imgs:
                    thumb = post_imgs[0]
                    slide_urls = post_imgs
                elif all_imgs and not thumb:
                    thumb = all_imgs[0][1]
        except Exception as exc:
            log.debug("Threads rendered reader fallback failed for %s: %s", url, exc)

    if not clean_text and not author and not thumb:
        return None

    title = f"Thread by @{author}" if author else "Threads Post"
    if clean_text:
        first_line = clean_text.splitlines()[0][:90].strip()
        title = f"@{author}: {first_line}" if author else first_line

    return {
        "title": title,
        "author": author or None,
        "site": "threads.net",
        "text": clean_text,
        "thumbnail_url": thumb,
        "slide_urls": slide_urls,
    }


#: X serves a JavaScript shell to an ordinary fetch, so a captured link has
#: historically landed as a title-less row with no text -- findable by neither
#: its content nor its title. The hosts the reader (`backend/web/social.py`)
#: owns are the same ones checked here.
X_HOSTS = {"x.com", "twitter.com", "mobile.twitter.com"}
X_OEMBED_URL = "https://publish.twitter.com/oembed?url={url}"
X_OEMBED_V2_URL = "https://publish.x.com/oembed?url={url}"


def is_x_post(url: str) -> bool:
    """An x.com/twitter.com link. Statuses and profiles alike; the oEmbed
    endpoint sorts out which is which, and a non-post answers None."""
    return (urlparse(url).hostname or "").lower() in X_HOSTS


def _tweet_token(tweet_id: str) -> str:
    """Calculate syndication token for public tweet fetch."""
    import math
    try:
        val = (float(tweet_id) / 1e15) * math.pi
        chars = "0123456789abcdefghijklmnopqrstuvwxyz"
        int_part = int(val)
        frac_part = val - int_part
        res = []
        if int_part > 0:
            temp = int_part
            s = []
            while temp > 0:
                s.append(chars[temp % 36])
                temp //= 36
            res.extend(reversed(s))
        for _ in range(16):
            frac_part *= 36
            d = int(frac_part)
            res.append(chars[d])
            frac_part -= d
        raw = "".join(res)
        cleaned = re.sub(r"[0.]+", "", raw)
        return cleaned[:11]
    except Exception:
        return ""


def _is_x_internal_url(url: str) -> bool:
    """True for t.co shorteners, twimg assets, and X/Twitter status or media links."""
    if not url or not url.startswith(("http://", "https://")):
        return True
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        path = (parsed.path or "").lower()
    except Exception:
        return True
    if host in ("t.co", "twimg.com", "pic.twitter.com", "pic.x.com") or host.endswith(".twimg.com"):
        return True
    if host in X_HOSTS:
        if any(seg in path for seg in ("/status/", "/statuses/", "/photo/", "/video/", "/i/web/")):
            return True
    return False


def _add_external_link(
    links: list[dict[str, str]],
    seen: set[str],
    url: str,
    *,
    title: str = "",
    display_url: str = "",
    exclude_reddit: bool = False,
) -> None:
    """Append a deduplicated external link entry to `links` when `url` is outbound."""
    cleaned = (url or "").strip()
    if not cleaned or _is_x_internal_url(cleaned):
        return
    if exclude_reddit and is_reddit(cleaned):
        return
    key = cleaned.rstrip("/").lower()
    if key in seen:
        if title:
            for item in links:
                if item["url"].rstrip("/").lower() == key and not item["title"]:
                    item["title"] = title.strip()
                    break
        return
    seen.add(key)
    disp = (display_url or "").strip() or re.sub(r"^https?://(?:www\.)?", "", cleaned).rstrip("/")
    links.append({
        "url": cleaned,
        "title": (title or "").strip(),
        "display_url": disp,
    })


def _fx_entities(tweet_obj: dict | None) -> dict | None:
    """Normalize fxtwitter raw_text.facets into a standard entities dict when needed."""
    if not isinstance(tweet_obj, dict):
        return None
    entities = tweet_obj.get("entities")
    if isinstance(entities, dict) and (entities.get("urls") or entities.get("media")):
        return entities
    raw_text = tweet_obj.get("raw_text")
    if not isinstance(raw_text, dict):
        return entities if isinstance(entities, dict) else None
    facets = raw_text.get("facets") or []
    urls = [
        {
            "url": f.get("original") or "",
            "expanded_url": f.get("replacement") or f.get("original") or "",
            "display_url": f.get("display") or "",
        }
        for f in facets
        if isinstance(f, dict) and f.get("type") == "url" and (f.get("replacement") or f.get("original"))
    ]
    return {"urls": urls} if urls else (entities if isinstance(entities, dict) else None)


def _expand_x_entities(
    text: str,
    entities: dict | None,
    card: dict | None,
    quoted: dict | None,
) -> tuple[str, list[dict[str, str]]]:
    """Expand t.co URLs in X post text, append quoted tweets, and collect outbound links."""
    expanded_text = (text or "").strip()
    external_links: list[dict[str, str]] = []
    seen: set[str] = set()
    short_to_expanded: dict[str, str] = {}

    if isinstance(entities, dict):
        for u in entities.get("urls") or []:
            if not isinstance(u, dict):
                continue
            short = str(u.get("url") or "").strip()
            expanded = str(u.get("expanded_url") or u.get("unwound_url") or u.get("replacement") or "").strip()
            display = str(u.get("display_url") or u.get("display") or "").strip()
            link_title = str(u.get("title") or "").strip()
            if short and expanded:
                short_to_expanded[short] = expanded
                if short in expanded_text:
                    expanded_text = expanded_text.replace(short, expanded)
            target_url = expanded or short
            if target_url:
                _add_external_link(external_links, seen, target_url, title=link_title, display_url=display)

        for m in entities.get("media") or []:
            if not isinstance(m, dict):
                continue
            short = str(m.get("url") or "").strip()
            expanded = str(m.get("expanded_url") or "").strip()
            if short and expanded and short in expanded_text:
                expanded_text = expanded_text.replace(short, expanded)

    if isinstance(card, dict):
        binding = card.get("binding_values") or {}
        if not isinstance(binding, dict):
            binding = {}
        card_title = str(
            card.get("title")
            or (binding.get("title") or {}).get("string_value")
            or ""
        ).strip()
        binding_card_url = binding.get("card_url")
        card_url_candidates = [
            card.get("expanded_url"),
            card.get("url"),
            binding_card_url.get("string_value") if isinstance(binding_card_url, dict) else None,
        ]
        card_url = next(
            (
                str(u).strip()
                for u in card_url_candidates
                if u and str(u).strip().startswith(("http://", "https://"))
            ),
            "",
        )
        card_url = short_to_expanded.get(card_url, card_url)
        if card_url:
            _add_external_link(external_links, seen, card_url, title=card_title)

    for m in re.finditer(r"https?://[^\s<>\"'\)\]`]+", expanded_text):
        raw_u = m.group(0).rstrip(".,;:!?)")
        _add_external_link(external_links, seen, raw_u)

    if isinstance(quoted, dict):
        q_raw_text = str(quoted.get("text") or "").strip()
        q_entities = _fx_entities(quoted)
        q_text, q_links = _expand_x_entities(q_raw_text, q_entities, quoted.get("card"), None)
        for item in q_links:
            _add_external_link(
                external_links,
                seen,
                item["url"],
                title=item["title"],
                display_url=item["display_url"],
            )
        q_user = quoted.get("user") or quoted.get("author") or {}
        if not isinstance(q_user, dict):
            q_user = {}
        q_handle = str(
            q_user.get("screen_name") or quoted.get("user_screen_name") or ""
        ).strip()
        if q_text:
            q_block = f"Quoted @{q_handle}: {q_text}" if q_handle else f"Quoted: {q_text}"
            expanded_text = f"{expanded_text}\n\n{q_block}" if expanded_text else q_block

    return expanded_text, external_links


async def x_oembed(url: str, *, timeout: float = 10.0) -> dict[str, Any] | None:
    """Fetch post author, text, images, and thumbnail from Twitter's syndication API, vxTwitter, or oEmbed."""
    m_id = re.search(r"/(?:status|statuses)/(\d+)", url)
    tweet_id = m_id.group(1) if m_id else None

    syndication_fallback: dict[str, Any] | None = None

    # Attempt 1: Twitter Syndication API (gives text, user, full attachments, high-res photos)
    if tweet_id:
        token = _tweet_token(tweet_id)
        syndication_url = f"https://cdn.syndication.twimg.com/tweet-result?id={tweet_id}&lang=en&token={token}"
        try:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                resp = await client.get(syndication_url, headers=DEFAULT_HEADERS)
            if resp.status_code == 200:
                data = resp.json()
                if data and isinstance(data, dict) and data.get("text"):
                    user = data.get("user") or {}
                    name = user.get("name") or ""
                    screen_name = user.get("screen_name") or ""
                    author = f"{name} (@{screen_name})" if (name and screen_name) else (screen_name or name or None)
                    raw_text = (data.get("text") or "").strip()
                    text, external_links = _expand_x_entities(
                        raw_text,
                        data.get("entities"),
                        data.get("card"),
                        data.get("quoted_tweet"),
                    )
                    photos = [p["url"] for p in data.get("photos", []) if isinstance(p, dict) and "url" in p]
                    media = [
                        m.get("media_url_https") for m in data.get("mediaDetails", [])
                        if isinstance(m, dict) and m.get("media_url_https")
                    ]
                    card_imgs = []
                    card_obj = data.get("card") if isinstance(data.get("card"), dict) else {}
                    bv = card_obj.get("binding_values") if isinstance(card_obj.get("binding_values"), dict) else {}
                    for ck in (
                        "photo_image_full_size_original",
                        "photo_image_full_size_large",
                        "summary_photo_image_original",
                        "summary_photo_image_large",
                        "player_image_large",
                        "thumbnail_image_large",
                    ):
                        iv = (bv.get(ck) or {}).get("image_value") or {}
                        if iv.get("url"):
                            card_imgs.append(iv["url"])
                            break
                    article_img = (
                        ((data.get("article") or {}).get("cover_media") or {}).get("media_info") or {}
                    ).get("original_img_url")
                    if article_img:
                        card_imgs.append(article_img)
                    all_media = list(dict.fromkeys(photos + media + card_imgs))
                    avatar = user.get("profile_image_url_https") or (f"https://unavatar.io/x/{screen_name}" if screen_name else None)
                    thumb = all_media[0] if all_media else None
                    title = f"@{screen_name}: {text.splitlines()[0][:80]}" if screen_name and text else (text[:80] or f"Post by @{screen_name or 'author'}")
                    video_url = None
                    v_obj = data.get("video")
                    if v_obj and isinstance(v_obj, dict):
                        variants = v_obj.get("variants") or []
                        mp4_variants = [v for v in variants if isinstance(v, dict) and v.get("type") == "video/mp4" and v.get("src")]
                        if mp4_variants:
                            video_url = mp4_variants[0].get("src")
                    if not video_url:
                        for md in data.get("mediaDetails", []):
                            if isinstance(md, dict) and md.get("type") in ("video", "animated_gif"):
                                vi = md.get("video_info") or {}
                                for var in vi.get("variants") or []:
                                    if isinstance(var, dict) and var.get("content_type") == "video/mp4" and var.get("url"):
                                        video_url = var["url"]
                                        break
                            if video_url:
                                break
                    syndication_fallback = {
                        "title": title,
                        "author": author,
                        "site": "x.com",
                        "text": text,
                        "thumbnail_url": thumb,
                        "avatar_url": avatar,
                        "video_url": video_url,
                        "slide_urls": all_media if len(all_media) > 1 else [],
                        "external_links": external_links,
                    }
                    # If syndication already found media or video and there is no article shell, return fast.
                    if (all_media or video_url) and not data.get("article"):
                        return syndication_fallback
        except Exception as exc:
            log.debug("Twitter syndication fetch failed for %s: %s", url, exc)

    # Attempt 2: fxtwitter / fixupx public API (note: Chrome UA returns 403; use clean API User-Agent)
    fx_headers = {"User-Agent": "Amethyst/1.0 (+https://amethyst.local)", "Accept": "application/json"}
    if tweet_id:
        try:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                fx_resp = await client.get(f"https://api.fxtwitter.com/status/{tweet_id}", headers=fx_headers)
            if fx_resp.status_code == 200:
                fx_json = fx_resp.json()
                tweet = fx_json.get("tweet") or {}
                article_obj = tweet.get("article") or {}
                raw_text = (tweet.get("text") or "").strip()
                article_title = (article_obj.get("title") or "").strip()
                article_preview = (article_obj.get("preview_text") or "").strip()
                if not raw_text and article_title:
                    raw_text = f"{article_title}\n\n{article_preview}".strip()
                if tweet and raw_text:
                    author_obj = tweet.get("author") or {}
                    name = author_obj.get("name") or ""
                    screen_name = author_obj.get("screen_name") or ""
                    author = f"{name} (@{screen_name})" if (name and screen_name) else (screen_name or name or None)
                    text, external_links = _expand_x_entities(
                        raw_text,
                        _fx_entities(tweet),
                        tweet.get("card"),
                        tweet.get("quote") or tweet.get("quoted_tweet"),
                    )
                    media = tweet.get("media") or {}
                    photos = [p.get("url") for p in media.get("photos", []) if isinstance(p, dict) and p.get("url")]
                    videos = [v.get("url") for v in media.get("videos", []) if isinstance(v, dict) and v.get("url")]
                    article_cover = (
                        ((article_obj.get("cover_media") or {}).get("media_info") or {}).get("original_img_url")
                    )
                    all_media = list(dict.fromkeys(([article_cover] if article_cover else []) + photos + videos))
                    if not all_media and isinstance(tweet.get("card"), dict):
                        bv = tweet["card"].get("binding_values") or {}
                        for ck in ("photo_image_full_size_large", "summary_photo_image_large", "thumbnail_image_large"):
                            iv = (bv.get(ck) or {}).get("image_value") or {}
                            if iv.get("url"):
                                all_media.append(iv["url"])
                                break
                    avatar = author_obj.get("avatar_url") or (f"https://unavatar.io/x/{screen_name}" if screen_name else None)
                    thumb = all_media[0] if all_media else None
                    title = (
                        article_title[:100]
                        if article_title
                        else (f"@{screen_name}: {text.splitlines()[0][:80]}" if screen_name and text else (text[:80] or f"Post by @{screen_name or 'author'}"))
                    )
                    return {
                        "title": title,
                        "author": author,
                        "site": "x.com",
                        "text": text,
                        "thumbnail_url": thumb,
                        "avatar_url": avatar,
                        "video_url": videos[0] if videos else None,
                        "slide_urls": all_media if len(all_media) > 1 else [],
                        "external_links": external_links,
                    }
        except Exception as exc:
            log.debug("fxtwitter API fetch failed for %s: %s", url, exc)

    if syndication_fallback:
        return syndication_fallback

    # Attempt 3: vxTwitter public API
    if tweet_id:
        try:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                vx_resp = await client.get(f"https://api.vxtwitter.com/Twitter/status/{tweet_id}", headers=fx_headers)
            if vx_resp.status_code == 200:
                data = vx_resp.json()
                if data and isinstance(data, dict) and data.get("text"):
                    name = data.get("user_name") or ""
                    screen_name = data.get("user_screen_name") or ""
                    author = f"{name} (@{screen_name})" if (name and screen_name) else (screen_name or name or None)
                    raw_text = (data.get("text") or "").strip()
                    text, external_links = _expand_x_entities(
                        raw_text,
                        data.get("entities"),
                        data.get("card"),
                        data.get("qrt") or data.get("quoted_tweet"),
                    )
                    media_urls = data.get("mediaURLs") or []
                    thumb = (
                        media_urls[0]
                        if media_urls
                        else (
                            data.get("user_profile_image_url")
                            or (f"https://unavatar.io/x/{screen_name}" if screen_name else None)
                        )
                    )
                    video_url = None
                    for me in data.get("media_extended", []):
                        if isinstance(me, dict) and me.get("type") in ("video", "gif") and me.get("url"):
                            video_url = me["url"]
                            break
                    if not video_url:
                        for u in media_urls:
                            if isinstance(u, str) and (".mp4" in u or ".m3u8" in u or ".mov" in u):
                                video_url = u
                                break
                    title = f"@{screen_name}: {text.splitlines()[0][:80]}" if screen_name and text else (text[:80] or f"Post by @{screen_name or 'author'}")
                    return {
                        "title": title,
                        "author": author,
                        "site": "x.com",
                        "text": text,
                        "thumbnail_url": thumb,
                        "video_url": video_url,
                        "slide_urls": media_urls if len(media_urls) > 1 else [],
                        "external_links": external_links,
                    }
        except Exception as exc:
            log.debug("vxTwitter API fetch failed for %s: %s", url, exc)

    # Attempt 3: Public publish.twitter.com / publish.x.com oEmbed (requires unencoded URL parameter)
    for oembed_base in ("https://publish.twitter.com/oembed?url=", "https://publish.x.com/oembed?url="):
        for candidate_url in (url, re.sub(r"^https?://(?:www\.)?x\.com", "https://twitter.com", url)):
            try:
                target = f"{oembed_base}{candidate_url}"
                async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
                    response = await client.get(target, headers=DEFAULT_HEADERS)
                if response.status_code == 200:
                    data = json.loads(response.text)
                    raw_html = data.get("html") or ""
                    m_p = re.search(r"<p[^>]*>(.*?)</p>", raw_html, re.DOTALL)
                    p_html = m_p.group(1) if m_p else raw_html
                    text = re.sub(r"<[^>]+>", " ", p_html)
                    text = html.unescape(" ".join(text.split()))
                    tco_links = list(dict.fromkeys(
                        re.findall(r"https?://t\.co/[A-Za-z0-9]+", p_html)
                        + re.findall(r"https?://t\.co/[A-Za-z0-9]+", text)
                    ))[:10]
                    synthetic_entities = None
                    if tco_links:
                        from backend.library.enrichment.links_resolver import unshorten_url

                        async def _resolve_tco(tco: str) -> dict[str, str] | None:
                            try:
                                expanded = await asyncio.wait_for(
                                    unshorten_url(tco), timeout=min(timeout, 3.5)
                                )
                            except Exception:
                                return None
                            if expanded and expanded != tco:
                                return {"url": tco, "expanded_url": expanded, "display_url": expanded}
                            return None

                        resolved_entries = [
                            entry
                            for entry in await asyncio.gather(*(_resolve_tco(u) for u in tco_links))
                            if entry is not None
                        ]
                        if resolved_entries:
                            synthetic_entities = {"urls": resolved_entries}
                    text, external_links = _expand_x_entities(text, synthetic_entities, None, None)
                    author_name = (data.get("author_name") or "").strip()
                    author_url = (data.get("author_url") or "").strip()
                    handle = None
                    m_h = re.search(r"/(?:x|twitter)\.com/([^/?#]+)", author_url)
                    if m_h:
                        handle = m_h.group(1)
                    avatar = f"https://unavatar.io/x/{handle}" if handle else None
                    title = f"@{handle}: {text[:80]}" if handle and text else (f"{author_name} on X" if author_name else "X Post")
                    return {
                        "title": title,
                        "author": f"{author_name} (@{handle})" if (author_name and handle) else (author_name or handle or None),
                        "site": "x.com",
                        "text": text,
                        "thumbnail_url": None,
                        "avatar_url": avatar,
                        "slide_urls": [],
                        "external_links": external_links,
                    }
            except Exception as exc:
                log.debug("x oembed lookup failed for %s via %s: %s", candidate_url, oembed_base, exc)

    # Attempt 4: Fallback for deleted or private tweets - extract handle from URL
    m_handle = re.search(r"/(?:x|twitter)\.com/([^/?#]+)/status/(\d+)", url)
    if m_handle:
        handle = m_handle.group(1)
        if handle.lower() not in ("i", "intent", "share"):
            return {
                "title": f"Post by @{handle}",
                "author": f"@{handle}",
                "site": "x.com",
                "text": f"Post by @{handle} on X (formerly Twitter). The original post content could not be retrieved from X's public endpoints (post may be private or deleted).",
                "thumbnail_url": None,
                "avatar_url": f"https://unavatar.io/x/{handle}",
                "slide_urls": [],
                "external_links": [],
            }

    return None


REDDIT_HOSTS = {"reddit.com", "www.reddit.com", "old.reddit.com", "redd.it", "v.redd.it"}


def is_reddit(url: str) -> bool:
    """True for Reddit post, comments or media URLs."""
    host = (urlparse(url).hostname or "").lower()
    return host in REDDIT_HOSTS or any(host.endswith("." + h) for h in REDDIT_HOSTS)


async def reddit_post(url: str, *, timeout: float = 10.0) -> dict[str, Any] | None:
    """Fetch post author, text, images, video, and thumbnail from Reddit's JSON, RSS, or oEmbed."""
    clean_url = url.split("?")[0].rstrip("/")
    m_short = re.search(r"redd\.it/([A-Za-z0-9]+)", clean_url)
    if m_short and "v.redd.it" not in clean_url:
        clean_url = f"https://www.reddit.com/comments/{m_short.group(1)}"

    # Resolve mobile /r/.../s/... share links and v.redd.it redirects
    if re.search(r"reddit\.com/r/[^/]+/s/[A-Za-z0-9]+", clean_url) or "v.redd.it" in clean_url:
        try:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                r_redir = await client.get(clean_url, headers={"User-Agent": "Mozilla/5.0 (compatible; Amethyst/1.0)"})
                final_url = str(r_redir.url).split("?")[0].rstrip("/")
                if "/comments/" in final_url:
                    clean_url = final_url
        except Exception as exc:
            log.debug("Reddit share redirect resolve failed for %s: %s", url, exc)

    api_base = re.sub(r"^https?://(?:old|np|m|new)\.reddit\.com", "https://www.reddit.com", clean_url, flags=re.I)

    # 1. Reddit public JSON endpoint (provides full selftext, gallery images, and reddit_video MP4)
    try:
        json_url = api_base + ".json?raw_json=1"
        async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
            resp = await client.get(
                json_url,
                headers={"User-Agent": "android:app.amethyst.companion:v1.0 (by /u/amethyst_app)", "Accept": "application/json"},
            )
        if resp.status_code == 200:
            payload = resp.json()
            post = None
            if isinstance(payload, list) and payload:
                children = payload[0].get("data", {}).get("children", [])
                if children:
                    post = children[0].get("data")
            elif isinstance(payload, dict):
                children = payload.get("data", {}).get("children", [])
                if children:
                    post = children[0].get("data")
            if isinstance(post, dict) and post.get("title"):
                title = str(post["title"]).strip()
                author_raw = post.get("author")
                author = f"/u/{author_raw}" if author_raw and author_raw != "[deleted]" else None
                sub = post.get("subreddit") or None
                selftext = str(post.get("selftext") or "").strip()

                video_url = (
                    (post.get("secure_media") or {}).get("reddit_video", {}).get("fallback_url")
                    or (post.get("media") or {}).get("reddit_video", {}).get("fallback_url")
                    or (post.get("preview") or {}).get("reddit_video_preview", {}).get("fallback_url")
                )
                if not video_url and post.get("crosspost_parent_list"):
                    cp = post["crosspost_parent_list"][0]
                    if isinstance(cp, dict):
                        video_url = (
                            (cp.get("secure_media") or {}).get("reddit_video", {}).get("fallback_url")
                            or (cp.get("media") or {}).get("reddit_video", {}).get("fallback_url")
                        )

                slide_urls: list[str] = []
                media_meta = post.get("media_metadata") or {}
                if isinstance(media_meta, dict):
                    for item in media_meta.values():
                        if isinstance(item, dict):
                            u = (item.get("s") or {}).get("u") or (item.get("s") or {}).get("gif")
                            if u:
                                slide_urls.append(html.unescape(str(u)))

                thumb = None
                preview_imgs = (post.get("preview") or {}).get("images") or []
                if preview_imgs and isinstance(preview_imgs[0], dict):
                    src_u = (preview_imgs[0].get("source") or {}).get("url")
                    if src_u:
                        thumb = html.unescape(str(src_u))
                if not thumb and slide_urls:
                    thumb = slide_urls[0]
                if not thumb and isinstance(post.get("thumbnail"), str) and post["thumbnail"].startswith("http"):
                    thumb = post["thumbnail"]

                dest_url = str(post.get("url_overridden_by_dest") or "").strip()
                has_external_dest = bool(
                    dest_url
                    and dest_url.startswith(("http://", "https://"))
                    and not is_reddit(dest_url)
                )
                external_links: list[dict[str, str]] = []
                seen_ext: set[str] = set()
                if selftext:
                    for m in re.finditer(r"\[([^\]]+)\]\((https?://[^\s\)]+)\)", selftext):
                        label, link_url = m.group(1).strip(), m.group(2).strip()
                        _add_external_link(
                            external_links,
                            seen_ext,
                            link_url,
                            title=label,
                            exclude_reddit=True,
                        )
                    for m in re.finditer(r"https?://[^\s<>\"'\)\]`]+", selftext):
                        raw_u = m.group(0).rstrip(".,;:!?)")
                        _add_external_link(
                            external_links,
                            seen_ext,
                            raw_u,
                            exclude_reddit=True,
                        )
                if has_external_dest:
                    _add_external_link(external_links, seen_ext, dest_url, exclude_reddit=True)

                body_parts = []
                if sub:
                    body_parts.append(f"Subreddit: r/{sub}")
                if selftext:
                    body_parts.append(selftext)
                if has_external_dest and (not selftext or dest_url not in selftext):
                    body_parts.append(f"Link: {dest_url}")
                text = "\n\n".join(body_parts) or title

                return {
                    "title": title,
                    "author": author,
                    "site": "reddit.com",
                    "text": text,
                    "thumbnail_url": thumb,
                    "video_url": video_url,
                    "slide_urls": slide_urls,
                    "subreddit": sub,
                    "external_links": external_links,
                }
    except Exception as exc:
        log.debug("Reddit JSON fetch failed for %s: %s", url, exc)

    # 2. Second attempt: PullPush Reddit archive API (bypasses Reddit IP 403/429 blocks)
    m_post_id = re.search(r"/comments/([a-z0-9]+)", clean_url, re.IGNORECASE)
    if m_post_id:
        post_id = m_post_id.group(1)
        try:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                pp_resp = await client.get(
                    f"https://api.pullpush.io/reddit/search/submission/?ids={post_id}",
                    headers={"User-Agent": "Amethyst/1.0", "Accept": "application/json"},
                )
            if pp_resp.status_code == 200:
                pp_rows = (pp_resp.json() or {}).get("data") or []
                post = pp_rows[0] if pp_rows and isinstance(pp_rows[0], dict) else None
                if post and (post.get("title") or post.get("selftext")):
                    title = html.unescape(post.get("title") or "Reddit Post").strip()
                    author_name = post.get("author") or ""
                    author = f"/u/{author_name}" if author_name and author_name != "[deleted]" else None
                    sub = post.get("subreddit") or ""
                    selftext = html.unescape(post.get("selftext") or "").strip()
                    dest_url = post.get("url") or ""
                    has_external_dest = bool(
                        dest_url
                        and "reddit.com" not in dest_url
                        and not any(h in dest_url for h in ("i.redd.it", "v.redd.it", "preview.redd.it"))
                    )
                    external_links = [{"url": dest_url, "title": dest_url}] if has_external_dest else []
                    slide_urls = []
                    media_meta = post.get("media_metadata") or {}
                    gallery_items = (post.get("gallery_data") or {}).get("items") or []
                    if media_meta and gallery_items:
                        for item in gallery_items:
                            mid = item.get("media_id")
                            entry = media_meta.get(mid) or {}
                            raw_u = (entry.get("s") or {}).get("u") or ""
                            if raw_u:
                                slide_urls.append(html.unescape(raw_u))
                    thumb = None
                    if slide_urls:
                        thumb = slide_urls[0]
                    elif dest_url and any(dest_url.lower().endswith(ext) for ext in (".jpg", ".jpeg", ".png", ".webp", ".gif")):
                        thumb = dest_url
                    elif post.get("preview") and post["preview"].get("images"):
                        src_url = (post["preview"]["images"][0].get("source") or {}).get("url")
                        if src_url:
                            thumb = html.unescape(src_url)
                    elif str(post.get("thumbnail") or "").startswith("http"):
                        thumb = post["thumbnail"]
                    video_url = None
                    if post.get("is_video") and isinstance(post.get("media"), dict):
                        rv = post["media"].get("reddit_video") or {}
                        video_url = rv.get("fallback_url") or rv.get("hls_url")
                    body_parts = []
                    if sub:
                        body_parts.append(f"Subreddit: r/{sub}")
                    if selftext:
                        body_parts.append(selftext)
                    if has_external_dest and (not selftext or dest_url not in selftext):
                        body_parts.append(f"Link: {dest_url}")
                    text = "\n\n".join(body_parts) or title
                    return {
                        "title": title,
                        "author": author,
                        "site": "reddit.com",
                        "text": text,
                        "thumbnail_url": thumb,
                        "video_url": video_url,
                        "slide_urls": slide_urls if len(slide_urls) > 1 else [],
                        "subreddit": sub or None,
                        "external_links": external_links,
                    }
        except Exception as exc:
            log.debug("PullPush Reddit fetch failed for %s: %s", url, exc)

    # 3. Third attempt: Reddit Atom RSS feed (<api_base>.rss)
    rss_url = api_base + ".rss"
    try:
        import xml.etree.ElementTree as ET
        async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
            resp = await client.get(rss_url, headers={"User-Agent": "android:app.amethyst.companion:v1.0"})
        if resp.status_code == 200 and "<feed" in resp.text:
            root = ET.fromstring(resp.text)
            ns = {"atom": "http://www.w3.org/2005/Atom", "media": "http://search.yahoo.com/mrss/"}
            entry = root.find("atom:entry", ns)
            if entry is not None:
                title = entry.findtext("atom:title", namespaces=ns) or ""
                # Strip trailing " : subreddit_name" from title
                title = re.sub(r"\s*:\s*[A-Za-z0-9_]+$", "", title).strip()
                author_el = entry.find("atom:author", ns)
                author = author_el.findtext("atom:name", namespaces=ns) if author_el is not None else None
                raw_content = entry.findtext("atom:content", namespaces=ns) or ""

                # Extract image or thumbnail
                thumb = None
                media_thumb = entry.find("media:thumbnail", ns)
                if media_thumb is not None:
                    thumb = media_thumb.attrib.get("url")
                if not thumb:
                    imgs = re.findall(r'<img[^>]+src=["\']([^"\']+)["\']', raw_content)
                    if imgs:
                        thumb = imgs[0]

                # Clean readable markdown/plain text
                text = re.sub(r"<br\s*/?>", "\n", raw_content)
                text = re.sub(r"</(p|div|li|h[1-6]|blockquote)>", "\n\n", text)
                text = re.sub(r"<[^>]+>", " ", text)
                text = html.unescape(text)
                clean_lines = [line.strip() for line in text.splitlines()]
                text = "\n".join(l for l in clean_lines if l)

                m_sub = re.search(r"/r/([^/]+)", clean_url)
                sub = m_sub.group(1) if m_sub else None

                return {
                    "title": title or "Reddit Post",
                    "author": author,
                    "site": "reddit.com",
                    "text": text,
                    "thumbnail_url": thumb,
                    "subreddit": sub,
                    "external_links": [],
                }
    except Exception as exc:
        log.debug("Reddit RSS fetch failed for %s: %s", url, exc)

    # 4. Fourth attempt: rxddit OpenGraph mirror (when Reddit .json/.rss are blocked with 403/429)
    try:
        rx_url = re.sub(r"^https?://(?:www\.|old\.|new\.)?reddit\.com", "https://rxddit.com", clean_url)
        if rx_url != clean_url or "rxddit.com" in rx_url:
            async with httpx.AsyncClient(timeout=min(timeout, 8.0), follow_redirects=True) as client:
                rx_resp = await client.get(rx_url, headers={"User-Agent": "Amethyst/1.0"})
            if rx_resp.status_code == 200 and "<meta" in rx_resp.text:
                rx_meta = extract_metadata(rx_resp.text)
                og_title = (rx_meta.get("title") or "").strip()
                og_desc = (rx_meta.get("description") or "").strip()
                og_img = (rx_meta.get("image") or "").strip() or None
                m_sub = re.search(r"/r/([^/]+)", clean_url)
                sub = m_sub.group(1) if m_sub else None
                if og_title or og_desc:
                    body = "\n\n".join(p for p in (f"Subreddit: r/{sub}" if sub else "", og_desc) if p)
                    return {
                        "title": og_title or "Reddit Post",
                        "author": rx_meta.get("author"),
                        "site": "reddit.com",
                        "text": body or og_title,
                        "thumbnail_url": og_img,
                        "subreddit": sub,
                        "external_links": [],
                    }
    except Exception as exc:
        log.debug("rxddit OpenGraph fetch failed for %s: %s", url, exc)

    # 5. Fifth attempt: Reddit oEmbed
    try:
        oembed_url = f"https://www.reddit.com/oembed?url={quote(clean_url, safe='')}"
        async with httpx.AsyncClient(timeout=min(timeout, 6.0), follow_redirects=True) as client:
            resp = await client.get(oembed_url, headers=DEFAULT_HEADERS)
        if resp.status_code == 200:
            data = resp.json()
            title = data.get("title") or ""
            author_name = data.get("author_name") or ""
            author = f"/u/{author_name}" if author_name else None
            m_sub = re.search(r"/r/([^/]+)", clean_url)
            sub = m_sub.group(1) if m_sub else None
            return {
                "title": title or "Reddit Post",
                "author": author,
                "site": "reddit.com",
                "text": title,
                "thumbnail_url": None,
                "subreddit": sub,
                "external_links": [],
            }
    except Exception as exc:
        log.debug("Reddit oembed fetch failed for %s: %s", url, exc)

    return None


async def youtube_oembed(url: str, *, timeout: float = 10.0) -> dict[str, str] | None:
    """Title and channel for a YouTube URL, from YouTube's own public endpoint.

    No API key, and no transcript: YouTube does not offer one here, and a
    transcript AMETHYST invented would be worse than none at all.
    """
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            response = await client.get(
                OEMBED_URL.format(url=quote(url, safe="")),
                headers=DEFAULT_HEADERS,
            )
        if response.status_code != 200:
            return None
        data = json.loads(response.text)
    except (httpx.HTTPError, ValueError) as exc:
        log.debug("oembed lookup failed for %s: %s", url, exc)
        return None
    title = (data.get("title") or "").strip()
    author = (data.get("author_name") or "").strip()
    if not title:
        return None
    result: dict[str, str] = {"title": title, "author": author, "site": "YouTube"}
    # YouTube's oEmbed response includes a thumbnail_url — pass it through so
    # the caller can save it to disk. It is usually the hqdefault.jpg image.
    thumb = (data.get("thumbnail_url") or "").strip()
    if thumb:
        result["thumbnail_url"] = thumb
    return result


async def _get_following_redirects(
    client: httpx.AsyncClient, url: str, *, timeout: float
) -> httpx.Response:
    """GET, checking every hop rather than only the address we were handed."""
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        await check_url_async(current)
        response = await client.get(
            current, headers=DEFAULT_HEADERS, timeout=timeout
        )
        if response.status_code not in (301, 302, 303, 307, 308):
            return response
        location = response.headers.get("location")
        if not location:
            return response
        current = urljoin(current, location)
    raise FetchError(f"{url} redirected more than {MAX_REDIRECTS} times")


async def fetch_readable(
    url: str, *, timeout: float = DEFAULT_TIMEOUT, request_hook=None
) -> FetchedPage:
    """Fetch a URL and return its text and whatever it says about itself.

    Raises `UnsafeURL` for a private address at any hop, and `FetchError` for
    anything else that stopped the page being read.
    """
    url = (url or "").strip()
    if not url:
        raise FetchError("no url was given")
    if "://" not in url:
        url = f"https://{url}"

    try:
        async with httpx.AsyncClient(
            follow_redirects=False, timeout=timeout,
            event_hooks={"request": [request_hook]} if request_hook else None,
        ) as client:
            response = await _get_following_redirects(client, url, timeout=timeout)
    except UnsafeURL:
        raise
    except httpx.HTTPError as exc:
        raise FetchError(f"could not fetch {url}: {exc}") from exc

    if response.status_code >= 400:
        raise FetchError(f"{url} returned HTTP {response.status_code}")

    final_url = str(response.url)
    content_type = response.headers.get("content-type", "")

    # Read the body as a stream, stopping at the cap. `response.text`
    # materialised the whole response first -- the 2MB limit only trimmed after
    # it was already in memory, so a model fetching a huge file ballooned the
    # process before the slice.
    if response.is_stream_consumed:
        raw = response.text[:MAX_PAGE_BYTES]
    else:
        chunks: list[bytes] = []
        size = 0
        async for chunk in response.aiter_bytes():
            chunks.append(chunk)
            size += len(chunk)
            if size >= MAX_PAGE_BYTES:
                break
        raw = b"".join(chunks)[:MAX_PAGE_BYTES].decode("utf-8", errors="replace")
        await response.aclose()

    meta: dict[str, str] = {}
    if "html" in content_type or (not content_type and raw.lstrip().startswith("<")):
        meta = extract_metadata(raw)
        body = reduce_html(raw)
    else:
        body = raw

    truncated = len(body) > MAX_TEXT_CHARS
    if truncated:
        body = body[:MAX_TEXT_CHARS]

    note = ""
    if truncated:
        note = f"the page was longer than {MAX_TEXT_CHARS:,} characters and was cut off"
    elif not body.strip():
        note = "the page returned no readable text"

    title = meta.get("title") or _title_from_url(final_url)
    image_url = meta.get("image")
    if image_url:
        image_url = urljoin(final_url, image_url)
    elif content_type.startswith("image/"):
        image_url = final_url

    return FetchedPage(
        url=url,
        final_url=final_url,
        title=title,
        text=body,
        site=meta.get("site") or (urlparse(final_url).hostname or None),
        author=meta.get("author"),
        published_on=meta.get("published_on"),
        content_type=content_type,
        truncated=truncated,
        image=image_url,
        note=note,
    )


def _title_from_url(url: str) -> str:
    """A last-resort name. Better than an empty title, honest about being a URL."""
    parsed = urlparse(url)
    tail = (parsed.path or "").rstrip("/").rsplit("/", 1)[-1]
    tail = re.sub(r"\.\w{1,5}$", "", tail).replace("-", " ").replace("_", " ").strip()
    return tail or parsed.hostname or url
