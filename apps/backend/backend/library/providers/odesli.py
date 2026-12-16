"""Odesli (Songlink) Cross-Platform Music and Podcast Links Provider.

Resolves Spotify, Apple Music, and other media links to cross-platform streaming URLs.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

ODESLI_BASE_URL = "https://api.song.link/v1-alpha.1/links"


class OdesliProvider(BaseProvider):
    """Odesli Provider for Universal Music and Podcast Platform Linking."""

    name = "odesli"
    type = "music"
    rate_limit_per_second = 4.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch cross-platform streaming links from a song or episode URL."""
        clean_url = (identifier or "").strip()
        result = ProviderResult(id=clean_url, type="music", provider=self.name)

        if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
            return result

        resp = await http_client.get(
            ODESLI_BASE_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"url": clean_url},
        )

        if not resp or resp.status_code != 200:
            return result

        data = resp.json() or {}
        entity_id = data.get("entityUniqueId")
        entities = data.get("entitiesByUniqueId") or {}
        main_entity = entities.get(entity_id) or (list(entities.values())[0] if entities else {})

        title = main_entity.get("title") or ""
        artist = main_entity.get("artistName") or ""
        thumb = main_entity.get("thumbnailUrl")

        # Extract platform links
        links_by_platform = data.get("linksByPlatform") or {}
        actions: list[dict[str, Any]] = []

        platform_labels = {
            "spotify": "Listen on Spotify",
            "appleMusic": "Listen on Apple Music",
            "youtubeMusic": "Listen on YouTube Music",
            "youtube": "Watch on YouTube",
            "amazonMusic": "Listen on Amazon Music",
            "tidal": "Listen on Tidal",
            "soundcloud": "Listen on SoundCloud",
            "deezer": "Listen on Deezer",
        }

        for p_key, label in platform_labels.items():
            link_info = links_by_platform.get(p_key)
            if link_info and link_info.get("url"):
                actions.append({
                    "label": label,
                    "url": link_info["url"],
                    "kind": "listen",
                    "platform": p_key,
                })

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["artist"] = FieldResult(name="artist", value=artist, source=self.name)
        f["cover"] = FieldResult(name="cover", value=thumb, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["links"] = FieldResult(name="links", value=links_by_platform, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Odesli requires a valid URL; search delegates to music/podcast searchers."""
        return []
