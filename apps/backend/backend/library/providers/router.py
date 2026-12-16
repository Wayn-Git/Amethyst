"""Link and Typed Title Router for Provider Metadata Routing.

Directs incoming URLs and typed queries to the corresponding provider type
according to the Library retrieval specifications.
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

# URL patterns mapped to canonical types
ROUTE_PATTERNS: list[tuple[re.Pattern, str, str]] = [
    # 1. Movies & TV
    (re.compile(r"https?://(?:www\.)?imdb\.com/title/(tt\d+)", re.I), "movie", "imdb"),
    (re.compile(r"https?://(?:www\.)?themoviedb\.org/(?:movie|tv)/(\d+)", re.I), "movie", "tmdb"),
    (re.compile(r"https?://(?:www\.)?letterboxd\.com/film/([^/]+)", re.I), "movie", "letterboxd"),
    (re.compile(r"https?://(?:www\.)?rottentomatoes\.com/(?:m|tv)/([^/]+)", re.I), "movie", "rottentomatoes"),

    # 2. Games
    (re.compile(r"https?://(?:store\.)?steampowered\.com/app/(\d+)", re.I), "game", "steam"),
    (re.compile(r"https?://steamcommunity\.com/app/(\d+)", re.I), "game", "steam"),
    (re.compile(r"https?://(?:www\.)?igdb\.com/games/([^/]+)", re.I), "game", "igdb"),
    (re.compile(r"https?://(?:www\.)?rawg\.io/games/([^/]+)", re.I), "game", "rawg"),
    (re.compile(r"https?://(?:store\.)?epicgames\.com/[^/]+/p/([^/]+)", re.I), "game", "epic"),
    (re.compile(r"https?://(?:www\.)?gog\.com/game/([^/]+)", re.I), "game", "gog"),

    # 3. Books
    (re.compile(r"https?://openlibrary\.org/(?:works|books|isbn)/([^/]+)", re.I), "book", "openlibrary"),
    (re.compile(r"https?://books\.google\.[a-z.]+/books.*?[?&]id=([^&]+)", re.I), "book", "google_books"),
    (re.compile(r"https?://(?:www\.)?goodreads\.com/book/show/([^/]+)", re.I), "book", "goodreads"),
    (re.compile(r"^(?:ISBN(?:-1[03])?:?\s*)?(?=[-0-9 ]{17}$|[-0-9X ]{13}$|[0-9X]{10}$)(?:97[89][- ]?)?[0-9]{1,5}[- ]?[0-9]+[- ]?[0-9]+[- ]?[0-9X]$", re.I), "book", "isbn"),

    # 4. Podcasts
    (re.compile(r"https?://open\.spotify\.com/(?:show|episode)/([a-zA-Z0-9]+)", re.I), "podcast", "spotify"),
    (re.compile(r"https?://podcasts\.apple\.com/[^/]+/podcast/[^/]+/id(\d+)", re.I), "podcast", "apple_podcasts"),
    (re.compile(r"https?://overcast\.fm/([^/]+)", re.I), "podcast", "overcast"),
    (re.compile(r"https?://pca\.st/([^/]+)", re.I), "podcast", "pocket_casts"),

    # 5. Music
    (re.compile(r"https?://open\.spotify\.com/(?:track|album|artist|playlist)/([a-zA-Z0-9]+)", re.I), "music", "spotify"),
    (re.compile(r"https?://music\.apple\.com/[^/]+/(?:album|song)/([^/]+)", re.I), "music", "apple_music"),
    (re.compile(r"https?://[a-zA-Z0-9_-]+\.bandcamp\.com/(?:track|album)/([^/]+)", re.I), "music", "bandcamp"),
    (re.compile(r"https?://(?:www\.)?soundcloud\.com/[^/]+/[^/]+", re.I), "music", "soundcloud"),

    # 6. Places / Maps
    (re.compile(r"https?://(?:maps\.google\.[a-z.]+|goo\.gl/maps)/.*", re.I), "place", "google_maps"),
    (re.compile(r"https?://maps\.apple\.com/.*", re.I), "place", "apple_maps"),
    (re.compile(r"https?://(?:www\.)?openstreetmap\.org/.*", re.I), "place", "osm"),

    # 7. Recipes
    (re.compile(r"https?://cooking\.nytimes\.com/recipes/(\d+)", re.I), "recipe", "nyt_cooking"),
    (re.compile(r"https?://(?:www\.)?allrecipes\.com/recipe/(\d+)", re.I), "recipe", "allrecipes"),
    (re.compile(r"https?://(?:www\.)?bbcgoodfood\.com/recipes/([^/]+)", re.I), "recipe", "bbc_good_food"),
    (re.compile(r"https?://(?:www\.)?seriouseats\.com/[^/]+-recipe-\d+", re.I), "recipe", "serious_eats"),

    # 8. Products
    (re.compile(r"https?://(?:www\.)?amazon\.[a-z.]+/(?:[^/]+/)*(?:dp|gp/product)/([a-zA-Z0-9]{10})", re.I), "product", "amazon"),
    (re.compile(r"https?://(?:www\.)?flipkart\.com/.*?/p/([a-zA-Z0-9]+)", re.I), "product", "flipkart"),

    # 9. Apps / Tools
    (re.compile(r"https?://(?:www\.)?github\.com/([a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+)", re.I), "app", "github"),
    (re.compile(r"https?://apps\.apple\.com/[^/]+/app/[^/]+/id(\d+)", re.I), "app", "app_store"),
    (re.compile(r"https?://play\.google\.com/store/apps/details\?id=([a-zA-Z0-9._]+)", re.I), "app", "google_play"),

    # 10. Videos & Social
    (re.compile(r"https?://(?:www\.)?(?:youtube\.com/watch\?v=|youtu\.be/)([a-zA-Z0-9_-]{11})", re.I), "video", "youtube"),
    (re.compile(r"https?://(?:www\.)?instagram\.com/(?:reel|p)/([a-zA-Z0-9_-]+)", re.I), "video", "instagram"),
    (re.compile(r"https?://(?:www\.)?tiktok\.com/@[^/]+/video/(\d+)", re.I), "video", "tiktok"),
    (re.compile(r"https?://(?:www\.)?vimeo\.com/(\d+)", re.I), "video", "vimeo"),
]


def detect_link_type(input_text: str, explicit_type: str | None = None) -> dict[str, Any]:
    """Inspect input string (URL or title) and resolve target provider type and identifier."""
    clean = (input_text or "").strip()
    if explicit_type and explicit_type.strip():
        canon = explicit_type.strip().lower()
        return {
            "type": canon,
            "confidence": 1.0,
            "identifier": clean,
            "provider_hint": None,
            "is_url": bool(clean.startswith("http://") or clean.startswith("https://")),
        }

    # Test against URL regex patterns
    is_url = bool(clean.startswith("http://") or clean.startswith("https://"))
    for pattern, p_type, p_hint in ROUTE_PATTERNS:
        match = pattern.search(clean)
        if match:
            ident = match.group(1) if match.groups() else clean
            return {
                "type": p_type,
                "confidence": 0.95,
                "identifier": ident,
                "provider_hint": p_hint,
                "is_url": is_url,
            }

    # Fallback host detection for general URLs
    if is_url:
        try:
            parsed = urlparse(clean)
            host = (parsed.hostname or "").lower()
            if any(k in host for k in ("recipe", "cooking", "food", "kitchen")):
                return {"type": "recipe", "confidence": 0.7, "identifier": clean, "provider_hint": "recipe", "is_url": True}
            if any(k in host for k in ("shop", "store", "buy", "mall")):
                return {"type": "product", "confidence": 0.7, "identifier": clean, "provider_hint": "product", "is_url": True}
            return {"type": "article", "confidence": 0.8, "identifier": clean, "provider_hint": "web", "is_url": True}
        except Exception:
            pass

    # Typed title fallback
    return {
        "type": "article",
        "confidence": 0.5,
        "identifier": clean,
        "provider_hint": None,
        "is_url": False,
    }


def route_link(url_or_title: str, preferred_type: str | None = None) -> str:
    """Return only the canonical target type string."""
    res = detect_link_type(url_or_title, preferred_type)
    return res["type"]
