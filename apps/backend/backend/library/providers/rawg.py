"""RAWG Video Games Database Metadata Provider.

Fetches cross-platform game details, console support (PS, Xbox, Switch), Metacritic scores, and game series.
Respects provider privacy switch and requires free RAWG API key.
"""

from __future__ import annotations

import logging
import os
from typing import Any

from backend.config import get_library_provider_raw_key, is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

RAWG_BASE_URL = "https://api.rawg.io/api"


class RAWGProvider(BaseProvider):
    """RAWG Provider for Cross-Platform Game Data and Similar Titles."""

    name = "rawg"
    type = "game"
    rate_limit_per_second = 4.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def _get_api_key(self) -> str:
        raw_key, _ = get_library_provider_raw_key("rawg")
        return raw_key.strip() or os.environ.get("RAWG_API_KEY", "").strip()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch game metadata from RAWG by slug or title."""
        clean_id = (identifier or "").strip().lower().replace(" ", "-")
        result = ProviderResult(id=clean_id, type="game", provider=self.name)

        if not is_library_provider_enabled("rawg"):
            log.info("RAWG provider is disabled in settings")
            return result

        key = self._get_api_key()
        if not key:
            log.info("RAWG API key not configured; returning empty provider result")
            return result

        # First try direct slug lookup
        detail_url = f"{RAWG_BASE_URL}/games/{clean_id}"
        resp = await http_client.get(
            detail_url,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"key": key},
        )

        data: dict[str, Any] = {}
        if resp and resp.status_code == 200:
            data = resp.json()
        else:
            # Fallback search by query
            search_items = await self.search(identifier, limit=1)
            if search_items:
                slug = search_items[0].extra.get("slug") or search_items[0].id
                fallback_resp = await http_client.get(
                    f"{RAWG_BASE_URL}/games/{slug}",
                    provider=self.name,
                    rate_limit=self.rate_limit_per_second,
                    params={"key": key},
                )
                if fallback_resp and fallback_resp.status_code == 200:
                    data = fallback_resp.json()

        if not data:
            return result

        title = data.get("name") or ""
        synopsis = data.get("description_raw") or data.get("description") or ""
        background_image = data.get("background_image")
        released = data.get("released") or ""
        metacritic = data.get("metacritic")

        # Platforms
        platforms_list = data.get("platforms") or []
        platforms = [p.get("platform", {}).get("name") for p in platforms_list if p.get("platform", {}).get("name")]
        platform_str = " / ".join(platforms) if platforms else ""

        # Developers / Publishers
        developers = [d.get("name") for d in data.get("developers", []) if d.get("name")]
        publishers = [p.get("name") for p in data.get("publishers", []) if p.get("name")]

        # ESRB
        esrb = (data.get("esrb_rating") or {}).get("name")

        # Fetch similar titles (game series)
        series_resp = await http_client.get(
            f"{RAWG_BASE_URL}/games/{data.get('slug') or clean_id}/game-series",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"key": key, "page_size": 4},
        )
        similar_items = []
        if series_resp and series_resp.status_code == 200:
            series_data = series_resp.json().get("results") or []
            for s in series_data[:4]:
                s_name = s.get("name")
                if s_name and s_name.lower() != title.lower():
                    s_rel = s.get("released") or ""
                    similar_items.append({
                        "title": s_name,
                        "year": s_rel[:4] if s_rel else "",
                        "poster": s.get("background_image"),
                        "reason": "Part of the same game series",
                    })

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=background_image, source=self.name)
        f["platforms"] = FieldResult(name="platforms", value=platform_str, source=self.name)
        f["released"] = FieldResult(name="released", value=released, source=self.name)
        f["score"] = FieldResult(name="score", value=f"{metacritic} Metacritic" if metacritic else None, source=self.name)
        f["developer"] = FieldResult(name="developer", value=", ".join(developers), source=self.name)
        f["publisher"] = FieldResult(name="publisher", value=", ".join(publishers), source=self.name)
        f["esrb"] = FieldResult(name="esrb", value=esrb, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search games on RAWG."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("rawg"):
            return []

        key = self._get_api_key()
        if not key:
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            f"{RAWG_BASE_URL}/games",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"key": key, "search": clean_q, "page_size": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json() or {}
        results: list[SearchResult] = []
        for item in data.get("results", []):
            item_id = str(item.get("id"))
            title = item.get("name") or ""
            released = item.get("released") or ""
            year_val = int(released[:4]) if released and released[:4].isdigit() else None
            img = item.get("background_image")

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    year=year_val,
                    image=img,
                    provider=self.name,
                    type="game",
                    extra={"slug": item.get("slug")},
                )
            )
            if len(results) >= limit:
                break

        return results
