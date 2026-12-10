"""On-demand zero-download video URL resolution and HTTP Range proxy streaming.

Allows uncached Instagram/social reels and short videos to play natively inside
`<video>` via `/api/library/{id}/media` without forcing bulky `.mp4` downloads
onto disk before playback.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import subprocess
import time
from typing import AsyncIterator

import httpx
from fastapi.responses import StreamingResponse

from backend.mcp.ssrf import check_url_async
from backend.media.reel import fetch_reel

log = logging.getLogger(__name__)

_URL_CACHE_TTL = 300.0
_LIVE_URL_CACHE: dict[str, tuple[str, float]] = {}

_DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Referer": "https://www.instagram.com/",
}


def _resolve_ytdlp_stream_url(url: str) -> str | None:
    """Resolve a direct MP4 stream URL via `yt-dlp -g` without downloading."""
    exe = shutil.which("yt-dlp")
    if not exe:
        return None
    browsers: list[str | None] = [None]
    if "instagram.com" in url.lower() or "instagr.am" in url.lower():
        browsers.extend(["chromium", "chrome", "brave", "firefox"])
    for browser in browsers:
        cmd = [
            exe,
            "--no-warnings",
            "--no-playlist",
            "-f",
            "b[ext=mp4]/bv[ext=mp4]/b",
            "-g",
        ]
        if browser:
            cmd.extend(["--cookies-from-browser", browser])
        cmd.append(url)
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=22)
            if proc.returncode == 0 and proc.stdout:
                for line in proc.stdout.splitlines():
                    cand = line.strip()
                    if cand.startswith("https://") or cand.startswith("http://"):
                        return cand
        except Exception as exc:
            log.debug("yt-dlp -g failed (%s) for %s: %s", browser or "nocookies", url, exc)
    return None


async def resolve_live_video_url(url: str, *, force_refresh: bool = False) -> str | None:
    """Resolve a fresh playable remote video URL for `url` without disk download."""
    clean = (url or "").strip()
    if not clean or not clean.startswith(("http://", "https://")):
        return None

    now = time.monotonic()
    if not force_refresh:
        cached = _LIVE_URL_CACHE.get(clean)
        if cached and (now - cached[1]) < _URL_CACHE_TTL:
            return cached[0]

    direct_url: str | None = None
    try:
        reel = await fetch_reel(clean, dest=None)
        if reel and reel.direct_video_url and reel.direct_video_url.startswith(("http://", "https://")):
            direct_url = reel.direct_video_url
    except Exception as exc:
        log.debug("fetch_reel live resolve failed for %s: %s", clean, exc)

    if not direct_url:
        direct_url = await asyncio.to_thread(_resolve_ytdlp_stream_url, clean)

    if direct_url:
        _LIVE_URL_CACHE[clean] = (direct_url, now)
        if len(_LIVE_URL_CACHE) > 256:
            oldest_key = min(_LIVE_URL_CACHE, key=lambda k: _LIVE_URL_CACHE[k][1])
            _LIVE_URL_CACHE.pop(oldest_key, None)

    return direct_url


def invalidate_live_video_cache(url: str) -> None:
    _LIVE_URL_CACHE.pop((url or "").strip(), None)


async def stream_remote_video(
    remote_url: str,
    range_header: str | None = None,
    *,
    method: str = "GET",
) -> StreamingResponse | None:
    """Stream remote MP4 bytes with HTTP Range forwarding and zero disk write."""
    try:
        await check_url_async(remote_url)
    except Exception as exc:
        log.warning("SSRF blocked remote video stream %s: %s", remote_url, exc)
        return None

    req_headers = dict(_DEFAULT_HEADERS)
    if range_header:
        req_headers["Range"] = range_header

    client = httpx.AsyncClient(
        timeout=httpx.Timeout(25.0, connect=8.0),
        follow_redirects=True,
    )
    try:
        req = client.build_request(method if method in ("GET", "HEAD") else "GET", remote_url, headers=req_headers)
        upstream = await client.send(req, stream=True)
        ctype = (upstream.headers.get("content-type") or "video/mp4").lower()
        if upstream.status_code >= 400 or "text/html" in ctype:
            await upstream.aclose()
            await client.aclose()
            return None

        resp_headers: dict[str, str] = {
            "Accept-Ranges": upstream.headers.get("accept-ranges") or "bytes",
            "Cache-Control": "no-store",
        }
        for h in ("content-length", "content-range", "etag", "last-modified"):
            val = upstream.headers.get(h)
            if val:
                resp_headers[h.title()] = val

        media_type = ctype.split(";")[0].strip() or "video/mp4"
        if not media_type.startswith("video/") and media_type != "application/octet-stream":
            media_type = "video/mp4"

        async def _iter_chunks() -> AsyncIterator[bytes]:
            try:
                if method == "HEAD":
                    return
                async for chunk in upstream.aiter_bytes(chunk_size=65536):
                    if chunk:
                        yield chunk
            finally:
                await upstream.aclose()
                await client.aclose()

        return StreamingResponse(
            _iter_chunks(),
            status_code=upstream.status_code,
            headers=resp_headers,
            media_type=media_type,
        )
    except Exception as exc:
        log.debug("remote video range proxy failed for %s: %s", remote_url, exc)
        await client.aclose()
        return None
