"""Library Metadata Providers Package."""

from backend.library.providers.base import (
    BaseProvider,
    FieldResult,
    ProviderResult,
    SearchResult,
)
from backend.library.providers.cache import ProviderCache
from backend.library.providers.fake import FakeProvider
from backend.library.providers.health import ProviderHealthTracker, health_tracker
from backend.library.providers.http import ProviderHttpClient, http_client
from backend.library.providers.registry import ProviderRegistry, registry
from backend.library.providers.router import detect_link_type, route_link

__all__ = [
    "BaseProvider",
    "FieldResult",
    "SearchResult",
    "ProviderResult",
    "ProviderCache",
    "ProviderHealthTracker",
    "health_tracker",
    "ProviderHttpClient",
    "http_client",
    "ProviderRegistry",
    "registry",
    "FakeProvider",
    "detect_link_type",
    "route_link",
]
