"""Recipe JSON-LD HTML Parser.

Extracts schema.org/Recipe structured metadata from web pages:
ingredients with quantities, instructions, prep and cook times, servings, and photos.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from backend.library.providers.http import http_client

log = logging.getLogger(__name__)


def parse_iso_duration_minutes(iso_str: str | None) -> int:
    """Parse ISO 8601 duration string (e.g. PT25M, PT1H30M) into minutes."""
    if not iso_str or not isinstance(iso_str, str):
        return 0
    clean = iso_str.strip().upper()
    h = 0
    m = 0
    h_match = re.search(r"(\d+)H", clean)
    if h_match:
        h = int(h_match.group(1))
    m_match = re.search(r"(\d+)M", clean)
    if m_match:
        m = int(m_match.group(1))
    return h * 60 + m


def extract_recipe_jsonld(html: str) -> dict[str, Any] | None:
    """Extract first schema.org/Recipe object from HTML string."""
    if not html:
        return None

    # Search for application/ld+json scripts
    matches = re.findall(
        r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        html,
        re.DOTALL | re.IGNORECASE,
    )

    for block in matches:
        try:
            data = json.loads(block.strip())
        except Exception:
            continue

        # Handle @graph wrapper or list
        if isinstance(data, list):
            items = data
        elif isinstance(data, dict):
            items = data.get("@graph") or [data]
        else:
            items = [data]

        for item in items:
            if not isinstance(item, dict):
                continue
            item_type = item.get("@type")
            is_recipe = False
            if isinstance(item_type, str) and item_type.lower() == "recipe":
                is_recipe = True
            elif isinstance(item_type, list) and any(str(t).lower() == "recipe" for t in item_type):
                is_recipe = True

            if is_recipe:
                return item

    return None


class RecipeJSONLDParser:
    """Parser for schema.org/Recipe data from recipe URLs."""

    async def fetch_recipe(self, url: str) -> dict[str, Any] | None:
        """Fetch recipe webpage and parse JSON-LD."""
        resp = await http_client.get(url, provider="recipe", rate_limit=3.0)
        if not resp or resp.status_code != 200:
            return None

        raw_recipe = extract_recipe_jsonld(resp.text)
        if not raw_recipe:
            return None

        title = raw_recipe.get("name") or ""
        description = raw_recipe.get("description") or ""

        # Image
        image_val = raw_recipe.get("image")
        image_url = None
        if isinstance(image_val, str):
            image_url = image_val
        elif isinstance(image_val, list) and image_val:
            image_url = image_val[0] if isinstance(image_val[0], str) else image_val[0].get("url")
        elif isinstance(image_val, dict):
            image_url = image_val.get("url")

        # Ingredients (list of strings with quantities)
        raw_ingredients = raw_recipe.get("recipeIngredient") or []
        ingredients = [str(i).strip() for i in raw_ingredients if str(i).strip()]

        # Instructions / Steps
        raw_instructions = raw_recipe.get("recipeInstructions") or []
        steps: list[str] = []
        for step in raw_instructions:
            if isinstance(step, str) and step.strip():
                steps.append(step.strip())
            elif isinstance(step, dict):
                text = step.get("text") or step.get("name") or ""
                if text.strip():
                    steps.append(text.strip())
            elif isinstance(step, list):
                for sub in step:
                    sub_text = sub.get("text") if isinstance(sub, dict) else str(sub)
                    if sub_text and sub_text.strip():
                        steps.append(sub_text.strip())

        # Times
        prep_min = parse_iso_duration_minutes(raw_recipe.get("prepTime"))
        cook_min = parse_iso_duration_minutes(raw_recipe.get("cookTime"))
        servings = raw_recipe.get("recipeYield")
        servings_str = str(servings[0] if isinstance(servings, list) and servings else servings or "")

        # Format markdown notes with # Ingredients and # Steps for parseRecipe
        markdown_sections = []
        if ingredients:
            markdown_sections.append("# Ingredients\n" + "\n".join(f"- {ing}" for ing in ingredients))
        if steps:
            markdown_sections.append("# Steps\n" + "\n".join(f"{idx}. {step}" for idx, step in enumerate(steps, 1)))

        recipe_markdown = "\n\n".join(markdown_sections)

        return {
            "title": title,
            "description": description,
            "cover": image_url,
            "ingredients": ingredients,
            "steps": steps,
            "prep_time": f"{prep_min} mins" if prep_min else None,
            "cook_time": f"{cook_min} mins" if cook_min else None,
            "servings": servings_str or None,
            "notes": recipe_markdown,
        }
