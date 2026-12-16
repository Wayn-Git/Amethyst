"""Base Provider Interface and Dataclasses for Outside Metadata Retrieval.

Every outside source follows this common interface without any model involved.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any


@dataclass
class FieldResult:
    """A single field returned by a provider."""
    name: str
    value: Any
    source: str
    fetched_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    status: str = "ok"  # "ok" | "missing" | "error"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class SearchResult:
    """A single candidate returned by a provider search."""
    id: str
    title: str
    year: int | None = None
    image: str | None = None
    provider: str = ""
    type: str = ""
    extra: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ProviderResult:
    """Full payload returned by provider fetch."""
    id: str
    type: str
    provider: str
    fields: dict[str, Any] = field(default_factory=dict)
    fetched_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    cached: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "type": self.type,
            "provider": self.provider,
            "fields": {
                k: v.to_dict() if isinstance(v, FieldResult) else v
                for k, v in self.fields.items()
            },
            "fetched_at": self.fetched_at,
            "cached": self.cached,
        }


class BaseProvider(ABC):
    """Abstract Base Class for external metadata providers."""

    name: str = "base"
    type: str = "general"
    rate_limit_per_second: float = 5.0
    cache_ttl_seconds: int = 86400  # 24 hours default

    @abstractmethod
    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch full details for an item by identifier (URL, external ID, ISBN, etc.)."""
        ...

    @abstractmethod
    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search items by title/query. Return up to limit candidates."""
        ...
