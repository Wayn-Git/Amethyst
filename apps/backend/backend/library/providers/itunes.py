"""Apple iTunes Search and Lookup Metadata Provider.

Fetches podcasts, music, and App Store software metadata via the public iTunes API.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.config import is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup"


class ITunesProvider(BaseProvider):
    """iTunes Provider for Podcasts, Music, and iOS/macOS App Store Software."""

    name = "itunes"
    type = "podcast"
    rate_limit_per_second = 4.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch podcast or song details by iTunes ID or URL."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="podcast", provider=self.name)

        if not is_library_provider_enabled("itunes"):
            return result

        id_match = re.search(r"id(\d+)", clean_id)
        numeric_id = id_match.group(1) if id_match else (clean_id if clean_id.isdigit() else None)

        data: dict[str, Any] = {}
        if numeric_id:
            resp = await http_client.get(
                ITUNES_LOOKUP_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"id": numeric_id, "entity": "podcast,song,software"},
            )
            if resp and resp.status_code == 200:
                results = resp.json().get("results") or []
                if results:
                    data = results[0]

        if not data:
            # Fallback search by title
            search_items = await self.search(clean_id, limit=1)
            if search_items:
                data = search_items[0].extra

        if not data:
            return result

        kind = data.get("kind") or data.get("wrapperType") or "podcast"
        title = data.get("trackName") or data.get("collectionName") or ""
        artist = data.get("artistName") or ""
        feed_url = data.get("feedUrl")
        artwork = (
            data.get("artworkUrl600")
            or data.get("artworkUrl512")
            or data.get("artworkUrl100")
        )
        genre = data.get("primaryGenreName") or ""
        track_view_url = data.get("trackViewUrl") or data.get("collectionViewUrl") or ""

        duration_ms = data.get("trackTimeMillis")
        duration_sec = int(duration_ms / 1000) if duration_ms else None

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["artist"] = FieldResult(name="artist", value=artist, source=self.name)
        f["cover"] = FieldResult(name="cover", value=artwork, source=self.name)
        f["genre"] = FieldResult(name="genre", value=genre, source=self.name)
        f["feed_url"] = FieldResult(name="feed_url", value=feed_url, source=self.name)
        f["duration"] = FieldResult(name="duration", value=duration_sec, source=self.name)
        f["url"] = FieldResult(name="url", value=track_view_url, source=self.name)
        f["itunes_kind"] = FieldResult(name="itunes_kind", value=kind, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search iTunes for podcasts and music."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("itunes"):
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            ITUNES_SEARCH_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"term": clean_q, "media": "podcast", "entity": "podcast", "limit": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        results: list[SearchResult] = []
        for item in resp.json().get("results", []):
            item_id = str(item.get("collectionId") or item.get("trackId") or "")
            title = item.get("collectionName") or item.get("trackName") or ""
            img = item.get("artworkUrl600") or item.get("artworkUrl100")
            year_str = item.get("releaseDate") or ""
            year_val = int(year_str[:4]) if year_str and year_str[:4].isdigit() else None

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    year=year_val,
                    image=img,
                    provider=self.name,
                    type="podcast",
                    extra=item,
                )
            )
            if len(results) >= limit:
                break

        return results

    async def lookup_software(self, app_id_or_term: str) -> dict[str, Any] | None:
        """Lookup iOS/macOS software by app ID or search term."""
        clean = app_id_or_term.strip()
        numeric = re.search(r"id(\d+)", clean)
        app_id = numeric.group(1) if numeric else (clean if clean.isdigit() else None)

        if app_id:
            resp = await http_client.get(
                ITUNES_LOOKUP_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"id": app_id, "entity": "software"},
            )
        else:
            resp = await http_client.get(
                ITUNES_SEARCH_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"term": clean, "media": "software", "entity": "software", "limit": 1},
            )

        if not resp or resp.status_code != 200:
            return None

        results = resp.json().get("results") or []
        return results[0] if results else None
