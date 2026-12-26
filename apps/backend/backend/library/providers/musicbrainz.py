"""MusicBrainz and Cover Art Archive Provider.

Fetches open music metadata, artists, album releases, and verified cover art.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

MUSICBRAINZ_BASE = "https://musicbrainz.org/ws/2"
COVER_ART_BASE = "https://coverartarchive.org/release"


class MusicBrainzProvider(BaseProvider):
    """MusicBrainz Provider for Track, Artist, and Album Artwork Metadata."""

    name = "musicbrainz"
    type = "music"
    rate_limit_per_second = 1.0  # Respect MusicBrainz 1 req/sec rule
    cache_ttl_seconds = 86400 * 7  # 7 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch recording or release details by MBID or query."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="music", provider=self.name)

        # Check if MBID UUID format
        is_mbid = len(clean_id) == 36 and clean_id.count("-") == 4
        data: dict[str, Any] = {}

        if is_mbid:
            resp = await http_client.get(
                f"{MUSICBRAINZ_BASE}/recording/{clean_id}",
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"fmt": "json", "inc": "releases+artists"},
            )
            if resp and resp.status_code == 200:
                data = resp.json()
        else:
            # Search recording by title/query
            search_items = await self.search(clean_id, limit=1)
            if search_items:
                mbid = search_items[0].id
                resp = await http_client.get(
                    f"{MUSICBRAINZ_BASE}/recording/{mbid}",
                    provider=self.name,
                    rate_limit=self.rate_limit_per_second,
                    params={"fmt": "json", "inc": "releases+artists"},
                )
                if resp and resp.status_code == 200:
                    data = resp.json()

        if not data:
            return result

        if "recordings" in data and not data.get("title"):
            recs = data.get("recordings") or []
            if recs:
                data = recs[0]

        title = data.get("title") or ""
        artist_credits = data.get("artist-credit") or []
        artists = [a.get("name") for a in artist_credits if isinstance(a, dict) and a.get("name")]
        artist_str = ", ".join(artists) if artists else ""

        duration_ms = data.get("length")
        duration_sec = int(duration_ms / 1000) if duration_ms else None

        releases = data.get("releases") or []
        album_name = releases[0].get("title") if releases else ""
        release_date = releases[0].get("date") if releases else ""
        release_mbid = releases[0].get("id") if releases else None

        # Cover Art Archive
        cover_url = None
        if release_mbid:
            cover_url = f"{COVER_ART_BASE}/{release_mbid}/front"

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["artist"] = FieldResult(name="artist", value=artist_str, source=self.name)
        f["album"] = FieldResult(name="album", value=album_name, source=self.name)
        f["released"] = FieldResult(name="released", value=release_date, source=self.name)
        f["duration"] = FieldResult(name="duration", value=duration_sec, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover_url, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search MusicBrainz recordings."""
        clean_q = (query or "").strip()
        if not clean_q:
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            f"{MUSICBRAINZ_BASE}/recording",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"query": clean_q, "fmt": "json", "limit": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        recordings = resp.json().get("recordings") or []
        results: list[SearchResult] = []
        for rec in recordings:
            item_id = rec.get("id") or ""
            title = rec.get("title") or ""
            artists = [a.get("name") for a in rec.get("artist-credit", []) if isinstance(a, dict) and a.get("name")]
            artist_str = ", ".join(artists) if artists else ""

            results.append(
                SearchResult(
                    id=item_id,
                    title=f"{title} - {artist_str}" if artist_str else title,
                    provider=self.name,
                    type="music",
                    extra={"artist": artist_str},
                )
            )
            if len(results) >= limit:
                break

        return results
