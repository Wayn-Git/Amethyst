"""Volume control, audio device management, MPRIS media playback, and artwork caching."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from collections import OrderedDict
import ipaddress
import struct
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request as UrlRequest, urlopen


_ART_MAX_SIDE = 960
_ART_MAX_BYTES = 512 * 1024
_ART_SOURCE_LIMIT = 32 * 1024 * 1024
_ART_CACHE_CAP = 128

_art_lock = threading.Lock()
_art_by_url: OrderedDict[str, str | None] = OrderedDict()
_art_by_key: OrderedDict[str, tuple[bytes, str]] = OrderedDict()

_FAVICON_CACHE_CAP = 128
_FAVICON_NEGATIVE_TTL = 300.0
_favicon_lock = threading.Lock()
_favicon_cache: OrderedDict[str, tuple[bytes, str] | float] = OrderedDict()
_DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")

_YT_THUMB_LOCK = threading.Lock()
_yt_thumb_cache: OrderedDict[str, str] = OrderedDict()

_BROWSER_TABS_LOCK = threading.Lock()
_browser_tabs_cache: tuple[str, int, list[dict[str, str | None]]] | None = None
_CHROMIUM_HISTORY_LOCK = threading.Lock()
_chromium_history_cache: tuple[tuple[tuple[str, int], ...], list[dict[str, str | None]]] | None = None
_STREAM_LOCK = threading.Lock()
_STREAM_TTL_SEC = 1200.0
_STREAM_PROXY_CAP = 64
_stream_extract_cache: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
_stream_proxy_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_HW_CACHE_TTL = 1.5
_hw_lock = threading.Lock()
_sink_cache: tuple[float, list[dict[str, Any]]] | None = None
_source_cache: tuple[float, list[dict[str, Any]]] | None = None
_DUMMY_STREAM_TITLES = frozenset({"video player ui", "audiostream", "audiocontext", "audioipc", "cubeb", "callback"})


def _decompress_mozlz4(data: bytes) -> bytes:
    """Decompress Firefox/Zen `mozLz40` block-compressed sessionstore payloads."""
    if len(data) < 12 or data[:8] != b"mozLz40\x00":
        raise ValueError("Unsupported mozLz4 header")
    out_len = struct.unpack("<I", data[8:12])[0]
    if out_len > 64 * 1024 * 1024:
        raise ValueError("Session payload too large")
    src = data
    n = len(src)
    out = bytearray()
    i = 12
    while i < n:
        token = src[i]
        i += 1
        lit_len = token >> 4
        if lit_len == 15:
            while i < n:
                b = src[i]
                i += 1
                lit_len += b
                if b != 255:
                    break
        out.extend(src[i : i + lit_len])
        i += lit_len
        if i >= n:
            break
        if i + 2 > n:
            break
        offset = src[i] | (src[i + 1] << 8)
        i += 2
        if offset <= 0 or offset > len(out):
            break
        m_len = (token & 0x0F) + 4
        if (token & 0x0F) == 15:
            while i < n:
                b = src[i]
                i += 1
                m_len += b
                if b != 255:
                    break
        for _ in range(m_len):
            out.append(out[-offset])
    return bytes(out[:out_len])


def _get_firefox_open_tabs() -> list[dict[str, str | None]]:
    """Read open tab titles, URLs, and cached page icons from Firefox/Zen sessionstore."""
    global _browser_tabs_cache
    home = Path.home()
    roots = (
        home / ".config" / "zen",
        home / ".zen",
        home / ".var" / "app" / "app.zen_browser.zen" / ".zen",
        home / ".mozilla" / "firefox",
    )
    candidates: list[Path] = []
    for root in roots:
        if root.is_dir():
            candidates.extend(root.glob("*/sessionstore-backups/recovery.jsonlz4"))
            candidates.extend(root.glob("*/sessionstore-backups/recovery.baklz4"))
    if not candidates:
        return []
    best_path: Path | None = None
    best_mtime = 0
    for p in candidates:
        try:
            st = p.stat()
            if st.st_mtime_ns > best_mtime:
                best_mtime = st.st_mtime_ns
                best_path = p
        except OSError:
            continue
    if best_path is None:
        return []
    path_str = str(best_path)
    with _BROWSER_TABS_LOCK:
        if _browser_tabs_cache and _browser_tabs_cache[0] == path_str and _browser_tabs_cache[1] == best_mtime:
            return list(_browser_tabs_cache[2])

    tabs: list[dict[str, str | None]] = []
    try:
        raw = best_path.read_bytes()
        sess = json.loads(_decompress_mozlz4(raw).decode("utf-8", errors="ignore"))
        for win in sess.get("windows", []):
            for tab in win.get("tabs", []):
                entries = tab.get("entries") or []
                idx = int(tab.get("index") or 1) - 1
                if not (0 <= idx < len(entries)):
                    continue
                entry = entries[idx]
                url = str(entry.get("url") or "").strip()
                title = str(entry.get("title") or "").strip()
                if not url or url.startswith(("about:", "moz-extension:", "chrome:")):
                    continue
                dom, s_name, yt_thumb = _infer_site_info(url, title)
                icon_url: str | None = None
                raw_img = str(tab.get("image") or "").strip()
                if raw_img.startswith("data:image/"):
                    _, icon_url = cache_artwork(raw_img)
                elif raw_img.startswith("https://"):
                    icon_url = raw_img
                elif dom:
                    icon_url = f"/api/remote/media/favicon?domain={quote(dom, safe='')}"
                tabs.append(
                    {
                        "title": title,
                        "url": url,
                        "domain": dom,
                        "site_name": s_name,
                        "yt_thumb": yt_thumb,
                        "icon_url": icon_url,
                    }
                )
    except Exception:
        return []

    with _BROWSER_TABS_LOCK:
        _browser_tabs_cache = (path_str, best_mtime, tabs)
    return list(tabs)


def _read_chromium_history_rows(history_path: Path, limit: int = 120) -> list[dict[str, str | None]]:
    """Copy a Chromium-family `History` SQLite DB to temp storage and return recent tab entries."""
    if not history_path.is_file():
        return []
    rows_out: list[dict[str, str | None]] = []
    try:
        with tempfile.TemporaryDirectory(prefix="amethyst-chrome-hist-") as tmp_dir:
            tmp_db = Path(tmp_dir) / "History"
            shutil.copy2(history_path, tmp_db)
            for suffix in ("-wal", "-shm"):
                sidecar = Path(f"{history_path}{suffix}")
                if sidecar.is_file():
                    try:
                        shutil.copy2(sidecar, Path(f"{tmp_db}{suffix}"))
                    except OSError:
                        pass
            conn = sqlite3.connect(str(tmp_db), timeout=0.5)
            try:
                cur = conn.execute(
                    "SELECT url, title FROM urls "
                    "WHERE url LIKE 'http%' AND title IS NOT NULL AND title != '' "
                    "ORDER BY last_visit_time DESC LIMIT ?",
                    (max(1, int(limit)),),
                )
                for url, title in cur.fetchall():
                    clean_url = str(url or "").strip()
                    clean_title = str(title or "").strip()
                    if not clean_url or not clean_title:
                        continue
                    dom, s_name, yt_thumb = _infer_site_info(clean_url, clean_title)
                    icon_url = f"/api/remote/media/favicon?domain={quote(dom, safe='')}" if dom else None
                    rows_out.append(
                        {
                            "title": clean_title,
                            "url": clean_url,
                            "domain": dom,
                            "site_name": s_name,
                            "yt_thumb": yt_thumb,
                            "icon_url": icon_url,
                        }
                    )
            finally:
                conn.close()
    except Exception:
        return []
    return rows_out


def _get_chromium_history_tabs() -> list[dict[str, str | None]]:
    """Read recently visited tabs across Chrome/Chromium/Brave/Edge profiles when MPRIS omits `xesam:url`."""
    global _chromium_history_cache
    home = Path.home()
    roots = (
        home / ".config" / "google-chrome",
        home / ".config" / "chromium",
        home / ".config" / "BraveSoftware" / "Brave-Browser",
        home / ".config" / "vivaldi",
        home / ".config" / "microsoft-edge",
    )
    candidates: list[tuple[int, int, Path]] = []
    for root in roots:
        if not root.is_dir():
            continue
        for sub in ("Default/History", "Profile */History"):
            for hist in root.glob(sub):
                try:
                    st = hist.stat()
                    wal = Path(f"{hist}-wal")
                    wal_mtime = wal.stat().st_mtime_ns if wal.is_file() else 0
                    candidates.append((max(st.st_mtime_ns, wal_mtime), wal_mtime, hist))
                except OSError:
                    continue
    if not candidates:
        return []
    candidates.sort(key=lambda item: item[0], reverse=True)
    top_paths = candidates[:3]
    cache_sig = tuple((str(p), mtime, wal_mtime) for mtime, wal_mtime, p in top_paths)
    with _CHROMIUM_HISTORY_LOCK:
        if _chromium_history_cache and _chromium_history_cache[0] == cache_sig:
            return list(_chromium_history_cache[1])

    tabs: list[dict[str, str | None]] = []
    for _, _, hist_path in top_paths:
        tabs.extend(_read_chromium_history_rows(hist_path, limit=100))

    with _CHROMIUM_HISTORY_LOCK:
        _chromium_history_cache = (cache_sig, tabs)
    return list(tabs)


def _get_open_browser_tabs() -> list[dict[str, str | None]]:
    """Read open tab titles, URLs, and cached page icons from Firefox/Zen and Chromium history."""
    if os.environ.get("PYTEST_CURRENT_TEST") is not None:
        return []
    return [*_get_firefox_open_tabs(), *_get_chromium_history_tabs()]


def _normalize_tab_match_title(raw: str | None) -> str:
    cleaned = re.sub(r"^\(\d+\)\s*", "", str(raw or "").strip())
    for pattern, _, _ in _SITE_SUFFIXES:
        cleaned = pattern.sub("", cleaned).strip()
    return cleaned.lower()


def _match_browser_tab(
    title: str | None,
    page_url: str | None,
    tabs: list[dict[str, str | None]],
) -> dict[str, str | None] | None:
    if not tabs:
        return None
    clean_url = str(page_url or "").strip()
    if clean_url:
        for tab in tabs:
            if tab.get("url") == clean_url:
                return tab
    clean_title = _normalize_tab_match_title(title)
    if len(clean_title) < 4:
        return None
    for tab in tabs:
        tab_title = _normalize_tab_match_title(tab.get("title"))
        if tab_title and tab_title == clean_title:
            return tab
    for tab in tabs:
        tab_title = _normalize_tab_match_title(tab.get("title"))
        if tab_title and (clean_title in tab_title or tab_title in clean_title):
            return tab
    return None

_SITE_SUFFIXES: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"(?:\s[-–—|·]\s*YouTube Music)$", re.I), "music.youtube.com", "YouTube Music"),
    (re.compile(r"(?:\s[-–—|·]\s*YouTube)$", re.I), "youtube.com", "YouTube"),
    (re.compile(r"(?:\s[-–—|·]\s*Twitch)$", re.I), "twitch.tv", "Twitch"),
    (re.compile(r"(?:\s[-–—|·]\s*Spotify)$", re.I), "open.spotify.com", "Spotify"),
    (re.compile(r"(?:\s[-–—|·]\s*SoundCloud)$", re.I), "soundcloud.com", "SoundCloud"),
    (re.compile(r"(?:\s[-–—|·]\s*Netflix)$", re.I), "netflix.com", "Netflix"),
    (re.compile(r"(?:\s[-–—|·]\s*Prime Video)$", re.I), "primevideo.com", "Prime Video"),
    (re.compile(r"(?:\s[-–—|·]\s*Vimeo)$", re.I), "vimeo.com", "Vimeo"),
    (re.compile(r"(?:\s[-–—|·]\s*Reddit)$", re.I), "reddit.com", "Reddit"),
    (re.compile(r"(?:\s[-–—|·/]\s*X)$"), "x.com", "X"),
    (re.compile(r"(?:\s[-–—|·]\s*Vumeto)$", re.I), "vumeto.live", "Vumeto"),
    (re.compile(r"(?:\s[-–—|·]\s*Kick)$", re.I), "kick.com", "Kick"),
    (re.compile(r"(?:\s[-–—|·]\s*Crunchyroll)$", re.I), "crunchyroll.com", "Crunchyroll"),
)


def _is_safe_public_domain(domain: str) -> bool:
    host = (domain or "").strip().lower().rstrip(".")
    if not host or len(host) > 253 or not _DOMAIN_RE.match(host):
        return False
    if host in {"localhost", "local"} or host.endswith((".local", ".internal", ".lan", ".home")):
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        return True


def _extract_youtube_id(url: str) -> str | None:
    if not url:
        return None
    m = re.search(
        r"(?:(?:youtube\.com|youtube-nocookie\.com)/(?:[^/]+/.+/|(?:v|e(?:mbed)?|shorts)/|.*[?&]v=)|youtu\.be/)([\w-]{11})",
        url,
        re.I,
    )
    return m.group(1) if m else None


def _resolve_best_youtube_thumb(yt_id: str | None) -> str | None:
    """Resolve the highest-resolution YouTube thumbnail (`maxresdefault` -> `sddefault` -> `hqdefault`)."""
    if not yt_id or not re.fullmatch(r"[\w-]{11}", yt_id):
        return None
    with _YT_THUMB_LOCK:
        cached = _yt_thumb_cache.get(yt_id)
        if cached is not None:
            _yt_thumb_cache.move_to_end(yt_id)
            return cached
    fallback = f"https://img.youtube.com/vi/{yt_id}/hqdefault.jpg"
    if os.environ.get("PYTEST_CURRENT_TEST") is not None:
        return fallback
    chosen = fallback
    for variant in ("maxresdefault.jpg", "sddefault.jpg", "hqdefault.jpg"):
        candidate = f"https://img.youtube.com/vi/{yt_id}/{variant}"
        try:
            req = UrlRequest(
                candidate,
                method="HEAD",
                headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"},
            )
            with urlopen(req, timeout=1.2) as resp:
                ctype = (resp.headers.get("Content-Type") or "").lower()
                if getattr(resp, "status", 200) == 200 and ctype.startswith("image/"):
                    chosen = candidate
                    break
        except Exception:
            continue
    with _YT_THUMB_LOCK:
        _yt_thumb_cache[yt_id] = chosen
        _yt_thumb_cache.move_to_end(yt_id)
        while len(_yt_thumb_cache) > _ART_CACHE_CAP:
            _yt_thumb_cache.popitem(last=False)
    return chosen


def _is_low_res_art_file(raw_art_url: Any, min_side: int = 260) -> bool:
    """Return True when a local `file://` thumbnail (such as Chromium's 150x83 temp PNG) is low resolution."""
    if not isinstance(raw_art_url, str):
        return False
    cleaned = raw_art_url.strip().strip("'\"")
    if not cleaned:
        return False
    try:
        parsed = urlsplit(cleaned)
    except ValueError:
        return False
    if parsed.scheme != "file" or parsed.netloc not in ("", "localhost"):
        return False
    path = Path(unquote(parsed.path))
    if not path.is_absolute() or not path.is_file():
        return False
    try:
        from PIL import Image

        with Image.open(path) as im:
            w, h = im.size
        return max(w, h) < min_side
    except Exception:
        try:
            return path.stat().st_size < 16384
        except OSError:
            return False


def _infer_site_info(
    page_url: str | None,
    title: str | None,
    sibling_sessions: list[dict[str, Any]] | None = None,
) -> tuple[str | None, str | None, str | None]:
    """Infer `(site_domain, site_name, youtube_thumb_url)` from MPRIS URL or tab title."""
    clean_url = str(page_url or "").strip()
    if clean_url:
        try:
            parsed = urlsplit(clean_url)
            host = (parsed.hostname or "").lower().removeprefix("www.")
            if _is_safe_public_domain(host):
                yt_id = _extract_youtube_id(clean_url)
                yt_thumb = _resolve_best_youtube_thumb(yt_id) if yt_id else None
                base_name = host.split(".")[0].capitalize()
                if "youtube.com" == host or host == "youtu.be":
                    base_name = "YouTube"
                elif host == "music.youtube.com":
                    base_name = "YouTube Music"
                elif host == "open.spotify.com":
                    base_name = "Spotify"
                return host, base_name, yt_thumb
        except ValueError:
            pass

    clean_title = str(title or "").strip()
    if not clean_title:
        return None, None, None

    for pattern, dom, label in _SITE_SUFFIXES:
        if pattern.search(clean_title):
            return dom, label, None

    if sibling_sessions:
        low_title = clean_title.lower()
        for sib in sibling_sessions:
            sib_dom = sib.get("site_domain")
            sib_title = str(sib.get("title") or "").strip().lower()
            if sib_dom and sib_title and (sib_title == low_title or sib_title in low_title or low_title in sib_title):
                return sib_dom, sib.get("site_name"), None
    return None, None, None


def get_cached_favicon(domain: str) -> tuple[bytes, str] | None:
    """Fetch and cache a website favicon safely with public-domain validation."""
    host = (domain or "").strip().lower().removeprefix("www.").rstrip(".")
    if not _is_safe_public_domain(host):
        return None
    now = time.time()
    with _favicon_lock:
        cached = _favicon_cache.get(host)
        if isinstance(cached, tuple):
            _favicon_cache.move_to_end(host)
            return cached
        if isinstance(cached, float) and (now - cached) < _FAVICON_NEGATIVE_TTL:
            return None

    candidates = (
        f"https://www.google.com/s2/favicons?domain={quote(host, safe='')}&sz=64",
        f"https://icons.duckduckgo.com/ip3/{quote(host, safe='')}.ico",
        f"https://{host}/favicon.ico",
    )
    fetched: tuple[bytes, str] | None = None
    for url in candidates:
        try:
            req = UrlRequest(url, headers={"User-Agent": "Amethyst/1.0"})
            with urlopen(req, timeout=2.0) as resp:
                ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                raw = resp.read(256 * 1024 + 1)
            if not raw or len(raw) > 256 * 1024:
                continue
            if not (ctype.startswith("image/") or raw.startswith((b"\x89PNG", b"\x00\x00\x01\x00", b"<svg", b"GIF8", b"\xff\xd8\xff", b"RIFF"))):
                continue
            mime = ctype if ctype.startswith("image/") else (
                "image/png" if raw.startswith(b"\x89PNG")
                else "image/svg+xml" if raw.lstrip().startswith(b"<svg")
                else "image/x-icon"
            )
            fetched = (raw, mime)
            break
        except Exception:
            continue

    with _favicon_lock:
        _favicon_cache[host] = fetched if fetched is not None else now
        _favicon_cache.move_to_end(host)
        while len(_favicon_cache) > _FAVICON_CACHE_CAP:
            _favicon_cache.popitem(last=False)
    return fetched


def _register_proxied_stream(url: str, mime: str, headers: dict[str, str] | None = None) -> str:
    stream_id = secrets.token_urlsafe(12)
    entry = {
        "url": url,
        "mime": mime or "video/mp4",
        "headers": dict(headers or {}),
        "expires_at": time.time() + _STREAM_TTL_SEC,
    }
    with _STREAM_LOCK:
        _stream_proxy_cache[stream_id] = entry
        _stream_proxy_cache.move_to_end(stream_id)
        while len(_stream_proxy_cache) > _STREAM_PROXY_CAP:
            _stream_proxy_cache.popitem(last=False)
    return stream_id


def get_proxied_stream_entry(stream_id: str) -> dict[str, Any] | None:
    """Return upstream URL + headers for a server-issued opaque stream token."""
    if not stream_id or not re.fullmatch(r"[A-Za-z0-9_-]{8,32}", stream_id):
        return None
    now = time.time()
    with _STREAM_LOCK:
        entry = _stream_proxy_cache.get(stream_id)
        if not entry:
            return None
        if entry.get("expires_at", 0.0) < now:
            _stream_proxy_cache.pop(stream_id, None)
            return None
        _stream_proxy_cache.move_to_end(stream_id)
        return dict(entry)


def resolve_playable_streams(page_url: str | None = None, title: str | None = None) -> dict[str, Any]:
    """Resolve direct muxed MP4/video streams for in-app phone playback via `yt_dlp`."""
    clean_url = str(page_url or "").strip()
    clean_title = str(title or "").strip()
    if clean_url:
        try:
            parsed = urlsplit(clean_url)
            if parsed.scheme not in ("http", "https") or not _is_safe_public_domain(parsed.hostname or ""):
                return {"ok": False, "error": "Unsupported media URL"}
        except ValueError:
            return {"ok": False, "error": "Invalid media URL"}
    elif clean_title:
        clean_url = f"ytsearch1:{clean_title}"
    else:
        return {"ok": False, "error": "No media URL or title provided"}

    now = time.time()
    cache_key = clean_url
    with _STREAM_LOCK:
        cached = _stream_extract_cache.get(cache_key)
        if cached and (now - cached[0]) < 300.0:
            _stream_extract_cache.move_to_end(cache_key)
            return dict(cached[1])

    yt_id = _extract_youtube_id(clean_url) if clean_url.startswith("http") else None
    try:
        import yt_dlp
    except ImportError:
        return {"ok": False, "error": "yt_dlp unavailable", "youtube_embed_id": yt_id}

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "ignore_no_formats_error": True,
        "socket_timeout": 8,
        "extractor_args": {"youtube": {"player_client": ["android_vr", "mweb", "web"]}},
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(clean_url, download=False)
    except Exception as exc:
        return {"ok": False, "error": str(exc), "youtube_embed_id": yt_id}

    if isinstance(info, dict) and isinstance(info.get("entries"), list) and info["entries"]:
        info = next((e for e in info["entries"] if isinstance(e, dict)), info)
    if not isinstance(info, dict):
        return {"ok": False, "error": "No media info returned", "youtube_embed_id": yt_id}

    resolved_page = str(info.get("webpage_url") or clean_url)
    yt_id = yt_id or _extract_youtube_id(resolved_page)
    raw_formats = [f for f in (info.get("formats") or []) if isinstance(f, dict) and f.get("url")]

    muxed_mp4: list[dict[str, Any]] = []
    seen_heights: set[int] = set()
    req_headers = {
        str(k): str(v)
        for k, v in (info.get("http_headers") or {}).items()
        if str(k).lower() in ("user-agent", "referer", "accept-language")
    }

    for fmt in sorted(raw_formats, key=lambda f: int(f.get("height") or 0), reverse=True):
        u = str(fmt.get("url") or "")
        if not u.startswith(("http://", "https://")):
            continue
        ext = str(fmt.get("ext") or "mp4").lower()
        proto = str(fmt.get("protocol") or "").lower()
        acodec = str(fmt.get("acodec") or "none")
        vcodec = str(fmt.get("vcodec") or "none")
        h = int(fmt.get("height") or 0)
        if acodec != "none" and vcodec != "none" and "m3u8" not in proto:
            if h and h in seen_heights:
                continue
            if h:
                seen_heights.add(h)
            mime = "video/webm" if ext == "webm" else "video/mp4"
            fmt_headers = dict(req_headers)
            if isinstance(fmt.get("http_headers"), dict):
                for k, v in fmt["http_headers"].items():
                    if str(k).lower() in ("user-agent", "referer"):
                        fmt_headers[str(k)] = str(v)
            sid = _register_proxied_stream(u, mime, fmt_headers)
            muxed_mp4.append(
                {
                    "id": str(fmt.get("format_id") or sid),
                    "label": f"{h}p" if h else ext.upper(),
                    "height": h,
                    "mime": mime,
                    "url": f"/api/remote/media/video-proxy?id={sid}",
                }
            )

    if not muxed_mp4 and info.get("url") and str(info.get("url")).startswith(("http://", "https://")):
        mime = "video/webm" if str(info.get("ext") or "").lower() == "webm" else "video/mp4"
        sid = _register_proxied_stream(str(info["url"]), mime, req_headers)
        muxed_mp4.append(
            {
                "id": str(info.get("format_id") or "default"),
                "label": f"{int(info.get('height') or 0)}p" if info.get("height") else "Auto",
                "height": int(info.get("height") or 0),
                "mime": mime,
                "url": f"/api/remote/media/video-proxy?id={sid}",
            }
        )

    poster = _resolve_best_youtube_thumb(yt_id) if yt_id else (info.get("thumbnail") or None)
    payload: dict[str, Any] = {
        "ok": bool(muxed_mp4),
        "title": info.get("title") or clean_title or "Media",
        "duration": int(info["duration"]) if isinstance(info.get("duration"), (int, float)) else None,
        "poster_url": poster,
        "page_url": resolved_page if resolved_page.startswith("http") else None,
        "youtube_embed_id": yt_id,
        "default_url": muxed_mp4[0]["url"] if muxed_mp4 else None,
        "streams": muxed_mp4,
    }
    if payload["ok"]:
        with _STREAM_LOCK:
            _stream_extract_cache[cache_key] = (now, dict(payload))
            _stream_extract_cache.move_to_end(cache_key)
            while len(_stream_extract_cache) > 32:
                _stream_extract_cache.popitem(last=False)
    return payload


def _parse_wpctl_volume(out: str) -> tuple[int, bool] | None:
    if "Volume:" not in out:
        return None
    muted = "[MUTED]" in out
    after = out.split("Volume:", 1)[1].strip()
    token = after.split()[0] if after else ""
    try:
        val = float(token)
    except ValueError:
        return None
    if val < 0:
        return None
    pct = max(0, min(100, int(round(val * 100.0))))
    return pct, muted


def get_volume_and_mute() -> tuple[int, bool]:
    """Read default sink (volume_percent, muted) via PipeWire wpctl first, then pactl."""
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                parsed = _parse_wpctl_volume(res.stdout)
                if parsed is not None:
                    return parsed
        except Exception:
            pass
    vol = 50
    muted = False
    if shutil.which("pactl"):
        try:
            out = subprocess.run(
                ["pactl", "get-sink-volume", "@DEFAULT_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            ).stdout
            match = re.search(r"(\d+)%", out)
            if match:
                vol = max(0, min(100, int(match.group(1))))
        except Exception:
            pass
        try:
            mout = subprocess.run(
                ["pactl", "get-sink-mute", "@DEFAULT_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            ).stdout
            muted = "yes" in mout.lower()
        except Exception:
            pass
    return vol, muted


def get_volume() -> int:
    """Get default sink volume percentage (0-100)."""
    return get_volume_and_mute()[0]


def set_volume(level: int) -> dict[str, Any]:
    """Set default sink volume (0-100)."""
    clamped = max(0, min(100, int(level)))
    arg = f"{clamped}%"
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                vol, muted = get_volume_and_mute()
                return {"ok": True, "volume": vol, "muted": muted}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-sink-volume", "@DEFAULT_SINK@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        return {"ok": res.returncode == 0, "volume": clamped}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_mute() -> bool:
    """Check if default sink is muted."""
    return get_volume_and_mute()[1]


def set_mute(mute: bool | None = None) -> dict[str, Any]:
    """Set or toggle mute on default sink."""
    arg = "toggle" if mute is None else ("1" if mute else "0")
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                vol, new_mute = get_volume_and_mute()
                return {"ok": True, "volume": vol, "muted": new_mute}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-sink-mute", "@DEFAULT_SINK@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        new_mute = get_mute()
        return {"ok": res.returncode == 0, "muted": new_mute}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_mic_mute() -> bool:
    """Check if default audio source (microphone) is muted."""
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "get-volume", "@DEFAULT_AUDIO_SOURCE@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                parsed = _parse_wpctl_volume(res.stdout)
                if parsed is not None:
                    return parsed[1]
        except Exception:
            pass
    try:
        out = subprocess.run(
            ["pactl", "get-source-mute", "@DEFAULT_SOURCE@"],
            capture_output=True,
            text=True,
            timeout=1.5,
        ).stdout
        return "yes" in out.lower()
    except Exception:
        return False


def set_mic_mute(mute: bool | None = None) -> dict[str, Any]:
    """Set or toggle mute on default microphone source."""
    arg = "toggle" if mute is None else ("1" if mute else "0")
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-mute", "@DEFAULT_AUDIO_SOURCE@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return {"ok": True, "muted": get_mic_mute()}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-source-mute", "@DEFAULT_SOURCE@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        return {"ok": res.returncode == 0, "muted": get_mic_mute()}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_default_sink_name() -> str:
    if shutil.which("pactl"):
        try:
            res = subprocess.run(
                ["pactl", "get-default-sink"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return res.stdout.strip()
        except Exception:
            pass
    return ""


def parse_pactl_sinks(list_out: str, default_sink: str = "") -> list[dict[str, Any]]:
    """Parse `pactl list sinks` into sinks with human-friendly Descriptions."""
    sinks: list[dict[str, Any]] = []
    cur_id = ""
    cur_name = ""
    cur_desc = ""
    cur_driver = "PipeWire"

    def _flush() -> None:
        if cur_name:
            display = cur_desc or cur_name
            sinks.append(
                {
                    "id": cur_id or cur_name,
                    "name": cur_name,
                    "display_name": display,
                    "description": display,
                    "driver": cur_driver,
                    "is_default": bool(default_sink and cur_name == default_sink),
                }
            )

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Sink #"):
            _flush()
            cur_id = line.split("#", 1)[1].strip()
            cur_name = ""
            cur_desc = ""
            cur_driver = "PipeWire"
        elif line.startswith("Name:") and not cur_name:
            cur_name = line.split(":", 1)[1].strip()
        elif line.startswith("Description:") and not cur_desc:
            cur_desc = line.split(":", 1)[1].strip()
        elif line.startswith("Driver:"):
            cur_driver = line.split(":", 1)[1].strip()
    _flush()

    sinks.sort(key=lambda s: (not s["is_default"], s["display_name"].lower()))
    return sinks


def list_sinks() -> list[dict[str, Any]]:
    """List available audio output sinks with human-readable descriptions."""
    global _sink_cache
    now = time.time()
    if os.environ.get("PYTEST_CURRENT_TEST") is None:
        with _hw_lock:
            if _sink_cache and (now - _sink_cache[0]) < _HW_CACHE_TTL:
                return list(_sink_cache[1])
    default_sink = get_default_sink_name()
    if shutil.which("pactl"):
        try:
            res = subprocess.run(
                ["pactl", "list", "sinks"],
                capture_output=True,
                text=True,
                timeout=2,
            )
            if res.returncode == 0 and res.stdout.strip():
                sinks = parse_pactl_sinks(res.stdout, default_sink)
                if sinks:
                    if os.environ.get("PYTEST_CURRENT_TEST") is None:
                        with _hw_lock:
                            _sink_cache = (time.time(), sinks)
                    return sinks
        except Exception:
            pass
    sinks = []
    try:
        out = subprocess.run(
            ["pactl", "list", "sinks", "short"],
            capture_output=True,
            text=True,
            timeout=2,
        ).stdout
        for line in out.strip().split("\n"):
            parts = line.split()
            if len(parts) >= 2:
                sink_id = parts[0]
                name = parts[1]
                display_name = name
                if "Speaker" in name:
                    display_name = "Speaker"
                elif "HDMI" in name:
                    display_name = f"HDMI Output ({name.split('__')[-1].replace('__sink', '')})"
                elif "Headphone" in name:
                    display_name = "Headphones"
                sinks.append(
                    {
                        "id": sink_id,
                        "name": name,
                        "display_name": display_name,
                        "description": display_name,
                        "driver": parts[2] if len(parts) > 2 else "PulseAudio",
                        "is_default": bool(default_sink and name == default_sink),
                    }
                )
    except Exception:
        pass
    if sinks and os.environ.get("PYTEST_CURRENT_TEST") is None:
        with _hw_lock:
            _sink_cache = (time.time(), sinks)
    return sinks


def set_default_sink(sink_name: str) -> dict[str, Any]:
    """Set the default audio output sink."""
    global _sink_cache
    with _hw_lock:
        _sink_cache = None
    try:
        res = subprocess.run(
            ["pactl", "set-default-sink", sink_name],
            capture_output=True,
            text=True,
            timeout=2,
        )
        return {"ok": res.returncode == 0, "sink": sink_name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _pactl_bin() -> str | None:
    """Return pactl path only when `which` resolved an actual pactl binary."""
    found = shutil.which("pactl")
    if found and Path(found).name == "pactl":
        return found
    return None


def get_default_source_name() -> str:
    if _pactl_bin():
        try:
            res = subprocess.run(
                ["pactl", "get-default-source"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return res.stdout.strip()
        except Exception:
            pass
    return ""


def parse_pactl_sources(list_out: str, default_source: str = "") -> list[dict[str, Any]]:
    """Parse `pactl list sources` into real microphone inputs, excluding monitor sinks."""
    sources: list[dict[str, Any]] = []
    cur_id = ""
    cur_name = ""
    cur_desc = ""
    cur_driver = "PipeWire"
    cur_muted = False
    cur_monitor = False

    def _flush() -> None:
        if not cur_name or cur_monitor:
            return
        display = cur_desc or cur_name
        sources.append(
            {
                "id": cur_id or cur_name,
                "name": cur_name,
                "display_name": display,
                "description": display,
                "driver": cur_driver,
                "muted": cur_muted,
                "is_default": bool(default_source and cur_name == default_source),
            }
        )

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Source #"):
            _flush()
            cur_id = line.split("#", 1)[1].strip()
            cur_name = ""
            cur_desc = ""
            cur_driver = "PipeWire"
            cur_muted = False
            cur_monitor = False
        elif line.startswith("Name:") and not cur_name:
            cur_name = line.split(":", 1)[1].strip()
        elif line.startswith("Description:") and not cur_desc:
            cur_desc = line.split(":", 1)[1].strip()
        elif line.startswith("Driver:"):
            cur_driver = line.split(":", 1)[1].strip()
        elif line.startswith("Mute:"):
            cur_muted = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Monitor of Sink:"):
            monitor_value = line.split(":", 1)[1].strip().lower()
            if monitor_value and monitor_value != "n/a":
                cur_monitor = True
    _flush()

    filtered = [s for s in sources if not s["name"].endswith(".monitor")]
    filtered.sort(key=lambda s: (not s["is_default"], s["display_name"].lower()))
    return filtered


def list_sources() -> list[dict[str, Any]]:
    """List available microphone sources with human-readable descriptions."""
    global _source_cache
    now = time.time()
    if os.environ.get("PYTEST_CURRENT_TEST") is None:
        with _hw_lock:
            if _source_cache and (now - _source_cache[0]) < _HW_CACHE_TTL:
                return list(_source_cache[1])
    default_source = get_default_source_name()
    if _pactl_bin():
        try:
            res = subprocess.run(
                ["pactl", "list", "sources"],
                capture_output=True,
                text=True,
                timeout=2,
            )
            if res.returncode == 0 and res.stdout.strip():
                sources = parse_pactl_sources(res.stdout, default_source)
                if sources:
                    if os.environ.get("PYTEST_CURRENT_TEST") is None:
                        with _hw_lock:
                            _source_cache = (time.time(), sources)
                    return sources
        except Exception:
            pass
    return []


def set_default_source(source_name: str) -> dict[str, Any]:
    """Set the default microphone source."""
    global _source_cache
    with _hw_lock:
        _source_cache = None
    try:
        res = subprocess.run(
            ["pactl", "set-default-source", source_name],
            capture_output=True,
            text=True,
            timeout=2,
        )
        return {"ok": res.returncode == 0, "source": source_name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def parse_pactl_source_outputs(
    list_out: str, sources: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Parse microphone consumers, dropping monitor captures and internal apps."""
    by_id = {str(s.get("id")): s for s in sources if s.get("id") is not None}
    raw_entries: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None

    def _flush() -> None:
        if cur is not None:
            raw_entries.append(dict(cur))

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Source Output #"):
            _flush()
            cur = {
                "id": line.split("#", 1)[1].strip(),
                "source_id": "",
                "app": "",
                "binary": "",
                "title": "",
                "muted": False,
                "corked": False,
                "volume": None,
                "monitor_capture": False,
            }
            continue
        if cur is None:
            continue
        if line.startswith("Source:"):
            cur["source_id"] = line.split(":", 1)[1].strip()
        elif line.startswith("Mute:"):
            cur["muted"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Corked:"):
            cur["corked"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Volume:"):
            match = re.search(r"(\d+)%", line)
            if match:
                cur["volume"] = int(match.group(1))
        elif line.startswith("application.name ="):
            cur["app"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("application.process.binary ="):
            cur["binary"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("media.name ="):
            cur["title"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("stream.capture.sink ="):
            cur["monitor_capture"] = line.split("=", 1)[1].strip().strip('"').lower() == "true"
    _flush()

    out: list[dict[str, Any]] = []
    for entry in raw_entries:
        if entry["monitor_capture"]:
            continue
        source = by_id.get(str(entry["source_id"]))
        if source is None:
            continue
        app_raw = entry["app"]
        binary_raw = entry.get("binary", "")
        identity_low = f"{app_raw} {binary_raw}".lower()
        if not app_raw or "amethyst" in identity_low or "nectarlink" in identity_low:
            continue
        title_raw = entry["title"].strip().lower()
        if "peak detect" in title_raw:
            continue
        app_name, app_icon = _normalize_app_and_icon(app_raw, binary_raw)
        out.append(
            {
                "id": entry["id"],
                "source_id": entry["source_id"],
                "source_name": source["name"],
                "source_display_name": source["display_name"],
                "app_name": app_name,
                "app_icon": app_icon,
                "title": entry["title"],
                "muted": entry["muted"],
                "corked": entry["corked"],
                "volume": entry["volume"],
            }
        )
    out.sort(key=lambda item: (item["app_name"].lower(), item["title"].lower()))
    return out


def list_source_outputs(sources: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """List apps currently capturing a real microphone source."""
    if not sys.platform.startswith("linux") or not _pactl_bin():
        return []
    try:
        res = subprocess.run(
            ["pactl", "list", "source-outputs"],
            capture_output=True,
            text=True,
            timeout=2.0,
        )
        if res.returncode != 0 or not res.stdout:
            return []
    except (OSError, subprocess.SubprocessError):
        return []
    source_list = sources if sources is not None else list_sources()
    return parse_pactl_source_outputs(res.stdout, source_list)


def _busctl(*arguments):
    env = os.environ.copy()
    if not env.get("DBUS_SESSION_BUS_ADDRESS") and sys.platform.startswith("linux"):
        bus = Path(f"/run/user/{os.getuid()}/bus")
        if bus.exists():
            env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus}"
    return subprocess.run(
        ["busctl", "--user", *arguments],
        capture_output=True,
        text=True,
        timeout=2,
        check=True,
        env=env,
    ).stdout


def _get_mpris_players() -> list[str]:
    """Find named media players on the current user's session bus."""
    try:
        return sorted(
            line.split()[0]
            for line in _busctl("list").splitlines()
            if line.startswith("org.mpris.MediaPlayer2.")
            and "amethyst" not in line.lower()
            and "nectarlink" not in line.lower()
        )
    except (OSError, subprocess.SubprocessError):
        return []


def _dbus_value(value):
    if isinstance(value, dict):
        if set(value) == {"type", "data"}:
            return _dbus_value(value["data"])
        return {key: _dbus_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_dbus_value(item) for item in value]
    return value


def _probe_player_identity(player_id: str) -> tuple[str, str]:
    """Read optional MPRIS Identity/DesktopEntry; tolerate test/non-identity responses."""
    try:
        raw = _busctl(
            "--json=short",
            "call",
            player_id,
            "/org/mpris/MediaPlayer2",
            "org.freedesktop.DBus.Properties",
            "GetAll",
            "s",
            "org.mpris.MediaPlayer2",
        )
        values = _dbus_value(json.loads(raw))[0]
        if not isinstance(values, dict):
            return "", ""
        identity = values.get("Identity")
        desktop = values.get("DesktopEntry")
        return (
            identity.strip() if isinstance(identity, str) else "",
            desktop.strip() if isinstance(desktop, str) else "",
        )
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        AttributeError,
    ):
        return "", ""


def _friendly_app_name(player_id: str, identity: str = "", desktop_entry: str = "") -> str:
    short = player_id.removeprefix("org.mpris.MediaPlayer2.").split(".instance")[0]
    probe = f"{identity} {desktop_entry} {short}".lower()
    mapping = [
        (("zen",), "Mozilla Zen"),
        (("firefox",), "Firefox"),
        (("chromium",), "Chromium"),
        (("chrome",), "Google Chrome"),
        (("brave",), "Brave"),
        (("vivaldi",), "Vivaldi"),
        (("spotify",), "Spotify"),
        (("vlc",), "VLC"),
        (("mpv",), "mpv"),
        (("celluloid",), "Celluloid"),
        (("rhythmbox",), "Rhythmbox"),
        (("elisa",), "Elisa"),
    ]
    for keys, label in mapping:
        if any(key in probe for key in keys):
            return label
    return short.replace("_", " ").replace("-", " ").title()


def _player_icon_name(player_id: str, identity: str = "", desktop_entry: str = "") -> str:
    short = player_id.removeprefix("org.mpris.MediaPlayer2.").split(".instance")[0]
    probe = f"{identity} {desktop_entry} {short}".lower()
    icon_map = [
        (("zen",), "zen-browser"),
        (("firefox",), "firefox"),
        (("chromium",), "chromium"),
        (("chrome",), "google-chrome"),
        (("brave",), "brave-browser"),
        (("vivaldi",), "vivaldi"),
        (("spotify",), "spotify-client"),
        (("vlc",), "vlc"),
        (("mpv",), "mpv"),
        (("celluloid",), "io.github.celluloid_player.Celluloid"),
        (("rhythmbox",), "rhythmbox"),
        (("elisa",), "elisa"),
    ]
    for keys, icon_name in icon_map:
        if any(key in probe for key in keys):
            return icon_name
    return short


def _normalize_app_and_icon(app_name: str, binary: str = "") -> tuple[str, str]:
    probe = f"{app_name or ''} {binary or ''}".strip()
    low = probe.lower()
    if "zen" in low:
        return "Mozilla Zen", "zen-browser"
    if "firefox" in low:
        return "Firefox", "firefox"
    if "spotify" in low:
        return "Spotify", "spotify-client"
    if "chrome" in low:
        return "Google Chrome", "google-chrome"
    if "chromium" in low:
        return "Chromium", "chromium"
    if "brave" in low:
        return "Brave", "brave-browser"
    if "vlc" in low:
        return "VLC", "vlc"
    if "mpv" in low:
        return "mpv", "mpv"
    if "discord" in low:
        return "Discord", "discord"
    return (app_name or binary or "Audio").strip(), (binary or app_name or "audio").strip().lower()


def _list_sink_inputs() -> list[dict[str, Any]]:
    """Parse active PulseAudio/PipeWire sink-inputs for per-tab/per-stream control."""
    if not sys.platform.startswith("linux") or not _pactl_bin():
        return []
    try:
        res = subprocess.run(
            ["pactl", "list", "sink-inputs"],
            capture_output=True,
            text=True,
            timeout=2.0,
        )
        if res.returncode != 0 or not res.stdout:
            return []
    except (OSError, subprocess.SubprocessError):
        return []

    streams: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    for raw_line in res.stdout.splitlines():
        line = raw_line.strip()
        if line.startswith("Sink Input #"):
            if cur is not None:
                streams.append(cur)
            sid = line.removeprefix("Sink Input #").strip()
            cur = {"id": sid, "corked": False, "muted": False, "volume": None, "app": "", "binary": "", "title": "", "role": ""}
            continue
        if cur is None:
            continue
        if line.startswith("Corked:"):
            cur["corked"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Mute:"):
            cur["muted"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Volume:"):
            m = re.search(r"(\d+)%", line)
            if m:
                cur["volume"] = int(m.group(1))
        elif line.startswith("application.name ="):
            cur["app"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("application.process.binary ="):
            cur["binary"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("media.name ="):
            cur["title"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("media.role ="):
            cur["role"] = line.split("=", 1)[1].strip().strip('"')
    if cur is not None:
        streams.append(cur)

    out: list[dict[str, Any]] = []
    for st in streams:
        app_raw = st["app"]
        binary_raw = st.get("binary", "")
        role_low = st.get("role", "").strip().lower()
        identity_low = f"{app_raw} {binary_raw}".lower()
        title = st["title"]
        if role_low in {"notification", "event", "a11y", "test"}:
            continue
        if not app_raw or "amethyst" in identity_low or "nectarlink" in identity_low:
            continue
        if any(tok in identity_low for tok in ("pw-play", "paplay", "aplay", "canberra-gtk-play")):
            continue
        if title.lower() in {"audiocallbackdriver", "playstream", "recstream", "-", "chime"}:
            continue
        is_browser = any(tok in identity_low for tok in ("chrome", "chromium", "brave", "vivaldi", "edge", "zen", "firefox"))
        if title.lower() == "playback" and not is_browser:
            continue
        if app_raw.strip().lower() == "webrtc voiceengine":
            continue
        if not title:
            continue
        app_name, app_icon = _normalize_app_and_icon(app_raw, binary_raw)
        out.append({**st, "app_name": app_name, "app_icon": app_icon})
    return out


def artwork_url(value) -> str | None:
    """Keep local desktop / test contract for artwork URLs."""
    if not isinstance(value, str) or len(value) > 8192:
        return None
    try:
        url = urlsplit(value)
        if url.scheme == "https" and url.hostname and not url.username and not url.password:
            return value
        if url.scheme == "file" and url.netloc in ("", "localhost"):
            path = unquote(url.path)
            if Path(path).is_absolute() and Path(path).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                return "/api/media/local?path=" + quote(path, safe="")
    except ValueError:
        pass
    return None


def _encode_artwork_bytes(raw: bytes) -> tuple[bytes, str] | None:
    if not raw or len(raw) > _ART_SOURCE_LIMIT:
        return None
    if (raw.startswith(b"\x89PNG") or raw.startswith(b"\xFF\xD8\xFF")) and len(raw) <= _ART_MAX_BYTES:
        mime = "image/png" if raw.startswith(b"\x89PNG") else "image/jpeg"
        return raw, mime
    stripped = raw.lstrip()
    if stripped.startswith((b"<svg", b"<?xml")) and b"<svg" in stripped[:512].lower() and b"<script" not in raw.lower() and len(raw) <= 65536:
        return raw, "image/svg+xml"
    if raw.startswith(b"\x00\x00\x01\x00") and len(raw) <= 65536:
        return raw, "image/x-icon"
    try:
        from PIL import Image

        im = Image.open(io.BytesIO(raw)).convert("RGB")
        for max_side in (_ART_MAX_SIDE, 640, 400, 240):
            copy = im.copy()
            copy.thumbnail((max_side, max_side), Image.Resampling.BILINEAR)
            buf = io.BytesIO()
            copy.save(buf, format="JPEG", quality=88, optimize=True)
            encoded = buf.getvalue()
            if len(encoded) <= _ART_MAX_BYTES:
                return encoded, "image/jpeg"
    except Exception:
        pass
    return None


def cache_artwork(raw_art_url: Any) -> tuple[str | None, str | None]:
    """Resolve `file://`, `data:image/*`, or `https://` artUrl into `(art_key, remote_url)`."""
    if not isinstance(raw_art_url, str):
        return None, None
    cleaned = raw_art_url.strip().strip("'\"")
    if not cleaned:
        return None, None
    try:
        parsed = urlsplit(cleaned)
    except ValueError:
        return None, None

    if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
        return None, cleaned

    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        pass
    elif parsed.scheme not in ("file", "data"):
        return None, None

    with _art_lock:
        if cleaned in _art_by_url:
            _art_by_url.move_to_end(cleaned)
            cached_key = _art_by_url[cleaned]
            if cached_key and cached_key in _art_by_key:
                _art_by_key.move_to_end(cached_key)
                return cached_key, f"/api/remote/media/artwork?key={cached_key}"
            return None, None

    encoded_pair: tuple[bytes, str] | None = None
    if parsed.scheme == "file" and parsed.netloc in ("", "localhost"):
        path_str = unquote(parsed.path)
        try:
            p = Path(path_str)
            if p.is_absolute() and p.is_file() and p.stat().st_size <= _ART_SOURCE_LIMIT:
                encoded_pair = _encode_artwork_bytes(p.read_bytes())
        except OSError:
            encoded_pair = None
    elif parsed.scheme == "data" and cleaned.lower().startswith("data:image/"):
        try:
            head, b64_data = cleaned.split(",", 1)
            if ";base64" in head.lower() and len(b64_data) < _ART_SOURCE_LIMIT * 2:
                encoded_pair = _encode_artwork_bytes(base64.b64decode(b64_data, validate=False))
        except Exception:
            encoded_pair = None

    art_key: str | None = None
    if encoded_pair is not None:
        raw_bytes, mime = encoded_pair
        art_key = hashlib.sha256(raw_bytes).hexdigest()[:16]
        with _art_lock:
            _art_by_key[art_key] = (raw_bytes, mime)
            _art_by_key.move_to_end(art_key)
            while len(_art_by_key) > _ART_CACHE_CAP:
                _art_by_key.popitem(last=False)

    with _art_lock:
        _art_by_url[cleaned] = art_key
        _art_by_url.move_to_end(cleaned)
        while len(_art_by_url) > _ART_CACHE_CAP:
            _art_by_url.popitem(last=False)

    if art_key:
        return art_key, f"/api/remote/media/artwork?key={art_key}"
    return None, artwork_url(cleaned)


def get_cached_artwork(key: str) -> tuple[bytes, str] | None:
    """Return `(image_bytes, mime_type)` for a cached artwork key."""
    if not key or not re.fullmatch(r"[a-f0-9]{8,64}", key):
        return None
    with _art_lock:
        entry = _art_by_key.get(key)
        if entry is not None:
            _art_by_key.move_to_end(key)
        return entry


def get_playback_status(player: str | None = None) -> dict[str, Any]:
    """Expose all sessions; an explicit selection never falls back to another player."""
    supported = sys.platform.startswith("linux") and bool(shutil.which("busctl"))
    idle = {
        "supported": supported,
        "active_player": None,
        "player_id": None,
        "app_name": None,
        "status": "Stopped",
        "controls": {},
        "players": [],
        "duration": None,
        "position": 0,
        "position_ts": time.time(),
        "can_seek": False,
        "volume": None,
        "shuffle": None,
        "loop_status": None,
        "art_key": None,
        "artwork_url": None,
        "remote_artwork_url": None,
    }
    if not supported:
        return idle
    sessions = []
    now = time.time()
    browser_tabs = _get_open_browser_tabs()
    for player_id in _get_mpris_players():
        try:
            values = _dbus_value(
                json.loads(
                    _busctl(
                        "--json=short",
                        "call",
                        player_id,
                        "/org/mpris/MediaPlayer2",
                        "org.freedesktop.DBus.Properties",
                        "GetAll",
                        "s",
                        "org.mpris.MediaPlayer2.Player",
                    )
                )
            )[0]
            metadata = values.get("Metadata", {})
            status = values.get("PlaybackStatus", "Stopped")
            artists = metadata.get("xesam:artist", [])
            if not isinstance(artists, list):
                artists = [artists]
            artists = [artist.strip() for artist in artists if isinstance(artist, str) and artist.strip()]
            if status not in ("Playing", "Paused", "Stopped"):
                continue
            if not all(
                isinstance(metadata.get(key, ""), str)
                for key in ("xesam:title", "xesam:album", "mpris:trackid")
            ):
                continue
            title_val = metadata.get("xesam:title", "")
            if status == "Stopped" and not title_val.strip() and not metadata.get("mpris:artUrl"):
                continue
            controllable = values.get("CanControl", False) is True
            can_seek = controllable and values.get("CanSeek", False) is True
            length_us = metadata.get("mpris:length")
            duration_sec = int(length_us // 1_000_000) if isinstance(length_us, (int, float)) and length_us > 0 else None
            pos_us = values.get("Position")
            position_sec = int(pos_us // 1_000_000) if isinstance(pos_us, (int, float)) and pos_us >= 0 else 0
            volume_val = values.get("Volume")
            volume_pct = int(round(volume_val * 100)) if isinstance(volume_val, (int, float)) else None
            shuffle_val = values.get("Shuffle") if isinstance(values.get("Shuffle"), bool) else None
            loop_val = values.get("LoopStatus") if isinstance(values.get("LoopStatus"), str) else None
            raw_art = metadata.get("mpris:artUrl")
            raw_page_url = metadata.get("xesam:url")
            page_url = raw_page_url.strip() if isinstance(raw_page_url, str) and raw_page_url.strip() else None
            matched_tab = _match_browser_tab(title_val, page_url, browser_tabs)
            if not page_url and matched_tab:
                page_url = matched_tab.get("url")
            site_domain, site_name, yt_art = _infer_site_info(page_url, title_val)
            best_yt_art = yt_art or (matched_tab.get("yt_thumb") if matched_tab else None)
            if best_yt_art and (not raw_art or _is_low_res_art_file(raw_art)):
                local_art = best_yt_art
                art_key, remote_art = None, best_yt_art
            else:
                local_art = artwork_url(raw_art) or best_yt_art
                art_key, remote_art = cache_artwork(raw_art)
                if not remote_art:
                    remote_art = best_yt_art
            site_icon_url = (
                (matched_tab.get("icon_url") if matched_tab else None)
                or (f"/api/remote/media/favicon?domain={quote(site_domain, safe='')}" if site_domain else None)
            )
            identity, desktop_entry = _probe_player_identity(player_id)
            app_name = _friendly_app_name(player_id, identity, desktop_entry)
            app_icon = _player_icon_name(player_id, identity, desktop_entry)
            sessions.append(
                {
                    "supported": True,
                    "active_player": player_id.removeprefix("org.mpris.MediaPlayer2."),
                    "player_id": player_id,
                    "stream_only": False,
                    "app_name": app_name,
                    "app_icon": app_icon,
                    "page_url": page_url,
                    "site_domain": site_domain,
                    "site_name": site_name,
                    "site_icon_url": site_icon_url,
                    "status": status,
                    "title": title_val,
                    "artists": artists,
                    "artist": ", ".join(artists),
                    "album": metadata.get("xesam:album", ""),
                    "artwork_url": local_art,
                    "remote_artwork_url": remote_art or local_art,
                    "art_key": art_key,
                    "track_id": metadata.get("mpris:trackid", ""),
                    "duration": duration_sec,
                    "position": position_sec,
                    "position_ts": now,
                    "can_seek": can_seek,
                    "volume": volume_pct,
                    "shuffle": shuffle_val,
                    "loop_status": loop_val,
                    "controls": {
                        **{
                            action: controllable and values.get(prop, False) is True
                            for action, prop in (
                                ("previous", "CanGoPrevious"),
                                ("next", "CanGoNext"),
                                ("play", "CanPlay"),
                                ("pause", "CanPause"),
                            )
                        },
                        "seek": can_seek,
                    },
                }
            )
        except (
            OSError,
            subprocess.SubprocessError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            AttributeError,
        ):
            continue
    # Merge real PipeWire/PulseAudio sink-inputs with open browser tab URLs and favicons.
    sink_inputs = _list_sink_inputs()
    _browser_family = lambda name: (
        "chromium" if any(k in (name or "").lower() for k in ("chrome", "chromium", "brave", "vivaldi", "edge"))
        else ("firefox" if any(k in (name or "").lower() for k in ("firefox", "zen")) else (name or "").lower())
    )
    browser_si_counts: dict[str, int] = {}
    for si in sink_inputs:
        fam = _browser_family(si["app_name"])
        browser_si_counts[fam] = browser_si_counts.get(fam, 0) + 1

    extra_stream_num: dict[str, int] = {}
    for si in sink_inputs:
        si_app = si["app_name"]
        si_fam = _browser_family(si_app)
        si_title = si["title"]
        si_low = si_title.strip().lower()
        if si_low in _DUMMY_STREAM_TITLES:
            continue
        matched_mpris = next(
            (
                s for s in sessions
                if (
                    (s.get("app_name") or "").lower() == si_app.lower()
                    or (_browser_family(s.get("app_name")) == si_fam and si_fam in {"chromium", "firefox"})
                )
                and not s.get("sink_input_id")
                and (
                    (s.get("title") or "").strip().lower() == si_low
                    or si_low in (s.get("title") or "").strip().lower()
                    or (s.get("title") or "").strip().lower() in si_low
                    or si_low == "playback"
                    or len([x for x in sink_inputs if _browser_family(x["app_name"]) == si_fam]) == 1
                )
            ),
            None,
        )
        if matched_mpris is not None:
            matched_mpris["sink_input_id"] = si["id"]
            if si.get("volume") is not None:
                matched_mpris["volume"] = si["volume"]
            continue

        if si_low == "playback":
            extra_stream_num[si_fam] = extra_stream_num.get(si_fam, 0) + 1
            si_title = f"{si_app} · Audio stream #{extra_stream_num[si_fam] + 1}"

        matched_tab = _match_browser_tab(si_title, None, browser_tabs)
        tab_url = matched_tab.get("url") if matched_tab else None
        si_domain, si_site_name, tab_thumb = _infer_site_info(tab_url, si_title, sessions)
        # Drop dead/corked local UI streams (e.g. Amethyst itself or orphaned subframes).
        if tab_url and re.search(r"://(?:127\.0\.0\.1|localhost)(?::\d+)?/", tab_url):
            continue
        if si["corked"] and browser_tabs and not matched_tab and not si_domain:
            continue

        is_active = not si["corked"] and not si["muted"]
        si_icon_url = (
            (matched_tab.get("icon_url") if matched_tab else None)
            or (f"/api/remote/media/favicon?domain={quote(si_domain, safe='')}" if si_domain else None)
        )
        art = tab_thumb or (matched_tab.get("yt_thumb") if matched_tab else None)
        sessions.append(
            {
                "supported": True,
                "active_player": f"sink-input:{si['id']}",
                "player_id": f"sink-input:{si['id']}",
                "sink_input_id": si["id"],
                "stream_only": True,
                "muted": bool(si["muted"]),
                "app_name": si_app,
                "app_icon": si["app_icon"],
                "page_url": tab_url,
                "site_domain": si_domain,
                "site_name": si_site_name,
                "site_icon_url": si_icon_url,
                "status": "Playing" if is_active else "Paused",
                "title": si_title,
                "artists": [],
                "artist": si_site_name or "",
                "album": "",
                "artwork_url": art,
                "remote_artwork_url": art,
                "art_key": None,
                "track_id": f"sink-input:{si['id']}",
                "duration": None,
                "position": 0,
                "position_ts": now,
                "can_seek": False,
                "volume": si["volume"],
                "shuffle": None,
                "loop_status": None,
                "controls": {
                    "previous": False,
                    "next": False,
                    "play": False,
                    "pause": False,
                    "seek": False,
                    "mute": True,
                },
            }
        )

    # Disambiguate multiple sessions from the same app (e.g. multiple browser tabs/windows)
    app_counts: dict[str, int] = {}
    for s in sessions:
        name = s.get("app_name") or "Media"
        app_counts[name] = app_counts.get(name, 0) + 1
    seen_app_idx: dict[str, int] = {}
    for s in sessions:
        name = s.get("app_name") or "Media"
        if app_counts.get(name, 0) > 1:
            idx = seen_app_idx.get(name, 0) + 1
            seen_app_idx[name] = idx
            title = (s.get("title") or "").strip()
            short_title = (title[:18] + "…") if len(title) > 18 else title
            s["session_label"] = f"{name} · {short_title}" if short_title else f"{name} #{idx}"
        else:
            s["session_label"] = name

    selected = next((session for session in sessions if session["player_id"] == player), None) if player else (
        min(sessions, key=lambda item: {"Playing": 0, "Paused": 1}.get(item["status"], 2)) if sessions else None
    )
    return {**(selected or idle), "players": sessions}


def media_control(action: str, player: str | None = None) -> dict[str, Any]:
    """Control one session (MPRIS or PipeWire sink-input), or pause all active sessions."""
    norm = action.lower().replace("_", "-")
    if norm == "pause-all":
        paused: list[str] = []
        for pid in _get_mpris_players():
            try:
                _busctl("call", pid, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", "Pause")
                paused.append(pid)
            except (OSError, subprocess.SubprocessError):
                continue
        for si in _list_sink_inputs():
            if not si["corked"] and not si["muted"] and _pactl_bin():
                try:
                    subprocess.run(["pactl", "set-sink-input-mute", si["id"], "1"], check=False, timeout=1.5)
                    paused.append(f"sink-input:{si['id']}")
                except (OSError, subprocess.SubprocessError):
                    continue
        return {"ok": True, "action": "pause-all", "players": paused}
    if player and player.startswith("sink-input:"):
        sid = player.split(":", 1)[1]
        if not sid.isdigit() or not _pactl_bin():
            return {"ok": False, "error": "Invalid audio stream"}
        arg = {
            "play": "0",
            "unmute": "0",
            "pause": "1",
            "mute": "1",
            "play-pause": "toggle",
            "toggle-mute": "toggle",
        }.get(norm)
        if arg is None:
            return {"ok": False, "error": f"Unsupported stream action: {action}"}
        try:
            subprocess.run(["pactl", "set-sink-input-mute", sid, arg], check=True, timeout=1.5)
            return {"ok": True, "action": action, "players": [player]}
        except (OSError, subprocess.SubprocessError):
            return {"ok": False, "error": "Could not update audio stream"}
    methods = {
        "play-pause": "PlayPause",
        "play": "Play",
        "pause": "Pause",
        "next": "Next",
        "previous": "Previous",
        "stop": "Stop",
    }
    method = methods.get(norm)
    if not method:
        return {"ok": False, "error": f"Invalid action: {action}"}
    player = player or get_playback_status().get("player_id")
    if not player or player not in _get_mpris_players():
        return {"ok": False, "error": "No active media player found"}
    try:
        _busctl("call", player, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", method)
        return {"ok": True, "action": action, "players": [player]}
    except (OSError, subprocess.SubprocessError):
        return {"ok": False, "error": "The desktop player could not accept this command"}


def media_seek(position_sec: int, player: str | None = None) -> dict[str, Any]:
    """Seek an MPRIS2 session to `position_sec` seconds."""
    playback = get_playback_status(player)
    target_player = playback.get("player_id")
    if not target_player or target_player not in _get_mpris_players():
        return {"ok": False, "error": "No active media player found"}
    pos_sec = max(0, int(position_sec))
    track_id = playback.get("track_id") or "/org/mpris/MediaPlayer2/TrackList/NoTrack"
    pos_us = pos_sec * 1_000_000
    try:
        _busctl(
            "call",
            target_player,
            "/org/mpris/MediaPlayer2",
            "org.mpris.MediaPlayer2.Player",
            "SetPosition",
            "ox",
            str(track_id),
            str(pos_us),
        )
        return {"ok": True, "player": target_player, "position": pos_sec}
    except (OSError, subprocess.SubprocessError):
        cur_pos = int(playback.get("position") or 0)
        offset_us = (pos_sec - cur_pos) * 1_000_000
        try:
            _busctl(
                "call",
                target_player,
                "/org/mpris/MediaPlayer2",
                "org.mpris.MediaPlayer2.Player",
                "Seek",
                "x",
                str(offset_us),
            )
            return {"ok": True, "player": target_player, "position": pos_sec}
        except (OSError, subprocess.SubprocessError):
            return {"ok": False, "error": "Player rejected seek"}


def get_media_status(player: str | None = None) -> dict[str, Any]:
    """Keep the remote audio contract while sharing all playback sessions and sink details."""
    vol, muted = get_volume_and_mute()
    mic_muted = get_mic_mute()
    sinks = list_sinks()
    default_sink = next((s for s in sinks if s.get("is_default")), sinks[0] if sinks else None)
    sources = list_sources()
    default_source = next((s for s in sources if s.get("is_default")), sources[0] if sources else None)
    source_outputs = list_source_outputs(sources)
    playback = get_playback_status(player=player)
    return {
        **playback,
        "volume": vol,
        "muted": muted,
        "mic_muted": mic_muted,
        "sinks": sinks,
        "default_sink": default_sink,
        "sources": sources,
        "default_source": default_source,
        "source_outputs": source_outputs,
        "artwork_url": playback.get("remote_artwork_url") or playback.get("artwork_url"),
        "artist": ", ".join(playback.get("artists", [])),
        "now_playing": {
            "player": playback["active_player"],
            "player_id": playback.get("player_id"),
            "app_name": playback.get("app_name"),
            "title": playback.get("title", ""),
            "artist": ", ".join(playback.get("artists", [])),
            "album": playback.get("album", ""),
            "artwork_url": playback.get("remote_artwork_url") or playback.get("artwork_url"),
            "duration": playback.get("duration"),
            "position": playback.get("position", 0),
            "can_seek": playback.get("can_seek", False),
        }
        if playback["active_player"]
        else None,
    }
