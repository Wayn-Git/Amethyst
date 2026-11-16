"""Composite Game Metadata Provider.

Unifies Steam (INR pricing, PC specs, header art), RAWG (console platforms, Metacritic, series),
and CheapShark (lowest PC deals) into the entity structure expected by Mobile GameScreen.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.cheapshark import CheapSharkProvider
from backend.library.providers.rawg import RAWGProvider
from backend.library.providers.steam import SteamProvider

log = logging.getLogger(__name__)


class GameProvider(BaseProvider):
    """Composite Game Provider coordinating Steam, RAWG, and CheapShark."""

    name = "game"
    type = "game"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours (prices/availability)

    def __init__(
        self,
        steam: SteamProvider | None = None,
        rawg: RAWGProvider | None = None,
        cheapshark: CheapSharkProvider | None = None,
    ):
        self.steam = steam or SteamProvider()
        self.rawg = rawg or RAWGProvider()
        self.cheapshark = cheapshark or CheapSharkProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch game metadata across providers, merging PC store data with console specs."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="game", provider=self.name)

        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        # 1. Fetch Steam data if enabled
        steam_res = await self.steam.fetch(clean_id) if privacy.is_enabled("steam") else None
        steam_fields = steam_res.fields if steam_res else {}

        # 2. Determine title or query for RAWG and CheapShark
        title = ""
        if "title" in steam_fields and steam_fields["title"].value:
            title = str(steam_fields["title"].value)
        elif not clean_id.isdigit():
            title = clean_id

        # 3. Fetch from RAWG if enabled
        rawg_res = await self.rawg.fetch(title or clean_id) if ((title or clean_id) and privacy.is_enabled("rawg")) else None
        rawg_fields = rawg_res.fields if rawg_res else {}

        # 4. Fetch deals from CheapShark if enabled
        cheapshark_res = None
        if title and privacy.is_enabled("cheapshark"):
            cheapshark_res = await self.cheapshark.fetch(title)
        cheapshark_fields = cheapshark_res.fields if cheapshark_res else {}

        # 5. Merge fields
        game_title = (
            title
            or (rawg_fields.get("title") and rawg_fields["title"].value)
            or (cheapshark_fields.get("title") and cheapshark_fields["title"].value)
            or ""
        )
        synopsis = (
            (steam_fields.get("synopsis") and steam_fields["synopsis"].value)
            or (rawg_fields.get("synopsis") and rawg_fields["synopsis"].value)
            or ""
        )
        cover = (
            (steam_fields.get("cover") and steam_fields["cover"].value)
            or (rawg_fields.get("cover") and rawg_fields["cover"].value)
            or (cheapshark_fields.get("cover") and cheapshark_fields["cover"].value)
        )
        price_val = steam_fields.get("price") and steam_fields["price"].value

        # Platforms: combine Steam PC platforms with RAWG console platforms
        steam_plat = steam_fields.get("platforms") and steam_fields["platforms"].value
        rawg_plat = rawg_fields.get("platforms") and rawg_fields["platforms"].value
        plat_set = []
        if steam_plat:
            plat_set.extend([p.strip() for p in str(steam_plat).split("/") if p.strip()])
        if rawg_plat:
            plat_set.extend([p.strip() for p in str(rawg_plat).split("/") if p.strip()])
        # Deduplicate preserving order
        seen_plat: set[str] = set()
        dedup_plat = []
        for p in plat_set:
            norm = p.lower()
            if norm not in seen_plat:
                seen_plat.add(norm)
                dedup_plat.append(p)
        platform_str = " / ".join(dedup_plat) if dedup_plat else (steam_plat or rawg_plat or "PC")

        developer = (
            (steam_fields.get("developer") and steam_fields["developer"].value)
            or (rawg_fields.get("developer") and rawg_fields["developer"].value)
            or ""
        )
        publisher = (
            (steam_fields.get("publisher") and steam_fields["publisher"].value)
            or (rawg_fields.get("publisher") and rawg_fields["publisher"].value)
            or ""
        )
        released = (
            (steam_fields.get("release_date") and steam_fields["release_date"].value)
            or (rawg_fields.get("released") and rawg_fields["released"].value)
            or ""
        )
        score = (
            (steam_fields.get("score") and steam_fields["score"].value)
            or (rawg_fields.get("score") and rawg_fields["score"].value)
        )

        # Merge actions: Steam store link + CheapShark deals
        actions: list[dict[str, Any]] = []
        if steam_fields.get("actions") and steam_fields["actions"].value:
            actions.extend(steam_fields["actions"].value)
        if cheapshark_fields.get("actions") and cheapshark_fields["actions"].value:
            actions.extend(cheapshark_fields["actions"].value)

        # Similar games from RAWG
        similar_items = (rawg_fields.get("similar") and rawg_fields["similar"].value) or []

        # Construct attributes dictionary for GameScreen
        attributes: dict[str, Any] = {}
        if platform_str:
            attributes["platforms"] = platform_str
        if price_val:
            attributes["price"] = str(price_val)
        if developer:
            attributes["developer"] = str(developer)
        if publisher:
            attributes["publisher"] = str(publisher)
        if released:
            attributes["released"] = str(released)
        if score:
            attributes["score"] = str(score)

        f = result.fields
        f["title"] = FieldResult(name="title", value=game_title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["rating"] = FieldResult(name="rating", value=score, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search games across Steam, RAWG, and CheapShark respecting privacy switches."""
        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        if privacy.is_enabled("steam"):
            steam_results = await self.steam.search(query, limit=limit)
            if steam_results:
                return steam_results
        if privacy.is_enabled("rawg"):
            rawg_results = await self.rawg.search(query, limit=limit)
            if rawg_results:
                return rawg_results
        if privacy.is_enabled("cheapshark"):
            return await self.cheapshark.search(query, limit=limit)
        return []
