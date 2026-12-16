"""OpenStreetMap Nominatim and Overpass Geocoding Provider.

Fetches coordinates, addresses, opening hours, and venue details.
Strictly respects the 'geocoding' privacy setting in app_settings.
"""

from __future__ import annotations

import logging
import re
from typing import Any

from backend.config import is_library_provider_enabled
from backend.library.providers.base import BaseProvider, FieldResult, ProviderResult, SearchResult
from backend.library.providers.http import http_client

log = logging.getLogger(__name__)

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
OVERPASS_API_URL = "https://overpass-api.de/api/interpreter"


def parse_coords_from_url(url: str) -> tuple[float, float] | None:
    """Extract (latitude, longitude) from Google Maps, Apple Maps, or OSM URLs."""
    if not url:
        return None

    # @lat,lng
    m = re.search(r"@(-?\d+\.\d+),(-?\d+\.\d+)", url)
    if m:
        return float(m.group(1)), float(m.group(2))

    # !3dlat!4dlng (Google Maps embed / share)
    m = re.search(r"!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)", url)
    if m:
        return float(m.group(1)), float(m.group(2))

    # ?q=lat,lng or ?ll=lat,lng
    m = re.search(r"[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)", url)
    if m:
        return float(m.group(1)), float(m.group(2))

    return None


class OSMProvider(BaseProvider):
    """OpenStreetMap Provider for Geocoding, Reverse Geocoding, and Hours."""

    name = "osm"
    type = "place"
    rate_limit_per_second = 1.0  # Respect Nominatim 1 req/sec policy
    cache_ttl_seconds = 86400 * 14  # 14 days

    async def fetch(self, identifier: str) -> ProviderResult:
        """Fetch place details by coordinates, Maps URL, or typed place name."""
        clean_id = (identifier or "").strip()
        result = ProviderResult(id=clean_id, type="place", provider=self.name)

        # Check geocoding privacy setting
        if not is_library_provider_enabled("geocoding"):
            log.info("Geocoding provider is disabled by user settings; skipping OSM fetch")
            return result

        coords: tuple[float, float] | None = None

        # Check if identifier has coordinates
        url_coords = parse_coords_from_url(clean_id)
        if url_coords:
            coords = url_coords
        else:
            coord_match = re.match(r"^(-?\d+\.\d+)\s*[,/ ]\s*(-?\d+\.\d+)$", clean_id)
            if coord_match:
                coords = (float(coord_match.group(1)), float(coord_match.group(2)))

        data: dict[str, Any] = {}
        if coords:
            lat, lon = coords
            resp = await http_client.get(
                NOMINATIM_REVERSE_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"lat": lat, "lon": lon, "format": "jsonv2", "addressdetails": 1},
            )
            if resp and resp.status_code == 200:
                data = resp.json() or {}
        else:
            # Query by place name
            resp = await http_client.get(
                NOMINATIM_SEARCH_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"q": clean_id, "format": "jsonv2", "addressdetails": 1, "limit": 1},
            )
            if resp and resp.status_code == 200:
                items = resp.json() or []
                if items:
                    data = items[0]
                    coords = (float(data["lat"]), float(data["lon"]))

        if not data:
            return result

        name = data.get("name") or data.get("display_name", "").split(",")[0] or clean_id
        display_address = data.get("display_name") or ""
        category = data.get("type") or data.get("category") or "place"

        # Query Overpass for venue details (hours, website, cuisine) if coordinates available
        hours = None
        cuisine = None
        phone = None
        website = None

        if coords:
            lat, lon = coords
            overpass_query = f"""
            [out:json][timeout:5];
            (
              node(around:50,{lat},{lon})[amenity];
              way(around:50,{lat},{lon})[amenity];
            );
            out tags 1;
            """
            op_resp = await http_client.get(
                OVERPASS_API_URL,
                provider=self.name,
                rate_limit=self.rate_limit_per_second,
                params={"data": overpass_query},
            )
            if op_resp and op_resp.status_code == 200:
                elements = op_resp.json().get("elements") or []
                if elements:
                    tags = elements[0].get("tags") or {}
                    hours = tags.get("opening_hours")
                    cuisine = tags.get("cuisine")
                    phone = tags.get("phone") or tags.get("contact:phone")
                    website = tags.get("website") or tags.get("contact:website")

        f = result.fields
        f["title"] = FieldResult(name="title", value=name, source=self.name)
        f["address"] = FieldResult(name="address", value=display_address, source=self.name)
        f["category"] = FieldResult(name="category", value=category, source=self.name)
        f["latitude"] = FieldResult(name="latitude", value=coords[0] if coords else None, source=self.name)
        f["longitude"] = FieldResult(name="longitude", value=coords[1] if coords else None, source=self.name)
        f["hours"] = FieldResult(name="hours", value=hours, source=self.name)
        f["cuisine"] = FieldResult(name="cuisine", value=cuisine, source=self.name)
        f["phone"] = FieldResult(name="phone", value=phone, source=self.name)
        f["website"] = FieldResult(name="website", value=website, source=self.name)

        return result

    async def search(self, query: str, limit: int = 5) -> list[SearchResult]:
        """Search places on Nominatim."""
        clean_q = (query or "").strip()
        if not clean_q or not is_library_provider_enabled("geocoding"):
            return []

        limit = max(1, min(limit, 5))
        resp = await http_client.get(
            NOMINATIM_SEARCH_URL,
            provider=self.name,
            rate_limit=self.rate_limit_per_second,
            params={"q": clean_q, "format": "jsonv2", "limit": limit},
        )

        if not resp or resp.status_code != 200:
            return []

        results: list[SearchResult] = []
        for item in resp.json() or []:
            name = item.get("name") or item.get("display_name", "").split(",")[0]
            lat = item.get("lat")
            lon = item.get("lon")
            results.append(
                SearchResult(
                    id=f"{lat},{lon}",
                    title=name,
                    provider=self.name,
                    type="place",
                    extra={"address": item.get("display_name"), "lat": lat, "lon": lon},
                )
            )
            if len(results) >= limit:
                break

        return results
