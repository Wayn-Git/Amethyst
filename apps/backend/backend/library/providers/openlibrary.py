"""Open Library Books Metadata Provider.

Fetches book details, page counts, covers, borrow links, and subjects.
Free public API provided by the Internet Archive, requires no API key.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.config import is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

OPENLIBRARY_BASE_URL = "https://openlibrary.org"
OPENLIBRARY_COVERS_URL = "https://covers.openlibrary.org/b"


class OpenLibraryProvider(BaseProvider):
    """Open Library Provider for Works, Editions, ISBNs, and Free Lending Links."""

    name = "openlibrary"
    type = "book"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch book details by ISBN, Open Library key (/works/... or /books/...), or title."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="book", provider=self.name)

        if not is_library_provider_enabled("openlibrary"):
            log.info("Open Library provider is disabled in settings")
            return result

        # Detect ISBN (10 or 13 digits, allowing hyphens)
        clean_isbn = re.sub(r"[- ]", "", clean_id)
        is_isbn = bool(re.match(r"^(?:97[89])?\d{9}[\dX]$", clean_isbn, re.I))

        book_data: dict[str, Any] = {}
        work_data: dict[str, Any] = {}
        work_key: str | None = None
        cover_id: int | None = None

        fallback_year: str = ""
        if is_isbn:
            isbn_url = f"{OPENLIBRARY_BASE_URL}/isbn/{clean_isbn}.json"
            resp = await http_client.get(
                isbn_url,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
            )
            if resp and resp.status_code == 200:
                book_data = resp.json()
                covers = book_data.get("covers") or []
                if covers:
                    cover_id = covers[0]
                works = book_data.get("works") or []
                if works:
                    work_key = works[0].get("key")
        elif clean_id.startswith("/works/") or clean_id.startswith("OL") and "W" in clean_id:
            work_key = clean_id if clean_id.startswith("/works/") else f"/works/{clean_id}"
        else:
            # Query by title to resolve work key
            search_items = await self.search(clean_id, limit=1)
            if search_items:
                work_key = search_items[0].id
                if not work_key.startswith("/works/"):
                    work_key = f"/works/{work_key}"
                if search_items[0].year:
                    fallback_year = str(search_items[0].year)

        # If we have a work_key, fetch work details for synopsis & subjects
        if work_key:
            work_url = f"{OPENLIBRARY_BASE_URL}{work_key}.json"
            resp = await http_client.get(
                work_url,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
            )
            if resp and resp.status_code == 200:
                work_data = resp.json()
                if not cover_id:
                    covers = work_data.get("covers") or []
                    if covers:
                        cover_id = covers[0]

            # Fetch an edition when looking up by work/title so pages, publisher, and ISBN are populated
            if not book_data:
                ed_url = f"{OPENLIBRARY_BASE_URL}{work_key}/editions.json"
                ed_resp = await http_client.get(
                    ed_url,
                    provider=self.name,
                    rate_limit=self.rate_limit_per_second,
                    params={"limit": 8},
                )
                if ed_resp and ed_resp.status_code == 200:
                    entries = ed_resp.json().get("entries") or []
                    best_entry: dict[str, Any] = {}
                    best_score = -1
                    for entry in entries:
                        if not isinstance(entry, dict):
                            continue
                        langs = [
                            (l.get("key") if isinstance(l, dict) else str(l))
                            for l in (entry.get("languages") or [])
                        ]
                        is_eng = not langs or any("eng" in str(l).lower() for l in langs)
                        score = (
                            (4 if is_eng else 0)
                            + (3 if entry.get("number_of_pages") else 0)
                            + (2 if (entry.get("isbn_13") or entry.get("isbn_10")) else 0)
                            + (1 if entry.get("publishers") else 0)
                            + (1 if entry.get("covers") else 0)
                        )
                        if score > best_score:
                            best_score = score
                            best_entry = entry
                    if best_entry:
                        book_data = best_entry
                        if not cover_id and best_entry.get("covers"):
                            cover_id = best_entry["covers"][0]

        if not book_data and not work_data:
            return result

        title = book_data.get("title") or work_data.get("title") or ""

        # Description / Synopsis
        raw_desc = work_data.get("description") or book_data.get("description")
        description = ""
        if isinstance(raw_desc, dict):
            description = raw_desc.get("value") or ""
        elif isinstance(raw_desc, str):
            description = raw_desc

        # Authors
        authors: list[str] = []
        if book_data.get("by_statement"):
            authors.append(book_data["by_statement"])
        elif work_data.get("authors"):
            for a_ref in work_data["authors"]:
                author_obj = a_ref.get("author") or {}
                a_key = author_obj.get("key")
                if a_key:
                    a_resp = await http_client.get(
                        f"{OPENLIBRARY_BASE_URL}{a_key}.json",
                        provider=self.name,
                        rate_limit=self.rate_limit_per_second,
                    )
                    if a_resp and a_resp.status_code == 200:
                        a_name = a_resp.json().get("name")
                        if a_name:
                            authors.append(a_name)
        author_str = ", ".join(authors) if authors else ""

        # Page count & Publication Date & Publisher
        page_count = book_data.get("number_of_pages")
        publish_date = book_data.get("publish_date") or work_data.get("first_publish_date") or fallback_year or ""
        publishers = book_data.get("publishers") or []
        publisher_str = ", ".join(publishers) if publishers else ""
        isbn_list = book_data.get("isbn_13") or book_data.get("isbn_10") or []
        resolved_isbn = clean_isbn if is_isbn else (str(isbn_list[0]) if isbn_list else None)

        # Cover image (?default=false ensures missing covers return 404 instead of 1x1 blank GIF)
        cover_url = None
        if cover_id and cover_id > 0:
            cover_url = f"{OPENLIBRARY_COVERS_URL}/id/{cover_id}-L.jpg?default=false"
        elif is_isbn:
            cover_url = f"{OPENLIBRARY_COVERS_URL}/isbn/{clean_isbn}-L.jpg?default=false"

        # Subjects / Genres
        subjects = work_data.get("subjects") or []
        subjects_str = " · ".join(subjects[:3]) if subjects else ""

        # Borrow / View link on Open Library
        read_url = f"{OPENLIBRARY_BASE_URL}{work_key or f'/isbn/{clean_isbn}'}"
        actions = [{
            "label": "Borrow on Open Library",
            "url": read_url,
            "kind": "borrow",
        }]

        # Similar books (from main subject)
        similar_items = []
        if subjects:
            main_sub = re.sub(r"[^a-zA-Z0-9_]+", "_", subjects[0].lower()).strip("_")
            sub_url = f"{OPENLIBRARY_BASE_URL}/subjects/{main_sub}.json"
            sub_resp = await http_client.get(
                sub_url,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"limit": 4},
            )
            if sub_resp and sub_resp.status_code == 200:
                for work_item in sub_resp.json().get("works", [])[:4]:
                    w_title = work_item.get("title")
                    if w_title and w_title.lower() != title.lower():
                        c_id = work_item.get("cover_id")
                        c_url = f"{OPENLIBRARY_COVERS_URL}/id/{c_id}-M.jpg" if c_id else None
                        similar_items.append({
                            "title": w_title,
                            "year": str(work_item.get("first_publish_year") or ""),
                            "poster": c_url,
                            "reason": f"Popular in {subjects[0]}",
                        })

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["author"] = FieldResult(name="author", value=author_str, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=description, source=self.name)
        f["pages"] = FieldResult(name="pages", value=page_count, source=self.name)
        f["published"] = FieldResult(name="published", value=publish_date, source=self.name)
        f["publisher"] = FieldResult(name="publisher", value=publisher_str, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover_url, source=self.name)
        f["genre"] = FieldResult(name="genre", value=subjects_str, source=self.name)
        f["isbn"] = FieldResult(name="isbn", value=resolved_isbn, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search books on Open Library."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("openlibrary"):
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            f"{OPENLIBRARY_BASE_URL}/search.json",
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"q": clean_q, "limit": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json() or {}
        docs = data.get("docs") or []
        results: list[SearchResult] = []

        for doc in docs:
            work_key = doc.get("key") or ""
            clean_work_id = work_key.replace("/works/", "")
            title = doc.get("title") or ""
            year_val = doc.get("first_publish_year")
            cover_i = doc.get("cover_i")
            cover_url = f"{OPENLIBRARY_COVERS_URL}/id/{cover_i}-M.jpg" if cover_i else None
            authors = doc.get("author_name") or []

            results.append(
                SearchResult(
                    id=clean_work_id,
                    title=title,
                    year=int(year_val) if year_val else None,
                    image=cover_url,
                    provider=self.name,
                    type="book",
                    extra={"authors": authors, "work_key": work_key},
                )
            )
            if len(results) >= limit:
                break

        return results
