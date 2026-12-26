"""Dynamic Overview content blocks based on content subject.

Determines and formats the appropriate overview block:
- Recipe: Ingredients and Steps (with source attribution, e.g. [from video])
- Travel / Place: Places and tips
- Product / Review / Film / Game: Pros and cons
- Tutorial / How-to: Sequential steps
- General: Key takeaways
"""

from __future__ import annotations

from collections import Counter
import re
from typing import Any

from backend.library.enrichment.grounding import is_grounded

CATALOGABLE_ENTITY_KINDS: tuple[str, ...] = ("movie", "book", "game", "product", "place")

_KIND_ALIASES: dict[str, str] = {
    "movie": "movie",
    "film": "movie",
    "show": "movie",
    "series": "movie",
    "tv": "movie",
    "anime": "movie",
    "documentary": "movie",
    "book": "book",
    "novel": "book",
    "reading": "book",
    "game": "game",
    "videogame": "game",
    "video_game": "game",
    "product": "product",
    "gadget": "product",
    "gear": "product",
    "hardware": "product",
    "app": "product",
    "tool": "product",
    "place": "place",
    "restaurant": "place",
    "cafe": "place",
    "destination": "place",
    "spot": "place",
    "hotel": "place",
}

_NUMBER_PREFIX_RE = re.compile(r"^\s*(?:#?\d+[\.\):\-]|[-*•])\s+")
_IMPERATIVE_PREFIX_RE = re.compile(
    r"^(?:fix|add|remove|delete|avoid|make sure|ensure|refactor|debug|"
    r"clean(?:\s+up)?|replace|verify|enable|disable|implement|"
    r"remember to|you should|we should|need to)\b",
    re.I,
)
_TASK_PHRASE_RE = re.compile(
    r"\b(?:things? to fix|to fix in|bug\s*fix|bugs? to|improvements? to|in (?:this|the|your) app|"
    r"database index|memory leak|retry backoff|unit tests?|pull request)\b",
    re.I,
)


def normalize_catalog_kind(raw_kind: str | None) -> str | None:
    """Normalize an entity kind into one of CATALOGABLE_ENTITY_KINDS, or None."""
    key = re.sub(r"[\s\-]+", "_", str(raw_kind or "").strip().lower())
    return _KIND_ALIASES.get(key)


def is_imperative_or_task_phrase(title: str) -> bool:
    """Return True if a candidate title looks like an advice bullet, task, or bug fix."""
    clean = _NUMBER_PREFIX_RE.sub("", str(title or "").strip()).strip()
    if not clean or len(clean) > 80:
        return True
    if _IMPERATIVE_PREFIX_RE.match(clean):
        return True
    if _TASK_PHRASE_RE.search(clean):
        return True
    return False


def detect_overview_block_type(
    kind: str,
    category: str,
    text: str = "",
    title: str = "",
) -> str:
    """Determine the most fitting overview block type."""
    k = (kind or "").lower()
    cat = (category or "").lower()
    combined = f"{title} {text}".lower()

    if k == "recipe" or cat == "food" or any(w in combined for w in ("recipe", "ingredients", "tablespoon", "tsp", "tbsp", "bake at", "preheat")):
        return "ingredients_and_steps"

    if _TASK_PHRASE_RE.search(combined):
        if any(w in combined for w in ("how to", "step 1", "step 2", "workflow")):
            return "steps"
        return "takeaways"

    if k == "place" or cat == "travel" or any(w in combined for w in ("travel guide", "places to visit", "things to do in", "cafe in", "restaurant in", "best spots")):
        return "places_and_tips"

    if any(w in combined for w in ("pros and cons", "versus", " vs ", "review", "comparison", "worth it", "strengths and weaknesses", "good and bad")):
        return "pros_and_cons"

    if any(w in combined for w in ("how to", "tutorial", "guide to", "step 1", "step 2", "workflow", "setup instructions")):
        return "steps"

    return "takeaways"


def build_overview_block(
    block_type: str,
    raw_data: dict[str, Any] | None = None,
    source_attribution: str = "video",
    source_text: str = "",
) -> dict[str, Any]:
    """Construct a normalized overview block dictionary."""
    data = raw_data or {}
    block: dict[str, Any] = {"type": block_type, "attribution": source_attribution}

    if block_type == "entity_checklist":
        raw_items = data.get("items") or data.get("entities_list") or []
        valid_items: list[dict[str, Any]] = []
        fallback_takeaways: list[str] = []
        seen_keys: set[tuple[str, str]] = set()
        src_clean = (source_text or "").strip()
        list_title_clean = str(data.get("list_title") or "").strip()
        context_is_task_list = bool(
            _TASK_PHRASE_RE.search(list_title_clean) or _TASK_PHRASE_RE.search(src_clean)
        )

        for entry in raw_items:
            if isinstance(entry, dict):
                e_title = str(entry.get("title") or entry.get("name") or "").strip()
                e_kind = normalize_catalog_kind(entry.get("kind") or entry.get("type") or data.get("list_kind"))
                e_sub = str(entry.get("subtitle") or "").strip()
                e_note = str(entry.get("note") or entry.get("detail") or "").strip()
                e_url = entry.get("url")
                e_poster = entry.get("poster")
                e_rating = entry.get("rating")
                e_checked = bool(entry.get("checked"))
                e_saved_id = entry.get("saved_item_id")
                e_data = entry.get("entity_data") if isinstance(entry.get("entity_data"), dict) else {}
            elif isinstance(entry, str) and entry.strip():
                e_title = entry.strip()
                e_kind = normalize_catalog_kind(data.get("list_kind"))
                e_sub = ""
                e_note = ""
                e_url = None
                e_poster = None
                e_rating = None
                e_checked = False
                e_saved_id = None
                e_data = {}
            else:
                continue

            if e_title:
                fallback_takeaways.append(f"{e_title} — {e_note}" if e_note else e_title)

            if not e_title or e_kind not in CATALOGABLE_ENTITY_KINDS:
                continue
            if is_imperative_or_task_phrase(e_title):
                continue
            if src_clean and not is_grounded(e_title, src_clean):
                continue

            dedup_key = (e_kind, e_title.lower())
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)

            idx = len(valid_items) + 1
            valid_items.append({
                "id": str((entry.get("id") if isinstance(entry, dict) else None) or f"ent-{idx}"),
                "rank": idx,
                "title": e_title,
                "kind": e_kind,
                "subtitle": e_sub,
                "note": e_note,
                "checked": e_checked,
                "url": e_url,
                "poster": e_poster,
                "rating": e_rating,
                "saved_item_id": e_saved_id,
                "entity_data": e_data,
            })

        if context_is_task_list or len(valid_items) < 2:
            raw_takeaways = data.get("takeaways") or fallback_takeaways
            return {
                "type": "takeaways",
                "attribution": source_attribution,
                "takeaways": [str(t).strip() for t in raw_takeaways if str(t).strip()],
            }

        dominant_kind = Counter(it["kind"] for it in valid_items).most_common(1)[0][0]
        block["list_kind"] = normalize_catalog_kind(data.get("list_kind")) or dominant_kind
        block["list_title"] = str(data.get("list_title") or "").strip()
        block["items"] = valid_items
        return block

    if block_type == "ingredients_and_steps":
        raw_ingredients = data.get("ingredients") or []
        ingredients = []
        for ing in raw_ingredients:
            if isinstance(ing, dict):
                item = {
                    "name": str(ing.get("name") or "").strip(),
                    "amount": str(ing.get("amount") or "").strip(),
                    "source": ing.get("source") or source_attribution,
                }
                if item["name"]:
                    ingredients.append(item)
            elif isinstance(ing, str) and ing.strip():
                # Try parsing amount + name (e.g. "2 cups all-purpose flour")
                m = re.match(r"^([\d\/\.\s]+(?:cups?|tbsp|tsp|grams?|g|ml|oz|lbs?|cloves?|pinch)?)\s+(.+)$", ing.strip(), re.I)
                if m:
                    ingredients.append({
                        "name": m.group(2).strip(),
                        "amount": m.group(1).strip(),
                        "source": source_attribution,
                    })
                else:
                    ingredients.append({
                        "name": ing.strip(),
                        "amount": "",
                        "source": source_attribution,
                    })

        raw_steps = data.get("steps") or []
        steps = []
        for i, st in enumerate(raw_steps):
            if isinstance(st, dict):
                steps.append({
                    "step": st.get("step") or (i + 1),
                    "instruction": str(st.get("instruction") or "").strip(),
                    "time": st.get("time"),
                })
            elif isinstance(st, str) and st.strip():
                steps.append({
                    "step": i + 1,
                    "instruction": st.strip(),
                    "time": None,
                })

        block["ingredients"] = ingredients
        block["steps"] = steps

    elif block_type == "places_and_tips":
        raw_places = data.get("places") or []
        places = []
        for p in raw_places:
            if isinstance(p, dict):
                places.append({
                    "name": str(p.get("name") or "").strip(),
                    "location": str(p.get("location") or "").strip(),
                    "note": str(p.get("note") or "").strip(),
                })
            elif isinstance(p, str) and p.strip():
                places.append({"name": p.strip(), "location": "", "note": ""})

        raw_tips = data.get("tips") or []
        tips = [str(t).strip() for t in raw_tips if str(t).strip()]

        block["places"] = places
        block["tips"] = tips

    elif block_type == "pros_and_cons":
        raw_pros = data.get("pros") or []
        pros = [str(p).strip() for p in raw_pros if str(p).strip()]

        raw_cons = data.get("cons") or []
        cons = [str(c).strip() for c in raw_cons if str(c).strip()]

        block["pros"] = pros
        block["cons"] = cons

    elif block_type == "steps":
        raw_steps = data.get("steps") or []
        steps = []
        for i, st in enumerate(raw_steps):
            if isinstance(st, dict):
                steps.append({
                    "step": st.get("step") or (i + 1),
                    "instruction": str(st.get("instruction") or "").strip(),
                })
            elif isinstance(st, str) and st.strip():
                steps.append({
                    "step": i + 1,
                    "instruction": st.strip(),
                })
        block["steps"] = steps

    else:  # "takeaways"
        raw_takeaways = data.get("takeaways") or []
        takeaways = [str(t).strip() for t in raw_takeaways if str(t).strip()]
        block["takeaways"] = takeaways

    return block


def render_overview_block_markdown(block: dict[str, Any]) -> str:
    """Format the overview block into human-readable markdown section."""
    b_type = block.get("type")
    lines = []

    if b_type == "ingredients_and_steps":
        lines.append("### Ingredients and Steps")
        lines.append("")
        lines.append("**Ingredients:**")
        for ing in block.get("ingredients") or []:
            amt = f" ({ing['amount']})" if ing.get("amount") else ""
            src = f" *[from {ing['source']}]*" if ing.get("source") else ""
            lines.append(f"- {ing['name']}{amt}{src}")
        lines.append("")
        lines.append("**Steps:**")
        for st in block.get("steps") or []:
            time_suffix = f" ({st['time']})" if st.get("time") else ""
            lines.append(f"{st['step']}. {st['instruction']}{time_suffix}")

    elif b_type == "places_and_tips":
        lines.append("### Places and Tips")
        lines.append("")
        lines.append("**Places:**")
        for p in block.get("places") or []:
            loc = f" · {p['location']}" if p.get("location") else ""
            note = f" -- {p['note']}" if p.get("note") else ""
            lines.append(f"- **{p['name']}**{loc}{note}")
        if block.get("tips"):
            lines.append("")
            lines.append("**Tips:**")
            for t in block["tips"]:
                lines.append(f"- {t}")

    elif b_type == "pros_and_cons":
        lines.append("### Pros and Cons")
        lines.append("")
        lines.append("**Pros:**")
        for p in block.get("pros") or []:
            lines.append(f"+ {p}")
        lines.append("")
        lines.append("**Cons:**")
        for c in block.get("cons") or []:
            lines.append(f"- {c}")

    elif b_type == "entity_checklist":
        heading = block.get("list_title") or "Featured List"
        lines.append(f"### {heading}")
        lines.append("")
        for i, it in enumerate(block.get("items") or [], start=1):
            mark = "x" if it.get("checked") else " "
            rank = it.get("rank") or i
            kind_lbl = it.get("kind") or "item"
            note_part = f" — {it['note']}" if it.get("note") else ""
            lines.append(f"{rank}. [{mark}] **{it.get('title', '')}** ({kind_lbl}){note_part}")

    elif b_type == "steps":
        lines.append("### Steps")
        lines.append("")
        for st in block.get("steps") or []:
            lines.append(f"{st['step']}. {st['instruction']}")

    else:
        lines.append("### Key Takeaways")
        lines.append("")
        for t in block.get("takeaways") or []:
            lines.append(f"- {t}")

    return "\n".join(lines)

