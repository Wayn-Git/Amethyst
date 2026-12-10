"""Composite Book Metadata Provider.

Unifies Open Library (covers, lending links, pages, subjects) and Google Books
(descriptions, preview/buy links, ratings) into the entity structure expected by Mobile BookScreen.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.googlebooks import GoogleBooksProvider
from backend.library.providers.openlibrary import OpenLibraryProvider

log = logging.getLogger(__name__)


class BookProvider(BaseProvider):
    """Composite Book Provider coordinating Open Library and Google Books."""

    name = "book"
    type = "book"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def __init__(
        self,
        openlibrary: OpenLibraryProvider | None = None,
        googlebooks: GoogleBooksProvider | None = None,
    ):
        self.openlibrary = openlibrary or OpenLibraryProvider()
        self.googlebooks = googlebooks or GoogleBooksProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch book metadata from Open Library and Google Books."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="book", provider=self.name)

        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        # 1. Fetch from Open Library if enabled
        ol_res = await self.openlibrary.fetch(clean_id) if privacy.is_enabled("openlibrary") else None
        ol_fields = ol_res.fields if ol_res else {}

        # 2. Extract title or ISBN for Google Books
        gb_query = clean_id
        if "isbn" in ol_fields and ol_fields["isbn"].value:
            gb_query = str(ol_fields["isbn"].value)
        elif "title" in ol_fields and ol_fields["title"].value:
            gb_query = str(ol_fields["title"].value)

        # 3. Fetch from Google Books if enabled
        gb_res = await self.googlebooks.fetch(gb_query) if (gb_query and privacy.is_enabled("googlebooks")) else None
        gb_fields = gb_res.fields if gb_res else {}

        # 4. Merge metadata
        title = (
            (ol_fields.get("title") and ol_fields["title"].value)
            or (gb_fields.get("title") and gb_fields["title"].value)
            or ""
        )
        author = (
            (ol_fields.get("author") and ol_fields["author"].value)
            or (gb_fields.get("author") and gb_fields["author"].value)
            or ""
        )
        synopsis = (
            (gb_fields.get("synopsis") and gb_fields["synopsis"].value)
            or (ol_fields.get("synopsis") and ol_fields["synopsis"].value)
            or ""
        )
        pages = (
            (ol_fields.get("pages") and ol_fields["pages"].value)
            or (gb_fields.get("pages") and gb_fields["pages"].value)
        )
        published = (
            (ol_fields.get("published") and ol_fields["published"].value)
            or (gb_fields.get("published") and gb_fields["published"].value)
            or ""
        )
        year = published[:4] if published and published[:4].isdigit() else published
        publisher = (
            (ol_fields.get("publisher") and ol_fields["publisher"].value)
            or (gb_fields.get("publisher") and gb_fields["publisher"].value)
            or ""
        )
        cover = (
            (ol_fields.get("cover") and ol_fields["cover"].value)
            or (gb_fields.get("cover") and gb_fields["cover"].value)
        )
        genre = (
            (ol_fields.get("genre") and ol_fields["genre"].value)
            or (gb_fields.get("genre") and gb_fields["genre"].value)
            or ""
        )
        isbn = ol_fields.get("isbn") and ol_fields["isbn"].value
        rating_score = gb_fields.get("score") and gb_fields["score"].value

        # Merge actions: Open Library borrow + Google Play buy/preview
        actions: list[dict[str, Any]] = []
        if ol_fields.get("actions") and ol_fields["actions"].value:
            actions.extend(ol_fields["actions"].value)
        if gb_fields.get("actions") and gb_fields["actions"].value:
            actions.extend(gb_fields["actions"].value)

        # Similar books from Open Library
        similar_items = (ol_fields.get("similar") and ol_fields["similar"].value) or []

        attributes: dict[str, Any] = {}
        if author:
            attributes["author"] = str(author)
        if year:
            attributes["year"] = str(year)
        if pages:
            attributes["pages"] = str(pages)
        if publisher:
            attributes["publisher"] = str(publisher)
        if genre:
            attributes["genre"] = str(genre)
        if isbn:
            attributes["isbn"] = str(isbn)
        if rating_score:
            attributes["score"] = str(rating_score)

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["author"] = FieldResult(name="author", value=author, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["rating"] = FieldResult(name="rating", value=rating_score, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search books prioritizing Open Library with Google Books fallback respecting privacy."""
        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        if privacy.is_enabled("openlibrary"):
            ol_results = await self.openlibrary.search(query, limit=limit)
            if ol_results:
                return ol_results
        if privacy.is_enabled("googlebooks"):
            return await self.googlebooks.search(query, limit=limit)
        return []
