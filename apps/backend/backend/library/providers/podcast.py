"""Composite Podcast Metadata Provider.

Unifies iTunes (podcast lookup and feed discovery), Podcast RSS (audio enclosures,
durations, show notes, chapters), and Odesli (cross-platform listen links)
into the exact entity structure expected by Mobile PodcastScreen.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.itunes import ITunesProvider
from backend.library.providers.odesli import OdesliProvider
from backend.library.providers.podcast_rss import PodcastRSSParser

log = logging.getLogger(__name__)


class PodcastProvider(BaseProvider):
    """Composite Podcast Provider coordinating Apple Podcasts, RSS feeds, and Odesli."""

    name = "podcast"
    type = "podcast"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def __init__(
        self,
        itunes: ITunesProvider | None = None,
        rss_parser: PodcastRSSParser | None = None,
        odesli: OdesliProvider | None = None,
    ):
        self.itunes = itunes or ITunesProvider()
        self.rss = rss_parser or PodcastRSSParser()
        self.odesli = odesli or OdesliProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch podcast episode details from Apple, Spotify, RSS, or title."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="podcast", provider=self.name)

        feed_url: str | None = None
        episode_hint: str | None = None
        actions: list[dict[str, Any]] = []

        # 1. Inspect URL type
        is_url = clean_id.startswith("http://") or clean_id.startswith("https://")
        if is_url:
            if "podcasts.apple.com" in clean_id:
                # Apple podcast link: resolve via iTunes lookup
                itunes_res = await self.itunes.fetch(clean_id)
                if itunes_res.fields.get("feed_url") and itunes_res.fields["feed_url"].value:
                    feed_url = str(itunes_res.fields["feed_url"].value)
                actions.append({"label": "Listen on Apple Podcasts", "url": clean_id, "kind": "listen"})

            elif "open.spotify.com" in clean_id:
                actions.append({"label": "Listen on Spotify", "url": clean_id, "kind": "listen"})
                # Use Odesli to resolve to Apple link if available
                odesli_res = await self.odesli.fetch(clean_id)
                links = (odesli_res.fields.get("links") and odesli_res.fields["links"].value) or {}
                if "applePodcasts" in links and links["applePodcasts"].get("url"):
                    apple_url = links["applePodcasts"]["url"]
                    actions.append({"label": "Listen on Apple Podcasts", "url": apple_url, "kind": "listen"})
                    it_res = await self.itunes.fetch(apple_url)
                    if it_res.fields.get("feed_url") and it_res.fields["feed_url"].value:
                        feed_url = str(it_res.fields["feed_url"].value)
                elif "title" in odesli_res.fields and odesli_res.fields["title"].value:
                    episode_hint = str(odesli_res.fields["title"].value)

            elif any(clean_id.endswith(ext) for ext in (".xml", ".rss", "/feed", "/rss")):
                feed_url = clean_id

        # 2. If no direct feed URL, try iTunes search
        if not feed_url:
            query = episode_hint or clean_id
            search_items = await self.itunes.search(query, limit=1)
            if search_items:
                feed_url = search_items[0].extra.get("feedUrl")
                if not episode_hint and " " in clean_id:
                    episode_hint = clean_id

        # 3. Parse RSS feed if we resolved one
        feed_data: dict[str, Any] = {}
        if feed_url:
            parsed = await self.rss.parse_feed(feed_url, episode_guid_or_title=episode_hint)
            if parsed:
                feed_data = parsed

        # 4. Synthesize final fields
        show_title = feed_data.get("show") or ""
        episode_title = feed_data.get("episode_title") or episode_hint or show_title or clean_id
        author = feed_data.get("author") or show_title
        synopsis = feed_data.get("description") or ""
        duration = feed_data.get("duration") or 0
        cover = feed_data.get("cover")
        audio_url = feed_data.get("audio_url")
        chapters = feed_data.get("chapters") or []

        # Resources array for audio player & chapter scroller
        resources: list[dict[str, Any]] = []
        if audio_url:
            resources.append({
                "type": "audio",
                "url": audio_url,
                "remote_url": audio_url,
                "name": episode_title,
            })
        for ch in chapters:
            resources.append(ch)

        # Format attributes
        attributes: dict[str, Any] = {}
        if show_title:
            attributes["Show"] = show_title
        if episode_title and episode_title != show_title:
            attributes["Episode"] = episode_title
        if duration > 0:
            h = duration // 3600
            m = (duration % 3600) // 60
            s = duration % 60
            dur_str = f"{h}h {m:02d}m" if h else f"{m}m {s:02d}s"
            attributes["Length"] = dur_str
        if feed_data.get("published"):
            attributes["Date"] = str(feed_data["published"])

        f = result.fields
        f["title"] = FieldResult(name="title", value=episode_title, source=self.name)
        f["show"] = FieldResult(name="show", value=show_title, source=self.name)
        f["author"] = FieldResult(name="author", value=author, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["duration"] = FieldResult(name="duration", value=duration, source=self.name)
        f["audio_url"] = FieldResult(name="audio_url", value=audio_url, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["resources"] = FieldResult(name="resources", value=resources, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search podcasts via iTunes."""
        return await self.itunes.search(query, limit=limit)
