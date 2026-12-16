"""Podcast RSS Feed Parser.

Parses podcast RSS XML feeds to extract episodes, audio enclosure URLs,
durations, show notes, and chapter markers.
"""

from __future__ import annotations

import logging
import re
import xml.etree.ElementTree as ET
from typing import Any

from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

# Common XML namespaces used in podcast RSS feeds
NAMESPACES = {
    "itunes": "http://www.itunes.com/dtds/podcast-1.0.dtd",
    "podcast": "https://podcastindex.org/namespace/1.0",
    "content": "http://purl.org/rss/1.0/modules/content/",
}


def parse_duration_str(raw: str | int | float | None) -> int:
    """Convert duration string (HH:MM:SS, MM:SS, or seconds) into integer seconds."""
    if raw is None:
        return 0
    if isinstance(raw, (int, float)):
        return max(0, int(raw))

    text = str(raw).strip()
    if not text:
        return 0

    if text.isdigit():
        return int(text)

    parts = text.split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(float(parts[2]))
        if len(parts) == 2:
            return int(parts[0]) * 60 + int(float(parts[1]))
    except Exception:
        pass
    return 0


def extract_chapters_from_text(text: str) -> list[dict[str, Any]]:
    """Extract chapter markers matching timestamps (e.g. '04:15 Intro', '(12:30) Topic')."""
    chapters: list[dict[str, Any]] = []
    if not text:
        return chapters

    pattern = re.compile(r"(?:^|\n)[\[\(]?(\d{1,2}:\d{2}(?::\d{2})?)[\]\)]?\s*[-–—:]?\s*(.+?)(?=\n|$)", re.M)
    for match in pattern.finditer(text):
        time_str, name = match.group(1), match.group(2).strip()
        sec = parse_duration_str(time_str)
        if name and sec >= 0:
            chapters.append({
                "type": "chapter",
                "name": name,
                "detail": str(sec),
            })
    return chapters


class PodcastRSSParser:
    """Parser for podcast RSS feeds and episode audio enclosures."""

    async def parse_feed(self, feed_url: str, episode_guid_or_title: str | None = None) -> dict[str, Any] | None:
        """Fetch and parse feed XML. Returns metadata for channel and target episode."""
        resp = await http_client.get(feed_url, provider="podcast", rate_limit=3.0)
        if not resp or resp.status_code != 200:
            return None

        try:
            root = ET.fromstring(resp.content)
        except Exception as e:
            log.warning("XML parse error on feed %s: %s", feed_url, e)
            return None

        channel = root.find("channel")
        if channel is None:
            return None

        show_title = channel.findtext("title") or ""
        show_desc = channel.findtext("description") or ""
        itunes_author = channel.findtext("itunes:author", namespaces=NAMESPACES) or ""

        # Show image
        image_url = None
        itunes_img = channel.find("itunes:image", namespaces=NAMESPACES)
        if itunes_img is not None and itunes_img.attrib.get("href"):
            image_url = itunes_img.attrib["href"]
        elif channel.find("image") is not None:
            image_url = channel.find("image").findtext("url")

        items = channel.findall("item")
        if not items:
            return {
                "show": show_title,
                "author": itunes_author or show_title,
                "show_description": show_desc,
                "cover": image_url,
                "episode": None,
            }

        # Select target episode: match by guid or title substring, or pick first (latest)
        selected_item = items[0]
        if episode_guid_or_title:
            q = episode_guid_or_title.strip().lower()
            for it in items:
                guid = (it.findtext("guid") or "").strip().lower()
                title = (it.findtext("title") or "").strip().lower()
                if q in guid or q in title or guid in q or title in q:
                    selected_item = it
                    break

        ep_title = selected_item.findtext("title") or ""
        ep_desc = (
            selected_item.findtext("content:encoded", namespaces=NAMESPACES)
            or selected_item.findtext("description")
            or ""
        )
        pub_date = selected_item.findtext("pubDate") or ""
        duration_raw = selected_item.findtext("itunes:duration", namespaces=NAMESPACES)
        duration_sec = parse_duration_str(duration_raw)

        # Audio enclosure
        audio_url = None
        audio_type = "audio/mpeg"
        enclosure = selected_item.find("enclosure")
        if enclosure is not None and enclosure.attrib.get("url"):
            audio_url = enclosure.attrib["url"]
            audio_type = enclosure.attrib.get("type", "audio/mpeg")

        # Episode cover
        ep_img = selected_item.find("itunes:image", namespaces=NAMESPACES)
        if ep_img is not None and ep_img.attrib.get("href"):
            cover_url = ep_img.attrib["href"]
        else:
            cover_url = image_url

        # Chapters from description or podcast namespace
        chapters = extract_chapters_from_text(ep_desc)

        return {
            "show": show_title,
            "author": itunes_author or show_title,
            "episode_title": ep_title,
            "description": ep_desc,
            "published": pub_date,
            "duration": duration_sec,
            "audio_url": audio_url,
            "audio_type": audio_type,
            "cover": cover_url,
            "chapters": chapters,
        }
