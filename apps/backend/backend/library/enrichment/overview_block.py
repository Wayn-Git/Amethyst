"""Dynamic Overview content blocks based on content subject.

Determines and formats the appropriate overview block:
- Recipe: Ingredients and Steps (with source attribution, e.g. [from video])
- Travel / Place: Places and tips
- Product / Review / Film / Game: Pros and cons
- Tutorial / How-to: Sequential steps
- General: Key takeaways
"""

from __future__ import annotations

import re
from typing import Any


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
) -> dict[str, Any]:
    """Construct a normalized overview block dictionary."""
    data = raw_data or {}
    block: dict[str, Any] = {"type": block_type, "attribution": source_attribution}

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

