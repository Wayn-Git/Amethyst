"""Composite Movie and TV Provider.

Unifies TMDB (credits, videos, watch providers, recommendations) and OMDb (ratings, certifications)
into the exact entity structure expected by Mobile MovieScreen.
Provides zero-key open fallback (Wikipedia REST API + YouTube official trailer) when API keys are absent.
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
    """Composite Movie & TV Provider combining TMDB, OMDb, and zero-key open fallbacks."""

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

        # Zero-key fallback: if TMDB and OMDb are unkeyed or returned no details/trailer
        open_data: dict[str, Any] = {}
        if not title or not synopsis or not director or not cast or not (tmdb_fields.get("trailer") and tmdb_fields["trailer"].value):
            open_data = await self._fetch_open_fallback(clean_id, known_title=title)
            if open_data:
                if not title and open_data.get("title"):
                    title = open_data["title"]
                if not synopsis and open_data.get("synopsis"):
                    synopsis = open_data["synopsis"]
                if not poster and open_data.get("poster"):
                    poster = open_data["poster"]
                if not year and open_data.get("year"):
                    year = open_data["year"]
                if not director and open_data.get("director"):
                    director = open_data["director"]
                if not cast and open_data.get("cast"):
                    cast = open_data["cast"]
                if not runtime and open_data.get("runtime"):
                    runtime = open_data["runtime"]
                if not genre and open_data.get("genre"):
                    genre = open_data["genre"]
                if not score_val and open_data.get("rating"):
                    score_val = open_data["rating"]
                    rating_chip = f"{score_val} Rating"

        # Build actions: trailer + watch providers
        actions: list[dict[str, Any]] = []
        trailers_list: list[dict[str, Any]] = []
        if tmdb_fields.get("trailer") and tmdb_fields["trailer"].value:
            t = tmdb_fields["trailer"].value
            tr_obj = {
                "label": t.get("label") or "Trailer",
                "url": t.get("url"),
                "kind": "trailer",
            }
            actions.append(tr_obj)
            trailers_list.append({"title": tr_obj["label"], "url": tr_obj["url"]})
        elif open_data.get("trailer_url"):
            tr_obj = {
                "label": open_data.get("trailer_title") or "Official Trailer",
                "url": open_data["trailer_url"],
                "kind": "trailer",
            }
            actions.append(tr_obj)
            trailers_list.append({"title": tr_obj["label"], "url": tr_obj["url"]})
            if not backdrop and open_data.get("backdrop"):
                backdrop = open_data["backdrop"]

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
        if title or synopsis or poster or actions:
            f["title"] = FieldResult(name="title", value=title, source=self.name)
            f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
            f["poster"] = FieldResult(name="poster", value=poster, source=self.name)
            f["backdrop"] = FieldResult(name="backdrop", value=backdrop, source=self.name)
            f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
            f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
            f["rating"] = FieldResult(name="rating", value=score_val or rating_chip, source=self.name)
            f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)
            if trailers_list:
                f["trailers"] = FieldResult(name="trailers", value=trailers_list, source=self.name)

        return result

    async def _fetch_open_fallback(self, identifier: str, known_title: str | None = None) -> dict[str, Any]:
        """Zero-key movie fallback using Wikipedia REST API and YouTube trailer search."""
        import asyncio
        import httpx
        import urllib.parse
        import yt_dlp

        title_query = (known_title or identifier).strip()
        if not title_query:
            return {}

        headers = {"User-Agent": "Amethyst/1.0 (https://amethyst.app; contact@amethyst.app)"}
        open_data: dict[str, Any] = {}

        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                slug = title_query.replace(" ", "_")
                d: dict[str, Any] | None = None

                # 1. Try direct '{slug}_(film)'
                r1 = await client.get(
                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(slug)}_(film)",
                    headers=headers,
                )
                if r1.status_code == 200:
                    cand = r1.json()
                    desc_low = (cand.get("description") or "").lower()
                    if "disambiguation" not in desc_low and cand.get("type") != "disambiguation":
                        d = cand

                # 2. Try direct slug
                if not d:
                    r2 = await client.get(
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(slug)}",
                        headers=headers,
                    )
                    if r2.status_code == 200:
                        cand = r2.json()
                        desc_low = (cand.get("description") or "").lower()
                        ext_low = (cand.get("extract") or "").lower()
                        if "film" in desc_low or "directed by" in desc_low or "movie" in desc_low or "film" in ext_low:
                            d = cand

                # 3. Search Wikipedia with '{title} film'
                if not d:
                    sq = urllib.parse.quote(f"{title_query} film")
                    sr = await client.get(
                        f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={sq}&format=json",
                        headers=headers,
                    )
                    if sr.status_code == 200:
                        items = sr.json().get("query", {}).get("search", [])
                        # Pass A: Prioritize exact base title match (e.g. 'Men in Black (1997 film)' for 'Men in Black')
                        for it in items:
                            t = it.get("title", "")
                            t_low = t.lower()
                            if "disambiguation" in t_low or "film series" in t_low or "franchise" in t_low or ": the series" in t_low:
                                continue
                            clean_t = re.sub(r"\s*\([^)]*film[^)]*\)", "", t, flags=re.I).strip().lower()
                            if clean_t == title_query.lower():
                                rd = await client.get(
                                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(t.replace(' ', '_'))}",
                                    headers=headers,
                                )
                                if rd.status_code == 200:
                                    cand = rd.json()
                                    desc_low = (cand.get("description") or "").lower()
                                    ext_low = (cand.get("extract") or "").lower()
                                    if ("film" in desc_low or "movie" in desc_low or "film" in ext_low or "directed by" in ext_low) and "franchise" not in desc_low and "is a series of" not in ext_low:
                                        d = cand
                                        break

                        # Pass B: First valid film candidate
                        if not d:
                            for it in items:
                                t = it.get("title", "")
                                t_low = t.lower()
                                if "disambiguation" in t_low or "film series" in t_low or "franchise" in t_low:
                                    continue
                                rd = await client.get(
                                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(t.replace(' ', '_'))}",
                                    headers=headers,
                                )
                                if rd.status_code == 200:
                                    cand = rd.json()
                                    desc_low = (cand.get("description") or "").lower()
                                    ext_low = (cand.get("extract") or "").lower()
                                    if ("film" in desc_low or "movie" in desc_low or "film" in ext_low or "directed by" in ext_low) and "franchise" not in desc_low and "is a series of" not in ext_low:
                                        d = cand
                                        break

                if d:
                    resolved_title = re.sub(r"\s*\([^)]*film[^)]*\)", "", d.get("title") or title_query, flags=re.I).strip()
                    open_data["title"] = resolved_title
                    extract = d.get("extract") or ""
                    desc = d.get("description") or ""
                    open_data["synopsis"] = extract
                    if d.get("thumbnail", {}).get("source"):
                        open_data["poster"] = d["thumbnail"]["source"]

                    # Year
                    m_year = re.search(r"\b(19\d\d|20\d\d)\b", desc) or re.search(r"\b(19\d\d|20\d\d)\b", extract)
                    if m_year:
                        open_data["year"] = m_year.group(1)

                    # Director
                    m_dir = re.search(r"directed by\s+([A-Z][a-zA-Z\.\s]+?)(?:\s*(?:and|,|\.|\;|\(|written|produced))", extract)
                    if not m_dir:
                        m_dir = re.search(r"by\s+([A-Z][a-zA-Z\.\s]+?)(?:\s*$|\s*[\.,;])", desc)
                    if m_dir:
                        open_data["director"] = m_dir.group(1).strip()

                    # Cast
                    m_as = re.search(r"([^\s,\.;]+(?:\s+[^\s,\.;]+)+)\s+stars\s+as\b", extract)
                    if m_as:
                        lead = m_as.group(1).strip()
                        m_sup = re.search(r"(?:cast\s+(?:that\s+)?includes|alongside\s+an\s+ensemble\s+supporting\s+cast\s+that\s+includes)\s+([^\.;\n]+)", extract)
                        if m_sup:
                            open_data["cast"] = f"{lead}, {m_sup.group(1).strip()}"
                        else:
                            open_data["cast"] = lead
                    else:
                        m_resp = re.search(r"([A-Z][a-zA-Z\.\s,\-]+?)\s+(?:respectively\s+)?star\s+as\b", extract)
                        if m_resp:
                            open_data["cast"] = m_resp.group(1).strip()
                        else:
                            m_cast = re.search(r"(?:features\s+an\s+ensemble\s+cast\s+(?:led\s+by|starring)|cast\s+(?:that\s+)?includes|stars)\s+([^\.;\n]+)", extract)
                            if m_cast:
                                c_text = m_cast.group(1).strip()
                                open_data["cast"] = re.sub(r"^(?:as\s+[^\,]+,\s*)", "", c_text)

                    # Genre
                    m_genre = re.search(
                        r"\b((?:epic|biographical|thriller|sci-fi|science fiction|drama|comedy|action|horror|adventure|romance|fantasy|animation|documentary|crime|mystery)"
                        r"(?:\s+(?:and\s+)?(?:epic|biographical|thriller|sci-fi|science fiction|drama|comedy|action|horror|adventure|romance|fantasy|animation|documentary|crime|mystery))*\s+(?:film|movie))\b",
                        extract,
                        re.I,
                    )
                    if m_genre:
                        raw_g = re.sub(r"\s*(film|movie)\s*$", "", m_genre.group(1), flags=re.I).strip()
                        open_data["genre"] = ", ".join([w.capitalize() for w in re.split(r"\s+(?:and\s+)?", raw_g) if w.lower() not in ("and",)])

                    # Runtime from Wikidata
                    wb_item = d.get("wikibase_item")
                    if wb_item:
                        try:
                            wr = await client.get(
                                f"https://www.wikidata.org/w/api.php?action=wbgetentities&ids={wb_item}&props=claims&format=json",
                                headers=headers,
                            )
                            if wr.status_code == 200:
                                claims = wr.json().get("entities", {}).get(wb_item, {}).get("claims", {})
                                p2047 = claims.get("P2047", [])
                                if p2047:
                                    amt = p2047[0].get("mainsnak", {}).get("datavalue", {}).get("value", {}).get("amount")
                                    if amt:
                                        open_data["runtime"] = f"{int(float(amt))} min"
                        except Exception:
                            pass

                    # Rating from critical reception in text
                    m_rt = re.search(r"(\d{1,3}%)\s+(?:approval\s+rating\s+)?(?:on\s+)?Rotten Tomatoes", extract, re.I)
                    if m_rt:
                        open_data["rating"] = f"{m_rt.group(1)} RT"
                    else:
                        m_imdb = re.search(r"(\d(?:\.\d)?)\s*(?:/10|\s*stars)?\s*(?:on\s+)?IMDb", extract, re.I)
                        if m_imdb:
                            open_data["rating"] = f"{m_imdb.group(1)} IMDb"
        except Exception as exc:
            log.debug("wikipedia open movie fallback error: %s", exc)

        # Trailer lookup via yt-dlp flat search
        target_title = open_data.get("title") or title_query
        if target_title:
            try:
                def _get_trailer():
                    opts = {"quiet": True, "extract_flat": True, "skip_download": True, "socket_timeout": 8}
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        t_res = ydl.extract_info(f"ytsearch1:{target_title} official trailer", download=False)
                        entries = t_res.get("entries") or []
                        if entries and entries[0]:
                            top = entries[0]
                            yt_id = top.get("id")
                            yt_url = top.get("url") or (f"https://www.youtube.com/watch?v={yt_id}" if yt_id else None)
                            return yt_url, top.get("title") or "Official Trailer", yt_id
                    return None, None, None

                yt_url, tr_title, yt_id = await asyncio.to_thread(_get_trailer)
                if yt_url:
                    open_data["trailer_url"] = yt_url
                    open_data["trailer_title"] = tr_title
                    if yt_id:
                        open_data["backdrop"] = f"https://img.youtube.com/vi/{yt_id}/maxresdefault.jpg"
            except Exception as exc:
                log.debug("youtube trailer search error: %s", exc)

        return open_data

    async def _search_open_fallback(self, query: str, limit: int = 5) -> list[SearchResult]:
        import httpx
        import urllib.parse
        headers = {"User-Agent": "Amethyst/1.0 (https://amethyst.app; contact@amethyst.app)"}
        clean_q = urllib.parse.quote(f"{query} film")
        url = f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={clean_q}&format=json"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                r = await client.get(url, headers=headers)
                if r.status_code != 200:
                    return []
                items = r.json().get("query", {}).get("search", [])
                results: list[SearchResult] = []
                for it in items:
                    t = it.get("title", "")
                    if "disambiguation" in t.lower():
                        continue
                    clean_title = re.sub(r"\s*\([^)]*film[^)]*\)", "", t, flags=re.I).strip()
                    results.append(SearchResult(
                        id=t,
                        title=clean_title,
                        year=None,
                        image=None,
                        provider="wikipedia",
                        type="movie",
                    ))
                    if len(results) >= limit:
                        break
                return results
        except Exception:
            return []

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
            results = await self.omdb.search(query, limit=limit)
        if results:
            return results
        return await self._search_open_fallback(query, limit=limit)
