"""Privacy switches and capability disclosures per external metadata provider (Phase 9)."""

from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger(__name__)

# Capability disclosures listing exactly what each provider receives
PROVIDER_DISCLOSURES: dict[str, dict[str, str]] = {
    "tmdb": {
        "name": "The Movie Database (TMDB)",
        "category": "movie",
        "data_sent": "Movie and TV titles, release year",
        "destination": "api.themoviedb.org",
    },
    "omdb": {
        "name": "Open Movie Database (OMDb)",
        "category": "movie",
        "data_sent": "Movie and series titles",
        "destination": "omdbapi.com",
    },
    "steam": {
        "name": "Steam Store API",
        "category": "game",
        "data_sent": "Game titles and Steam app IDs",
        "destination": "store.steampowered.com",
    },
    "rawg": {
        "name": "RAWG Video Games Database",
        "category": "game",
        "data_sent": "Game titles",
        "destination": "api.rawg.io",
    },
    "cheapshark": {
        "name": "CheapShark Game Deals",
        "category": "game",
        "data_sent": "Game titles",
        "destination": "cheapshark.com",
    },
    "openlibrary": {
        "name": "Open Library",
        "category": "book",
        "data_sent": "Book titles, author names, ISBN numbers",
        "destination": "openlibrary.org",
    },
    "googlebooks": {
        "name": "Google Books",
        "category": "book",
        "data_sent": "Book search queries, ISBN",
        "destination": "googleapis.com/books",
    },
    "itunes": {
        "name": "Apple iTunes Search API",
        "category": "podcast",
        "data_sent": "Podcast show and episode titles, music track queries",
        "destination": "itunes.apple.com",
    },
    "musicbrainz": {
        "name": "MusicBrainz Community Database",
        "category": "music",
        "data_sent": "Artist and track names",
        "destination": "musicbrainz.org",
    },
    "odesli": {
        "name": "Odesli / Songlink",
        "category": "music",
        "data_sent": "Streaming music URLs (Spotify, Apple Music, YouTube)",
        "destination": "api.song.link",
    },
    "osm": {
        "name": "OpenStreetMap / Nominatim",
        "category": "place",
        "data_sent": "Place names, geocoding search queries, coordinates",
        "destination": "nominatim.openstreetmap.org",
    },
    "wikimedia": {
        "name": "Wikimedia Commons",
        "category": "place",
        "data_sent": "Place names and location queries",
        "destination": "commons.wikimedia.org",
    },
    "themealdb": {
        "name": "TheMealDB",
        "category": "recipe",
        "data_sent": "Meal and recipe names",
        "destination": "themealdb.com",
    },
    "github": {
        "name": "GitHub API",
        "category": "app",
        "data_sent": "Repository owner and repository names",
        "destination": "api.github.com",
    },
    "wayback": {
        "name": "Internet Archive Wayback Machine",
        "category": "article",
        "data_sent": "URLs of dead or paywalled articles",
        "destination": "archive.org",
    },
}


class PrivacyManager:
    """Manages privacy switches per external provider."""

    _instance: PrivacyManager | None = None

    def __init__(self) -> None:
        # Default: all providers enabled unless explicitly turned off
        self._disabled_providers: set[str] = set()

    @classmethod
    def get_instance(cls) -> PrivacyManager:
        if cls._instance is None:
            cls._instance = PrivacyManager()
        return cls._instance

    def is_enabled(self, provider_name: str) -> bool:
        """Returns True if provider is allowed to make outbound network calls."""
        key = provider_name.strip().lower()
        return key not in self._disabled_providers

    def set_enabled(self, provider_name: str, enabled: bool) -> None:
        """Toggle provider privacy switch."""
        key = provider_name.strip().lower()
        if enabled:
            self._disabled_providers.discard(key)
            log.info("privacy switch: enabled provider %s", key)
        else:
            self._disabled_providers.add(key)
            log.info("privacy switch: disabled provider %s (outbound calls blocked)", key)

    def get_report(self) -> list[dict[str, Any]]:
        """Returns all provider privacy cards with what each receives and its switch state."""
        report = []
        for slug, meta in PROVIDER_DISCLOSURES.items():
            report.append({
                "provider": slug,
                "name": meta["name"],
                "category": meta["category"],
                "data_sent": meta["data_sent"],
                "destination": meta["destination"],
                "enabled": self.is_enabled(slug),
            })
        return report

    def clear(self) -> None:
        self._disabled_providers.clear()


def get_privacy_manager() -> PrivacyManager:
    return PrivacyManager.get_instance()
