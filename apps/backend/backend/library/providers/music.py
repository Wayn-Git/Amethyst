"""Composite Music Metadata Provider.

Unifies Odesli (Songlink cross-platform links), MusicBrainz (discography, covers),
and iTunes (music search) into structured track and album entity metadata.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.itunes import ITunesProvider
from backend.library.providers.musicbrainz import MusicBrainzProvider
from backend.library.providers.odesli import OdesliProvider

log = logging.getLogger(__name__)


class MusicProvider(BaseProvider):
    """Composite Music Provider coordinating Odesli, MusicBrainz, and iTunes."""

    name = "music"
    type = "music"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def __init__(
        self,
        odesli: OdesliProvider | None = None,
        musicbrainz: MusicBrainzProvider | None = None,
        itunes: ITunesProvider | None = None,
    ):
        self.odesli = odesli or OdesliProvider()
        self.musicbrainz = musicbrainz or MusicBrainzProvider()
        self.itunes = itunes or ITunesProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch song or album details across Odesli and MusicBrainz."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="music", provider=self.name)

        is_url = clean_id.startswith("http://") or clean_id.startswith("https://")
        odesli_res = None
        if is_url:
            odesli_res = await self.odesli.fetch(clean_id)

        odesli_fields = odesli_res.fields if odesli_res else {}

        # Query MusicBrainz if title/artist available or query is title
        query_text = (
            (odesli_fields.get("title") and odesli_fields["title"].value)
            or clean_id
        )

        mb_res = None
        if not is_url or (odesli_fields.get("title") and odesli_fields["title"].value):
            mb_res = await self.musicbrainz.fetch(query_text)
        mb_fields = mb_res.fields if mb_res else {}

        title = (
            (odesli_fields.get("title") and odesli_fields["title"].value)
            or (mb_fields.get("title") and mb_fields["title"].value)
            or clean_id
        )
        artist = (
            (odesli_fields.get("artist") and odesli_fields["artist"].value)
            or (mb_fields.get("artist") and mb_fields["artist"].value)
            or ""
        )
        album = mb_fields.get("album") and mb_fields["album"].value
        cover = (
            (odesli_fields.get("cover") and odesli_fields["cover"].value)
            or (mb_fields.get("cover") and mb_fields["cover"].value)
        )
        duration = mb_fields.get("duration") and mb_fields["duration"].value

        # Actions: streaming links
        actions = (odesli_fields.get("actions") and odesli_fields["actions"].value) or []

        attributes: dict[str, Any] = {}
        if artist:
            attributes["Artist"] = artist
        if album:
            attributes["Album"] = album
        if mb_fields.get("released") and mb_fields["released"].value:
            attributes["Year"] = str(mb_fields["released"].value)[:4]
        if duration:
            attributes["Duration"] = f"{duration // 60}:{duration % 60:02d}"

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["artist"] = FieldResult(name="artist", value=artist, source=self.name)
        f["album"] = FieldResult(name="album", value=album, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["duration"] = FieldResult(name="duration", value=duration, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search songs across iTunes and MusicBrainz."""
        return await self.itunes.search(query, limit=limit)
