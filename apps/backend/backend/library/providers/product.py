"""Composite Product Metadata Provider.

Extracts e-commerce product specifications, prices, currencies, and buy actions
for Mobile ProductScreen.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.product_jsonld import ProductJSONLDParser

log = logging.getLogger(__name__)


class ProductProvider(BaseProvider):
    """Composite Product Provider for Price Tracking, Stores, and Specs."""

    name = "product"
    type = "product"
    rate_limit_per_second = 3.0
    cache_ttl_seconds = 86400  # 24 hours (prices change frequently)

    def __init__(self, parser: ProductJSONLDParser | None = None):
        self.parser = parser or ProductJSONLDParser()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch product details from URL, mapping to ProductScreen."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="product", provider=self.name)

        if not clean_id.startswith("http://") and not clean_id.startswith("https://"):
            return result

        data = await self.parser.fetch_product(clean_id)
        if not data:
            return result

        name = data.get("name") or clean_id
        price = data.get("price")
        brand = data.get("brand")
        cover = data.get("cover")
        desc = data.get("description") or ""
        in_stock = data.get("in_stock", True)
        sku = data.get("sku")

        actions = [{
            "label": f"Buy Product ({price})" if price else "View in Store",
            "url": data.get("url") or clean_id,
            "kind": "store",
        }]

        attributes: dict[str, Any] = {}
        if price:
            attributes["price"] = str(price)
        if brand:
            attributes["brand"] = str(brand)
        if sku:
            attributes["sku"] = str(sku)
        attributes["availability"] = "In Stock" if in_stock else "Out of Stock"

        f = result.fields
        f["title"] = FieldResult(name="title", value=name, source=self.name)
        f["price"] = FieldResult(name="price", value=price, source=self.name)
        f["cover"] = FieldResult(name="cover", value=cover, source=self.name)
        f["synopsis"] = FieldResult(name="synopsis", value=desc, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        return []
