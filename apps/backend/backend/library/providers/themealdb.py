"""TheMealDB Open Recipe Metadata Provider.

Fetches open recipe ingredients, measures, instructions, and meal photography.
Free public API, requires no API key.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

THEMEALDB_SEARCH_URL = "https://www.themealdb.com/api/json/v1/1/search.php"
THEMEALDB_LOOKUP_URL = "https://www.themealdb.com/api/json/v1/1/lookup.php"


class TheMealDBProvider(BaseProvider):
    """TheMealDB Provider for Open Recipes, Ingredients, and Measures."""

    name = "themealdb"
    type = "recipe"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 30  # 30 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch recipe by dish name or ID."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="recipe", provider=self.name)

        if clean_id.isdigit():
            target_url = THEMEALDB_LOOKUP_URL
            target_params = {"i": clean_id}
        else:
            target_url = THEMEALDB_SEARCH_URL
            target_params = {"s": clean_id}

        resp = await http_client.get(
            target_url,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params=target_params,
        )

        if not resp or resp.status_code != 200:
            return result

        meals = resp.json().get("meals") or []
        if not meals and not clean_id.isdigit():
            # If multi-word search failed, try searching with last word or main keyword
            words = clean_id.split()
            if len(words) > 1:
                resp2 = await http_client.get(
                    THEMEALDB_SEARCH_URL,
                    provider=self.name,
                    rate_limit=self.rate_limit_per_second,
                    params={"s": words[-1]},
                )
                if resp2 and resp2.status_code == 200:
                    meals = resp2.json().get("meals") or []

        if not meals:
            return result

        meal = meals[0]
        title = meal.get("strMeal") or clean_id
        instructions_raw = meal.get("strInstructions") or ""
        cover = meal.get("strMealThumb")
        category = meal.get("strCategory") or "Recipe"
        youtube_url = meal.get("strYoutube")

        # Extract up to 20 ingredient + measure pairs
        ingredients: list[str] = []
        for i in range(1, 21):
            ing = (meal.get(f"strIngredient{i}") or "").strip()
            measure = (meal.get(f"strMeasure{i}") or "").strip()
            if ing:
                text = f"{measure} {ing}".strip() if measure else ing
                ingredients.append(text)

        # Break instructions into numbered steps
        raw_steps = [s.strip() for s in instructions_raw.split("\r\n") if s.strip()]
        if len(raw_steps) <= 1:
            raw_steps = [s.strip() for s in instructions_raw.split("\n") if s.strip()]
        steps = raw_steps if raw_steps else [instructions_raw]

        # Format markdown notes
        notes_lines = ["# Ingredients"]
        for ing in ingredients:
            notes_lines.append(f"- {ing}")
        notes_lines.append("\n# Steps")
        for idx, step in enumerate(steps, 1):
            notes_lines.append(f"{idx}. {step}")
        notes_markdown = "\n".join(notes_lines)

        actions = []
        if youtube_url:
            actions.append({"label": "Watch Recipe Video", "url": youtube_url, "kind": "video"})

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["category"] = FieldResult(name="category", value=category, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["ingredients"] = FieldResult(name="ingredients", value=ingredients, source=self.name)
        f["steps"] = FieldResult(name="steps", value=steps, source=self.name)
        f["notes"] = FieldResult(name="notes", value=notes_markdown, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search recipes on TheMealDB."""
        clean_q = (query or "").strip()
        if not clean_q:
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            THEMEALDB_SEARCH_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"s": clean_q},
        )

        if not resp or resp.status_code != 200:
            return []

        meals = resp.json().get("meals") or []
        results: list[SearchResult] = []
        for meal in meals[:limit]:
            results.append(
                SearchResult(
                    id=str(meal.get("idMeal") or meal.get("strMeal")),
                    title=meal.get("strMeal") or "",
                    image=meal.get("strMealThumb"),
                    provider=self.name,
                    type="recipe",
                    extra={"category": meal.get("strCategory")},
                )
            )

        return results
