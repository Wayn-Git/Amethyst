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


class ProviderRegistry:
    """Registry managing external providers and coordinated cached lookup."""

    _instance: ProviderRegistry | None = None

    def __init__(self, cache: ProviderCache | None = None):
        self._providers: dict[str, BaseProvider] = {}
        self.cache = cache or ProviderCache()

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

    async def lookup(self, type_str: str, identifier: str) -> dict[str, Any]:
        """Fetch item metadata by type and identifier with cache and error safety."""
        clean_type = type_str.strip().lower()
        clean_id = identifier.strip()

        # 1. Check cache first
        cache_key = f"{clean_type}:{clean_id}"
        cached_data = self.cache.get("lookup", cache_key)
        if cached_data is not None:
            cached_data["cached"] = True
            return cached_data

        # 2. Resolve provider
        provider = self.get_provider(clean_type)
        if not provider:
            log.info("No provider registered for type: %s", clean_type)
            return {"id": clean_id, "type": clean_type, "provider": None, "fields": {}, "cached": False}

        # 3. Call provider with error isolation
        try:
            res = await provider.fetch(clean_id)
            health_tracker.record_success(provider.name)
            data = res.to_dict()
            data["cached"] = False
            # Store in cache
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
            return cached_data

        # 2. Resolve provider
        provider = self.get_provider(clean_type)
        if not provider:
            log.info("No provider registered for search type: %s", clean_type)
            return []

        # 3. Call provider
        try:
            results = await provider.search(clean_q, limit=limit)
            health_tracker.record_success(provider.name)
            data = [r.to_dict() for r in results[:limit]]
            # Store in cache (search cached for 24 hours)
            self.cache.set("search", cache_key, data, ttl_seconds=86400)
            return data
        except Exception as e:
            is_429 = "429" in str(e) or "rate limit" in str(e).lower()
            health_tracker.record_error(provider.name, str(e), is_rate_limit=is_429)
            # Safe empty list per spec, never an error
            return []


# Global singleton access
registry = ProviderRegistry.get_instance()
