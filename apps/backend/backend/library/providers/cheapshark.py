"""CheapShark PC Game Deals and Pricing Provider.

Fetches cross-store pricing and deals across Steam, GOG, Epic, and Humble.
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

CHEAPSHARK_BASE_URL = "https://www.cheapshark.com/api/1.0"


class CheapSharkProvider(BaseProvider):
    """CheapShark Provider for Multi-Store PC Deals and Lowest Price Tracking."""

    name = "cheapshark"
    type = "game"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours for deals/prices

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch game deals by title or Steam AppID."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="game", provider=self.name)

        if not is_library_provider_enabled("cheapshark"):
            log.info("CheapShark provider is disabled in settings")
            return result

        params: dict[str, Any] = {"limit": 5}
        if clean_id.isdigit():
            params["steamAppID"] = clean_id
        else:
            params["title"] = clean_id

        resp = await http_client.get(
            f"{CHEAPSHARK_BASE_URL}/games",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params=params,
        )

        if not resp or resp.status_code != 200:
            return result

        items = resp.json() or []
        if not items:
            return result

        item = None
        if clean_id.isdigit():
            item = items[0]
        else:
            q_tokens = re.findall(r"[a-z0-9]+", clean_id.lower())
            for cand in items:
                c_title = cand.get("external") or ""
                c_tokens = re.findall(r"[a-z0-9]+", c_title.lower())
                if c_title.strip().lower() == clean_id.lower() or (
                    q_tokens and c_tokens and all(t in c_tokens for t in q_tokens) and len(c_tokens) <= len(q_tokens) + 3
                ):
                    item = cand
                    break
        if not item:
            return result
        game_id = item.get("gameID")
        title = item.get("external") or ""
        cheapest_price = item.get("cheapest")
        cheapest_str = f"${float(cheapest_price):.2f}" if cheapest_price else None
        thumb = item.get("thumb")
        steam_appid = item.get("steamAppID")

        actions = []
        if cheapest_str and game_id:
            actions.append({
                "label": f"Best Deal: {cheapest_str} on CheapShark",
                "url": f"https://www.cheapshark.com/redirect?dealID={item.get('cheapestDealID')}" if item.get("cheapestDealID") else f"https://www.cheapshark.com/search#q:{title}",
                "kind": "deal",
            })

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["cheapest_price"] = FieldResult(name="cheapest_price", value=cheapest_str, source=self.name)
        f["cover"] = FieldResult(name="cover", value=thumb, source=self.name)
        f["steam_appid"] = FieldResult(name="steam_appid", value=steam_appid, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search game deals on CheapShark."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("cheapshark"):
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            f"{CHEAPSHARK_BASE_URL}/games",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"title": clean_q, "limit": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        items = resp.json() or []
        results: list[SearchResult] = []
        for item in items:
            item_id = str(item.get("gameID"))
            title = item.get("external") or ""
            thumb = item.get("thumb")
            cheapest = item.get("cheapest")
            price_str = f"${float(cheapest):.2f}" if cheapest else None

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    image=thumb,
                    provider=self.name,
                    type="game",
                    extra={"cheapest": price_str, "steam_appid": item.get("steamAppID")},
                )
            )
            if len(results) >= limit:
                break

        return results
