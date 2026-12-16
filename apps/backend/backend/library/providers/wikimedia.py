"""Wikimedia Commons Photo Provider.

Fetches free public domain and Creative Commons photography for places and landmarks.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

WIKIMEDIA_API_URL = "https://commons.wikimedia.org/w/api.php"


class WikimediaProvider(BaseProvider):
    """Wikimedia Commons Provider for Place and Landmark Imagery."""

    name = "wikimedia"
    type = "place"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 30  # 30 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch photos for place by 'lat,lon' or query term."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="place", provider=self.name)

        params: dict[str, Any] = {
            "action": "query",
            "prop": "imageinfo",
            "iiprop": "url|mime",
            "format": "json",
            "origin": "*",
        }

        # Check if coordinates (lat,lon)
        if "," in clean_id and all(p.replace("-", "").replace(".", "").isdigit() for p in clean_id.split(",")):
            lat, lon = clean_id.split(",")[:2]
            params.update({
                "generator": "geosearch",
                "ggscoord": f"{lat.strip()}|{lon.strip()}",
                "ggsradius": "500",
                "ggslimit": "3",
            })
        else:
            params.update({
                "generator": "search",
                "gsrsearch": clean_id,
                "gsrnamespace": "6",  # File: namespace
                "gsrlimit": "3",
            })

        resp = await http_client.get(
            WIKIMEDIA_API_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params=params,
        )

        if not resp or resp.status_code != 200:
            return result

        pages = (resp.json().get("query") or {}).get("pages") or {}
        photos = []
        for page in pages.values():
            infos = page.get("imageinfo") or []
            if infos:
                url = infos[0].get("url")
                mime = infos[0].get("mime", "")
                if url and ("jpeg" in mime or "png" in mime or "webp" in mime):
                    photos.append(url)

        photo_url = photos[0] if photos else None
        f = result.fields
        f["photo"] = FieldResult(name="photo", value=photo_url, source=self.name)
        f["photos"] = FieldResult(name="photos", value=photos, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        return []
