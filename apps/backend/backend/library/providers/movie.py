"""Composite Movie and TV Provider.

Unifies TMDB (credits, videos, watch providers, recommendations) and OMDb (ratings, certifications)
into the exact entity structure expected by Mobile MovieScreen.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.omdb import OMDbProvider
from backend.library.providers.tmdb import TMDBProvider

log = logging.getLogger(__name__)


class MovieProvider(BaseProvider):
    """Composite Movie & TV Provider combining TMDB and OMDb."""

    name = "movie"
    type = "movie"
    rate_limit_per_second = 4.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def __init__(
        self,
        tmdb: TMDBProvider | None = None,
        omdb: OMDbProvider | None = None,
    ):
        self.tmdb = tmdb or TMDBProvider()
        self.omdb = omdb or OMDbProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch movie details and critical scores, merging both into MovieScreen fields."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="movie", provider=self.name)

        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        # 1. Fetch from TMDB if enabled
        tmdb_res = await self.tmdb.fetch(clean_id) if privacy.is_enabled("tmdb") else None
        tmdb_fields = tmdb_res.fields if tmdb_res else {}

        # 2. Fetch critical scores from OMDb if enabled
        omdb_query = ""
        if "imdb_id" in tmdb_fields and tmdb_fields["imdb_id"].value:
            omdb_query = str(tmdb_fields["imdb_id"].value)
        elif "tt" in clean_id:
            omdb_query = clean_id
        elif "title" in tmdb_fields and tmdb_fields["title"].value:
            omdb_query = str(tmdb_fields["title"].value)
        else:
            omdb_query = clean_id

        omdb_res = await self.omdb.fetch(omdb_query) if (omdb_query and privacy.is_enabled("omdb")) else None
        omdb_fields = omdb_res.fields if omdb_res else {}

        # 3. Extract and merge attributes
        title = (
            (tmdb_fields.get("title") and tmdb_fields["title"].value)
            or (omdb_fields.get("title") and omdb_fields["title"].value)
            or ""
        )
        synopsis = (
            (tmdb_fields.get("synopsis") and tmdb_fields["synopsis"].value)
            or (omdb_fields.get("synopsis") and omdb_fields["synopsis"].value)
            or ""
        )
        year = (
            (tmdb_fields.get("year") and tmdb_fields["year"].value)
            or (omdb_fields.get("year") and omdb_fields["year"].value)
            or ""
        )
        runtime = (
            (tmdb_fields.get("runtime") and tmdb_fields["runtime"].value)
            or (omdb_fields.get("runtime") and omdb_fields["runtime"].value)
        )
        genre = (
            (tmdb_fields.get("genre") and tmdb_fields["genre"].value)
            or (omdb_fields.get("genre") and omdb_fields["genre"].value)
            or ""
        )
        director = (
            (tmdb_fields.get("director") and tmdb_fields["director"].value)
            or (omdb_fields.get("director") and omdb_fields["director"].value)
            or ""
        )
        cast = (
            (tmdb_fields.get("cast") and tmdb_fields["cast"].value)
            or (omdb_fields.get("actors") and omdb_fields["actors"].value)
            or ""
        )
        cert = (
            (omdb_fields.get("rated") and omdb_fields["rated"].value)
            or ""
        )
        poster = (
            (tmdb_fields.get("poster") and tmdb_fields["poster"].value)
            or (omdb_fields.get("poster") and omdb_fields["poster"].value)
        )
        backdrop = tmdb_fields.get("backdrop") and tmdb_fields["backdrop"].value

        # Score formatting for MovieScreen pill and chips
        score_val = None
        rating_chip = None
        if omdb_fields.get("score_summary") and omdb_fields["score_summary"].value:
            rating_chip = str(omdb_fields["score_summary"].value)
            score_val = (
                (omdb_fields.get("imdb_rating") and omdb_fields["imdb_rating"].value)
                or (tmdb_fields.get("score") and f"{tmdb_fields['score'].value:.1f}")
            )
        elif tmdb_fields.get("score") and tmdb_fields["score"].value:
            score_num = float(tmdb_fields["score"].value)
            rating_chip = f"{score_num:.1f} TMDB"
            score_val = f"{score_num:.1f}"

        # Build actions: trailer + watch providers
        actions: list[dict[str, Any]] = []
        if tmdb_fields.get("trailer") and tmdb_fields["trailer"].value:
            t = tmdb_fields["trailer"].value
            actions.append({
                "label": t.get("label") or "Trailer",
                "url": t.get("url"),
                "kind": "trailer",
            })

        if tmdb_fields.get("watch_providers") and tmdb_fields["watch_providers"].value:
            wp_list = tmdb_fields["watch_providers"].value
            for wp in wp_list:
                actions.append({
                    "label": wp.get("label"),
                    "url": wp.get("url"),
                    "mode": wp.get("mode"),
                    "kind": "watch",
                })

        similar_items = (
            (tmdb_fields.get("similar") and tmdb_fields["similar"].value)
            or []
        )

        attributes: dict[str, Any] = {}
        if year:
            attributes["year"] = str(year)
        if runtime:
            m = re.search(r"\d+", str(runtime))
            attributes["runtime"] = m.group(0) if m else str(runtime)
        if genre:
            attributes["genre"] = str(genre)
        if director:
            attributes["director"] = str(director)
        if cast:
            attributes["cast"] = str(cast)
        if cert:
            attributes["rated"] = str(cert)
        if rating_chip:
            attributes["score"] = rating_chip

        # Populate result fields
        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["poster"] = FieldResult(name="poster", value=poster, source=self.name)
        f["backdrop"] = FieldResult(name="backdrop", value=backdrop, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["rating"] = FieldResult(name="rating", value=score_val or rating_chip, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search movies prioritizing TMDB, with OMDb fallback, respecting privacy switches."""
        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        results = []
        if privacy.is_enabled("tmdb"):
            results = await self.tmdb.search(query, limit=limit)
        if results:
            return results
        if privacy.is_enabled("omdb"):
            return await self.omdb.search(query, limit=limit)
        return []
