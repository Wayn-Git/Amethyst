"""TMDB (The Movie Database) Metadata Provider.

Fetches movie/TV details, credits, videos, recommendations, and India watch providers.
Respects provider privacy switch and requires free API key or Bearer token.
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

TMDB_BASE_URL = "https://api.themoviedb.org/3"
TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/w500"
TMDB_BACKDROP_BASE = "https://image.tmdb.org/t/p/w1280"


class TMDBProvider(BaseProvider):
    """TMDB Provider for Movie and TV Metadata."""

    name = "tmdb"
    type = "movie"
    rate_limit_per_second = 4.0
    cache_ttl_seconds = 86400 * 7  # 7 days

    def _get_api_key(self) -> str:
        raw_key, _ = get_library_provider_raw_key("tmdb")
        return raw_key.strip() or os.environ.get("TMDB_API_KEY", "").strip()

    def _headers(self, key: str) -> dict[str, str]:
        # Support either v4 Read Access Token (Bearer) or v3 API Key param
        if len(key) > 50:
            return {"Authorization": f"Bearer {key}"}
        return {}

    def _params(self, key: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if len(key) <= 50:
            params["api_key"] = key
        if extra:
            params.update(extra)
        return params

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch movie details by TMDB ID, IMDb ID (tt...), or URL."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="movie", provider=self.name)

        if not is_library_provider_enabled("tmdb"):
            log.info("TMDB provider is disabled in settings")
            return result

        key = self._get_api_key()
        if not key:
            log.info("TMDB API key not configured; returning empty provider result")
            return result

        # Check if identifier is an IMDb ID (tt\d+)
        tmdb_id: int | None = None
        media_type = "movie"

        imdb_match = re.search(r"tt\d+", clean_id)
        if imdb_match:
            imdb_id = imdb_match.group(0)
            find_url = f"{TMDB_BASE_URL}/find/{imdb_id}"
            resp = await http_client.get(
                find_url,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                headers=self._headers(key),
                params=self._params(key, {"external_source": "imdb_id"}),
            )
            if resp and resp.status_code == 200:
                data = resp.json()
                movie_results = data.get("movie_results") or []
                tv_results = data.get("tv_results") or []
                if movie_results:
                    tmdb_id = movie_results[0].get("id")
                    media_type = "movie"
                elif tv_results:
                    tmdb_id = tv_results[0].get("id")
                    media_type = "tv"
                elif data.get("id"):
                    tmdb_id = data.get("id")
                    media_type = data.get("media_type") or "movie"

        elif clean_id.isdigit():
            tmdb_id = int(clean_id)
        else:
            # Query by title to resolve TMDB ID
            search_items = await self.search(clean_id, limit=1)
            if search_items:
                tmdb_id = int(search_items[0].id)
                media_type = search_items[0].extra.get("media_type", "movie")

        if not tmdb_id:
            return result

        # Fetch full media details with append_to_response
        detail_url = f"{TMDB_BASE_URL}/{media_type}/{tmdb_id}"
        resp = await http_client.get(
            detail_url,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            headers=self._headers(key),
            params=self._params(
                key,
                {"append_to_response": "credits,videos,recommendations,watch/providers"},
            ),
        )

        if not resp or resp.status_code != 200:
            return result

        data = resp.json()
        title = data.get("title") or data.get("name") or ""
        overview = data.get("overview") or ""
        release_date = data.get("release_date") or data.get("first_air_date") or ""
        year = release_date[:4] if release_date else ""

        runtime_val = data.get("runtime")
        if runtime_val is None and data.get("episode_run_time"):
            runtimes = data.get("episode_run_time") or []
            runtime_val = runtimes[0] if runtimes else None

        genres = [g.get("name") for g in data.get("genres", []) if g.get("name")]
        genre_str = " · ".join(genres) if genres else ""

        poster_path = data.get("poster_path")
        poster_url = f"{TMDB_IMAGE_BASE}{poster_path}" if poster_path else None

        backdrop_path = data.get("backdrop_path")
        backdrop_url = f"{TMDB_BACKDROP_BASE}{backdrop_path}" if backdrop_path else None

        # Credits: Director and Cast
        credits = data.get("credits") or {}
        crew = credits.get("crew") or []
        directors = [m.get("name") for m in crew if m.get("job") == "Director" and m.get("name")]
        director_str = ", ".join(directors) if directors else ""

        cast_list = credits.get("cast") or []
        cast_names = [c.get("name") for c in cast_list[:5] if c.get("name")]
        cast_str = ", ".join(cast_names) if cast_names else ""

        # Videos: Official Trailer
        trailer_url = None
        trailer_title = "Trailer"
        videos = (data.get("videos") or {}).get("results") or []
        for vid in videos:
            if vid.get("site") == "YouTube" and vid.get("type") in ("Trailer", "Teaser"):
                key_code = vid.get("key")
                if key_code:
                    trailer_url = f"https://www.youtube.com/watch?v={key_code}"
                    trailer_title = vid.get("name") or "Trailer"
                    if vid.get("type") == "Trailer":
                        break

        # Watch Providers (Region: IN by default, fallback to US)
        watch_data = (data.get("watch/providers") or {}).get("results") or {}
        region_watch = watch_data.get("IN") or watch_data.get("US") or {}
        watch_actions = []

        for mode_key, mode_label in [("flatrate", "Stream"), ("rent", "Rent"), ("buy", "Buy")]:
            providers = region_watch.get(mode_key) or []
            for p in providers:
                name = p.get("provider_name")
                link = region_watch.get("link") or f"https://www.themoviedb.org/{media_type}/{tmdb_id}/watch"
                if name:
                    watch_actions.append({
                        "mode": mode_label,
                        "label": f"{mode_label} on {name}",
                        "url": link,
                        "provider_name": name,
                    })

        # Recommendations / Similar
        recs_data = (data.get("recommendations") or {}).get("results") or []
        similar_items = []
        for rec in recs_data[:4]:
            rec_title = rec.get("title") or rec.get("name")
            if not rec_title:
                continue
            rec_date = rec.get("release_date") or rec.get("first_air_date") or ""
            rec_poster = f"{TMDB_IMAGE_BASE}{rec.get('poster_path')}" if rec.get("poster_path") else None
            similar_items.append({
                "title": rec_title,
                "year": rec_date[:4] if rec_date else "",
                "poster": rec_poster,
                "reason": "Recommended based on similar themes and genre",
                "tmdb_id": rec.get("id"),
            })

        # Assemble fields
        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=overview, source=self.name)
        f["year"] = FieldResult(name="year", value=year, source=self.name)
        f["runtime"] = FieldResult(name="runtime", value=runtime_val, source=self.name)
        f["genre"] = FieldResult(name="genre", value=genre_str, source=self.name)
        f["poster"] = FieldResult(name="poster", value=poster_url, source=self.name)
        f["backdrop"] = FieldResult(name="backdrop", value=backdrop_url, source=self.name)
        f["director"] = FieldResult(name="director", value=director_str, source=self.name)
        f["cast"] = FieldResult(name="cast", value=cast_str, source=self.name)
        f["score"] = FieldResult(name="score", value=data.get("vote_average"), source=self.name)
        f["trailer"] = FieldResult(
            name="trailer",
            value={"url": trailer_url, "label": trailer_title} if trailer_url else None,
            source=self.name,
        )
        f["watch_providers"] = FieldResult(name="watch_providers", value=watch_actions, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)
        f["tmdb_id"] = FieldResult(name="tmdb_id", value=tmdb_id, source=self.name)
        f["imdb_id"] = FieldResult(name="imdb_id", value=data.get("imdb_id"), source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search movies and TV shows on TMDB."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("tmdb"):
            return []

        key = self._get_api_key()
        if not key:
            return []

        limit = max(1, min(limit, 5))
        search_url = f"{TMDB_BASE_URL}/search/multi"
        resp = await http_client.get(
            search_url,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            headers=self._headers(key),
            params=self._params(key, {"query": clean_q, "page": 1}),
        )

        if not resp or resp.status_code != 200:
            return []

        data = resp.json()
        results: list[SearchResult] = []
        for item in data.get("results", []):
            media_type = item.get("media_type")
            if media_type not in ("movie", "tv"):
                continue

            item_id = str(item.get("id"))
            title = item.get("title") or item.get("name") or ""
            date_str = item.get("release_date") or item.get("first_air_date") or ""
            year_val = int(date_str[:4]) if date_str and date_str[:4].isdigit() else None
            poster = f"{TMDB_IMAGE_BASE}{item.get('poster_path')}" if item.get("poster_path") else None

            results.append(
                SearchResult(
                    id=item_id,
                    title=title,
                    year=year_val,
                    image=poster,
                    provider=self.name,
                    type="movie",
                    extra={"media_type": media_type},
                )
            )
            if len(results) >= limit:
                break

        return results
