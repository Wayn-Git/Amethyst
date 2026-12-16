"""Steam Store Metadata Provider.

Fetches game details, cover art, platforms, and India pricing (INR) via Steam Store API.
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

STEAM_APPDETAILS_URL = "https://store.steampowered.com/api/appdetails"
STEAM_STORESEARCH_URL = "https://store.steampowered.com/api/storesearch/"


class SteamProvider(BaseProvider):
    """Steam Provider for Game Specs, Media, and Regional INR Pricing."""

    name = "steam"
    type = "game"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours for prices/deals

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch game details by Steam AppID, Steam URL, or game title."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="game", provider=self.name)

        if not is_library_provider_enabled("steam"):
            log.info("Steam provider is disabled in settings")
            return result

        app_id: str | None = None
        # Extract numeric AppID from URL or identifier
        match = re.search(r"(?:app/|id=)?(\d+)", clean_id)
        if match and (clean_id.isdigit() or "steampowered.com" in clean_id or "steamcommunity.com" in clean_id):
            app_id = match.group(1)
        else:
            # Search by title and verify match so e.g. "GTA VI" never resolves to "GTA V"
            candidates = await self.search(clean_id, limit=5)
            q_tokens = re.findall(r"[a-z0-9]+", clean_id.lower())
            for cand in candidates:
                c_tokens = re.findall(r"[a-z0-9]+", (cand.title or "").lower())
                if not c_tokens:
                    continue
                if cand.title.strip().lower() == clean_id.lower() or (
                    q_tokens and all(t in c_tokens for t in q_tokens) and len(c_tokens) <= len(q_tokens) + 2
                ):
                    app_id = cand.id
                    break

        if not app_id:
            return result

        # Query Steam appdetails in Indian Region (INR)
        resp = await http_client.get(
            STEAM_APPDETAILS_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"appids": app_id, "cc": "in", "l": "english"},
        )

        if not resp or resp.status_code != 200:
            return result

        payload = resp.json() or {}
        app_data = payload.get(app_id, {})
        if not app_data.get("success"):
            return result

        data = app_data.get("data", {})
        title = data.get("name") or ""
        synopsis = data.get("short_description") or data.get("detailed_description") or ""
        header_image = data.get("header_image")

        # Platforms mapping
        platforms_dict = data.get("platforms") or {}
        platform_names = []
        if platforms_dict.get("windows"):
            platform_names.append("Windows")
        if platforms_dict.get("mac"):
            platform_names.append("macOS")
        if platforms_dict.get("linux"):
            platform_names.append("Linux")
        platform_str = " / ".join(platform_names) if platform_names else "PC"

        # Pricing (INR)
        is_free = data.get("is_free", False)
        price_overview = data.get("price_overview") or {}
        price_str = ""
        if is_free:
            price_str = "Free to Play"
        elif price_overview.get("final_formatted"):
            price_str = price_overview["final_formatted"].strip()
        elif price_overview.get("final"):
            final_cents = price_overview["final"]
            price_str = f"₹{final_cents / 100:,.2f}"

        # Developers / Publishers / Release date
        developers = data.get("developers") or []
        dev_str = ", ".join(developers) if developers else ""

        publishers = data.get("publishers") or []
        pub_str = ", ".join(publishers) if publishers else ""

        release_info = data.get("release_date") or {}
        release_date = release_info.get("date") or ""

        # Metacritic score
        metacritic_info = data.get("metacritic") or {}
        metacritic_score = metacritic_info.get("score")
        score_str = f"{metacritic_score} Metacritic" if metacritic_score else None

        # Genres
        genres = [g.get("description") for g in data.get("genres", []) if g.get("description")]
        genre_str = " · ".join(genres) if genres else ""

        # Store action link
        store_url = f"https://store.steampowered.com/app/{app_id}"
        actions = [{
            "label": f"View on Steam ({price_str})" if price_str else "View on Steam",
            "url": store_url,
            "kind": "store",
        }]

        # Screenshots / Media
        screenshots = [s.get("path_full") for s in data.get("screenshots", []) if s.get("path_full")]

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=header_image, source=self.name)
        f["platforms"] = FieldResult(name="platforms", value=platform_str, source=self.name)
        f["price"] = FieldResult(name="price", value=price_str, source=self.name)
        f["developer"] = FieldResult(name="developer", value=dev_str, source=self.name)
        f["publisher"] = FieldResult(name="publisher", value=pub_str, source=self.name)
        f["release_date"] = FieldResult(name="release_date", value=release_date, source=self.name)
        f["score"] = FieldResult(name="score", value=score_str, source=self.name)
        f["genre"] = FieldResult(name="genre", value=genre_str, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["screenshots"] = FieldResult(name="screenshots", value=screenshots[:4], source=self.name)
        f["steam_appid"] = FieldResult(name="steam_appid", value=app_id, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search Steam Store by title."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("steam"):
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            STEAM_STORESEARCH_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"term": clean_q, "l": "english", "cc": "in"},
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json() or {}
        items = data.get("items") or []
        results: list[SearchResult] = []

        for item in items:
            item_id = str(item.get("id"))
            title = item.get("name") or ""
            tiny_image = item.get("tiny_image")
            # Convert tiny image to header image
            header_img = f"https://cdn.akamai.steamstatic.com/steam/apps/{item_id}/header.jpg" if item_id else tiny_image
            price_info = item.get("price") or {}
            price_str = None
            if price_info.get("final"):
                price_str = f"₹{price_info['final'] / 100:,.0f}"

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    image=header_img,
                    provider=self.name,
                    type="game",
                    extra={"price": price_str},
                )
            )
            if len(results) >= limit:
                break

        return results
