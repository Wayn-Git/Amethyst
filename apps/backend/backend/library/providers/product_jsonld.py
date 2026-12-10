"""Product JSON-LD HTML Parser.

Extracts schema.org/Product and Offer structured metadata from e-commerce product pages:
prices, currencies, availability, brand, specs, and images.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from backend.library.providers.http import http_client

log = logging.getLogger(__name__)


def extract_product_jsonld(html: str) -> dict[str, Any] | None:
    """Extract schema.org/Product object from webpage HTML."""
    if not html:
        return None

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
            is_product = False
            if isinstance(item_type, str) and item_type.lower() == "product":
                is_product = True
            elif isinstance(item_type, list) and any(str(t).lower() == "product" for t in item_type):
                is_product = True

            if is_product:
                return item

    return None


class ProductJSONLDParser:
    """Parser for schema.org/Product from product pages."""

    async def fetch_product(self, url: str) -> dict[str, Any] | None:
        """Fetch product page and parse JSON-LD."""
        resp = await http_client.get(url, provider="product", rate_limit=3.0)
        if not resp or resp.status_code != 200:
            return None

        raw = extract_product_jsonld(resp.text)
        if not raw:
            return None

        name = raw.get("name") or ""
        desc = raw.get("description") or ""

        # Image
        img_val = raw.get("image")
        image_url = None
        if isinstance(img_val, str):
            image_url = img_val
        elif isinstance(img_val, list) and img_val:
            image_url = img_val[0] if isinstance(img_val[0], str) else img_val[0].get("url")
        elif isinstance(img_val, dict):
            image_url = img_val.get("url")

        # Brand
        brand_val = raw.get("brand")
        brand_name = brand_val.get("name") if isinstance(brand_val, dict) else (brand_val if isinstance(brand_val, str) else "")

        # Offers / Price
        offers = raw.get("offers") or {}
        if isinstance(offers, list) and offers:
            offers = offers[0]

        price = offers.get("price")
        currency = offers.get("priceCurrency") or "USD"
        availability = offers.get("availability") or ""
        in_stock = "instock" in str(availability).lower()

        # Format display price
        price_str = None
        if price is not None:
            curr_sym = "₹" if currency == "INR" else ("$" if currency == "USD" else ("€" if currency == "EUR" else f"{currency} "))
            try:
                price_float = float(price)
                price_str = f"{curr_sym}{price_float:,.2f}"
            except Exception:
                price_str = f"{curr_sym}{price}"

        offer_url = offers.get("url") or url

        return {
            "name": name,
            "description": desc,
            "cover": image_url,
            "brand": brand_name,
            "price": price_str,
            "raw_price": price,
            "currency": currency,
            "in_stock": in_stock,
            "url": offer_url,
            "sku": raw.get("sku"),
        }
