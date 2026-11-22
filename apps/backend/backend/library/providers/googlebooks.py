"""Google Books Metadata Provider.

Fetches book descriptions, ratings, preview/buy links, and editions via Google Books API.
Free public API, works without API key for volume lookups.
"""

from __future__ import annotations

import logging
import os
import re
from typing import Any

from backend.config import get_library_provider_raw_key, is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

GOOGLE_BOOKS_BASE_URL = "https://www.googleapis.com/books/v1/volumes"


class GoogleBooksProvider(BaseProvider):
    """Google Books Provider for Volume Information, Previews, and Ratings."""

    name = "googlebooks"
    type = "book"
    rate_limit_per_second = 5.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def _get_api_key(self) -> str:
        raw_key, _ = get_library_provider_raw_key("googlebooks")
        return raw_key.strip() or os.environ.get("GOOGLE_BOOKS_API_KEY", "").strip()

    def _apply_key(self, params: dict[str, Any]) -> dict[str, Any]:
        key = self._get_api_key()
        if key:
            params["key"] = key
        return params

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch book volume details by ISBN, Google Books volume ID, or title."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="book", provider=self.name)

        if not is_library_provider_enabled("googlebooks"):
            log.info("Google Books provider is disabled in settings")
            return result

        clean_isbn = re.sub(r"[- ]", "", clean_id)
        is_isbn = bool(re.match(r"^(?:97[89])?\d{9}[\dX]$", clean_isbn, re.I))

        volume: dict[str, Any] = {}
        if is_isbn:
            params = self._apply_key({"q": f"isbn:{clean_isbn}", "maxResults": 1})
            resp = await http_client.get(
                GOOGLE_BOOKS_BASE_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params=params,
            )
            if resp and resp.status_code == 200:
                items = resp.json().get("items") or []
                if items:
                    volume = items[0]
        elif len(clean_id) == 12 and not clean_id.isdigit() and " " not in clean_id:
            # Direct volume ID (e.g. "nggnmAEACAAJ")
            params = self._apply_key({})
            resp = await http_client.get(
                f"{GOOGLE_BOOKS_BASE_URL}/{clean_id}",
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params=params,
            )
            if resp and resp.status_code == 200:
                volume = resp.json()
        else:
            # Query by title
            search_items = await self.search(clean_id, limit=1)
            if search_items:
                vol_id = search_items[0].id
                params = self._apply_key({})
                resp = await http_client.get(
                    f"{GOOGLE_BOOKS_BASE_URL}/{vol_id}",
                    provider=self.name,
                    rate_limit=self.rate_limit_per_second,
                    params=params,
                )
                if resp and resp.status_code == 200:
                    volume = resp.json()

        if not volume:
            return result

        vol_info = volume.get("volumeInfo") or {}
        sale_info = volume.get("saleInfo") or {}
        access_info = volume.get("accessInfo") or {}

        title = vol_info.get("title") or ""
        authors = vol_info.get("authors") or []
        author_str = ", ".join(authors) if authors else ""
        description = vol_info.get("description") or ""
        page_count = vol_info.get("pageCount")
        published_date = vol_info.get("publishedDate") or ""
        publisher = vol_info.get("publisher") or ""
        categories = vol_info.get("categories") or []
        genre_str = " · ".join(categories) if categories else ""

        # Cover image
        images = vol_info.get("imageLinks") or {}
        cover_url = images.get("extraLarge") or images.get("large") or images.get("medium") or images.get("thumbnail")
        if cover_url and cover_url.startswith("http://"):
            cover_url = cover_url.replace("http://", "https://")

        # Rating
        rating = vol_info.get("averageRating")
        ratings_count = vol_info.get("ratingsCount")
        rating_str = f"{rating} ★ ({ratings_count})" if rating and ratings_count else (f"{rating} ★" if rating else None)

        # Actions: buy link and preview link
        actions: list[dict[str, Any]] = []
        buy_link = sale_info.get("buyLink")
        if buy_link:
            actions.append({
                "label": "Buy on Google Play Books",
                "url": buy_link,
                "kind": "buy",
            })
        preview_link = access_info.get("webReaderLink") or vol_info.get("previewLink")
        if preview_link:
            actions.append({
                "label": "Preview on Google Books",
                "url": preview_link,
                "kind": "preview",
            })

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["author"] = FieldResult(name="author", value=author_str, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=description, source=self.name)
        f["pages"] = FieldResult(name="pages", value=page_count, source=self.name)
        f["published"] = FieldResult(name="published", value=published_date, source=self.name)
        f["publisher"] = FieldResult(name="publisher", value=publisher, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover_url, source=self.name)
        f["genre"] = FieldResult(name="genre", value=genre_str, source=self.name)
        f["score"] = FieldResult(name="score", value=rating_str, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search books on Google Books."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("googlebooks"):
            return []

        limit = max(1, min(limit, 5))
        params = self._apply_key({"q": clean_q, "maxResults": limit})
        resp = await http_client.get(
            GOOGLE_BOOKS_BASE_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params=params,
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json() or {}
        items = data.get("items") or []
        results: list[SearchResult] = []

        for item in items:
            item_id = item.get("id") or ""
            vol_info = item.get("volumeInfo") or {}
            title = vol_info.get("title") or ""
            date_str = vol_info.get("publishedDate") or ""
            year_val = int(date_str[:4]) if date_str and date_str[:4].isdigit() else None
            imgs = vol_info.get("imageLinks") or {}
            img = imgs.get("thumbnail") or imgs.get("smallThumbnail")
            if img and img.startswith("http://"):
                img = img.replace("http://", "https://")

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    year=year_val,
                    image=img,
                    provider=self.name,
                    type="book",
                    extra={"authors": vol_info.get("authors", [])},
                )
            )
            if len(results) >= limit:
                break

        return results
