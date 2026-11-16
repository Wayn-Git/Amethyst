"""Wayback Machine fallback for dead, deleted, or paywalled web articles."""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import quote

from backend.config import is_library_provider_enabled
from backend.library.providers.http import ProviderHttpClient

log = logging.getLogger(__name__)

WAYBACK_AVAILABILITY_API = "https://archive.org/wayback/available"


class WaybackClient:
    """Client querying Internet Archive Wayback Machine for preserved snapshots."""

    def __init__(self, http_client: ProviderHttpClient | None = None) -> None:
        self.http = http_client or ProviderHttpClient()

    async def get_available_snapshot(self, target_url: str) -> dict[str, Any] | None:
        """Check if an archived snapshot is available for target_url."""
        from backend.library.privacy import get_privacy_manager
        if not get_privacy_manager().is_enabled("wayback") or not is_library_provider_enabled("wayback"):
            log.debug("wayback provider disabled in settings; skipping snapshot query")
            return None

        clean_url = target_url.strip()
        if not clean_url:
            return None

        query_url = f"{WAYBACK_AVAILABILITY_API}?url={quote(clean_url, safe=':/?&=#')}"
        try:
            resp = await self.http.get(query_url, timeout=10.0)
            if not resp or resp.status_code != 200:
                return None

            data = resp.json()
            snapshots = data.get("archived_snapshots") or {}
            closest = snapshots.get("closest")
            if closest and closest.get("available") and closest.get("url"):
                return {
                    "url": closest["url"],
                    "timestamp": closest.get("timestamp"),
                    "status": closest.get("status"),
                    "original_url": clean_url,
                }
        except Exception as exc:
            log.warning("wayback snapshot lookup failed for %s: %s", clean_url, exc)

        return None

    async def fetch_archived_content(self, target_url: str) -> dict[str, Any] | None:
        """Fetch archived snapshot metadata and HTML content if available."""
        snapshot = await self.get_available_snapshot(target_url)
        if not snapshot:
            return None

        archive_url = snapshot["url"]
        try:
            resp = await self.http.get(archive_url, timeout=15.0)
            if resp and resp.status_code == 200:
                snapshot["html"] = resp.text
                return snapshot
        except Exception as exc:
            log.warning("failed fetching archived body from %s: %s", archive_url, exc)

        return snapshot


def should_trigger_wayback_fallback(status_code: int | None, error_message: str = "") -> bool:
    """Determine whether a fetch failure warrants Wayback Machine retrieval."""
    if status_code in (401, 403, 404, 410, 429, 451, 500, 502, 503, 504):
        return True

    err_lower = (error_message or "").lower()
    paywall_keywords = (
        "paywall", "subscribe", "subscription", "blocked", "access denied",
        "cloudflare", "just a moment", "captcha", "forbidden", "not found",
        "404", "403", "410", "401", "returned http", "no readable text", "very little text"
    )
    return any(k in err_lower for k in paywall_keywords)
