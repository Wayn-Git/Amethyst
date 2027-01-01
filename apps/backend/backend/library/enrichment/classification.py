"""Contextual classification guards for Library items and entities.

Prevents aesthetic adjectives or film-style modifiers (e.g., "cinematic",
"cinema", "film look") from misclassifying software, mods, shaders, tutorials,
recipes, travel reels, or creative workflows as movies/shows.
"""

from __future__ import annotations

import re
from urllib.parse import urlparse

_FILM_URL_RE = re.compile(
    r"(?:imdb\.com/title/|letterboxd\.com/film/|themoviedb\.org/(?:movie|tv)/)",
    re.IGNORECASE,
)

# Case-sensitive proper-name match so phrases like "directed by passion" do not fire.
_PROPER_CREDIT_RE = re.compile(
    r"\b(?:[Dd]irected\s+[Bb]y|[Ss]tarring)\s+[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){0,3}"
)

_POSITIVE_RELEASE_RE = re.compile(
    r"\b(?:"
    r"feature\s+film|in\s+theaters|in\s+cinemas|official\s+trailer|teaser\s+trailer|"
    r"box\s+office|theatrical\s+release|now\s+playing|rotten\s+tomatoes|"
    r"academy\s+award|oscar[- ]winning|world\s+premiere|festival\s+premiere|"
    r"runtime\s*:|cast\s*:|season\s+\d+\s+episode\s+\d+"
    r")\b",
    re.IGNORECASE,
)

_STANDALONE_FILM_TAGS = frozenset({
    "movie",
    "movies",
    "film",
    "films",
    "tv",
    "series",
    "show",
    "shows",
    "television",
    "anime",
    "documentary",
})

# Non-film terms matched on word boundaries to avoid substring false positives
# (e.g. "mod" inside "modern", "lut" inside "solution").
_NON_FILM_TERMS_RE = re.compile(
    r"\b(?:"
    r"cinematic|cinematography|shader|shaders|mod|mods|modding|modpack|"
    r"plugin|plugins|extension|extensions|lut|luts|preset|presets|"
    r"photorealistic|blender|unreal|unity|godot|minecraft|gameplay|gaming|"
    r"pc\s+port|recomp|recompilation|mod\s+manager|dx12|vulkan|dlss|xess|"
    r"frame\s+gen|multi-frame|vram|upscaler|benchmark|ray\s+tracing|fps|"
    r"playthrough|b-?roll|software|recipe|recipes|tutorial|programming|"
    r"coding|library|framework|dataset|repo|github|npm|pypi|workflow|"
    r"davinci|premiere|lightroom|after\s+effects|capcut|figma|css|webgl|"
    r"three\.?js|color\s+grading|colour\s+grading|camera\s+settings|"
    r"travel\s+reel|travel\s+vlog|film\s+look|film\s+grain|film\s+emulation|"
    r"movie\s+look|movie\s+style|cinema\s+mode|cinema\s+camera|"
    r"visual\s+pack|resource\s+pack|texture\s+pack|iris\s+loader|"
    r"optifine|fabric\s+loader|forge\s+loader|game\s+mod|ai\s+video|"
    r"video\s+editing|photo\s+editing|motion\s+graphics|lighting\s+preset|"
    r"shader\s+graph"
    r")\b",
    re.IGNORECASE,
)

# Unambiguous non-film title phrases that override even verified_tmdb_match alone.
_STRICT_NON_FILM_TITLE_RE = re.compile(
    r"\b(?:"
    r"minecraft|modpack|shader|shaders|iris\s+loader|optifine|"
    r"pc\s+port|recompilation|mod\s+manager|benchmark|dx12|dlss|"
    r"fabric\s+loader|forge\s+loader|color\s+grading|colour\s+grading|"
    r"lut|luts|camera\s+settings|travel\s+reel|travel\s+vlog|b-?roll|"
    r"tutorial|recipe|recipes|davinci\s+resolve|blender|unreal\s+engine|"
    r"gameplay|playthrough|video\s+editing|photo\s+editing|motion\s+graphics"
    r")\b",
    re.IGNORECASE,
)

# Dominant primary-domain terms where film-style modifiers never turn the item into a movie.
_DOMINANT_NON_FILM_RE = re.compile(
    r"\b(?:"
    r"mod|mods|modpack|modding|shader|shaders|iris\s+loader|optifine|"
    r"pc\s+port|recompilation|mod\s+manager|dx12|vulkan|dlss|xess|"
    r"frame\s+gen|multi-frame|vram|upscaler|benchmark|"
    r"fabric\s+loader|forge\s+loader|minecraft|plugin|plugins|extension|"
    r"lut|luts|preset|presets|color\s+grading|colour\s+grading|"
    r"camera\s+settings|travel\s+reel|travel\s+vlog|b-?roll|tutorial|"
    r"recipe|recipes|ingredients|programming|coding|software|library|"
    r"framework|dataset|repo|github|npm|pypi|workflow|davinci\s+resolve|"
    r"blender|unreal\s+engine|unity|gameplay|playthrough|video\s+editing|"
    r"photo\s+editing|motion\s+graphics"
    r")\b",
    re.IGNORECASE,
)

_NON_FILM_TAGS = frozenset({
    "cinematic",
    "mod",
    "mods",
    "shader",
    "shaders",
    "plugin",
    "plugins",
    "minecraft",
    "gaming",
    "gameplay",
    "blender",
    "unreal",
    "unity",
    "video-editing",
    "photo-editing",
    "color-grading",
    "lut",
    "luts",
    "tutorial",
    "recipe",
    "cooking",
    "food",
    "travel",
    "programming",
    "coding",
    "software",
    "tools",
    "tool",
    "library",
    "repo",
    "workflow",
})

_KIND_HOSTS: dict[str, tuple[str, ...]] = {
    "recipe": (
        "allrecipes.com", "seriouseats.com", "bonappetit.com", "epicurious.com",
        "foodnetwork.com", "simplyrecipes.com", "cookingclassy.com", "lovingitvegan.com",
        "minimalistbaker.com", "budgetbytes.com", "jamieoliver.com", "food52.com",
        "nytcooking.com", "cooking.nytimes.com", "kitchenstories.com", "hellofresh.com",
        "blueapron.com", "taste.com.au", "recipetineats.com", "pinchofyum.com",
        "gimmesomeoven.com", "howtobake", "baking",
    ),
    "movie": (
        "imdb.com", "letterboxd.com", "themoviedb.org", "rottentomatoes.com",
        "netflix.com", "hulu.com", "disneyplus.com", "primevideo.com", "max.com",
        "paramountplus.com", "peacocktv.com", "apple.co", "tv.apple.com",
        "movies.apple.com", "justwatch.com", "metacritic.com/movie",
    ),
    "game": (
        "steampowered.com", "store.steampowered.com", "epicgames.com", "itch.io",
        "playstation.com", "nintendo.com", "xbox.com", "gog.com", "humblebundle.com",
        "rockstargames.com", "ea.com", "ubisoft.com", "blizzard.com", "riotgames.com",
        "square-enix", "bungie.net", "metacritic.com/game", "ign.com", "opencritic.com",
    ),
    "video": (
        "youtube.com", "youtu.be", "vimeo.com", "dailymotion.com", "twitch.tv",
        "bilibili.com", "tubitv.com", "streamable.com",
    ),
}

_KIND_PATH_HINTS: dict[str, tuple[str, ...]] = {
    "recipe": ("/recipe", "/recipes", "/cooking", "ingredients", "servings"),
    "movie": ("/movie", "/movies", "/film", "/films", "/title/", "/watch", "/series", "/tv/"),
    "game": ("/game", "/games", "/app/", "/store/", "/buy", "/wishlist"),
    "video": ("/watch", "/video", "/videos", "/shorts", "/reel", "/clip"),
    "article": ("/blog", "/article", "/articles", "/post", "/news", "/guide", "/story", "/p/"),
}


def _normalize_tags(tags: list[str] | tuple[str, ...] | None) -> set[str]:
    return {
        str(t).strip().lower().lstrip("#")
        for t in (tags or ())
        if str(t).strip()
    }


def has_non_film_context(
    title: str = "",
    text: str = "",
    tags: list[str] | tuple[str, ...] = (),
) -> bool:
    """Return True when title, text, or tags contain non-film/aesthetic-modifier signals."""
    combined = f"{title or ''}\n{text or ''}"
    tag_set = _normalize_tags(tags)
    return bool(tag_set & _NON_FILM_TAGS or _NON_FILM_TERMS_RE.search(combined))


def is_genuine_movie_context(
    title: str,
    text: str,
    tags: list[str] | tuple[str, ...],
    *,
    verified_tmdb_match: bool = False,
) -> bool:
    """Return True only when context genuinely describes a movie or TV release.

    Aesthetic adjectives ("cinematic", "cinematography") and film-style tools
    ("shader", "mod", "LUT", "color grading", "camera settings", "travel reel")
    never classify an item as a movie unless unambiguous film-release evidence
    or a verified TMDB/IMDb match exists without contradicting the primary domain.
    """
    title_str = title or ""
    text_str = text or ""
    combined = f"{title_str}\n{text_str}"
    tag_set = _normalize_tags(tags)

    has_film_url = bool(_FILM_URL_RE.search(combined))
    has_proper_credit = bool(_PROPER_CREDIT_RE.search(combined))
    has_release_evidence = has_film_url or has_proper_credit or bool(_POSITIVE_RELEASE_RE.search(combined))
    has_standalone_film_tag = bool(tag_set & _STANDALONE_FILM_TAGS)

    title_conflict_terms = {m.lower() for m in _DOMINANT_NON_FILM_RE.findall(title_str)}
    body_conflict_terms = {m.lower() for m in _DOMINANT_NON_FILM_RE.findall(text_str)}
    tag_conflict_terms = tag_set & (_NON_FILM_TAGS - {"cinematic"})
    strict_title_conflict = bool(_STRICT_NON_FILM_TITLE_RE.search(title_str))
    all_conflict_terms = title_conflict_terms | body_conflict_terms | tag_conflict_terms
    has_clear_non_film_domain = bool(
        strict_title_conflict
        or len(all_conflict_terms) >= 2
        or (title_conflict_terms and body_conflict_terms)
        or (tag_conflict_terms and (title_conflict_terms or body_conflict_terms))
    )
    has_dominant_conflict = bool(title_conflict_terms or body_conflict_terms or tag_conflict_terms)
    has_any_non_film = has_dominant_conflict or bool(
        (tag_set & _NON_FILM_TAGS) or _NON_FILM_TERMS_RE.search(combined)
    )

    if has_film_url:
        return True

    if verified_tmdb_match:
        return not has_clear_non_film_domain

    if strict_title_conflict:
        return False

    if title_conflict_terms:
        return bool(
            has_proper_credit
            and bool(_POSITIVE_RELEASE_RE.search(combined))
            and not has_clear_non_film_domain
        )

    if has_dominant_conflict:
        # Allow a genuine film article/trailer that mentions a conflicting word
        # only with explicit credit+release evidence or standalone film tag without
        # a multi-signal non-film domain conflict.
        if has_proper_credit and bool(_POSITIVE_RELEASE_RE.search(combined)):
            return True
        if has_standalone_film_tag and not has_clear_non_film_domain and not tag_conflict_terms:
            return True
        return False

    if has_any_non_film:
        return bool(has_release_evidence or (has_standalone_film_tag and not body_conflict_terms))

    return bool(has_release_evidence or has_standalone_film_tag)


def infer_category(
    resources: list[dict] | tuple[dict, ...],
    tags: list[str] | tuple[str, ...],
    kind: str = "",
    *,
    title: str = "",
    text: str = "",
) -> str:
    """Derive primary category from resources, tags, item kind, and context."""
    resource_text_parts = [
        f"{r.get('name') or ''} {r.get('detail') or ''}"
        for r in (resources or ())
        if isinstance(r, dict)
    ]
    context_text = "\n".join(p for p in [text, *resource_text_parts] if p and p.strip())
    non_film = has_non_film_context(title, context_text, tags)

    # Strong non-film resource types checked before film heuristics.
    by_resource = (
        ("tool", ("tool", "library", "repo", "code", "plugin", "extension", "model", "dataset", "workflow", "app"),
         r"\b(?:software|app|tool|saas|platform|library|framework|plugin|extension|dataset|model)\b"),
        ("game", ("game", "mod", "shader"),
         r"\b(?:video\s+game|gameplay|steam|rpg|playstation|nintendo|xbox|minecraft|shader|modpack)\b"),
        ("travel", ("travel", "destination", "spot"),
         r"\b(?:destination|hotel|visit|trip|city|tourist|itinerary)\b"),
        ("food", ("food", "restaurant", "cafe", "recipe", "dish", "ingredient"),
         r"\b(?:restaurant|cafe|recipe|dish|cuisine|ingredient)\b"),
        ("book", ("book", "paper"),
         r"\b(?:book|novel|author|paper|preprint)\b"),
        ("music", ("music", "song", "track", "album", "artist", "audio", "podcast"),
         r"\b(?:song|track|album|artist|singer|rapper|dj|remix|beat|playlist|podcast)\b"),
    )

    # Pass 1: Evaluate explicit resource types across ALL resources before fuzzy detail regexes.
    movie_types = ("movie", "show", "film", "series")
    for r in resources or ():
        if not isinstance(r, dict):
            continue
        rtype = str(r.get("type") or "").lower()
        detail = str(r.get("detail") or "").lower()
        if not rtype:
            continue
        for category, types, _pattern in by_resource:
            if rtype in types:
                return category
        if rtype in movie_types:
            verified = bool(
                r.get("verified_tmdb_match")
                or str(r.get("provider") or "").lower() in ("tmdb", "imdb")
            )
            if (not non_film and not verified) or is_genuine_movie_context(
                title or str(r.get("name") or ""),
                f"{text}\n{detail}",
                tags,
                verified_tmdb_match=verified,
            ):
                return "movie"

    # Pass 2: Fall back to fuzzy detail regexes only when no resource carried an explicit type.
    for r in resources or ():
        if not isinstance(r, dict):
            continue
        detail = str(r.get("detail") or "").lower()
        if not detail:
            continue
        for category, _types, pattern in by_resource:
            if re.search(pattern, detail, re.IGNORECASE):
                return category
        if re.search(r"\b(?:feature\s+film|movie|film|tv\s+series|documentary|premiere|box\s+office)\b", detail, re.IGNORECASE):
            verified = bool(
                r.get("verified_tmdb_match")
                or str(r.get("provider") or "").lower() in ("tmdb", "imdb")
            )
            if is_genuine_movie_context(
                title or str(r.get("name") or ""),
                f"{text}\n{detail}",
                tags,
                verified_tmdb_match=verified,
            ):
                return "movie"

    by_tag = (
        ("travel", ("travel", "destination", "trip", "hotel", "explore", "vacation", "tourism", "city", "places")),
        ("food", ("food", "restaurant", "cafe", "recipe", "dining", "dish", "cooking", "dessert", "coffee")),
        ("tool", ("tool", "tools", "software", "ai", "saas", "tech", "app", "startup", "code", "programming", "video-editing")),
        ("game", ("game", "games", "gaming", "gameplay", "minecraft", "shader", "shaders", "mod", "mods")),
        ("book", ("book", "books", "reading", "author", "paper", "literature")),
        ("music", ("music", "song", "track", "album", "artist", "playlist", "spotify", "soundcloud", "apple-music", "bandcamp", "rapper", "hip-hop", "rap", "r&b", "pop", "rock", "jazz", "electronic")),
    )
    tag_set = _normalize_tags(tags)
    if (tag_set & _STANDALONE_FILM_TAGS) and is_genuine_movie_context(title, context_text, tags):
        return "movie"
    for category, wanted in by_tag:
        if any(t in tag_set for t in wanted):
            return category

    movie_tags = (
        "movie", "movies", "film", "films", "cinema", "netflix",
        "series", "tv", "show", "shows", "science fiction", "fiction",
        "drama", "thriller", "comedy", "action", "romance",
    )
    if any(t in tag_set for t in movie_tags):
        # Canonicalized library records store "movie"/"film" as "cinema"; honor
        # bare canonical tags only when zero non-film conflict exists.
        if (not non_film and "cinema" in tag_set) or is_genuine_movie_context(title, context_text, tags):
            return "movie"

    if kind == "book":
        return "book"
    if kind == "music":
        return "music"
    if kind == "game":
        return "game"
    return "general"


def infer_kind(url: str | None = None, title: str = "", text: str = "") -> str:
    """Guess what kind of thing a capture is when the caller did not say."""
    host = ""
    path = ""
    if url:
        try:
            parsed = urlparse(url if re.match(r"^https?://", url) else f"https://{url}")
            host = (parsed.netloc or "").lower().removeprefix("www.")
            path = (parsed.path or "").lower()
        except Exception:
            host = url.lower()[:120]

    def host_matches(kind: str) -> bool:
        return any(h in host for h in _KIND_HOSTS.get(kind, ()))

    for kind in ("recipe", "movie", "game", "video"):
        if host and host_matches(kind):
            return kind

    for kind in ("recipe", "movie", "game", "video", "article"):
        for hint in _KIND_PATH_HINTS.get(kind, ()):
            if hint and hint in path:
                return kind

    haystack_title = f" {(title or '').lower()} "
    recipe_title_words = (
        " recipe ", " recipes ", " how to cook ", " how to make ", " ingredients:", " ingredients ",
        " pasta ", " spaghetti ", " rigatoni ", " carbonara ", " fettuccine ", " salad ",
        " curry ", " roast ", " soup ", " cookies ", " baking ", " bake ", " creamy ",
        " dinner idea", " lunch idea", " breakfast idea", " stir fry ", " casserole ",
        " cheesecake ", " skillet ", " prep time ", " cook time ", " meal prep ",
    )
    if any(w in haystack_title for w in recipe_title_words):
        return "recipe"
    if any(w in haystack_title for w in (" game ", " gameplay ")):
        return "game"
    if is_genuine_movie_context(title or "", text or "", []):
        return "movie"

    body = (text or "")[:4000].lower()
    if body:
        ingredient_lines = sum(
            1 for line in body.splitlines()
            if any(u in line for u in ("tbsp", "tsp", "tablespoon", "teaspoon", "cup", "cups", "g ", "kg ", "oz", "ml", "cloves", "pinch"))
        )
        has_recipe_terms = any(term in body for term in ("ingredients", "ingredient", "instructions", "prep time", "cook time", "preheat", "servings", "serves"))
        if ingredient_lines >= 2 or (has_recipe_terms and ingredient_lines >= 1) or ("step 1" in body and "ingredients" in body):
            return "recipe"
        if "season " in body and "episode" in body and ("netflix" in body or "streaming" in body or "watch" in body):
            return "movie"

    if not url:
        return "note"
    if host and any(
        h in host
        for h in ("x.com", "twitter.com", "threads.net", "threads.com", "reddit.com", "instagram.com", "tiktok.com", "linkedin.com")
    ):
        return "post"
    if host and any(
        h in host
        for h in (
            "news.ycombinator.com", "nytimes.com", "theguardian.com", "washingtonpost.com",
            "bbc.", "cnn.com", "reuters.com", "theverge.com", "techcrunch.com", "arstechnica.com",
            "wired.com", "vox.com", "arxiv.org", "nature.com", "science.org", "nautil.us",
            "substack.com", "medium.com", "blog", "dev.to", "hashnode.",
            "notion.site", "github.io",
        )
    ):
        return "article"
    return "article"
