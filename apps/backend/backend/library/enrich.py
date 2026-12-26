"""Saying what a saved thing is about -- from what it actually says.

This is the half that makes a library worth having rather than a list of links:
a summary, a handful of tags, and the concrete things the text names that you
could go and find again -- a restaurant, a grinder, a book, a recipe.

**It runs on text that exists, or it does not run.** A direct-message share
carries a video and a title and no caption; asking a model what such a reel is
"about" would be inventing from a filename, and the invention would be
indistinguishable from the real thing on the page. So the guard is structural --
`text_source == 'none'` and short text both return before any client is touched,
and a test asserts the model is never called -- rather than an instruction in a
prompt that a later edit could soften.

Everything written here is stored twice, and neither place would do alone. The
columns are what the interface renders without parsing markdown. The item's own
markdown file is what the indexer reads (ADR-0004), which is what puts the
summary and the tags into search -- so "that video about coffee grind" finds a
reel whose transcript never says the phrase.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
import os
import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from urllib.parse import urlparse

from backend.library.enrichment.json_repair import (
    complete_json_with_continuation,
    extract_response_text_and_reason,
    has_placeholder_copy,
    looks_truncated,
    repair_truncated_json,
)
from backend.library.markdown_utils import strip_frontmatter
from backend.library.tag_utils import normalize_tags, parse_raw_tags
from backend.runtime import availability
from backend.runtime.failures import FailureKind
from backend.runtime.registry import default_chain, resolve

log = logging.getLogger(__name__)

#: Below this a "summary" is a restatement of the title. A one-line caption is
#: not something to be summarised.
MIN_ENRICHABLE_CHARS = 15
MAX_ENRICH_CHARS = 24_000
ENRICH_TIMEOUT = 75.0
#: Nobody is waiting on this, so it walks further than a turn would. The journal's
#: reasoning, unchanged.
BACKGROUND_FALLBACK_LINKS = 4

MAX_TAGS = 3
MAX_RESOURCES = 50
_GOOGLE_ENRICH_FALLBACKS = ("gemini-3.5-flash", "gemini-3-flash-preview", "gemini-3.8-flash", "gemini-3.5-flash-lite")
_GOOGLE_QUOTA_COOLDOWN: dict[str, float] = {}

CATEGORIES = ("movie", "game", "travel", "food", "tool", "book", "music", "general")

CANONICAL_TOPICS = (
    "ai",
    "algorithms",
    "programming",
    "tools",
    "design",
    "cinema",
    "streaming",
    "data-science",
    "reading",
    "society",
    "hardware",
    "business",
    "security",
    "science",
)

TOPIC_SYNONYMS: dict[str, str] = {
    # AI & Machine Learning
    "ai": "ai",
    "gpt": "ai",
    "gpt6": "ai",
    "claude": "ai",
    "claude opus": "ai",
    "gemini": "ai",
    "llama": "ai",
    "kimi": "ai",
    "jlm": "ai",
    "glm": "ai",
    "model": "ai",
    "models": "ai",
    "inference": "ai",
    "machine learning": "ai",
    "machine-learning": "ai",
    "generative": "ai",
    "attention": "ai",
    "humanoid robots": "ai",
    "agent router": "ai",
    "bytez": "ai",
    # Algorithms & Data Structures
    "algorithm": "algorithms",
    "algorithms": "algorithms",
    "a*": "algorithms",
    "bfs": "algorithms",
    "dijkstra": "algorithms",
    "binarysearch": "algorithms",
    "pathfinding": "algorithms",
    "heuristic": "algorithms",
    "graph": "algorithms",
    "graph search": "algorithms",
    "optimization": "algorithms",
    # Programming, Software & Open Source
    "coding": "programming",
    "code-editor": "programming",
    "github": "programming",
    "hackathon": "programming",
    "hacker": "programming",
    "local-first": "programming",
    "deployment": "programming",
    "automation": "programming",
    "api": "programming",
    "open-source": "programming",
    "computer science": "programming",
    "software": "programming",
    # Data Science & Retrieval
    "hnsw": "data-science",
    "hybridsearch": "data-science",
    "filteredsearch": "data-science",
    "decision trees": "data-science",
    "linear regression": "data-science",
    "logistic regression": "data-science",
    # Design & UI/UX
    "design": "design",
    "figma": "design",
    "ui": "design",
    "ux": "design",
    # Cinema & Television
    "cinema": "cinema",
    "film": "cinema",
    "films": "cinema",
    "film adaptation": "cinema",
    "movie": "cinema",
    "movies": "cinema",
    "drama": "cinema",
    "romance": "cinema",
    "thriller": "cinema",
    "comedy": "cinema",
    "action": "cinema",
    "character portrait": "cinema",
    "dinnerparty": "cinema",
    "forbidden love": "cinema",
    "coming of age": "cinema",
    "mayday": "cinema",
    "leftovers": "cinema",
    "fable5": "cinema",
    "comet": "cinema",
    "i robot": "cinema",
    "larp": "cinema",
    "series": "cinema",
    "show": "cinema",
    "shows": "cinema",
    "tv": "cinema",
    "television": "cinema",
    "actor": "cinema",
    "actress": "cinema",
    "director": "cinema",
    "trailer": "cinema",
    "anime": "cinema",
    "fiction": "cinema",
    "duy beni": "cinema",
    "proyecto final": "cinema",
    "tearsmith": "cinema",
    "crush": "cinema",
    "archie": "cinema",
    # Streaming
    "netflix": "streaming",
    "amazon prime": "streaming",
    "amazonprimevideo": "streaming",
    "apple tv": "streaming",
    "hbo": "streaming",
    # Tools & Productivity
    "tool": "tools",
    "tools": "tools",
    "desktop": "tools",
    "dictation": "tools",
    "free": "tools",
    "free credits": "tools",
    "cost": "tools",
    "credits": "tools",
    "linkedin": "tools",
    # Reading & Education
    "book": "reading",
    "books": "reading",
    "education": "reading",
    "beginners": "reading",
    # Society & Culture
    "faith": "society",
    "grief": "society",
    "inequality": "society",
    "culture": "society",
    "philosophy": "society",
    # Hardware
    "gpu": "hardware",
}


def canonicalize_tags(tags: list[str] | tuple[str, ...]) -> list[str]:
    """Map raw or ad-hoc tags to normalized canonical tags, capped at MAX_TAGS."""
    cleaned = normalize_tags(tags, apply_synonyms=True, max_tags=MAX_TAGS)

    # If item has cinema or streaming, remove any accidental 'society' tag
    if ("cinema" in cleaned or "streaming" in cleaned) and "society" in cleaned:
        cleaned.remove("society")

    return cleaned


RESOURCE_TYPES = (
    "movie",
    "show",
    "travel",
    "destination",
    "food",
    "restaurant",
    "cafe",
    "recipe",
    "tool",
    "product",
    "repo",
    "code",
    "book",
    "place",
    "person",
    "link",
    "other",
)

#: Text sources that are somebody's actual words. Anything else cannot be
#: enriched, by definition.
REAL_TEXT_SOURCES = (
    "caption",
    "transcript",
    "caption and transcript",
    "visual content",
    "caption and visual content",
    "transcript and visual content",
    "caption and transcript and visual content",
    "slide analysis",
    "caption and slide analysis",
    "page",
    "note",
    "notes",
    "description",
    "video description",
    "thread text",
    "tweet",
    "social post",
    "document",
    "manual",
    "text",
    "user",
    "file",
)

CONTENT_DOMAINS = (
    "roundup",
    "tutorial",
    "review",
    "analysis",
    "reference",
    "story",
    "recipe",
    "travel",
    "media",
    "general",
)

PROMPT = """\
You are an expert knowledge curator extracting structured, untruncated synthesis from saved material.

Reply with JSON and nothing else:

{"title": "Concise informative headline (no @handle or raw URL)",
 "content_domain": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
 "category": "movie|game|travel|food|tool|book|music|general",
 "what_it_is": "1-2 crisp sentences stating what this item is.",
 "summary": "...",
 "tags": ["..."],
 "key_points": ["Concrete high-signal takeaway"],
 "sections": [
   {"heading": "Section heading", "body": "Complete explanation for this section", "items": ["Optional concrete item"]}
 ],
 "entities": [
   {"name": "Exact named thing", "type": "...", "detail": "Concise factual description", "url": null, "specs": {}, "source_excerpt": "Short verbatim excerpt"}
 ],
 "overview_block": {
   "type": "entity_checklist|ingredients_and_steps|places_and_tips|pros_and_cons|steps|takeaways",
   "list_title": "Optional heading",
   "list_kind": "movie|book|game|product|place",
   "items": [],
   "ingredients": [],
   "steps": [],
   "places": [],
   "tips": [],
   "pros": [],
   "cons": [],
   "takeaways": []
 },
 "entity": {
   "title": "Exact primary subject title, or null",
   "type": "...",
   "subtitle": "Creator · Category",
   "rating": "Verified rating or null",
   "synopsis": "1-2 factual sentences describing the core work itself.",
   "actions": [{"label": "Open link", "url": "https://...", "kind": "details"}],
   "attributes": {}
 },
 "resources": [{"type": "...", "name": "...", "detail": "...", "url": "..."}]}

Rules:
- Language: ALWAYS write all fields in ENGLISH, unless the provided source text is clearly written in another language. NEVER output Chinese characters for English, music-only, or sparse inputs.
- Domain-agnostic coverage: Classify `content_domain` accurately as one of roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general and handle every entity type uniformly.
- No placeholders or truncation: NEVER emit placeholder text ("Mod 1 summary", "Item 1 summary", "Step 1 placeholder"), trailing ellipsis ("..." or "…") shortcuts, or YAML frontmatter prefixes (e.g. "category:"). Cover every item, section, and step completely.
- Core Subject vs Secondary References: Distinguish the core subject from passing jokes, quotes, or examples.
- category: one of movie|game|travel|food|tool|book|music|general. Pick the closest domain match; use "general" when none apply.
- what_it_is: 1-2 crisp factual sentences stating what the saved item is and why it matters.
- key_points: concrete, specific takeaways preserving exact names, versions, numbers, prices, and trade-offs.
- sections: break long or multi-part content into complete, readable sections without dropping trailing parts.
- entities: extract EVERY concrete named entity the source names uniformly across domains (up to 50), including structured `specs` key/values when stated and a short verbatim `source_excerpt`.
- entity: optional primary-subject metadata card (attributes tailored to the subject's domain: Creator/Author/Director, Released, Pricing/License, Platforms, Cuisine/Servings/Prep Time, Location, etc.).
- summary: Thorough, high-signal, easy-to-process synthesis scaled to the actual substance of the source content so the user gets full understanding without leaving the app (never pad ultra-short quotes, never truncate rich material).
  * Use `<today>` and `<web_research>` (when provided) to ground current status without hallucinating unverified claims.
  * Retain exact names, numbers, versions, prices, dates, platforms, URLs, and creator handles.
  * State facts directly; avoid meta-commentary ("This video describes...", "In this reel...", "The speaker shares...").
- tags: two to five lowercase canonical topic words.
- resources: extract EVERY concrete named thing the user could look up, use, read, visit, or watch (up to 50).
  `type` must be one of movie|show|game|travel|destination|food|restaurant|cafe|\
recipe|tool|repo|code|product|book|place|person|link|other.
  `detail` is concrete context (up to 25 words).
  `url`: Use an exact URL from `<known_links>` or `<web_research>` when verified. NEVER invent fake domains or `google.com/search` URLs; leave `url` null when unverified.
- An empty list is right when the text names nothing. Do not invent entities.
- If the text is too thin to say anything true about, reply \
{"title": null, "content_domain": "general", "category": "general", "what_it_is": null, "summary": null, "tags": [], "key_points": [], "sections": [], "entities": [], "overview_block": null, "entity": null, "resources": []}."""


def infer_category(
    resources: list[dict] | tuple[dict, ...],
    tags: list[str] | tuple[str, ...],
    kind: str = "",
) -> str:
    """Derive primary category from resources, details, tags, or item kind.

    Ordered by how strongly each source says it: a resource's own `type`
    beats a word in its detail, which beats a tag, which beats the item's
    kind. Plain sets and membership rather than cleverness, because this
    runs on every library read (`as_dict`) and must never be the reason one
    is slow.
    """
    # (category, resource types, words looked for in the detail)
    by_resource = (
        ("movie", ("movie", "show", "film", "series"),
         ("film", "movie", "cinema", "tv series", "series", "documentary", "actor", "premiere", "character")),
        ("travel", ("travel", "destination", "spot"),
         ("destination", "hotel", "visit", "trip", "city", "tourist")),
        ("food", ("food", "restaurant", "cafe", "recipe", "dish"),
         ("restaurant", "cafe", "recipe", "dish", "cuisine", "food")),
        ("tool", ("tool",), ("software", "app", "tool", "saas", "platform")),
        ("book", ("book",), ("book", "novel", "author")),
        ("music", ("music", "song", "track", "album", "artist", "audio"),
         ("song", "track", "album", "artist", "singer", "rapper", "dj", "remix", "beat", "playlist")),
    )
    for r in resources:
        rtype = str(r.get("type") or "").lower()
        detail = str(r.get("detail") or "").lower()
        for category, types, words in by_resource:
            if rtype in types or any(w in detail for w in words):
                return category

    # (category, tags)
    by_tag = (
        ("movie", ("movie", "movies", "film", "films", "cinema", "netflix",
                   "series", "tv", "show", "shows", "science fiction", "fiction", "crush", "drama", "thriller", "comedy", "action", "romance", "archie")),
        ("travel", ("travel", "destination", "trip", "hotel", "explore",
                    "vacation", "tourism", "city", "places")),
        ("food", ("food", "restaurant", "cafe", "recipe", "dining", "dish",
                  "cooking", "dessert", "coffee")),
        ("tool", ("tool", "tools", "software", "ai", "saas", "tech", "app",
                  "startup", "code")),
        ("book", ("book", "books", "reading", "author", "paper", "literature")),
        ("music", ("music", "song", "track", "album", "artist", "playlist",
                   "spotify", "soundcloud", "apple-music", "bandcamp", "rapper",
                   "hip-hop", "rap", "r&b", "pop", "rock", "jazz", "electronic")),
    )
    tag_set = {t.lower() for t in tags}
    for category, wanted in by_tag:
        if any(t in tag_set for t in wanted):
            return category

    if kind == "book":
        return "book"
    if kind == "music":
        return "music"
    return "general"


@dataclass(frozen=True)
class Enrichment:
    category: str = "general"
    summary: str | None = None
    tags: tuple[str, ...] = ()
    resources: tuple[dict, ...] = ()
    entity: dict | None = None
    #: Why there is nothing, when there is nothing. Never prose, always a reason.
    note: str | None = None
    provider: str | None = None
    model: str | None = None
    title: str | None = None
    what_it_is: str | None = None
    content_domain: str | None = None
    key_points: tuple[str, ...] = ()
    sections: tuple[dict, ...] = ()
    entities: tuple[dict, ...] = ()
    overview_block: dict | None = None

    @property
    def empty(self) -> bool:
        return not (
            self.summary
            or self.what_it_is
            or self.tags
            or self.resources
            or self.entity
            or self.entities
            or self.key_points
            or self.sections
        )


def _clean_tag(value: object) -> str | None:
    parsed = parse_raw_tags(value)
    if not parsed:
        return None
    return parsed[0][:40] or None


_NON_DOMAIN_EXTENSIONS = frozenset({
    "jpg", "jpeg", "png", "webp", "gif", "svg",
    "mp4", "mov", "webm", "mp3", "m4a",
    "json", "js", "ts", "jsx", "tsx", "py", "rb", "go", "rs",
    "css", "scss", "html", "xml", "yaml", "yml", "toml",
    "md", "txt", "csv", "pdf", "zip", "tar", "gz",
    "exe", "apk", "dmg", "log", "env", "lock",
})

URL_PATTERN = re.compile(
    r'(?i)(?:\bhttps?://[^\s<>"\'\)\]`]+|(?<![@\w.])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,12}\b(?!@)(?:/[^\s<>"\'\)\]`]*)?)'
)


_KIND_HOSTS = {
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
        "bilibili.com", "tubitv.com", "rivial", "streamable.com", "vidmy",
    ),
}

_KIND_PATH_HINTS = {
    "recipe": ("/recipe", "/recipes", "/cooking", "ingredients", "servings"),
    "movie": ("/movie", "/movies", "/film", "/films", "/title/", "/watch", "/series", "/tv/"),
    "game": ("/game", "/games", "/app/", "/store/", "/buy", "/wishlist"),
    "video": ("/watch", "/video", "/videos", "/shorts", "/reel", "/clip"),
    "article": ("/blog", "/article", "/articles", "/post", "/news", "/guide", "/story", "/p/"),
}


def infer_kind(url: str | None = None, title: str = "", text: str = "") -> str:
    """Guess what kind of thing a capture is when the caller did not say.

    Host and path beats title beats body. Returns a KINDS value or "other";
    never raises -- a wrong guess costs one patch, a crash costs the capture.
    """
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
            # Recipe/video sites can also be .com domains for other kinds; a
            # stronger path hint wins first, then the host match stands.
            return kind

    # A host that is not specific enough: article and note hosts never guessed
    # above, so try the path hints.
    for kind in ("recipe", "movie", "game", "video", "article"):
        for hint in _KIND_PATH_HINTS.get(kind, ()):
            if hint and hint in path:
                return kind

    haystack_title = f" {title.lower()} "
    RECIPE_TITLE_WORDS = (
        " recipe ", " recipes ", " how to cook ", " how to make ", " ingredients:", " ingredients ",
        " pasta ", " spaghetti ", " rigatoni ", " carbonara ", " fettuccine ", " salad ",
        " curry ", " roast ", " soup ", " cookies ", " baking ", " bake ", " creamy ",
        " dinner idea", " lunch idea", " breakfast idea", " stir fry ", " casserole ",
        " cheesecake ", " skillet ", " prep time ", " cook time ", " meal prep "
    )
    if any(w in haystack_title for w in RECIPE_TITLE_WORDS):
        return "recipe"
    if any(w in haystack_title for w in (" movie ", " film ", " review —", " trailer ")):
        return "movie"
    if any(w in haystack_title for w in (" game ", " gameplay ", " review —")):
        return "game"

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


def normalize_url(raw: str) -> str:
    """Normalize a raw string or domain into a proper, clickable http(s) URL."""
    if not raw or not isinstance(raw, str):
        return ""
    url = raw.strip()
    url = re.sub(r'^[<(\["\']+', "", url)
    url = re.sub(r'[>)"\'\].,;:!?`]+$', "", url)
    if not url:
        return ""
    if " " in url:
        # Check if a valid URL is embedded inside text (e.g. mobile share sheets)
        match = URL_PATTERN.search(url)
        if match:
            url = match.group(0)
            url = re.sub(r'^[<(\["\'`]+', "", url)
            url = re.sub(r'[>)"\'\].,;:!?`]+$', "", url)
        else:
            return ""
    had_scheme = bool(re.match(r"^https?://", url, re.I))
    if not had_scheme:
        url = f"https://{url}"
    try:
        parsed = urlparse(url)
        if parsed.scheme in ("http", "https") and parsed.netloc and "." in parsed.netloc:
            host = parsed.netloc.split(":")[0].lower()
            parts = host.split(".")
            if len(parts) >= 2 and len(parts[-1]) >= 2 and not parts[-1].isdigit():
                if not had_scheme and (
                    parts[-1] in _NON_DOMAIN_EXTENSIONS
                    or any(p.isdigit() for p in parts)
                ):
                    return ""
                from urllib.parse import parse_qsl, urlencode, urlunparse
                tracking_params = {
                    "igsh", "img_index", "xtok", "mdxt", "cplk", "vrfl", "dlrf", "psln",
                    "jplx", "stkn", "knvt", "lqvp", "gwpx", "fbclid", "gclid", "dpr",
                    "ref", "ref_src", "ref_url", "source", "obrf", "t", "s", "si",
                    "feature", "context", "mibextid", "sender_device", "rdid", "share_id",
                    "trk", "trkid", "lipi", "lici", "midtoken", "midsig", "otptoken", "a",
                }
                clean_query = [
                    (k, v)
                    for k, v in parse_qsl(parsed.query, keep_blank_values=True)
                    if not k.lower().startswith("utm_") and k.lower() not in tracking_params
                ]
                netloc = parsed.netloc
                path = parsed.path
                if host in ("twitter.com", "www.twitter.com", "mobile.twitter.com", "www.x.com"):
                    netloc = "x.com"
                elif host in ("instagram.com", "www.instagram.com", "instagr.am"):
                    netloc = "www.instagram.com"
                    path = re.sub(r"^/share/p/", "/p/", path)
                    path = re.sub(r"^/share/reel/", "/reel/", path)
                    if re.match(r"^/(?:p|reel|reels|tv)/", path):
                        clean_query = []
                elif "linkedin.com" in host and "/in/" in path:
                    path = path.rstrip("/")
                cleaned = parsed._replace(
                    netloc=netloc,
                    path=path,
                    fragment="" if "x.com" in netloc or "instagram.com" in netloc or "reddit.com" in host or "linkedin.com" in host else parsed.fragment,
                    query=urlencode(clean_query) if clean_query else "",
                )
                return urlunparse(cleaned)
    except Exception:
        pass
    return ""


def extract_urls(text: str) -> list[str]:
    """Extract all distinct clickable URLs visibly present in text."""
    if not text:
        return []
    urls: list[str] = []
    seen: set[str] = set()
    for m in URL_PATTERN.finditer(text):
        norm = normalize_url(m.group(0))
        if norm and norm.lower() not in seen:
            seen.add(norm.lower())
            urls.append(norm)
    return urls


KNOWN_TOOL_URLS = {
    "chatgpt": "https://chatgpt.com",
    "chat gpt": "https://chatgpt.com",
    "openai": "https://openai.com",
    "claude": "https://claude.ai",
    "anthropic": "https://anthropic.com",
    "gemini": "https://gemini.google.com",
    "google gemini": "https://gemini.google.com",
    "copilot": "https://copilot.microsoft.com",
    "cursor": "https://cursor.com",
    "github": "https://github.com",
    "midjourney": "https://midjourney.com",
    "perplexity": "https://perplexity.ai",
    "huggingface": "https://huggingface.co",
    "hugging face": "https://huggingface.co",
    "replicate": "https://replicate.com",
    "ollama": "https://ollama.com",
    "runway": "https://runwayml.com",
    "suno": "https://suno.com",
    "elevenlabs": "https://elevenlabs.io",
    "figma": "https://figma.com",
    "notion": "https://notion.so",
    "linear": "https://linear.app",
    "raycast": "https://raycast.com",
    "v0": "https://v0.dev",
    "bolt": "https://bolt.new",
    "replit": "https://replit.com",
    "playtracker": "https://playtracker.net",
    "supabase": "https://supabase.com",
    "vercel": "https://vercel.com",
    "docker": "https://docker.com",
    "obsidian": "https://obsidian.md",
    "tailwind": "https://tailwindcss.com",
    "nextjs": "https://nextjs.org",
    "react": "https://react.dev",
    "vue": "https://vuejs.org",
    "python": "https://python.org",
    "rust": "https://rust-lang.org",
    "postgresql": "https://postgresql.org",
    "slack": "https://slack.com",
    "discord": "https://discord.com",
    "spotify": "https://spotify.com",
    "netflix": "https://netflix.com",
    "youtube": "https://youtube.com",
    # Modern UI libraries & design engineering tools
    "skiperui": "https://skiper-ui.com",
    "skiper-ui": "https://skiper-ui.com",
    "skiper": "https://skiper-ui.com",
    "cultui": "https://cult-ui.com",
    "cult-ui": "https://cult-ui.com",
    "cult": "https://cult-ui.com",
    "watermelonui": "https://ui.watermelon.sh",
    "watermelon-ui": "https://ui.watermelon.sh",
    "watermelon": "https://ui.watermelon.sh",
    "motionprimitives": "https://motion-primitives.com",
    "motion-primitives": "https://motion-primitives.com",
    "shadcn": "https://ui.shadcn.com",
    "shadcnui": "https://ui.shadcn.com",
    "shadcn/ui": "https://ui.shadcn.com",
    "21stdev": "https://21st.dev",
    "21st.dev": "https://21st.dev",
    "magicui": "https://magicui.design",
    "magic-ui": "https://magicui.design",
    "aceternity": "https://ui.aceternity.com",
    "aceternityui": "https://ui.aceternity.com",
    "aceternity-ui": "https://ui.aceternity.com",
    "layers": "https://layers.so",
    "designmd": "https://design.md",
    "design.md": "https://design.md",
    "craftwork": "https://craftwork.com",
    "opendot": "https://opendot.app",
    "open dot": "https://opendot.app",
    "rednote": "https://rednote.ai",
    "dotsocr": "https://rednote.ai",
    "dots.ocr": "https://rednote.ai",
    "lucide": "https://lucide.dev",
    "heroicons": "https://heroicons.com",
    "radix": "https://radix-ui.com",
    "radixui": "https://radix-ui.com",
    "chakra": "https://chakra-ui.com",
    "chakraui": "https://chakra-ui.com",
    "mantine": "https://mantine.dev",
    "daisyui": "https://daisyui.com",
    "heroui": "https://heroui.com",
    "tremor": "https://tremor.so",
    "animata": "https://animata.design",
    "originui": "https://originui.com",
    "gsap": "https://gsap.com",
    "framer motion": "https://motion.dev",
    "motion": "https://motion.dev",
    "motion.dev": "https://motion.dev",
    "lottie": "https://lottiefiles.com",
    "lottiefiles": "https://lottiefiles.com",
    "animejs": "https://animejs.com",
    "anime.js": "https://animejs.com",
    "lenis": "https://lenis.darkroom.engineering",
    "rive": "https://rive.app",
    "threejs": "https://threejs.org",
    "three.js": "https://threejs.org",
    "theatre.js": "https://www.theatrejs.com",
    "react spring": "https://www.react-spring.dev",
    "react-spring": "https://www.react-spring.dev",
    "autoanimate": "https://auto-animate.formkit.com",
    "auto-animate": "https://auto-animate.formkit.com",
    "barba.js": "https://barba.js.org",
    "embla": "https://www.embla-carousel.com",
    "spaceui": "https://spaceui.one",
    "spaceui.one": "https://spaceui.one",
    "userinterface.wiki": "https://userinterface.wiki",
    "sapientaste": "https://sapientaste.com",
    "sapientaste.com": "https://sapientaste.com",
    "stillform": "https://stillform.com",
    "stillform.com": "https://stillform.com",
    "fastapi": "https://github.com/fastapi/fastapi",
    "vllm": "https://github.com/vllm-project/vllm",
    "uv": "https://github.com/astral-sh/uv",
    "apple tv": "https://tv.apple.com",
    "appletv": "https://tv.apple.com",
    "roku": "https://www.roku.com",
    "inkitt": "https://www.inkitt.com",
    "candyjar": "https://www.inkitt.com",
    "inkitt candyjar": "https://www.inkitt.com",
    "netflix": "https://www.netflix.com",
    "hulu": "https://www.hulu.com",
    "disney plus": "https://www.disneyplus.com",
    "disney+": "https://www.disneyplus.com",
    "prime video": "https://www.primevideo.com",
    "max": "https://www.max.com",
    "peacock": "https://www.peacocktv.com",
    "shazam": "https://www.shazam.com",
}


def is_internal_or_cdn_url(url: str) -> bool:
    """Check if a URL is an internal CDN, asset delivery, or media stream link that should not be a user link."""
    if not url:
        return True
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        path = parsed.path.lower()
        if any(path.endswith(ext) for ext in (".mp4", ".webm", ".mov", ".m4v", ".mkv", ".jpg", ".jpeg", ".png", ".webp", ".gif", ".m4a", ".mp3")):
            return True
        cdn_domains = (
            "fbcdn.net",
            "cdninstagram.com",
            "instagram.f",
            "twimg.com",
            "tiktokcdn.com",
            "googlevideo.com",
            "ytimg.com",
            "media.tenor.com",
            "giphy.com/media",
            "pbs.twimg.com",
            "licdn.com",
            "cloudfront.net",
        )
        return any(d in host for d in cdn_domains)
    except Exception:
        return False


def resolve_entity_url(name: str, kind: str) -> str:
    """Resolve a missing entity URL to an authoritative platform link.

    Covers movies/shows (TMDB), books (Goodreads), places/food (Google Maps),
    music (Spotify), code/repos (GitHub), known tools (official domain), and general (Google).
    """
    from urllib.parse import quote_plus

    q = quote_plus(name.strip())
    name_clean = re.sub(r"[^a-z0-9]", "", name.lower())

    for tool_key, tool_url in KNOWN_TOOL_URLS.items():
        if name_clean == re.sub(r"[^a-z0-9]", "", tool_key):
            return tool_url

    if kind in ("movie", "show", "film", "series", "tv", "cinema"):
        return f"https://www.themoviedb.org/search?query={q}"
    if kind in ("book", "novel", "reading", "author"):
        return f"https://www.goodreads.com/search?q={q}"
    if kind in ("place", "restaurant", "cafe", "food", "travel", "destination", "hotel"):
        return f"https://www.google.com/maps/search/?api=1&query={q}"
    if kind in ("music", "song", "artist", "album", "audio", "track", "podcast"):
        return f"https://open.spotify.com/search/{q}"
    if kind in ("code", "repo", "library", "framework", "package", "github"):
        if re.match(r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$", name.strip()):
            return f"https://github.com/{name.strip()}"
        return f"https://github.com/search?q={q}"

    return f"https://www.google.com/search?q={q}"


def _clean_resource(entry: object, text_urls: list[str] | None = None) -> dict | None:
    if not isinstance(entry, dict):
        return None
    name = str(entry.get("name") or "").strip()[:120]
    if not name:
        return None
    kind = str(entry.get("type") or "other").strip().lower()
    raw_url = str(entry.get("url") or "").strip()

    normalized = normalize_url(raw_url)

    # Check for direct github repository paths like "owner/repo"
    repo_pattern = r"^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$"
    if re.match(repo_pattern, raw_url):
        normalized = f"https://github.com/{raw_url}"
    elif not normalized and (kind in ("repo", "code") or re.match(repo_pattern, name)):
        if re.match(repo_pattern, name):
            normalized = f"https://github.com/{name}"
        else:
            normalized = resolve_entity_url(name, "code")

    # If url was display text (e.g. "Dust", "Relay") or empty, see if a matching
    # URL exists in the source text
    if not normalized and text_urls:
        name_lower = re.sub(r"[^a-z0-9]", "", name.lower())
        for u in text_urls:
            host = (urlparse(u).hostname or "").lower()
            host_clean = re.sub(r"[^a-z0-9]", "", host)
            if name_lower and (name_lower in host_clean or host_clean in name_lower):
                normalized = u
                break

    # If the model didn't provide a URL, auto-resolve to a curated platform search or known tool.
    if not normalized:
        name_clean = re.sub(r"[^a-z0-9]", "", name.lower())
        for tool_key, tool_url in KNOWN_TOOL_URLS.items():
            if name_clean == re.sub(r"[^a-z0-9]", "", tool_key):
                normalized = tool_url
                break
        if not normalized and not raw_url:
            # For media/entity types, resolve to the authoritative curated search URL
            if kind in ("movie", "show", "film", "series", "tv", "cinema",
                        "book", "novel", "reading", "author",
                        "music", "song", "artist", "album", "audio", "track", "podcast",
                        "place", "restaurant", "cafe", "food", "travel", "destination", "hotel"):
                normalized = resolve_entity_url(name, kind)
            elif kind in ("repo", "code") or re.match(repo_pattern, name.strip()):
                resolved = resolve_entity_url(name, "code")
                if resolved and "/search?" not in resolved:
                    normalized = resolved

    # Drop only generic Google search results (not curated platform searches like TMDB, Goodreads, Spotify)
    GENERIC_SEARCH_PATTERNS = ("google.com/search", "search_query=")
    if normalized and any(p in normalized for p in GENERIC_SEARCH_PATTERNS):
        normalized = None

    return {
        "type": kind if kind in RESOURCE_TYPES else "other",
        "name": name,
        "detail": str(entry.get("detail") or "").strip()[:200],
        "url": normalized,
    }


_TRACKING_QUERY_PARAMS = frozenset({
    "fbclid", "gclid", "dclid", "msclkid", "yclid", "mc_cid", "mc_eid",
    "igsh", "igshid", "ig_rid", "rpxt", "ref", "ref_", "ref_src", "ref_url",
    "referrer", "source", "src", "tag", "linkcode", "linkid", "camp",
    "creative", "creativeasin", "ascsubtag", "si", "s", "t", "feature",
    "context", "mibextid", "sender_device", "share_id", "xtok", "mdxt",
    "cplk", "vrfl", "dlrf", "psln", "obrf", "dpr", "spm", "aff_id",
    "affiliate_id", "tracking_id",
})

_STORE_HOST_HINTS = (
    "amazon.", "amzn.", "bestbuy.", "walmart.", "target.", "ebay.",
    "bhphotovideo.", "newegg.", "costco.", "homedepot.", "lowes.",
    "etsy.", "aliexpress.", "flipkart.", "myntra.", "apple.com",
)

_STORE_PAREN_RE = re.compile(
    r"\s*[\(\[](?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|walmart(?:\.[a-z.]+)?|"
    r"target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|b&h(?:\s*photo)?|"
    r"bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|store|shop|"
    r"official(?:\s*(?:store|site))?|website)[\)\]]\s*$",
    re.I,
)
_STORE_SEP_RE = re.compile(
    r"\s*(?:[-–|·]|on|at)\s+(?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|bestbuy(?:\.[a-z.]+)?|"
    r"walmart(?:\.[a-z.]+)?|target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|"
    r"b&h(?:\s*photo)?|bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|"
    r"official\s*(?:store|site))\s*$",
    re.I,
)
_LEADING_BUY_RE = re.compile(r"^(?:buy|shop|order|get)\s+", re.I)


def canonical_url_key(url: str) -> str:
    """Return a canonical host+path+identity-query key ignoring www., trailing slash, and tracking params."""
    if not url or not isinstance(url, str):
        return ""
    trimmed = url.strip()
    if not trimmed.lower().startswith(("http://", "https://")):
        return ""
    try:
        from urllib.parse import parse_qsl, urlencode

        parsed = urlparse(trimmed)
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if not host:
            return ""
        clean_path = parsed.path.rstrip("/")
        kept = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
            if not k.lower().startswith("utm_") and k.lower() not in _TRACKING_QUERY_PARAMS
        ]
        kept.sort(key=lambda kv: (kv[0].lower(), kv[1]))
        query = urlencode(kept) if kept else ""
        return f"{host}{clean_path}?{query}" if query else f"{host}{clean_path}"
    except Exception:
        return ""


def normalize_entity_key(name: str) -> str:
    """Normalize an entity/product title by stripping store tags, buy/shop prefixes, and punctuation."""
    if not name or not isinstance(name, str):
        return ""
    clean = _LEADING_BUY_RE.sub("", name.strip().lower())
    while True:
        nxt = _STORE_SEP_RE.sub("", _STORE_PAREN_RE.sub("", clean)).strip()
        if nxt == clean:
            break
        clean = nxt
    clean = re.sub(r"[^a-z0-9]+", " ", clean)
    return re.sub(r"\s+", " ", clean).strip()


_AUTHWALL_URL_MARKERS = (
    "seo-authwall",
    "brand.linkedin.com",
    "about.linkedin.com",
    "linkedin.com/legal/",
    "linkedin.com/cookie",
    "linkedin.com/checkpoint/",
    "linkedin.com/?trk=",
)

_AUTHWALL_ENTITY_TITLE_RE = re.compile(
    r"^(?:linkedin\s+sign\s*(?:up|in)|sign\s*(?:up|in)|log\s*in|agree\s*&\s*join|security\s+verification|create\s+an?\s+account)$",
    re.IGNORECASE,
)

_AUTHWALL_ENTITY_SYNOPSIS_RE = re.compile(
    r"(?:official\s+registration\s+and\s+authentication\s+portal|linkedin\s+authentication\s+page\s+offering\s+sign[-‑ ]?up|agree\s*&\s*join\s+linkedin)",
    re.IGNORECASE,
)


def is_authwall_boilerplate_url(url: str) -> bool:
    """Return True for login/footer boilerplate URLs emitted by social auth walls."""
    if not url or not isinstance(url, str):
        return False
    low = url.strip().lower()
    return any(marker in low for marker in _AUTHWALL_URL_MARKERS)


_RESOURCE_TYPE_ALIASES = {
    "hardware": "product",
    "gear": "product",
    "gadget": "product",
}


def dedupe_resources(resources: list[dict] | tuple[dict, ...]) -> list[dict]:
    """Deduplicate resources by canonical URL and canonical (type, normalized_name)."""
    if not resources:
        return []
    deduped: list[dict] = []
    seen_urls: dict[str, int] = {}
    seen_names: dict[tuple[str, str], int] = {}

    for raw in resources:
        if not isinstance(raw, dict):
            continue
        item = dict(raw)
        r_type = str(item.get("type") or "other").strip().lower()
        canonical_type = _RESOURCE_TYPE_ALIASES.get(r_type, r_type)
        r_name = str(item.get("name") or item.get("title") or "").strip()
        r_url = str(item.get("url") or "").strip()
        if is_authwall_boilerplate_url(r_url):
            continue

        url_key = canonical_url_key(r_url) if r_url else ""
        if url_key and url_key in seen_urls:
            existing = deduped[seen_urls[url_key]]
            if existing.get("type") in ("link", "site", "other") and r_type not in ("link", "site", "other"):
                existing["type"] = r_type
                if r_name:
                    existing["name"] = r_name
                upgraded_name = r_name or str(existing.get("name") or existing.get("title") or "").strip()
                upgraded_norm = normalize_entity_key(upgraded_name)
                if upgraded_norm and canonical_type not in ("slide", "image"):
                    upgraded_key = (canonical_type, upgraded_norm)
                    seen_names.setdefault(upgraded_key, seen_urls[url_key])
            if not existing.get("detail") and item.get("detail"):
                existing["detail"] = item["detail"]
            continue

        norm_name = normalize_entity_key(r_name)
        name_key = (canonical_type, norm_name) if (norm_name and canonical_type not in ("slide", "image")) else None
        if name_key and name_key in seen_names:
            existing = deduped[seen_names[name_key]]
            if not existing.get("url") and r_url:
                existing["url"] = r_url
                if url_key:
                    seen_urls[url_key] = seen_names[name_key]
            if not existing.get("detail") and item.get("detail"):
                existing["detail"] = item["detail"]
            continue

        idx = len(deduped)
        deduped.append(item)
        if url_key:
            seen_urls[url_key] = idx
        if name_key:
            seen_names[name_key] = idx

    return deduped


def consolidate_single_product_links(
    entity: dict | None,
    resources: list[dict] | tuple[dict, ...],
    category: str = "",
) -> tuple[dict | None, list[dict]]:
    """Collapse matching store/product URLs into entity['actions'] and dedupe resources."""
    res_list = [dict(r) for r in (resources or []) if isinstance(r, dict)]
    if not isinstance(entity, dict) or not entity.get("title"):
        return entity, dedupe_resources(res_list)

    ent = dict(entity)
    ent_key = normalize_entity_key(str(ent.get("title") or ""))
    product_types = {"product", "hardware", "gear", "gadget"}
    distinct_product_keys = {
        normalize_entity_key(str(r.get("name") or r.get("title") or ""))
        for r in res_list
        if str(r.get("type") or "").strip().lower() in product_types
    } - {""}

    is_single_product = bool(ent_key) and len(distinct_product_keys - {ent_key}) == 0
    has_product_signal = (
        str(category or "").strip().lower() in ("product", "tool", "hardware")
        or bool(distinct_product_keys)
        or any(
            str(k).strip().lower() in ("price", "brand", "merchant", "sku", "asin")
            for k in (ent.get("attributes") or {})
        )
    )

    actions: list[dict] = []
    seen_action_urls: set[str] = set()

    def _add_action(label: str, url: str, kind: str = "store") -> None:
        if not url or not url.startswith(("http://", "https://")):
            return
        if "/search?" in url or "google.com/search" in url or "search_query=" in url:
            return
        uk = canonical_url_key(url)
        if not uk or uk in seen_action_urls or len(actions) >= 6:
            return
        seen_action_urls.add(uk)
        host = (urlparse(url).hostname or "").lower().removeprefix("www.")
        actions.append({"label": (label or host or "Store")[:50], "url": url, "kind": kind or "store"})

    for act in ent.get("actions") or []:
        if isinstance(act, dict):
            _add_action(str(act.get("label") or "").strip(), str(act.get("url") or "").strip(), str(act.get("kind") or "store"))

    if is_single_product and has_product_signal:
        for r in res_list:
            r_type = str(r.get("type") or "").strip().lower()
            r_url = str(r.get("url") or "").strip()
            r_name = str(r.get("name") or r.get("title") or "").strip()
            r_key = normalize_entity_key(r_name)
            host = (urlparse(r_url).hostname or "").lower().removeprefix("www.") if r_url else ""

            matches_product = r_type in product_types and (r_key == ent_key or (ent_key and ent_key in r_key))
            is_store_link = r_type in ("link", "site", "store", "other") and any(h in host for h in _STORE_HOST_HINTS)

            if (matches_product or is_store_link) and r_url.startswith(("http://", "https://")):
                lbl = host or r_name
                if r.get("detail") and len(str(r["detail"])) <= 32:
                    lbl = str(r["detail"]).strip()
                elif "(" in r_name and r_name.endswith(")"):
                    lbl = r_name.rsplit("(", 1)[-1].rstrip(")").strip() or host
                _add_action(lbl, r_url, "store")

    ent["actions"] = actions
    return ent, dedupe_resources(res_list)


def _clean_entity(raw: object, category: str = "general", text_urls: list[str] | None = None) -> dict | None:
    if not isinstance(raw, dict):
        return None
    title = str(raw.get("title") or "").strip()[:140]
    if not title:
        return None
    subtitle = str(raw.get("subtitle") or "").strip()[:160] or None
    rating = str(raw.get("rating") or "").strip()[:60] or None
    synopsis = str(raw.get("synopsis") or "").strip()[:600] or None
    if _AUTHWALL_ENTITY_TITLE_RE.match(title) or (synopsis and _AUTHWALL_ENTITY_SYNOPSIS_RE.search(synopsis)):
        return None

    actions = []
    seen_action_urls: set[str] = set()
    for a in raw.get("actions") or []:
        if not isinstance(a, dict):
            continue
        label = str(a.get("label") or "").strip()[:50]
        url = normalize_url(str(a.get("url") or ""))
        kind = str(a.get("kind") or "link").strip().lower()[:30]
        if label:
            if not url:
                label_clean = re.sub(r"[^a-z0-9]", "", label.lower())
                for tool_key, tool_url in KNOWN_TOOL_URLS.items():
                    if label_clean == re.sub(r"[^a-z0-9]", "", tool_key):
                        url = tool_url
                        break
            if url and not ("/search?" in url or "google.com/search" in url or "search_query=" in url):
                uk = canonical_url_key(url)
                if uk and uk not in seen_action_urls:
                    seen_action_urls.add(uk)
                    actions.append({"label": label, "url": url, "kind": kind})
            if len(actions) >= 6:
                break

    attributes = {}
    raw_attrs = raw.get("attributes")
    if isinstance(raw_attrs, dict):
        for k, v in raw_attrs.items():
            if not k or not v:
                continue
            k_clean = str(k).strip()[:40]
            v_clean = str(v).strip()[:200]
            if k_clean and v_clean:
                attributes[k_clean] = v_clean
            if len(attributes) >= 12:
                break

    raw_type = str(raw.get("type") or raw.get("category") or category or "general").strip().lower()[:40]
    return {
        "title": title,
        "type": raw_type,
        "category": raw_type,
        "subtitle": subtitle,
        "rating": rating,
        "synopsis": synopsis,
        "actions": actions,
        "attributes": attributes,
    }


def _clean_structured_entities(raw_entities: object, text_urls: list[str] | None = None) -> tuple[dict, ...]:
    if not isinstance(raw_entities, list):
        return ()
    cleaned_list: list[dict] = []
    for entry in raw_entities[:MAX_RESOURCES]:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or entry.get("title") or "").strip()[:140]
        if not name:
            continue
        item: dict[str, Any] = {
            "name": name,
            "type": str(entry.get("type") or entry.get("kind") or "other").strip().lower()[:40],
            "detail": str(entry.get("detail") or entry.get("note") or "").strip(),
        }
        raw_url = str(entry.get("url") or "").strip()
        norm_url = normalize_url(raw_url) if raw_url else ""
        if norm_url:
            item["url"] = norm_url
        specs = entry.get("specs")
        if isinstance(specs, dict):
            item["specs"] = {
                str(k).strip()[:60]: v
                for k, v in specs.items()
                if str(k).strip() and v is not None and str(v).strip()
            }
        excerpt = str(entry.get("source_excerpt") or entry.get("evidence") or "").strip()
        if excerpt:
            item["source_excerpt"] = excerpt
        cleaned_list.append(item)
    return tuple(cleaned_list)


def _clean_sections(raw_sections: object) -> tuple[dict, ...]:
    if not isinstance(raw_sections, list):
        return ()
    out: list[dict] = []
    for entry in raw_sections:
        if not isinstance(entry, dict):
            continue
        heading = str(entry.get("heading") or entry.get("title") or "").strip()
        body = str(entry.get("body") or entry.get("content") or "").strip()
        raw_items = entry.get("items")
        items = [str(it).strip() for it in raw_items if str(it).strip()] if isinstance(raw_items, list) else []
        if heading or body or items:
            out.append({"heading": heading, "body": body, "items": items})
    return tuple(out)


def _clean_key_points(raw_points: object) -> tuple[str, ...]:
    if not isinstance(raw_points, list):
        return ()
    out: list[str] = []
    for p in raw_points:
        s = str(p).strip()
        if s and s not in out:
            out.append(s)
    return tuple(out)


def _enrichment_from_dict(
    data: dict[str, Any],
    source_text: str = "",
    known_urls: list[str] | None = None,
) -> Enrichment:
    raw_title = data.get("title")
    title = re.sub(r"\s+", " ", str(raw_title)).strip().strip('"\'')[:160] if isinstance(raw_title, str) and raw_title.strip() else None

    raw_domain = str(data.get("content_domain") or "").strip().lower()
    content_domain = raw_domain if raw_domain in CONTENT_DOMAINS else None

    raw_what = data.get("what_it_is")
    what_it_is = str(raw_what).strip() if isinstance(raw_what, str) and raw_what.strip() else None

    summary = data.get("summary")
    summary = str(summary).strip() if isinstance(summary, str) and summary.strip() else None

    key_points = _clean_key_points(data.get("key_points"))
    sections = _clean_sections(data.get("sections"))
    overview_block = data.get("overview_block") if isinstance(data.get("overview_block"), dict) else None

    tags = []
    for value in parse_raw_tags(data.get("tags") or []):
        tag = _clean_tag(value)
        if tag and tag not in tags:
            tags.append(tag)

    extracted = extract_urls(source_text) if source_text else []
    text_urls = list(dict.fromkeys([*(known_urls or []), *extracted]))

    structured_entities = _clean_structured_entities(data.get("entities"), text_urls=text_urls)
    raw_resources = data.get("resources") if "resources" in data else list(structured_entities)

    resources = []
    seen_urls: set[str] = set()
    for entry in raw_resources or []:
        cleaned = _clean_resource(entry, text_urls=text_urls)
        if cleaned:
            resources.append(cleaned)
            if cleaned["url"]:
                seen_urls.add(canonical_url_key(cleaned["url"]) or cleaned["url"].lower())

    # Any URL visibly present in the source content that was not already captured
    # should be added as an extracted link resource (excluding CDN assets and media streams).
    has_video_resource = any(
        r.get("type") in ("video", "mp4") or (isinstance(r.get("url"), str) and any(r["url"].lower().endswith(ext) for ext in (".mp4", ".webm", ".mov")))
        for r in resources
    )

    for u in text_urls:
        u_key = canonical_url_key(u) or (u.lower() if u else "")
        if not u or u_key in seen_urls:
            continue

        # If it's a direct video link and we don't have a video resource yet, register it as direct video
        u_lower = u.lower()
        if any(ext in u_lower for ext in (".mp4", ".webm", ".mov")):
            if not has_video_resource:
                resources.append({
                    "type": "video",
                    "name": "Direct Video",
                    "detail": "High-res source video stream",
                    "url": u,
                })
                has_video_resource = True
                seen_urls.add(u_key)
            continue

        # Skip internal CDN domains, auth-wall boilerplate links, and image/audio assets
        if is_internal_or_cdn_url(u) or is_authwall_boilerplate_url(u):
            continue

        if len(resources) < MAX_RESOURCES:
            host = (urlparse(u).hostname or u).lower()
            link_name = host.removeprefix("www.")
            resources.append({
                "type": "link",
                "name": link_name,
                "detail": "Link from content",
                "url": u,
            })
            seen_urls.add(u_key)

    raw_cat = str(data.get("category") or "").strip().lower()
    category = raw_cat if raw_cat in CATEGORIES and raw_cat != "general" else infer_category(resources, tags)
    if category == "general":
        category = infer_category(resources, tags)

    canonical_tags = canonicalize_tags(tags)
    if not canonical_tags and tags:
        canonical_tags = tags[:MAX_TAGS]

    raw_entity = data.get("entity")
    cleaned_entity = _clean_entity(raw_entity, category=category, text_urls=text_urls)
    cleaned_entity, resources = consolidate_single_product_links(
        cleaned_entity, resources, category=category
    )

    return Enrichment(
        category=category,
        summary=summary,
        tags=tuple(canonical_tags[:MAX_TAGS]),
        resources=tuple(resources[:MAX_RESOURCES]),
        entity=cleaned_entity,
        title=title,
        what_it_is=what_it_is,
        content_domain=content_domain,
        key_points=key_points,
        sections=sections,
        entities=structured_entities,
        overview_block=overview_block,
    )


def _decode_json_dict(text: str) -> dict[str, Any] | None:
    body = (text or "").strip()
    if not body:
        return None
    if body.startswith("```"):
        body = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", body)
        body = re.sub(r"\s*```$", "", body)
    if not body.startswith("{"):
        start, end = body.find("{"), body.rfind("}")
        if start == -1 or end <= start:
            return None
        body = body[start : end + 1]
    try:
        data = json.loads(body, strict=False)
    except (ValueError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def parse_enrichment(text: str, source_text: str = "", known_urls: list[str] | None = None) -> Enrichment | None:
    """Read the model's reply, keeping only what is the right shape."""
    data = _decode_json_dict(text)
    if data is None:
        return None
    return _enrichment_from_dict(data, source_text=source_text, known_urls=known_urls)


def _refusal(text: str, text_source: str | None) -> str | None:
    """The reason not to ask a model, when there is one."""
    src = (text_source or "none").lower().strip()
    if src not in REAL_TEXT_SOURCES and not any(
        known in src
        for known in (
            "caption",
            "transcript",
            "visual",
            "slide",
            "page",
            "note",
            "desc",
            "tweet",
            "thread",
            "post",
            "doc",
            "text",
            "manual",
            "user",
            "file",
        )
    ):
        return (
            "there is no text for this one. A direct-message share carries the video"
            " and a title, and no caption -- nothing was summarised because there"
            " would have been nothing to summarise from."
        )
    cleaned = (text or "").strip()
    if not cleaned:
        return (
            "there was no readable text, transcript or caption available for this item to summarise."
        )
    if len(cleaned) < MIN_ENRICHABLE_CHARS:
        return (
            "the text is a line or two, which is already the whole of it. Summarising"
            " it would just be repeating it."
        )
    return None



def _clean_text_line(s: str) -> str:
    s = re.sub(r'\!\[.*?\]\(.*?\)', '', s)
    s = re.sub(r'\[([^\]]+)\]\([^\)]+\)', r'\1', s)
    s = re.sub(r'https?://[^\s]+', '', s)
    s = re.sub(r'<[^>]+>', '', s)
    return re.sub(r'\s+', ' ', s).strip()


def _extractive_enrichment(
    body: str,
    title: str,
    kind: str,
    known_urls: list[str] | None = None,
) -> Enrichment | None:
    """Extract key takeaways, summary overview, tags, and resources directly from body text."""
    if not body or len(body.strip()) < 15:
        return None
    noise = (
        'cookie', 'privacy policy', 'terms of service', 'all rights reserved',
        'sign in', 'log in', 'subscribe', 'download app', 'share on',
        'oops, content does not exist', 'view comments', 'views', 'likes', 'shares',
        'estimated video earnings', 'dark mode', 'get e-mail', 'unfortunately, an error occurred',
        'do you want to delete', 'do you want to stop', 'report it', 'thanks for reporting',
        'my lists', 'saved search history', 'stories (0)', 'profiles (0)', 'downloaded (0)',
        'enter duration', 'maximum is 5 minutes', 'please wait', 'ready for download',
        'file will be automatically deleted', 'file does not exist',
    )
    raw_lines = body.splitlines()
    clean_lines = []
    for line in raw_lines:
        cl = _clean_text_line(line)
        if len(cl) > 15 and not any(n in cl.lower() for n in noise):
            clean_lines.append(cl)

    if not clean_lines:
        clean_lines = [_clean_text_line(title)]

    clean_text = ' '.join(clean_lines)
    sentences = [
        s.strip()
        for s in re.split(r'(?<=[.!?])\s+', clean_text)
        if len(s.strip()) > 20 and not any(n in s.lower() for n in noise)
    ]

    overview = ''
    if sentences:
        overview = ' '.join(sentences[:2])
    elif clean_lines:
        overview = clean_lines[0]

    takeaways = []
    for line in clean_lines:
        if re.match(r'^[-*•\d+.]\s+', line):
            cleaned = re.sub(r'^[-*•\d+.]\s+', '', line).strip()
            if len(cleaned) > 15 and cleaned not in takeaways:
                takeaways.append(cleaned)
    if len(takeaways) < 2 and len(sentences) > 2:
        for s in sentences[2:6]:
            if s not in takeaways and len(s) > 15:
                takeaways.append(s)

    # Filter takeaways: never duplicate the overview sentence
    norm_overview = overview.strip().lower()
    valid_takeaways = [
        t for t in takeaways
        if t.strip() and t.strip().lower() != norm_overview
    ]

    summary_parts = []
    if overview:
        summary_parts.append(overview)
    if valid_takeaways:
        summary_parts.append('Key Takeaways:\n' + '\n'.join(f'- {t}' for t in valid_takeaways[:4]))

    full_summary = '\n\n'.join(summary_parts) if summary_parts else (overview or clean_text)

    tags = []
    lower_text = (title + ' ' + clean_text).lower()
    for topic in CANONICAL_TOPICS:
        if topic in lower_text and topic not in tags:
            tags.append(topic)
            if len(tags) >= 3:
                break
    if not tags:
        tags = [kind] if kind in CANONICAL_TOPICS else ['general']

    res_list = []
    urls = list(known_urls or [])
    for u in re.findall(r'https?://[^\s()<>\"\']+', body):
        if u not in urls:
            urls.append(u)

    from backend.library.enrichment.links_resolver import (
        INTERNAL_MEDIA_DOMAINS,
        PLATFORM_HOSTS,
        SHORTENER_DOMAINS,
    )

    for u in urls[:6]:
        try:
            parsed = urlparse(u)
            dom = parsed.netloc.replace('www.', '').lower()
            if not dom:
                continue
            if any(dom.endswith(d) or dom == d for d in INTERNAL_MEDIA_DOMAINS):
                continue
            if any(dom.endswith(d) or dom == d for d in SHORTENER_DOMAINS):
                continue
            if dom in PLATFORM_HOSTS:
                if not parsed.path or parsed.path in ("/", "") or "/status/" in parsed.path or "/p/" in parsed.path or "/reel/" in parsed.path:
                    continue
            res_list.append({
                'type': 'link',
                'name': dom,
                'url': u,
                'detail': f'Link from {dom}',
            })
        except Exception:
            pass

    return Enrichment(
        category=infer_category(res_list, tags, kind=kind),
        summary=full_summary,
        tags=tuple(tags),
        resources=tuple(res_list),
        note=None,
        provider='local',
        model='extractive',
    )


def _is_quota_or_rate_error(exc_or_msg: Any) -> bool:
    from backend.library.enrichment.quota import is_quota_error
    if is_quota_error(exc_or_msg):
        return True
    low = str(exc_or_msg or "").lower()
    return "quotaexceeded" in low or "resource_exhausted" in low


def _is_eol_error(exc_or_msg: Any) -> bool:
    low = str(exc_or_msg or "").lower()
    return "410" in low or "end of life" in low or "reached its end of life" in low


def _unpack_candidate(entry: Any) -> tuple[str | None, str | None, Any]:
    if isinstance(entry, tuple) and len(entry) == 3:
        return entry[0], entry[1], entry[2]
    prov = getattr(entry, "provider", None) or getattr(entry, "name", None)
    mod = getattr(entry, "model", None)
    return prov, mod, entry


def _candidate_clients(
    provider: str | None = None,
    model: str | None = None,
    *,
    is_explicit: bool = False,
) -> list[tuple[str, str, Any]]:
    """Build ordered, deduplicated candidate clients for enrichment."""
    import time as _time
    from backend.config import load_library, load_providers
    from backend.library.enrichment.quota import is_model_quota_exhausted
    from backend.provider_catalogue import preset as find_preset

    lib_settings = load_library()
    target_provider = provider or (lib_settings.enrich_provider if lib_settings else None) or "google"
    target_model = model or (lib_settings.enrich_model if lib_settings else None)
    if not target_model and target_provider in ("google", "gemini"):
        target_model = "gemini-3.5-flash"

    if target_provider and not target_model:
        cfgs = load_providers()
        cfg = cfgs.get(target_provider)
        if cfg and cfg.default_model:
            target_model = cfg.default_model
        else:
            pr = find_preset(target_provider)
            if pr and pr.default_model:
                target_model = pr.default_model

    pairs: list[tuple[str, str]] = []
    seen_pairs: set[tuple[str, str]] = set()

    def _add_pair(p: str | None, m: str | None) -> None:
        if not p or not m or (p, m) in seen_pairs:
            return
        seen_pairs.add((p, m))
        pairs.append((p, m))

    if target_provider and target_model:
        _add_pair(target_provider, target_model)
        if target_provider in ("google", "gemini") and (
            not is_explicit or target_model in _GOOGLE_ENRICH_FALLBACKS or target_model == "gemini-3.5-flash-lite"
        ):
            for fb_mod in _GOOGLE_ENRICH_FALLBACKS:
                _add_pair(target_provider, fb_mod)

    if not is_explicit:
        for tier in ("default", "fast"):
            for link in default_chain(tier=tier, limit=BACKGROUND_FALLBACK_LINKS):
                _add_pair(link.provider, link.model)

    now_m = _time.monotonic()
    resolved_clients: list[tuple[str, str, Any]] = []
    for cand_prov, cand_mod in pairs:
        if cand_prov in ("google", "gemini"):
            from backend import secrets
            gem_key = secrets.get_secret("amethyst/google") or os.environ.get("GEMINI_API_KEY", "").strip()
            if not gem_key:
                continue
            if _GOOGLE_QUOTA_COOLDOWN.get(cand_mod, 0.0) > now_m or is_model_quota_exhausted(cand_mod):
                continue
        elif is_model_quota_exhausted(cand_mod):
            continue
        try:
            resolved = resolve(cand_prov, cand_mod)
            resolved_clients.append((cand_prov, cand_mod, resolved.client))
        except Exception as exc:
            log.warning("enrichment model %s:%s failed to resolve: %s", cand_prov, cand_mod, exc)
    return resolved_clients


async def enrich_text(
    text: str,
    *,
    title: str = "",
    kind: str = "video",
    url: str | None = None,
    text_source: str | None = None,
    client=None,
    provider: str | None = None,
    model: str | None = None,
    known_urls: list[str] | None = None,
    web_research: str = "",
) -> Enrichment:
    """Summary, tags and resources for some text -- or a stated reason there are none."""
    effective_source = text_source if text_source is not None else ("page" if (text and text.strip()) else "none")
    if kind == "note" or effective_source in ("note", "notes", "manual"):
        return Enrichment(note="personal notes are preserved verbatim and not summarized")

    refusal = _refusal(text, effective_source)
    if refusal:
        # Returns before any client is resolved. This is the guard, and it is
        # structural on purpose: a prompt can be edited, a return cannot.
        return Enrichment(note=refusal)

    body = text.strip()[:MAX_ENRICH_CHARS]
    if len(text.strip()) > MAX_ENRICH_CHARS:
        body += "\n…(cut off)"

    research_text = (web_research or "").strip()[:6000]
    grounding_text = f"{body}\n{research_text}".strip() if research_text else body

    merged_known: list[str] = []
    seen_known: set[str] = set()
    for u in list(known_urls or []) + extract_urls(research_text):
        clean_u = (u or "").strip()
        if clean_u and clean_u.startswith("http") and clean_u not in seen_known:
            seen_known.add(clean_u)
            merged_known.append(clean_u)

    user_parts = [
        f"<title>{title}</title>",
        f"<kind>{kind}</kind>",
        f"<source>{effective_source}</source>",
        f"<today>{date.today().isoformat()}</today>",
    ]
    if url:
        user_parts.append(f"<url>{url}</url>")
    if merged_known:
        user_parts.append("<known_links>\n" + "\n".join(f"- {u}" for u in merged_known[:20]) + "\n</known_links>")
    if research_text:
        user_parts.append(f"<web_research>\n{research_text}\n</web_research>")
    user_parts.append(f"<text>\n{body}\n</text>")

    messages = [
        {"role": "system", "content": PROMPT},
        {"role": "user", "content": "\n".join(user_parts)},
    ]

    if client is not None:
        return await _ask(client, messages, provider, model, source_text=grounding_text, known_urls=merged_known)

    import time as _time
    from backend.library.enrichment.quota import (
        pause_sweep,
        record_model_success,
        record_quota_exhausted,
    )

    is_explicit = bool(provider or model)
    raw_candidates = _candidate_clients(provider, model, is_explicit=is_explicit)
    candidates = [_unpack_candidate(c) for c in raw_candidates]

    if not candidates:
        if is_explicit:
            label = f"{provider or 'unknown'}:{model or 'default'}"
            return Enrichment(
                note=f"Model {label} failed: could not be resolved or is not configured",
                provider=provider,
                model=model,
            )
        return Enrichment(
            note="no model is configured, so there is no summary. The text above is"
            " what was actually said."
        )

    last: Enrichment | None = None
    saw_quota = False
    last_quota_msg: Any = None
    last_quota_prov: str | None = None
    last_quota_mod: str | None = None
    tried_labels: list[str] = []

    for cand_prov, cand_mod, cand_client in candidates:
        label = f"{cand_prov or 'unknown'}/{cand_mod}" if cand_mod else (cand_prov or "model")
        tried_labels.append(label)
        result = await _ask(
            cand_client,
            messages,
            cand_prov,
            cand_mod,
            source_text=grounding_text,
            known_urls=merged_known,
        )
        if not result.empty and result.note is None:
            if cand_prov:
                availability.record_success(cand_prov)
            if cand_mod:
                record_model_success(cand_mod)
            return result
        if result.provider and result.note is None:
            if cand_prov:
                availability.record_success(cand_prov)
            if cand_mod:
                record_model_success(cand_mod)
            clean_fallback = body.strip() if (10 <= len(body.strip()) <= 320) else None
            return Enrichment(
                category=result.category,
                summary=clean_fallback,
                tags=result.tags,
                resources=result.resources,
                entity=result.entity,
                provider=result.provider,
                model=result.model,
                title=result.title,
                what_it_is=result.what_it_is,
                content_domain=result.content_domain,
                key_points=result.key_points,
                sections=result.sections,
                entities=result.entities,
                overview_block=result.overview_block,
                note=None if clean_fallback else "the text was too brief to extract further insights from.",
            )
        if result.note and _is_quota_or_rate_error(result.note):
            if cand_mod:
                _GOOGLE_QUOTA_COOLDOWN[cand_mod] = _time.monotonic() + 1800.0
                record_quota_exhausted(model=cand_mod, message=result.note, provider=cand_prov or "google")
            saw_quota = True
            last_quota_msg = result.note
            last_quota_prov = cand_prov
            last_quota_mod = cand_mod
        elif result.note and _is_eol_error(result.note):
            log.warning("enrichment model %s returned 410/EOL; cascading", label)
        last = result

    if saw_quota and not is_explicit:
        pause_sweep(
            last_quota_msg or "Quota exceeded",
            model=last_quota_mod or model,
            provider=last_quota_prov or provider or "google",
        )

    if is_explicit:
        reason = last.note if last and last.note else "no usable output returned"
        return Enrichment(
            note=f"Model {provider or 'unknown'}:{model or 'default'} failed: {reason}",
            provider=provider,
            model=model,
        )

    tried = ", ".join(tried_labels)
    reason = last.note if last and last.note else "nothing came back"
    return Enrichment(note=f"none of the configured providers answered ({tried}). {reason}")


async def _verify_single_url(url: str, client: Any) -> bool:
    if not url or not url.startswith("http"):
        return False
    try:
        from backend.mcp.ssrf import check_url_async
        await check_url_async(url)
    except Exception:
        return False
    try:
        r = await client.head(url, follow_redirects=True, timeout=2.5, headers={"User-Agent": "Mozilla/5.0"})
        if r.status_code < 400:
            return True
        r = await client.get(url, follow_redirects=True, timeout=2.5, headers={"User-Agent": "Mozilla/5.0"})
        return r.status_code < 400
    except Exception:
        return False


async def _resolve_working_resource_url(res: dict, client: Any) -> dict:
    item = dict(res)
    name = item.get("name", "").strip()
    raw_url = item.get("url", "").strip()
    kind = item.get("type", "other")

    clean_name = re.sub(r"[^a-z0-9]", "", name.lower())
    if clean_name in KNOWN_TOOL_URLS:
        item["url"] = KNOWN_TOOL_URLS[clean_name]
        return item

    if raw_url:
        clean_raw = re.sub(r"[^a-z0-9]", "", raw_url.lower())
        if clean_raw in KNOWN_TOOL_URLS:
            item["url"] = KNOWN_TOOL_URLS[clean_raw]
            return item

    # If raw_url is provided and not a generic domain / search page, verify it
    if raw_url and not any(raw_url.startswith(s) for s in ("https://www.google.com/search", "https://github.com/search")):
        is_generic_root = raw_url.rstrip("/") in ("https://github.com", "https://google.com", "http://github.com", "https://motion.dev")
        if not is_generic_root:
            if await _verify_single_url(raw_url, client):
                item["url"] = raw_url
                return item

    # Never search code/GitHub for people, actors, directors, movies, shows, books, or places
    import urllib.parse
    if kind in ("person", "actor", "director", "author", "creator", "cast"):
        if not raw_url or "github.com" in raw_url:
            handle_match = re.search(r"@([a-zA-Z0-9_.]+)", f"{name} {item.get('detail', '')}")
            if handle_match:
                handle = handle_match.group(1).rstrip(".")
                item["url"] = f"https://www.instagram.com/{handle}/"
            elif kind in ("actor", "director", "cast") or re.search(r"\b(?:actor|actress|director|film|cinema|movie)\b", str(item.get("detail") or ""), re.I):
                q = urllib.parse.quote_plus(name.strip())
                item["url"] = f"https://www.imdb.com/find/?q={q}&s=nm"
            else:
                item["url"] = None
        return item

    if kind in ("movie", "show", "film", "series", "tv", "cinema"):
        if not raw_url or "github.com" in raw_url:
            q = urllib.parse.quote_plus(name.strip())
            item["url"] = f"https://www.themoviedb.org/search?query={q}"
        return item

    if kind in ("book", "novel", "reading"):
        if not raw_url or "github.com" in raw_url:
            q = urllib.parse.quote_plus(name.strip())
            item["url"] = f"https://www.goodreads.com/search?q={q}"
        return item

    # Remove duplicate web searches inside _ask so links_resolver owns single rate-limited search pass
    # Try common domain candidate patterns for tools/products
    if kind in ("tool", "product", "app", "software", "streaming"):
        slug = re.sub(r"\s+", "-", name.strip().lower())
        slug_clean = re.sub(r"[^a-z0-9\-]", "", slug)
        if slug_clean:
            candidates = [
                f"https://{slug_clean}.com",
                f"https://{slug_clean}.dev",
                f"https://{slug_clean}.io",
                f"https://ui.{slug_clean}.sh",
                f"https://{slug_clean}.org",
                f"https://{slug_clean}.app",
            ]
            for cand in candidates:
                if await _verify_single_url(cand, client):
                    item["url"] = cand
                    return item

    # Search GitHub ONLY for developer/code tools, repos, libraries, and frameworks
    if kind in ("code", "repo", "library", "framework", "package", "github"):
        try:
            from backend.web.search_service import search_github
            gh_results = await search_github(name, limit=1)
            if gh_results and gh_results[0].get("url"):
                gh_url = gh_results[0]["url"]
                if await _verify_single_url(gh_url, client):
                    item["url"] = gh_url
                    return item
        except Exception:
            pass

    return item


async def resolve_and_verify_resource_urls(resources: tuple[dict, ...] | list[dict]) -> tuple[dict, ...]:
    if not resources:
        return ()
    try:
        import httpx
        async with httpx.AsyncClient() as client:
            tasks = [_resolve_working_resource_url(r, client) for r in resources]
            results = await asyncio.wait_for(asyncio.gather(*tasks, return_exceptions=True), timeout=12.0)
            return tuple(
                r if isinstance(r, dict) else orig
                for r, orig in zip(results, resources)
            )
    except Exception as exc:
        log.debug("resource URL resolution failed: %s", exc)
        return tuple(resources)


async def _ask(
    client,
    messages: list[dict],
    provider: str | None,
    model: str | None,
    source_text: str = "",
    known_urls: list[str] | None = None,
) -> Enrichment:
    try:
        call_kwargs: dict[str, Any] = {}
        try:
            sig = inspect.signature(client.complete)
            has_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values())
            if "tools" in sig.parameters or has_varkw:
                call_kwargs["tools"] = None
            if "params" in sig.parameters or has_varkw:
                from backend.runtime.types import ModelParameters
                call_kwargs["params"] = ModelParameters(temperature=0.1, max_tokens=8192)
        except Exception:
            call_kwargs["tools"] = None
        response = await asyncio.wait_for(
            client.complete(messages, **call_kwargs), timeout=ENRICH_TIMEOUT
        )
    except TimeoutError:
        late = f"{provider or 'the model'} did not answer within {ENRICH_TIMEOUT:.0f}s"
        if provider:
            availability.record_failure(provider, FailureKind.RETRYABLE, late)
        return Enrichment(note=late, provider=provider, model=model)
    except Exception as exc:
        log.warning("enrichment failed on %s: %s", provider or "the model", exc)
        if provider:
            availability.record_failure(
                provider, getattr(exc, "kind", FailureKind.RETRYABLE), str(exc)
            )
        return Enrichment(note=f"{provider or 'the model'} could not be reached: {exc}", provider=provider, model=model)

    raw_text, finish_reason = extract_response_text_and_reason(response)
    data: dict[str, Any] | None = None
    if looks_truncated(raw_text, finish_reason):
        data = await complete_json_with_continuation(client, messages, raw_text, max_tokens=8192)
        if data is None:
            data = repair_truncated_json(raw_text)
    else:
        data = _decode_json_dict(raw_text)
        if data is None:
            data = repair_truncated_json(raw_text)

    if data is None:
        return Enrichment(
            note="the model did not answer in the expected format", provider=provider, model=model
        )
    if has_placeholder_copy(data):
        return Enrichment(
            note="the model returned placeholder or incomplete copy", provider=provider, model=model
        )
    parsed = _enrichment_from_dict(data, source_text=source_text, known_urls=known_urls)
    verified_resources = await resolve_and_verify_resource_urls(parsed.resources)
    return Enrichment(
        category=parsed.category,
        summary=parsed.summary,
        tags=parsed.tags,
        resources=verified_resources,
        entity=parsed.entity,
        provider=provider,
        model=model,
        title=parsed.title,
        what_it_is=parsed.what_it_is,
        content_domain=parsed.content_domain,
        key_points=parsed.key_points,
        sections=parsed.sections,
        entities=parsed.entities,
        overview_block=parsed.overview_block,
    )


def render_markdown(
    *,
    title: str,
    body: str,
    body_heading: str = "Text",
    enrichment: Enrichment | None = None,
    capture_note: str | None = None,
) -> str:
    """The item's file: what the model wrote, then what was actually said.

    The `## {body_heading}` heading and the provenance footer are the honesty
    rule expressed in the artefact rather than only in a database column -- a
    reader can always tell which words are the source's and which are not.
    """
    out = [f"# {title}", ""]
    enrichment = enrichment or Enrichment()

    if enrichment.summary:
        out += [enrichment.summary, ""]
    if enrichment.tags:
        out += [f"Tags: {', '.join(enrichment.tags)}", ""]
    if enrichment.resources:
        out.append("## Mentioned")
        for item in enrichment.resources:
            line = f"- {item['type']} — {item['name']}"
            if item.get("detail"):
                line += f": {item['detail']}"
            if item.get("url"):
                line += f" ({item['url']})"
            out.append(line)
        out.append("")

    if body.strip():
        out += [f"## {body_heading}", "", body.strip(), ""]
    elif capture_note:
        out += [f"_{capture_note}_", ""]

    if enrichment.summary or enrichment.tags or enrichment.resources:
        source = enrichment.model or "a model"
        provider = f"{enrichment.provider}:{source}" if enrichment.provider else source
        out += [
            "---",
            f"_Summary, tags and the list above were written by {provider} from the"
            f" {body_heading.lower()}. The {body_heading.lower()} is what was said._",
        ]
    elif enrichment.note:
        out += ["---", f"_{enrichment.note}_"]

    return "\n".join(out).rstrip() + "\n"


#: The headings `render_markdown` writes a body under. Knowing them is what lets
#: the source text be read back out of a file that has already been enriched --
#: without it, re-enriching would summarise the previous summary.
BODY_HEADINGS = (
    "Transcript",
    "Caption",
    "Caption and Transcript",
    "Text",
    "Notes",
    "Post",
    "Description",
    "Slide Analysis",
    "Visual Content",
    "Document",
    "Title",
)

_HEADING = re.compile(rf"^## ({'|'.join(BODY_HEADINGS)})\s*$", re.MULTILINE)


_TAIL_SECTION = re.compile(r"\n(?:---|##\s*(?:Details|Location Details)\s*|Tags:\s*[^\n]+)$|\n(?:---|##\s*(?:Details|Location Details)\s*)\n", re.MULTILINE)


def body_of(markdown: str) -> tuple[str, str]:
    """The source text out of an item's file, and which heading it sat under.

    `render_markdown` is the only writer of these files, so this is a parse of a
    format we control rather than a guess at someone else's.
    """
    text = strip_frontmatter(markdown or "")
    match = _HEADING.search(text)
    if match:
        body = text[match.end() :]
        # Cut at first provenance divider or generated metadata tail so re-enrichment
        # only reads original source sections rather than appended Details/Overview dumps.
        tail = _TAIL_SECTION.search(body)
        if tail:
            body = body[:tail.start()]
        # Clean any repeated headings from past buggy cycles
        body = re.sub(
            rf"^##\s*(?:{'|'.join(BODY_HEADINGS)})\s*\n*", "", body, flags=re.MULTILINE
        )
        return body.strip(), match.group(1)

    # Never enriched or non-standard format: the file is a title and then the text.
    lines = (text or "").splitlines()
    if lines and lines[0].startswith("# "):
        lines = lines[1:]
    body = "\n".join(lines).strip()
    tail = _TAIL_SECTION.search(body)
    if tail:
        body = body[:tail.start()]
    body = re.sub(
        rf"^##\s*(?:{'|'.join(BODY_HEADINGS)})\s*\n*", "", body, flags=re.MULTILINE
    )
    return body.strip(), "Text"


def stamp() -> str:
    return datetime.now().isoformat(sep=" ", timespec="seconds")
