"""OMDb (Open Movie Database) Metadata Provider.

Fetches IMDb, Rotten Tomatoes, and Metacritic ratings and certifications.
Respects provider privacy switch and requires free API key.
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

OMDB_BASE_URL = "http://www.omdbapi.com/"


class OMDbProvider(BaseProvider):
    """OMDb Provider for Movie Scores and Critical Ratings."""

    name = "omdb"
    type = "movie"
    rate_limit_per_second = 5.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def _get_api_key(self) -> str:
        raw_key, _ = get_library_provider_raw_key("omdb")
        return raw_key.strip() or os.environ.get("OMDB_API_KEY", "").strip()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch ratings by IMDb ID (tt...) or Title."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="movie", provider=self.name)

        if not is_library_provider_enabled("omdb"):
            log.info("OMDb provider is disabled in settings")
            return result

        key = self._get_api_key()
        if not key:
            log.info("OMDb API key not configured; returning empty provider result")
            return result

        params: dict[str, Any] = {"apikey": key}
        imdb_match = re.search(r"tt\d+", clean_id)
        if imdb_match:
            params["i"] = imdb_match.group(0)
        else:
            params["t"] = clean_id

        resp = await http_client.get(
            OMDB_BASE_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params=params,
        )

        if not resp or resp.status_code != 200:
            return result

        data = resp.json()
        if data.get("Response") != "True":
            return result

        # Extract ratings
        imdb_rating = data.get("imdbRating")
        rotten_tomatoes = None
        metacritic = data.get("Metascore")

        for r in data.get("Ratings", []):
            src = (r.get("Source") or "").strip().lower()
            val = (r.get("Value") or "").strip()
            if "rotten tomatoes" in src:
                rotten_tomatoes = val
            elif "metacritic" in src and not metacritic:
                metacritic = val

        # Compose summary score string
        score_chips = []
        if imdb_rating and imdb_rating != "N/A":
            score_chips.append(f"{imdb_rating} IMDb")
        if rotten_tomatoes:
            score_chips.append(f"{rotten_tomatoes} RT")
        if metacritic and metacritic != "N/A":
            score_chips.append(f"{metacritic}/100 MC")

        f = result.fields
        f["title"] = FieldResult(name="title", value=data.get("Title"), source=self.name)
        f["year"] = FieldResult(name="year", value=data.get("Year"), source=self.name)
        f["rated"] = FieldResult(
            name="rated",
            value=data.get("Rated") if data.get("Rated") != "N/A" else None,
            source=self.name,
        )
        f["released"] = FieldResult(name="released", value=data.get("Released"), source=self.name)
        f["runtime"] = FieldResult(name="runtime", value=data.get("Runtime"), source=self.name)
        f["genre"] = FieldResult(name="genre", value=data.get("Genre"), source=self.name)
        f["director"] = FieldResult(name="director", value=data.get("Director"), source=self.name)
        f["actors"] = FieldResult(name="actors", value=data.get("Actors"), source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=data.get("Plot"), source=self.name)
        f["imdb_rating"] = FieldResult(name="imdb_rating", value=imdb_rating, source=self.name)
        f["rotten_tomatoes"] = FieldResult(name="rotten_tomatoes", value=rotten_tomatoes, source=self.name)
        f["metascore"] = FieldResult(name="metascore", value=metacritic, source=self.name)
        f["score_summary"] = FieldResult(
            name="score_summary",
            value=" · ".join(score_chips) if score_chips else None,
            source=self.name,
        )
        f["imdb_id"] = FieldResult(name="imdb_id", value=data.get("imdbID"), source=self.name)
        poster = data.get("Poster")
        f["poster"] = FieldResult(
            name="poster",
            value=poster if poster and poster != "N/A" else None,
            source=self.name,
        )

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search items on OMDb."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("omdb"):
            return []

        key = self._get_api_key()
        if not key:
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            OMDB_BASE_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"apikey": key, "s": clean_q},
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json()
        if data.get("Response") != "True":
            return []

        results: list[SearchResult] = []
        for item in data.get("Search", []):
            item_id = item.get("imdbID") or ""
            title = item.get("Title") or ""
            year_str = item.get("Year") or ""
            year_val = int(year_str[:4]) if year_str and year_str[:4].isdigit() else None
            poster = item.get("Poster")
            img = poster if poster and poster != "N/A" else None

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    year=year_val,
                    image=img,
                    provider=self.name,
                    type="movie",
                    extra={"type": item.get("Type")},
                )
            )
            if len(results) >= limit:
                break

        return results
