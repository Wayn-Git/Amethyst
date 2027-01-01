"""Composite Game Metadata Provider.

Unifies Steam (INR pricing, PC specs, header art), RAWG (console platforms, Metacritic, series),
and CheapShark (lowest PC deals) into the entity structure expected by Mobile GameScreen.
"""

from __future__ import annotations

import logging
import re
import urllib.parse
from datetime import datetime
from typing import Any

import httpx

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.cheapshark import CheapSharkProvider
from backend.library.providers.rawg import RAWGProvider
from backend.library.providers.steam import SteamProvider

log = logging.getLogger(__name__)


class GameProvider(BaseProvider):
    """Composite Game Provider coordinating Steam, RAWG, and CheapShark."""

    name = "game"
    type = "game"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours (prices/availability)

    def __init__(
        self,
        steam: SteamProvider | None = None,
        rawg: RAWGProvider | None = None,
        cheapshark: CheapSharkProvider | None = None,
    ):
        self.steam = steam or SteamProvider()
        self.rawg = rawg or RAWGProvider()
        self.cheapshark = cheapshark or CheapSharkProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch game metadata across providers, merging PC store data with console specs."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="game", provider=self.name)

        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        # 1. Fetch Steam data if enabled
        steam_res = await self.steam.fetch(clean_id) if privacy.is_enabled("steam") else None
        steam_fields = steam_res.fields if steam_res else {}

        # 2. Determine title or query for RAWG and CheapShark
        title = ""
        if "title" in steam_fields and steam_fields["title"].value:
            title = str(steam_fields["title"].value)
        elif not clean_id.isdigit():
            title = clean_id

        # 3. Fetch from RAWG if enabled
        rawg_res = await self.rawg.fetch(title or clean_id) if ((title or clean_id) and privacy.is_enabled("rawg")) else None
        rawg_fields = rawg_res.fields if rawg_res else {}

        # 4. Fetch deals from CheapShark if enabled
        cheapshark_res = None
        if title and privacy.is_enabled("cheapshark"):
            cheapshark_res = await self.cheapshark.fetch(title)
        cheapshark_fields = cheapshark_res.fields if cheapshark_res else {}

        # 5. Merge fields
        game_title = (
            title
            or (rawg_fields.get("title") and rawg_fields["title"].value)
            or (cheapshark_fields.get("title") and cheapshark_fields["title"].value)
            or ""
        )
        synopsis = (
            (steam_fields.get("synopsis") and steam_fields["synopsis"].value)
            or (rawg_fields.get("synopsis") and rawg_fields["synopsis"].value)
            or ""
        )
        cover = (
            (steam_fields.get("cover") and steam_fields["cover"].value)
            or (rawg_fields.get("cover") and rawg_fields["cover"].value)
            or (cheapshark_fields.get("cover") and cheapshark_fields["cover"].value)
        )
        wiki = None
        if (not cover or not synopsis or not (steam_fields or rawg_fields)) and (game_title or clean_id):
            wiki = await self._fetch_wikipedia_game(game_title or clean_id)
            if wiki:
                if wiki.get("title") and not (steam_fields.get("title") or rawg_fields.get("title")):
                    game_title = wiki["title"]
                else:
                    game_title = game_title or wiki.get("title") or ""
                if not synopsis and wiki.get("synopsis"):
                    synopsis = wiki["synopsis"]
                if not cover and wiki.get("cover"):
                    cover = wiki["cover"]
        price_val = steam_fields.get("price") and steam_fields["price"].value

        # Platforms: combine Steam PC platforms with RAWG console platforms + Wikipedia infobox
        steam_plat = steam_fields.get("platforms") and steam_fields["platforms"].value
        rawg_plat = rawg_fields.get("platforms") and rawg_fields["platforms"].value
        wiki_plat = wiki.get("platforms") if wiki else None
        plat_set = []
        for raw_p in (steam_plat, rawg_plat, wiki_plat):
            if raw_p:
                plat_set.extend([p.strip() for p in re.split(r"\s*,\s*|\s+/\s+", str(raw_p)) if p.strip()])
        seen_plat: set[str] = set()
        dedup_plat = []
        for p in plat_set:
            norm = p.lower()
            if norm not in seen_plat:
                seen_plat.add(norm)
                dedup_plat.append(p)
        platform_str = " / ".join(dedup_plat) if dedup_plat else ""

        developer = (
            (steam_fields.get("developer") and steam_fields["developer"].value)
            or (rawg_fields.get("developer") and rawg_fields["developer"].value)
            or (wiki.get("developer") if wiki else "")
            or ""
        )
        publisher = (
            (steam_fields.get("publisher") and steam_fields["publisher"].value)
            or (rawg_fields.get("publisher") and rawg_fields["publisher"].value)
            or (wiki.get("publisher") if wiki else "")
            or ""
        )
        released = (
            (steam_fields.get("release_date") and steam_fields["release_date"].value)
            or (rawg_fields.get("released") and rawg_fields["released"].value)
            or (wiki.get("released") if wiki else "")
            or ""
        )
        genre = (
            (steam_fields.get("genre") and steam_fields["genre"].value)
            or (wiki.get("genre") if wiki else "")
            or ""
        )
        score = (
            (steam_fields.get("score") and steam_fields["score"].value)
            or (rawg_fields.get("score") and rawg_fields["score"].value)
        )

        # Live web search fallback for missing release info, platforms, developer, or synopsis
        if (not synopsis or not released or not platform_str or "coming soon" in str(released).lower()) and (game_title or clean_id):
            try:
                import asyncio
                from backend.web.search_service import search_web
                q_str = f"{game_title or clean_id} video game release date platforms developer"
                web_hits = await asyncio.wait_for(search_web(q_str, limit=4), timeout=6.0)
                if web_hits:
                    combined_web = " ".join(
                        f"{h.get('title', '')} {h.get('snippet', '')}"
                        for h in web_hits[:4]
                    )
                    snippets = [
                        (h.get("snippet") or h.get("title") or "").strip()
                        for h in web_hits[:2]
                        if (h.get("snippet") or h.get("title"))
                    ]
                    if not synopsis and snippets:
                        synopsis = " ".join(snippets)[:550]
                    if not released or "coming soon" in str(released).lower():
                        m_rel = re.search(
                            r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+20\d{2}\b"
                            r"|\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s+20\d{2}\b",
                            combined_web,
                        )
                        if m_rel:
                            released = m_rel.group(0)
                        else:
                            m_yr = re.search(r"\b(?:201\d|202\d|203\d)\b", combined_web)
                            if m_yr:
                                released = m_yr.group(0)
                    if not platform_str:
                        found_plats: list[str] = []
                        plat_patterns = [
                            (r"\b(?:PlayStation\s*5|PS5)\b", "PS5"),
                            (r"\b(?:PlayStation\s*4|PS4)\b", "PS4"),
                            (r"\bXbox\s*Series\s*X\s*(?:/|and)?\s*S\b", "Xbox Series X/S"),
                            (r"\bXbox\s*One\b", "Xbox One"),
                            (r"\bNintendo\s*Switch\s*2\b", "Switch 2"),
                            (r"\bNintendo\s*Switch\b", "Nintendo Switch"),
                            (r"\b(?:Microsoft\s*)?Windows\b|\bPC\b", "PC"),
                            (r"\bmacOS\b|\bMac\b", "macOS"),
                            (r"\bLinux\b", "Linux"),
                            (r"\biOS\b", "iOS"),
                            (r"\bAndroid\b", "Android"),
                        ]
                        for pat, label in plat_patterns:
                            if re.search(pat, combined_web, re.I) and label not in found_plats:
                                found_plats.append(label)
                        if found_plats:
                            platform_str = " / ".join(found_plats)
            except Exception as exc:
                log.debug("game web search fallback failed for %r: %s", clean_id, exc)

        release_status = self._infer_release_status(released)

        # Merge actions: Steam store link + CheapShark deals
        actions: list[dict[str, Any]] = []
        if steam_fields.get("actions") and steam_fields["actions"].value:
            actions.extend(steam_fields["actions"].value)
        if cheapshark_fields.get("actions") and cheapshark_fields["actions"].value:
            actions.extend(cheapshark_fields["actions"].value)

        # Similar games from RAWG
        similar_items = (rawg_fields.get("similar") and rawg_fields["similar"].value) or []

        # Construct attributes dictionary for GameScreen
        attributes: dict[str, Any] = {}
        if platform_str:
            attributes["platforms"] = platform_str
        if price_val:
            attributes["price"] = str(price_val)
        if developer:
            attributes["developer"] = str(developer)
        if publisher:
            attributes["publisher"] = str(publisher)
        if released:
            attributes["released"] = str(released)
        if release_status:
            attributes["release_status"] = release_status
        if genre:
            attributes["genre"] = str(genre)
        if score:
            attributes["score"] = str(score)

        f = result.fields
        f["title"] = FieldResult(name="title", value=game_title, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=synopsis, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)
        f["rating"] = FieldResult(name="rating", value=score, source=self.name)
        f["similar"] = FieldResult(name="similar", value=similar_items, source=self.name)

        return result

    @staticmethod
    def _infer_release_status(released: str) -> str:
        """Infer 'Released' vs 'Upcoming' from a release date string."""
        raw = str(released or "").strip()
        if not raw:
            return ""
        low = raw.lower()
        if any(tok in low for tok in ("coming soon", "upcoming", "tba", "to be announced")):
            return "Upcoming"
        now = datetime.now()
        clean_date = re.sub(r"(\d+)(st|nd|rd|th)", r"\1", raw)
        for fmt in ("%Y-%m-%d", "%d %b, %Y", "%d %B, %Y", "%b %d, %Y", "%B %d, %Y", "%d %b %Y", "%d %B %Y", "%b %d %Y", "%B %d %Y"):
            try:
                parsed = datetime.strptime(clean_date.strip(), fmt)
                return "Upcoming" if parsed.date() > now.date() else "Released"
            except ValueError:
                continue
        m_yr = re.search(r"\b(19\d{2}|20\d{2})\b", raw)
        if m_yr:
            yr = int(m_yr.group(1))
            if yr < now.year:
                return "Released"
            if yr > now.year:
                return "Upcoming"
        return ""

    @staticmethod
    def _clean_wikitext_field(val: str) -> str:
        """Strip basic MediaWiki markup from an infobox field."""
        if not val:
            return ""
        s = re.sub(r"<ref[^>]*>.*?</ref>|<ref[^/>]*/?>", "", val, flags=re.S | re.I)
        s = re.sub(r"<br\s*/?>", ", ", s, flags=re.I)
        s = re.sub(r"<[^>]+>", " ", s)
        s = re.sub(
            r"\{\{Start date\|(?:df=yes\||mf=yes\|)?(\d{4})\|(\d{1,2})\|(\d{1,2})[^}]*\}\}",
            lambda m: f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}",
            s,
            flags=re.I,
        )
        s = re.sub(r"\{\{(?:Plainlist|Flatlist|Unbulleted list|Ubl|Start date\|df=yes\|?|Start date\|mf=yes\|?|Start date\|?)", "", s, flags=re.I)
        s = re.sub(r"\[\[(?:[^|\]]+\|)?([^\]]+)\]\]", r"\1", s)
        s = s.replace("{{", "").replace("}}", "").replace("*", ", ").replace("|", ", ")
        s = re.sub(r"\s*,\s*,+", ", ", s)
        return re.sub(r"\s+", " ", s).strip(" ,|")

    async def _fetch_wikipedia_game(self, query: str) -> dict[str, str] | None:
        """Fetch cover art, synopsis, and infobox fields (developer, platforms, release, genre) from Wikipedia."""
        clean_q = (query or "").strip()
        if not clean_q:
            return None
        headers = {"User-Agent": "Amethyst/1.0 (+https://amethyst.app)"}
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True, headers=headers) as client:
                sq = urllib.parse.quote(f"{clean_q} video game")
                s_resp = await client.get(
                    f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={sq}&srlimit=3&format=json"
                )
                candidates: list[str] = []
                if s_resp.status_code == 200:
                    hits = (s_resp.json().get("query") or {}).get("search") or []
                    for h in hits:
                        t = h.get("title")
                        if t:
                            candidates.append(t)
                if clean_q.title() not in candidates:
                    candidates.append(clean_q.title())
                for cand in candidates[:3]:
                    slug = urllib.parse.quote(cand.replace(" ", "_"))
                    r = await client.get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{slug}")
                    if r.status_code != 200:
                        continue
                    data = r.json()
                    if data.get("type") == "disambiguation":
                        continue
                    thumb = (data.get("originalimage") or {}).get("source") or (data.get("thumbnail") or {}).get("source") or ""
                    ext = str(data.get("extract") or "").strip()
                    page_title = str(data.get("title") or cand)

                    info: dict[str, str] = {"title": page_title, "cover": thumb, "synopsis": ext}
                    try:
                        wt_resp = await client.get(
                            "https://en.wikipedia.org/w/api.php",
                            params={
                                "action": "query",
                                "titles": page_title,
                                "prop": "revisions",
                                "rvprop": "content",
                                "rvslots": "main",
                                "rvsection": "0",
                                "format": "json",
                                "formatversion": "2",
                            },
                        )
                        if wt_resp.status_code == 200:
                            pages = (wt_resp.json().get("query") or {}).get("pages") or []
                            wikitext = (((pages[0].get("revisions") or [{}])[0].get("slots") or {}).get("main") or {}).get("content", "") if pages else ""
                            if wikitext:
                                for field_key, out_key in (
                                    ("developer", "developer"),
                                    ("publisher", "publisher"),
                                    ("platforms", "platforms"),
                                    ("released", "released"),
                                    ("genre", "genre"),
                                ):
                                    m = re.search(rf"^\|\s*{field_key}\s*=\s*(.+?)(?=\n\||\n\}})", wikitext, re.M | re.S | re.I)
                                    if m:
                                        cleaned_v = self._clean_wikitext_field(m.group(1))
                                        if cleaned_v:
                                            info[out_key] = cleaned_v[:160]
                    except Exception:
                        pass

                    if thumb or ext or info.get("platforms") or info.get("released"):
                        return info
        except Exception as exc:
            log.debug("wikipedia game fallback failed for %r: %s", clean_q, exc)
        return None

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search games across Steam, RAWG, and CheapShark respecting privacy switches."""
        from backend.library.privacy import get_privacy_manager
        privacy = get_privacy_manager()

        q_tokens = re.findall(r"[a-z0-9]+", (query or "").lower())

        def _filter_matches(items: list[SearchResult]) -> list[SearchResult]:
            if not q_tokens:
                return items
            matched = []
            for item in items:
                c_tokens = re.findall(r"[a-z0-9]+", (item.title or "").lower())
                if all(t in c_tokens for t in q_tokens) and len(c_tokens) <= len(q_tokens) + 3:
                    matched.append(item)
            return matched

        if privacy.is_enabled("steam"):
            steam_results = _filter_matches(await self.steam.search(query, limit=limit))
            if steam_results:
                return steam_results
        if privacy.is_enabled("rawg"):
            rawg_results = _filter_matches(await self.rawg.search(query, limit=limit))
            if rawg_results:
                return rawg_results
        if privacy.is_enabled("cheapshark"):
            cs_results = _filter_matches(await self.cheapshark.search(query, limit=limit))
            if cs_results:
                return cs_results
        return []
