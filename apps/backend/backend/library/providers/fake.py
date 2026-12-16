"""Fake Provider for Testing and Deterministic Offline Verification.

Does not make any real network requests.
"""

from __future__ import annotations

from typing import Any

from backend.library.providers.base import (
    BaseProvider,
    FieldResult,
    ProviderResult,
    SearchResult,
)


class FakeProvider(BaseProvider):
    """Deterministic fake provider for acceptance tests."""

    def __init__(
        self,
        name: str = "fake",
        type: str = "movie",
        rate_limit_per_second: float = 10.0,
        cache_ttl_seconds: int = 86400,
    ):
        self.name = name
        self.type = type
        self.rate_limit_per_second = rate_limit_per_second
        self.cache_ttl_seconds = cache_ttl_seconds
        self.should_fail = False
        self.should_rate_limit = False
        self.fetch_call_count = 0
        self.search_call_count = 0
        self.custom_items: dict[str, dict[str, Any]] = {}

    def set_item(self, identifier: str, data: dict[str, Any]) -> None:
        self.custom_items[identifier] = data

    async def fetch(self, identifier: str) -> ProviderResult:
        self.fetch_call_count += 1
        if self.should_rate_limit:
            raise RuntimeError("429 Too Many Requests: Rate limit exceeded")
        if self.should_fail:
            raise RuntimeError("503 Service Unavailable: Fake provider simulated error")

        if identifier in self.custom_items:
            item = self.custom_items[identifier]
            title = item.get("title", f"Fake {identifier}")
            year = item.get("year", 2024)
            fields = {
                "title": FieldResult("title", title, self.name),
                "year": FieldResult("year", year, self.name),
                "summary": FieldResult("summary", item.get("summary", "A simulated item description"), self.name),
                "rating": FieldResult("rating", item.get("rating", 8.5), self.name),
                "image": FieldResult("image", item.get("image", f"https://images.fake.local/{identifier}.jpg"), self.name),
            }
            return ProviderResult(
                id=identifier,
                type=self.type,
                provider=self.name,
                fields=fields,
            )

        # Default generated item
        fields = {
            "title": FieldResult("title", f"Simulated {identifier}", self.name),
            "year": FieldResult("year", 2024, self.name),
            "summary": FieldResult("summary", f"Generated description for {identifier}", self.name),
            "rating": FieldResult("rating", 8.0, self.name),
            "image": FieldResult("image", f"https://images.fake.local/{identifier}.jpg", self.name),
        }
        return ProviderResult(
            id=identifier,
            type=self.type,
            provider=self.name,
            fields=fields,
        )

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        self.search_call_count += 1
        if self.should_rate_limit:
            raise RuntimeError("429 Too Many Requests: Rate limit exceeded")
        if self.should_fail:
            raise RuntimeError("503 Service Unavailable: Fake provider simulated error")

        results: list[SearchResult] = []
        limit = max(1, min(limit, 5))  # Capped at 5 per spec

        # Check custom items matching query
        for ident, data in self.custom_items.items():
            if query.lower() in data.get("title", "").lower() or query.lower() in ident.lower():
                results.append(
                    SearchResult(
                        id=ident,
                        title=data.get("title", f"Result {ident}"),
                        year=data.get("year", 2024),
                        image=data.get("image", f"https://images.fake.local/{ident}.jpg"),
                        provider=self.name,
                        type=self.type,
                        extra={"url": data.get("url")},
                    )
                )
                if len(results) >= limit:
                    return results

        # Generate candidates if needed
        for i in range(1, limit + 1):
            if len(results) >= limit:
                break
            results.append(
                SearchResult(
                    id=f"{query.lower().replace(' ', '-')}-{i}",
                    title=f"{query.title()} Part {i}",
                    year=2020 + i,
                    image=f"https://images.fake.local/{query.lower()}-{i}.jpg",
                    provider=self.name,
                    type=self.type,
                )
            )
        return results[:limit]
