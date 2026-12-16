"""Composite Recipe Metadata Provider.

Unifies HTML Recipe JSON-LD schema parsing and TheMealDB open recipe directory
into the checklist, step timing, and notes structure expected by Mobile RecipeScreen.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.recipe_jsonld import RecipeJSONLDParser
from backend.library.providers.themealdb import TheMealDBProvider

log = logging.getLogger(__name__)


class RecipeProvider(BaseProvider):
    """Composite Recipe Provider coordinating Recipe JSON-LD and TheMealDB."""

    name = "recipe"
    type = "recipe"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400 * 14  # 14 days

    def __init__(
        self,
        jsonld_parser: RecipeJSONLDParser | None = None,
        themealdb: TheMealDBProvider | None = None,
    ):
        self.jsonld = jsonld_parser or RecipeJSONLDParser()
        self.themealdb = mealdb or TheMealDBProvider() if (mealdb := themealdb) else TheMealDBProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch recipe metadata from webpage URL or dish name."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="recipe", provider=self.name)

        is_url = clean_id.startswith("http://") or clean_id.startswith("https://")
        data: dict[str, Any] = {}

        if is_url:
            parsed = await self.jsonld.fetch_recipe(clean_id)
            if parsed:
                data = parsed

        if not data:
            # Fallback to TheMealDB
            meal_res = await self.themealdb.fetch(clean_id)
            if meal_res.fields:
                mf = meal_res.fields
                data = {
                    "title": mf.get("title") and mf["title"].value,
                    "cover": mf.get("cover") and mf["cover"].value,
                    "ingredients": mf.get("ingredients") and mf["ingredients"].value,
                    "steps": mf.get("steps") and mf["steps"].value,
                    "notes": mf.get("notes") and mf["notes"].value,
                    "actions": mf.get("actions") and mf["actions"].value,
                }

        if not data:
            return result

        title = data.get("title") or clean_id
        cover = data.get("cover")
        ingredients = data.get("ingredients") or []
        steps = data.get("steps") or []
        notes = data.get("notes") or ""
        prep_time = data.get("prep_time")
        cook_time = data.get("cook_time")
        servings = data.get("servings")

        # Initial checklist structure
        checklist = [{"text": ing, "done": False} for ing in ingredients]

        attributes: dict[str, Any] = {}
        if prep_time:
            attributes["prep time"] = prep_time
        if cook_time:
            attributes["cook time"] = cook_time
        if servings:
            attributes["servings"] = servings

        actions = data.get("actions") or []

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["notes"] = FieldResult(name="notes", value=notes, source=self.name)
        f["ingredients"] = FieldResult(name="ingredients", value=ingredients, source=self.name)
        f["steps"] = FieldResult(name="steps", value=steps, source=self.name)
        f["checklist"] = FieldResult(name="checklist", value=checklist, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search recipes via TheMealDB."""
        return await self.themealdb.search(query, limit=limit)
