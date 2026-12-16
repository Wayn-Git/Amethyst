"""Composite Place Metadata Provider.

Unifies OpenStreetMap (Nominatim geocoding & Overpass venue hours) and Wikimedia Commons
(photos) into the exact entity structure expected by Mobile PlaceScreen.
Strictly respects the 'geocoding' privacy setting in app_settings.
"""

from __future__ import annotations

import logging
from typing import Any

from backend.config import is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.osm import OSMProvider, parse_coords_from_url
from backend.library.providers.wikimedia import WikimediaProvider

log = logging.getLogger(__name__)


class PlaceProvider(BaseProvider):
    """Composite Place Provider coordinating Nominatim, Overpass, and Wikimedia."""

    name = "place"
    type = "place"
    rate_limit_per_second = 2.0
    cache_ttl_seconds = 86400 * 14  # 14 days

    def __init__(
        self,
        osm: OSMProvider | None = None,
        wikimedia: WikimediaProvider | None = None,
    ):
        self.osm = osm or OSMProvider()
        self.wikimedia = wikimedia or WikimediaProvider()

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch place metadata from Maps URL or typed name, mapping to PlaceScreen."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="place", provider=self.name)

        if not is_library_provider_enabled("geocoding"):
            log.info("Geocoding switch is disabled in settings; returning empty place result")
            return result

        # 1. Fetch OSM data (coordinates, address, hours, cuisine)
        osm_res = await self.osm.fetch(clean_id)
        osm_fields = osm_res.fields

        lat = osm_fields.get("latitude") and osm_fields["latitude"].value
        lon = osm_fields.get("longitude") and osm_fields["longitude"].value
        title = (osm_fields.get("title") and osm_fields["title"].value) or clean_id
        address = osm_fields.get("address") and osm_fields["address"].value
        hours = osm_fields.get("hours") and osm_fields["hours"].value
        cuisine = osm_fields.get("cuisine") and osm_fields["cuisine"].value
        phone = osm_fields.get("phone") and osm_fields["phone"].value
        website = osm_fields.get("website") and osm_fields["website"].value
        category = (osm_fields.get("category") and osm_fields["category"].value) or "place"

        # 2. Fetch photos from Wikimedia if coords available
        photo = None
        if lat and lon:
            wm_res = await self.wikimedia.fetch(f"{lat},{lon}")
            photo = wm_res.fields.get("photo") and wm_res.fields["photo"].value

        # 3. Actions: map and directions links
        actions: list[dict[str, Any]] = []
        if lat and lon:
            actions.append({
                "label": "Directions",
                "url": f"https://www.google.com/maps/dir/?api=1&destination={lat},{lon}",
                "kind": "directions",
            })
            actions.append({
                "label": "Open Map",
                "url": f"https://www.google.com/maps/search/?api=1&query={lat},{lon}",
                "kind": "map",
            })
        elif clean_id.startswith("http://") or clean_id.startswith("https://"):
            actions.append({
                "label": "Open Map",
                "url": clean_id,
                "kind": "map",
            })

        # 4. Attributes mapping for PlaceScreen INFO_ROWS
        attributes: dict[str, Any] = {}
        if address:
            attributes["location"] = str(address)
        if hours:
            attributes["hours"] = str(hours)
        if cuisine:
            attributes["cuisine"] = str(cuisine)
        if phone:
            attributes["phone"] = str(phone)
        if website:
            attributes["website"] = str(website)
        if lat and lon:
            attributes["coordinates"] = f"{lat}, {lon}"

        f = result.fields
        f["title"] = FieldResult(name="title", value=title, source=self.name)
        f["latitude"] = FieldResult(name="latitude", value=lat, source=self.name)
        f["longitude"] = FieldResult(name="longitude", value=lon, source=self.name)
        f["address"] = FieldResult(name="address", value=address, source=self.name)
        f["category"] = FieldResult(name="category", value=category, source=self.name)
        f["cover"] = FieldResult(name="cover", value=photo, source=self.name)
        f["attributes"] = FieldResult(name="attributes", value=attributes, source=self.name)
        f["actions"] = FieldResult(name="actions", value=actions, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search places via OSM Nominatim."""
        return await self.osm.search(query, limit=limit)
