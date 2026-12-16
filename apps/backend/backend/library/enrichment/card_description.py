"""Card description line and per-type required fields generator.

Builds a concise, deterministic description line (2 lines at most) and
populates summary_fields metadata for each item kind.
"""

from __future__ import annotations

import json
from typing import Any


def format_duration(seconds: int | float | None) -> str | None:
    """Format seconds into readable duration (e.g. '12m' or '1h 24m')."""
    if not seconds or seconds <= 0:
        return None
    s = int(seconds)
    hours = s // 3600
    minutes = (s % 3600) // 60
    if hours > 0:
        return f"{hours}h {minutes}m" if minutes > 0 else f"{hours}h"
    return f"{minutes}m" if minutes > 0 else f"{s}s"


def format_word_count(words: int | None) -> str | None:
    """Format word count (e.g. '1,420 words')."""
    if not words or words <= 0:
        return None
    return f"{words:,} words"


def build_card_description(item: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Build a deterministic, max 2-line description line and summary_fields.
    
    Returns:
        (description_line, summary_fields)
    """
    kind = (item.get("kind") or "article").lower()
    cat = (item.get("category") or "").lower()
def _flatten_field(val: Any) -> str:
    """Format scalars or lists into readable text without Python bracket literals."""
    if isinstance(val, (list, tuple)):
        return ", ".join(str(x).strip() for x in val if x is not None and str(x).strip())
    return str(val).strip() if val is not None else ""


def build_card_description(item: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """
    Build standardized subtitle + structured field provenance from item/entity/extra_data.
    Never returns an arbitrary multi-paragraph wall of text or Python list literals.
    """
    kind = (item.get("kind") or "article").lower()
    cat = (item.get("category") or "general").lower()
    fields: dict[str, Any] = {}
    parts: list[str] = []

    # Parse extra_data and entity if present
    extra = item.get("extra_data") or {}
    if isinstance(extra, str):
        try:
            extra = json.loads(extra)
        except Exception:
            extra = {}

    entity = item.get("entity") or {}
    if isinstance(entity, str):
        try:
            entity = json.loads(entity)
        except Exception:
            entity = {}
    attrs = entity.get("attributes") or {}

    if kind in ("movie", "film", "series") or cat == "movie":
        year = _flatten_field(attrs.get("Year") or extra.get("year"))
        genre = _flatten_field(attrs.get("Genre") or extra.get("genre"))
        director = _flatten_field(attrs.get("Director") or attrs.get("Creator") or item.get("author"))
        score = _flatten_field(attrs.get("Rating") or attrs.get("Score") or entity.get("rating"))

        if year:
            parts.append(year)
            fields["year"] = {"value": year, "source": "provider"}
        if genre:
            parts.append(genre.split(",")[0].strip())
            fields["genre"] = {"value": genre, "source": "provider"}
        if director:
            parts.append(f"Dir. {director}")
            fields["director"] = {"value": director, "source": "provider"}
        if score:
            parts.append(score)
            fields["score"] = {"value": score, "source": "provider"}

    elif kind == "game" or cat == "game":
        raw_platforms = attrs.get("Platforms") or entity.get("platforms") or extra.get("platforms")
        platforms = _flatten_field(raw_platforms)
        developer = _flatten_field(attrs.get("Developer") or entity.get("developer") or item.get("author"))
        price = _flatten_field(attrs.get("Price") or extra.get("price"))
        score = _flatten_field(attrs.get("Score") or entity.get("rating"))

        if platforms:
            parts.append(platforms.split("/")[0].split(",")[0].strip())
            fields["platforms"] = {"value": platforms, "source": "provider"}
        if developer:
            parts.append(developer)
            fields["developer"] = {"value": developer, "source": "provider"}
        if price:
            parts.append(price)
            fields["price"] = {"value": price, "source": "provider"}
        if score:
            parts.append(score)
            fields["score"] = {"value": score, "source": "provider"}

    elif kind == "book" or cat == "book":
        author = attrs.get("Author") or item.get("author")
        year = attrs.get("Year") or extra.get("year")
        pages = attrs.get("Pages") or extra.get("pages")
        publisher = attrs.get("Publisher") or extra.get("publisher")

        if author:
            parts.append(f"by {author}")
            fields["author"] = {"value": author, "source": "provider"}
        if year:
            parts.append(str(year))
            fields["year"] = {"value": year, "source": "provider"}
        if pages:
            parts.append(f"{pages}pp")
            fields["pages"] = {"value": pages, "source": "provider"}
        elif publisher:
            parts.append(str(publisher))
            fields["publisher"] = {"value": publisher, "source": "provider"}

    elif kind == "recipe" or cat == "food":
        cuisine = attrs.get("Cuisine") or extra.get("cuisine")
        prep_time = attrs.get("Prep Time") or extra.get("prep_time") or extra.get("total_time")
        ing_count = extra.get("ingredient_count")
        
        if cuisine:
            parts.append(str(cuisine))
            fields["cuisine"] = {"value": cuisine, "source": "provider"}
        if prep_time:
            parts.append(str(prep_time))
            fields["time"] = {"value": prep_time, "source": "provider"}
        if ing_count:
            parts.append(f"{ing_count} ingredients")
            fields["ingredients"] = {"value": ing_count, "source": "provider"}

    elif kind == "place" or cat == "travel":
        city = extra.get("city") or extra.get("address")
        place_type = attrs.get("Category") or extra.get("cuisine") or cat
        rating = extra.get("rating") or entity.get("rating")

        if city:
            parts.append(str(city).split(",")[0].strip())
            fields["location"] = {"value": city, "source": "provider"}
        if place_type and place_type != "general":
            parts.append(str(place_type))
            fields["category"] = {"value": place_type, "source": "provider"}
        if rating:
            parts.append(f"★ {rating}")
            fields["rating"] = {"value": rating, "source": "provider"}

    elif kind in ("app", "tool") or cat == "tool":
        author = item.get("author")
        stars = extra.get("stars")
        license_name = extra.get("license") or attrs.get("License")

        if author:
            parts.append(str(author))
            fields["author"] = {"value": author, "source": "provider"}
        if stars:
            parts.append(f"★ {stars}")
            fields["stars"] = {"value": stars, "source": "provider"}
        if license_name:
            parts.append(str(license_name))
            fields["license"] = {"value": license_name, "source": "provider"}

    elif kind == "podcast":
        show = extra.get("show") or item.get("site") or item.get("author")
        duration = format_duration(item.get("duration_seconds"))

        if show:
            parts.append(str(show))
            fields["show"] = {"value": show, "source": "provider"}
        if duration:
            parts.append(duration)
            fields["duration"] = {"value": duration, "source": "provider"}

    # Fallback for articles, notes, general videos, or incomplete items
    if not parts:
        if item.get("author"):
            parts.append(f"by {item['author']}")
            fields["author"] = {"value": item["author"], "source": "item"}

        dur = format_duration(item.get("duration_seconds"))
        wc = format_word_count(item.get("word_count"))
        if dur:
            parts.append(dur)
            fields["duration"] = {"value": dur, "source": "item"}
        elif wc:
            parts.append(wc)
            fields["word_count"] = {"value": wc, "source": "item"}

        summary = item.get("summary") or item.get("capture_note") or ""
        if summary:
            # First clean sentence
            clean = summary.split("\n")[0].strip()
            if clean.startswith("###"):
                clean = ""
            for pref in ("Executive Overview:", "Quick Summary:", "Summary:"):
                if clean.startswith(pref):
                    clean = clean[len(pref):].strip()
            if clean:
                first_sentence = clean.split(". ")[0].strip()
                if first_sentence:
                    if len(first_sentence) > 75:
                        first_sentence = first_sentence[:72] + "…"
                    parts.append(first_sentence)

    # Join with middle dots
    description_line = " · ".join(parts).strip()
    # Enforce 2-line maximum (approx 140 chars max)
    if len(description_line) > 140:
        description_line = description_line[:137].rsplit(" ", 1)[0] + "…"

    return description_line, fields

