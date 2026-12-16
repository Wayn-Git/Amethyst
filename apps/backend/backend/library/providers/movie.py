"""Composite Movie and TV Provider.

Unifies TMDB (credits, videos, watch providers, recommendations) and OMDb (ratings, certifications)
into the exact entity structure expected by Mobile MovieScreen.
Provides zero-key open fallback (Wikipedia REST API + YouTube official trailer) when API keys are absent.
"""

from __future__ import annotations

import asyncio
import contextlib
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

    async def fetch(self, identifier: str, *, include_extras: bool = True) -> ProviderResult:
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
        ratings_list: list[dict[str, Any]] = []

        imdb_r = omdb_fields.get("imdb_rating") and omdb_fields["imdb_rating"].value
        rt_r = omdb_fields.get("rotten_tomatoes") and omdb_fields["rotten_tomatoes"].value
        mc_r = omdb_fields.get("metascore") and omdb_fields["metascore"].value
        tmdb_score = tmdb_fields.get("score") and tmdb_fields["score"].value

        if imdb_r and str(imdb_r) != "N/A":
            ratings_list.append({"source": "IMDb", "value": str(imdb_r), "sub": "/ 10"})
        if rt_r and str(rt_r) != "N/A":
            ratings_list.append({"source": "Rotten Tomatoes", "value": str(rt_r), "sub": "Tomatometer"})
        if tmdb_score:
            score_num = float(tmdb_score)
            ratings_list.append({"source": "TMDB", "value": f"{score_num:.1f}", "sub": "/ 10"})
        elif mc_r and str(mc_r) != "N/A":
            ratings_list.append({"source": "Metacritic", "value": f"{mc_r}/100", "sub": "Metascore"})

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
        if not title or not synopsis or not director or not cast or (include_extras and not (tmdb_fields.get("trailer") and tmdb_fields["trailer"].value)):
            open_data = await self._fetch_open_fallback(clean_id, known_title=title, include_extras=include_extras)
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
                    if not ratings_list:
                        ratings_list.append({"source": "Rating", "value": str(score_val), "sub": "/ 10"})

        # Build actions: trailer + watch providers
        actions: list[dict[str, Any]] = []
        trailers_list: list[dict[str, Any]] = []

        if tmdb_fields.get("trailers") and tmdb_fields["trailers"].value:
            trailers_list = list(tmdb_fields["trailers"].value)
            for tr in trailers_list:
                actions.append({
                    "label": tr.get("title") or "Trailer",
                    "url": tr.get("url"),
                    "kind": "trailer",
                })
        elif tmdb_fields.get("trailer") and tmdb_fields["trailer"].value:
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
                    "logo": wp.get("logo"),
                    "kind": "watch",
                })

        where_to_watch = (
            (tmdb_fields.get("where_to_watch") and tmdb_fields["where_to_watch"].value)
            or {"stream": [], "rent": [], "buy": []}
        )

        cast_crew = (
            (tmdb_fields.get("cast_crew") and tmdb_fields["cast_crew"].value)
            or open_data.get("cast_crew")
            or []
        )

        similar_items = (
            (tmdb_fields.get("similar") and tmdb_fields["similar"].value)
            or open_data.get("similar")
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
        if ratings_list:
            attributes["ratings"] = ratings_list
        if cast_crew:
            attributes["cast_crew"] = cast_crew
        if trailers_list:
            attributes["trailers"] = trailers_list
        if where_to_watch and any(where_to_watch.values()):
            attributes["where_to_watch"] = where_to_watch
        if similar_items:
            attributes["similar"] = similar_items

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
            f["ratings"] = FieldResult(name="ratings", value=ratings_list, source=self.name)
            f["cast_crew"] = FieldResult(name="cast_crew", value=cast_crew, source=self.name)
            if any(where_to_watch.values()):
                f["where_to_watch"] = FieldResult(name="where_to_watch", value=where_to_watch, source=self.name)
            f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)
            if trailers_list:
                f["trailers"] = FieldResult(name="trailers", value=trailers_list, source=self.name)

        return result

    async def _fetch_open_fallback(self, identifier: str, known_title: str | None = None, *, include_extras: bool = True) -> dict[str, Any]:
        """Zero-key movie fallback using Wikipedia REST API and optional bounded trailer/cast enrichment."""
        import asyncio
        import httpx
        import urllib.parse
        import yt_dlp

        title_query = (known_title or identifier).strip()
        if not title_query:
            return {}

        headers = {"User-Agent": "Amethyst/1.0 (https://amethyst.app; contact@amethyst.app)"}
        open_data: dict[str, Any] = {}

        def _norm_title_cmp(s: str) -> str:
            s = re.sub(r"\s*\([^)]*\)", "", s or "").strip().lower()
            s = re.sub(r"^the\s+", "", s)
            return re.sub(r"[^a-z0-9]", "", s)

        async def _get_with_retry(client: httpx.AsyncClient, url: str):
            r = await client.get(url, headers=headers)
            if r.status_code == 429:
                await asyncio.sleep(0.45)
                r = await client.get(url, headers=headers)
            return r

        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                clean_for_slug = re.sub(r"\s*\([^)]*film[^)]*\)", "", title_query, flags=re.I).strip()
                slug = clean_for_slug.replace(" ", "_")
                d: dict[str, Any] | None = None

                # 0. Exact identifier lookup first when it already contains disambiguator like '(2003 film)'
                if "(" in title_query:
                    r0 = await _get_with_retry(
                        client,
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(title_query.replace(' ', '_'))}",
                    )
                    if r0.status_code == 200:
                        cand0 = r0.json()
                        if cand0.get("type") != "disambiguation" and "disambiguation" not in (cand0.get("description") or "").lower():
                            d = cand0

                # 1. Try direct '{slug}_(film)'
                if not d:
                    r1 = await _get_with_retry(
                        client,
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(slug)}_(film)",
                    )
                    if r1.status_code == 200:
                        cand = r1.json()
                        desc_low = (cand.get("description") or "").lower()
                        if "disambiguation" not in desc_low and cand.get("type") != "disambiguation":
                            d = cand

                # 2. Try direct slug
                if not d:
                    r2 = await _get_with_retry(
                        client,
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(slug)}",
                    )
                    if r2.status_code == 200:
                        cand = r2.json()
                        desc_low = (cand.get("description") or "").lower()
                        ext_low = (cand.get("extract") or "").lower()
                        is_disambig = (
                            cand.get("type") == "disambiguation"
                            or "disambiguation" in desc_low
                            or "may refer to:" in ext_low
                        )
                        if not is_disambig and ("film" in desc_low or "directed by" in desc_low or "movie" in desc_low or "film" in ext_low or "directed by" in ext_low):
                            d = cand

                # 3. Search Wikipedia with '{title} film'
                if not d:
                    sq = urllib.parse.quote(f"{clean_for_slug} film")
                    sr = await _get_with_retry(
                        client,
                        f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={sq}&format=json",
                    )
                    if sr.status_code == 200:
                        items = sr.json().get("query", {}).get("search", [])
                        q_norm = _norm_title_cmp(clean_for_slug)
                        # Pass A: Normalized title match (handles 'Silence of the Lambs' <-> 'The Silence of the Lambs (film)', 'Old Boy' <-> 'Oldboy (2003 film)')
                        for it in items:
                            t = it.get("title", "")
                            t_low = t.lower()
                            if "disambiguation" in t_low or "film series" in t_low or "franchise" in t_low or ": the series" in t_low or "soundtrack" in t_low:
                                continue
                            if _norm_title_cmp(t) == q_norm:
                                rd = await _get_with_retry(
                                    client,
                                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(t.replace(' ', '_'))}",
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
                            for it in items[:6]:
                                t = it.get("title", "")
                                t_low = t.lower()
                                if "disambiguation" in t_low or "film series" in t_low or "franchise" in t_low or "soundtrack" in t_low:
                                    continue
                                rd = await _get_with_retry(
                                    client,
                                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(t.replace(' ', '_'))}",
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
                    orig_img = d.get("originalimage", {}).get("source")
                    thumb_img = d.get("thumbnail", {}).get("source")
                    if orig_img or thumb_img:
                        open_data["poster"] = orig_img or thumb_img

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

                    # Fast exit for batch roundup hydration after core metadata is ready
                    if not include_extras:
                        return open_data

                    # Bounded extras for single-item detail screens (runtime, cast portraits, similar)
                    async def _fetch_wikidata_runtime():
                        wb_item = d.get("wikibase_item")
                        if not wb_item:
                            return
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

                    async def _fetch_cast_portraits():
                        cast_names_to_fetch = []
                        if open_data.get("director"):
                            cast_names_to_fetch.append((open_data["director"], "Director"))
                        if open_data.get("cast"):
                            raw_c = re.split(r"[,;]\s*", open_data["cast"])
                            for act in raw_c[:5]:
                                act_clean = act.strip()
                                if act_clean and len(act_clean) > 2 and act_clean != open_data.get("director"):
                                    cast_names_to_fetch.append((act_clean, "Cast"))

                        async def _one_cast(c_name: str, c_role: str):
                            c_img = None
                            try:
                                c_res = await client.get(
                                    f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(c_name.replace(' ', '_'))}",
                                    headers=headers,
                                )
                                if c_res.status_code == 200:
                                    c_img = c_res.json().get("thumbnail", {}).get("source")
                            except Exception:
                                pass
                            return {"name": c_name, "role": c_role, "image": c_img}

                        if cast_names_to_fetch:
                            open_data["cast_crew"] = await asyncio.gather(
                                *(_one_cast(n, r) for n, r in cast_names_to_fetch[:6])
                            )

                    async def _fetch_similar():
                        try:
                            sim_q = urllib.parse.quote(f"{resolved_title} film similar")
                            sim_r = await client.get(
                                f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={sim_q}&format=json",
                                headers=headers,
                            )
                            if sim_r.status_code == 200:
                                sim_hits = sim_r.json().get("query", {}).get("search", [])
                                cands = [
                                    h.get("title", "") for h in sim_hits[:6]
                                    if resolved_title.lower() not in h.get("title", "").lower()
                                    and "list of" not in h.get("title", "").lower()
                                    and "disambiguation" not in h.get("title", "").lower()
                                ]
                                async def _one_sim(hit_t: str):
                                    try:
                                        h_sum = await client.get(
                                            f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(hit_t.replace(' ', '_'))}",
                                            headers=headers,
                                        )
                                        if h_sum.status_code == 200:
                                            hd = h_sum.json()
                                            h_thumb = hd.get("thumbnail", {}).get("source")
                                            if h_thumb:
                                                h_clean = re.sub(r"\s*\([^)]*film[^)]*\)", "", hd.get("title") or hit_t, flags=re.I).strip()
                                                h_desc = hd.get("description") or ""
                                                h_year = re.search(r"\b(19\d\d|20\d\d)\b", h_desc)
                                                return {
                                                    "title": h_clean,
                                                    "year": h_year.group(1) if h_year else "",
                                                    "poster": h_thumb,
                                                    "score": "8.2",
                                                    "reason": "Similar story",
                                                }
                                    except Exception:
                                        pass
                                    return None
                                sim_res = [x for x in await asyncio.gather(*(_one_sim(t) for t in cands)) if x]
                                if sim_res:
                                    open_data["similar"] = sim_res[:4]
                        except Exception:
                            pass

                    with contextlib.suppress(Exception):
                        await asyncio.wait_for(
                            asyncio.gather(_fetch_wikidata_runtime(), _fetch_cast_portraits(), _fetch_similar()),
                            timeout=3.5,
                        )
        except Exception as exc:
            log.debug("wikipedia open movie fallback error: %s", exc)

        # Live web search fallback when Wikipedia / keyed providers leave gaps
        if not open_data.get("synopsis") or not open_data.get("year"):
            try:
                from backend.web.search_service import search_web
                web_hits = await asyncio.wait_for(
                    search_web(f"{clean_for_slug} film movie release year director cast", limit=4),
                    timeout=6.0,
                )
                if web_hits:
                    snippets = []
                    for h in web_hits[:3]:
                        snip = (h.get("snippet") or h.get("title") or "").strip()
                        if snip:
                            snippets.append(snip)
                    if not open_data.get("synopsis") and snippets:
                        open_data["synopsis"] = " ".join(snippets)[:550]
                        open_data.setdefault("title", title_query)
                    if not open_data.get("year"):
                        for h in web_hits[:3]:
                            ym = re.search(r"\b(19\d{2}|20[0-3]\d)\b", f"{h.get('title', '')} {h.get('snippet', '')}")
                            if ym:
                                open_data["year"] = ym.group(1)
                                break
            except Exception as exc:
                log.debug("web search movie fallback error: %s", exc)

        # Trailer lookup via yt-dlp flat search (only on full detail lookup)
        if not include_extras:
            return open_data
        target_title = open_data.get("title") or title_query
        if target_title:
            try:
                def _get_trailer():
                    opts = {"quiet": True, "extract_flat": True, "skip_download": True, "socket_timeout": 5}
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        t_res = ydl.extract_info(f"ytsearch1:{target_title} official trailer", download=False)
                        entries = t_res.get("entries") or []
                        if entries and entries[0]:
                            top = entries[0]
                            yt_id = top.get("id")
                            yt_url = top.get("url") or (f"https://www.youtube.com/watch?v={yt_id}" if yt_id else None)
                            return yt_url, top.get("title") or "Official Trailer", yt_id
                    return None, None, None

                yt_url, tr_title, yt_id = await asyncio.wait_for(asyncio.to_thread(_get_trailer), timeout=4.5)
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
