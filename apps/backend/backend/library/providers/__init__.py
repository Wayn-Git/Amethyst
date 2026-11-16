"""Library Metadata Providers Package."""

from backend.library.providers.base import (
    BaseProvider,
    FieldResult,
    ProviderResult,
    SearchResult,
)
from backend.library.providers.book import BookProvider
from backend.library.providers.cache import ProviderCache
from backend.library.providers.cheapshark import CheapSharkProvider
from backend.library.providers.fake import FakeProvider
from backend.library.providers.game import GameProvider
from backend.library.providers.googlebooks import GoogleBooksProvider
from backend.library.providers.health import ProviderHealthTracker, health_tracker
from backend.library.providers.http import ProviderHttpClient, http_client
from backend.library.providers.movie import MovieProvider
from backend.library.providers.omdb import OMDbProvider
from backend.library.providers.openlibrary import OpenLibraryProvider
from backend.library.providers.rawg import RAWGProvider
from backend.library.providers.registry import ProviderRegistry, registry
from backend.library.providers.router import detect_link_type, route_link
from backend.library.providers.steam import SteamProvider
from backend.library.providers.tmdb import TMDBProvider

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
    "TMDBProvider",
    "OMDbProvider",
    "MovieProvider",
    "SteamProvider",
    "RAWGProvider",
    "CheapSharkProvider",
    "GameProvider",
    "OpenLibraryProvider",
    "GoogleBooksProvider",
    "BookProvider",
]
