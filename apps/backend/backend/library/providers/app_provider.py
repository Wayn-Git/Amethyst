"""Composite App and Tool Provider.

Coordinates GitHub repository metadata (for developer tools) and Apple iTunes Lookup
(for App Store apps and macOS software) into tool cards.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.github import GitHubProvider
from backend.library.providers.itunes import ITunesProvider

log = logging.getLogger(__name__)


class AppProvider(BaseProvider):
    """Composite App Provider coordinating GitHub and iTunes App Store."""

    name = "app"
    type = "app"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def __init__(
        self,
        github: GitHubProvider | None = None,
        itunes: ITunesProvider | None = None,
    ):
        self.github = github or GitHubProvider()
        self.itunes = itunes or ITunesProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch tool or app metadata by URL, repo slug, or app ID."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="app", provider=self.name)

        if "github.com" in clean_id or ("/" in clean_id and "apple.com" not in clean_id and not clean_id.startswith("http")):
            # Delegate to GitHub
            return await self.github.fetch(clean_id)

        if "apps.apple.com" in clean_id or "itunes.apple.com" in clean_id or "id" in clean_id:
            # Lookup App Store software via iTunes
            sw_data = await self.itunes.lookup_software(clean_id)
            if sw_data:
                name = sw_data.get("trackName") or ""
                desc = sw_data.get("description") or ""
                icon = sw_data.get("artworkUrl512") or sw_data.get("artworkUrl100")
                seller = sw_data.get("sellerName") or sw_data.get("artistName") or ""
                price = sw_data.get("formattedPrice") or "Free"
                version = sw_data.get("version")
                app_url = sw_data.get("trackViewUrl") or clean_id

                attributes: dict[str, Any] = {
                    "Developer": seller,
                    "Price": price,
                }
                if version:
                    attributes["Version"] = version
                if sw_data.get("averageUserRating"):
                    attributes["Rating"] = f"{sw_data['averageUserRating']:.1f} ★"

                actions = [{
                    "label": f"View on App Store ({price})",
                    "url": app_url,
                    "kind": "store",
                }]

                f = result.fields
                f["title"] = FieldResult(name="title", value=name, source=self.name)
                f["synopsis"] = FieldResult(name="synopsis", value=desc, source=self.name)
                f["cover"] = FieldResult(name="cover", value=icon, source=self.name)
                f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
                f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
                return result

        # Only fall back to GitHub lookup when identifier looks like an explicit owner/repo slug
        if "/" in clean_id and " " not in clean_id and not clean_id.startswith("http"):
            return await self.github.fetch(clean_id)
        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search apps and tools across GitHub, filtering out unrelated repo hits."""
        hits = await self.github.search(query, limit=limit)
        q_norm = "".join(ch for ch in (query or "").lower() if ch.isalnum())
        if not q_norm:
            return []
        filtered: list[SearchResult] = []
        for h in hits:
            repo_part = (h.id or "").split("/")[-1]
            r_norm = "".join(ch for ch in repo_part.lower() if ch.isalnum())
            if r_norm and (r_norm == q_norm or q_norm in r_norm or r_norm in q_norm):
                filtered.append(h)
        return filtered
