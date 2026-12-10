"""Provider Registry: Central Dispatcher for Outside Lookups and Searches.

Integrates Providers, ProviderCache, and ProviderHealthTracker.
Guarantees empty states and graceful degradation on any upstream error.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider
from backend.library.providers.cache import ProviderCache
from backend.library.providers.health import health_tracker

log = logging.getLogger(__name__)


def _has_payload(fields: dict[str, Any] | None) -> bool:
    """True when a lookup result carries at least one real value.

    A provider that cannot reach its API can still return a field map whose
    keys exist but whose values are all empty. Caching that shape for the full
    provider TTL is what makes a later, correctly configured lookup keep
    returning a blank entity.
    """
    if not fields:
        return False
    for entry in fields.values():
        if isinstance(entry, dict):
            value = entry.get("value")
        else:
            value = getattr(entry, "value", entry)
        if value is None or value == "":
            continue
        if isinstance(value, (list, dict)) and not value:
            continue
        return True
    return False


class ProviderRegistry:
    """Registry managing external providers and coordinated cached lookup."""

    _instance: ProviderRegistry | None = None

    def __init__(self, cache: ProviderCache | None = None, auto_register: bool = True):
        self._providers: dict[str, BaseProvider] = {}
        self.cache = cache or ProviderCache()
        if auto_register:
            self._register_default_providers()

    def _register_default_providers(self) -> None:
        """Register Phase 5 and Phase 6 real metadata providers."""
        try:
            # Phase 5: Movies, games, books
            from backend.library.providers.book import BookProvider
            from backend.library.providers.cheapshark import CheapSharkProvider
            from backend.library.providers.game import GameProvider
            from backend.library.providers.googlebooks import GoogleBooksProvider
            from backend.library.providers.movie import MovieProvider
            from backend.library.providers.omdb import OMDbProvider
            from backend.library.providers.openlibrary import OpenLibraryProvider
            from backend.library.providers.rawg import RAWGProvider
            from backend.library.providers.steam import SteamProvider
            from backend.library.providers.tmdb import TMDBProvider

            # Phase 6: Podcasts, places, recipes, products, apps
            from backend.library.providers.app_provider import AppProvider
            from backend.library.providers.github import GitHubProvider
            from backend.library.providers.itunes import ITunesProvider
            from backend.library.providers.music import MusicProvider
            from backend.library.providers.musicbrainz import MusicBrainzProvider
            from backend.library.providers.odesli import OdesliProvider
            from backend.library.providers.osm import OSMProvider
            from backend.library.providers.place import PlaceProvider
            from backend.library.providers.podcast import PodcastProvider
            from backend.library.providers.product import ProductProvider
            from backend.library.providers.recipe import RecipeProvider
            from backend.library.providers.themealdb import TheMealDBProvider
            from backend.library.providers.wikimedia import WikimediaProvider

            # Underlying specific providers
            tmdb = TMDBProvider()
            omdb = OMDbProvider()
            steam = SteamProvider()
            rawg = RAWGProvider()
            cheapshark = CheapSharkProvider()
            openlibrary = OpenLibraryProvider()
            googlebooks = GoogleBooksProvider()

            itunes = ITunesProvider()
            odesli = OdesliProvider()
            musicbrainz = MusicBrainzProvider()
            osm = OSMProvider()
            wikimedia = WikimediaProvider()
            themealdb = TheMealDBProvider()
            github = GitHubProvider()

            self.register(tmdb)
            self.register(omdb)
            self.register(steam)
            self.register(rawg)
            self.register(cheapshark)
            self.register(openlibrary)
            self.register(googlebooks)

            self.register(itunes)
            self.register(odesli)
            self.register(musicbrainz)
            self.register(osm)
            self.register(wikimedia)
            self.register(themealdb)
            self.register(github)

            # Composite type providers
            self.register(MovieProvider(tmdb=tmdb, omdb=omdb))
            self.register(GameProvider(steam=steam, rawg=rawg, cheapshark=cheapshark))
            self.register(BookProvider(openlibrary=openlibrary, googlebooks=googlebooks))

            self.register(PodcastProvider(itunes=itunes, odesli=odesli))
            self.register(MusicProvider(odesli=odesli, musicbrainz=musicbrainz, itunes=itunes))
            self.register(PlaceProvider(osm=osm, wikimedia=wikimedia))
            self.register(RecipeProvider(themealdb=themealdb))
            self.register(ProductProvider())
            self.register(AppProvider(github=github, itunes=itunes))
        except Exception as e:
            log.warning("Could not auto-register default providers: %s", e)

    @classmethod
    def get_instance(cls) -> ProviderRegistry:
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    def register(self, provider: BaseProvider) -> None:
        """Register a provider instance for its type."""
        key = provider.type.strip().lower()
        self._providers[key] = provider
        # Also register under provider name
        name_key = provider.name.strip().lower()
        self._providers[name_key] = provider

    def unregister(self, key: str) -> None:
        self._providers.pop(key.strip().lower(), None)

    def get_provider(self, type_or_name: str) -> BaseProvider | None:
        return self._providers.get(type_or_name.strip().lower())

    async def lookup(self, type_str: str, identifier: str, *, include_extras: bool = True) -> dict[str, Any]:
        """Fetch item metadata by type and identifier with cache and error safety."""
        clean_type = type_str.strip().lower()
        clean_id = identifier.strip()

        # 1. Check cache first (full cache always satisfies fast/no-extras requests too)
        full_key = f"{clean_type}:{clean_id}"
        fast_key = f"{clean_type}:fast:{clean_id}"
        cached_data = self.cache.get("lookup", full_key)
        if cached_data is None and not include_extras:
            cached_data = self.cache.get("lookup", fast_key)
        if cached_data is not None:
            # Drop legacy empty entries that were cached before empty results
            # were excluded. They would otherwise block a fresh lookup.
            if _has_payload(cached_data.get("fields")):
                cached_data["cached"] = True
                return cached_data
            self.cache.delete("lookup", full_key)
            self.cache.delete("lookup", fast_key)

        # 2. Resolve provider
        provider = self.get_provider(clean_type)
        if not provider:
            log.info("No provider registered for type: %s", clean_type)
            return {"id": clean_id, "type": clean_type, "provider": None, "fields": {}, "cached": False}

        from backend.library.privacy import get_privacy_manager
        if not get_privacy_manager().is_enabled(provider.name):
            log.info("Provider %s is disabled by privacy switch; lookup blocked", provider.name)
            return {"id": clean_id, "type": clean_type, "provider": provider.name, "fields": {}, "cached": False, "blocked_by_privacy": True}

        # 3. Call provider with error isolation
        try:
            import inspect
            fetch_sig = inspect.signature(provider.fetch)
            if "include_extras" in fetch_sig.parameters:
                res = await provider.fetch(clean_id, include_extras=include_extras)
            else:
                res = await provider.fetch(clean_id)
            health_tracker.record_success(provider.name)
            data = res.to_dict()
            data["cached"] = False
            # Never cache an empty lookup: a missing API key or transient upstream
            # failure must not pin an empty entity for the provider TTL.
            if _has_payload(res.fields):
                cache_key = full_key if include_extras else fast_key
                self.cache.set("lookup", cache_key, data, ttl_seconds=provider.cache_ttl_seconds)
            return data
        except Exception as e:
            is_429 = "429" in str(e) or "rate limit" in str(e).lower()
            health_tracker.record_error(provider.name, str(e), is_rate_limit=is_429)
            # Safe empty state per spec, never an error
            return {"id": clean_id, "type": clean_type, "provider": provider.name, "fields": {}, "cached": False}

    async def search(self, type_str: str, query: str, limit: int = 5) -> list[dict[str, Any]]:
        """Search items by type and query with cache and error safety."""
        clean_type = type_str.strip().lower()
        clean_q = query.strip()
        limit = max(1, min(limit, 5))  # Capped at 5 per spec

        if not clean_q:
            return []

        # 1. Check cache first
        cache_key = f"{clean_type}:search:{clean_q.lower()}:{limit}"
        cached_data = self.cache.get("search", cache_key)
        if cached_data is not None and isinstance(cached_data, list):
            if cached_data:
                return cached_data
            self.cache.delete("search", cache_key)

        # 2. Resolve provider
        provider = self.get_provider(clean_type)
        if not provider:
            log.info("No provider registered for search type: %s", clean_type)
            return []

        from backend.library.privacy import get_privacy_manager
        if not get_privacy_manager().is_enabled(provider.name):
            log.info("Provider %s is disabled by privacy switch; search blocked", provider.name)
            return []

        # 3. Call provider
        try:
            results = await provider.search(clean_q, limit=limit)
            health_tracker.record_success(provider.name)
            data = [r.to_dict() for r in results[:limit]]
            # Never cache an empty search result set.
            if data:
                self.cache.set("search", cache_key, data, ttl_seconds=86400)
            return data
        except Exception as e:
            is_429 = "429" in str(e) or "rate limit" in str(e).lower()
            health_tracker.record_error(provider.name, str(e), is_rate_limit=is_429)
            # Safe empty list per spec, never an error
            return []


# Global singleton access
registry = ProviderRegistry.get_instance()


def get_metadata_cache_stats() -> dict[str, Any]:
    return registry.cache.stats()
