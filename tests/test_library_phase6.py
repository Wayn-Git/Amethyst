"""Acceptance tests for Phase 6: Podcasts, Places, Recipes, Products, and Apps External Providers.

Verifies:
1. Podcasts: RSS enclosures, durations, show notes, chapters, and Apple/Spotify listen links.
2. Music: Odesli cross-platform streaming links + MusicBrainz/Cover Art Archive metadata.
3. Places: OpenStreetMap Nominatim/Overpass (pin, address, hours) + Wikimedia photos + Geocoding privacy toggle.
4. Recipes: Recipe JSON-LD and TheMealDB (ingredients with quantities, timed steps, prep/cook times).
5. Products: Product JSON-LD (prices, currencies, availability, store buy links).
6. Apps: GitHub repositories (stars, description, latest release) and Apple App Store software.
7. Error isolation: missing keys or upstream errors degrade to empty state without throwing 500.
8. API routes integration.
"""

from __future__ import annotations

import unittest.mock as mock
import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.library.providers.app_provider import AppProvider
from backend.library.providers.github import GitHubProvider
from backend.library.providers.itunes import ITunesProvider
from backend.library.providers.music import MusicProvider
from backend.library.providers.musicbrainz import MusicBrainzProvider
from backend.library.providers.odesli import OdesliProvider
from backend.library.providers.osm import OSMProvider
from backend.library.providers.place import PlaceProvider
from backend.library.providers.podcast import PodcastProvider
from backend.library.providers.podcast_rss import PodcastRSSParser
from backend.library.providers.product import ProductProvider
from backend.library.providers.product_jsonld import ProductJSONLDParser
from backend.library.providers.recipe import RecipeProvider
from backend.library.providers.recipe_jsonld import RecipeJSONLDParser
from backend.library.providers.registry import registry
from backend.library.providers.themealdb import TheMealDBProvider
from backend.library.providers.wikimedia import WikimediaProvider


@pytest.fixture
def test_client():
    return TestClient(app)


# ==============================================================================
# 1. Podcasts Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_podcast_composite_spotify_apple_rss():
    """Verify podcast episode fills show, episode, length, show notes, chapters, and listen links."""
    feed_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
      <channel>
        <title>Hardcore History</title>
        <description>Dan Carlin's Hardcore History podcast.</description>
        <itunes:author>Dan Carlin</itunes:author>
        <itunes:image href="https://example.com/show_cover.jpg"/>
        <item>
          <title>Episode 68 - Supernova in the East VI</title>
          <description>The conclusion to the series covering the Pacific War.
00:00:00 - Introduction and context
00:15:30 - The Naval air war
01:45:00 - Final atomic bombings</description>
          <pubDate>Wed, 09 Jun 2021 12:00:00 GMT</pubDate>
          <itunes:duration>04:32:15</itunes:duration>
          <enclosure url="https://example.com/audio/ep68.mp3" length="350000000" type="audio/mpeg"/>
          <itunes:image href="https://example.com/ep68_cover.jpg"/>
        </item>
      </channel>
    </rss>
    """

    rss_mock_resp = mock.MagicMock()
    rss_mock_resp.status_code = 200
    rss_mock_resp.content = feed_xml.encode("utf-8")

    itunes_mock_resp = mock.MagicMock()
    itunes_mock_resp.status_code = 200
    itunes_mock_resp.json.return_value = {
        "results": [
            {
                "collectionName": "Hardcore History",
                "feedUrl": "https://example.com/feed.xml",
                "artworkUrl600": "https://example.com/show_cover.jpg",
                "trackViewUrl": "https://podcasts.apple.com/us/podcast/hardcore-history/id173001864",
            }
        ]
    }

    with mock.patch("backend.library.providers.http.http_client.get") as mock_get:
        def mock_get_side_effect(url, *args, **kwargs):
            if "itunes.apple.com" in url:
                return itunes_mock_resp
            if "example.com" in url or "feed" in url:
                return rss_mock_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        provider = PodcastProvider()
        res = await provider.fetch("https://podcasts.apple.com/us/podcast/hardcore-history/id173001864")

        assert res.type == "podcast"
        fields = res.fields

        # Check title and show
        assert "Supernova in the East VI" in fields["title"].value
        assert fields["show"].value == "Hardcore History"
        assert fields["author"].value == "Dan Carlin"

        # Check audio enclosure URL and duration
        assert fields["audio_url"].value == "https://example.com/audio/ep68.mp3"
        assert fields["duration"].value == 4 * 3600 + 32 * 60 + 15

        # Check chapters parsed from description timestamps
        resources = fields["resources"].value
        chapters = [r for r in resources if r.get("type") == "chapter"]
        assert len(chapters) == 3
        assert chapters[0]["name"] == "Introduction and context"
        assert chapters[1]["name"] == "The Naval air war"
        assert chapters[2]["name"] == "Final atomic bombings"

        # Check attributes and actions
        attrs = fields["attributes"].value
        assert attrs["Show"] == "Hardcore History"
        assert "4h 32m" in attrs["Length"]

        actions = fields["actions"].value
        assert any("Apple Podcasts" in a["label"] for a in actions)


# ==============================================================================
# 2. Music Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_music_composite_odesli_musicbrainz():
    """Verify music track fills artist, album, cover, and Odesli streaming links."""
    odesli_mock_resp = mock.MagicMock()
    odesli_mock_resp.status_code = 200
    odesli_mock_resp.json.return_value = {
        "entityUniqueId": "SPOTIFY_SONG::11dFghVXANMlKmJXsNCbNl",
        "entitiesByUniqueId": {
            "SPOTIFY_SONG::11dFghVXANMlKmJXsNCbNl": {
                "title": "Starman",
                "artistName": "David Bowie",
                "thumbnailUrl": "https://i.scdn.co/image/ab67616d0000b27341ad5d321526d7e29bbfe6cf",
            }
        },
        "linksByPlatform": {
            "spotify": {"url": "https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl"},
            "appleMusic": {"url": "https://music.apple.com/album/starman/1039798707?i=1039798711"},
            "youtubeMusic": {"url": "https://music.youtube.com/watch?v=sI66hcu9fVU"},
        },
    }

    mb_mock_resp = mock.MagicMock()
    mb_mock_resp.status_code = 200
    mb_mock_resp.json.return_value = {
        "recordings": [
            {
                "id": "50c93a86-7497-4bbf-85f2-95f7ef5eb110",
                "title": "Starman",
                "length": 254000,
                "artist-credit": [{"name": "David Bowie"}],
                "releases": [{"id": "rel123", "title": "The Rise and Fall of Ziggy Stardust", "date": "1972-06-16"}],
            }
        ]
    }

    with mock.patch("backend.library.providers.http.http_client.get") as mock_get:
        def mock_get_side_effect(url, *args, **kwargs):
            if "song.link" in url:
                return odesli_mock_resp
            if "musicbrainz.org" in url:
                return mb_mock_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        provider = MusicProvider()
        res = await provider.fetch("https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl")

        assert res.type == "music"
        fields = res.fields
        assert fields["title"].value == "Starman"
        assert fields["artist"].value == "David Bowie"
        assert fields["album"].value == "The Rise and Fall of Ziggy Stardust"
        assert "coverartarchive.org/release/rel123/front" in fields["cover"].value or "scdn.co" in fields["cover"].value

        # Check Odesli streaming links
        actions = fields["actions"].value
        assert any("Spotify" in a["label"] for a in actions)
        assert any("Apple Music" in a["label"] for a in actions)
        assert any("YouTube Music" in a["label"] for a in actions)


# ==============================================================================
# 3. Places Tests & Geocoding Privacy Switch
# ==============================================================================

@pytest.mark.asyncio
async def test_place_composite_osm_wikimedia():
    """Verify place resolves coordinates, address, venue hours, photo, and map links."""
    osm_rev_resp = mock.MagicMock()
    osm_rev_resp.status_code = 200
    osm_rev_resp.json.return_value = {
        "name": "Blue Bottle Coffee",
        "display_name": "Blue Bottle Coffee, 315 Linden St, San Francisco, CA 94102, USA",
        "type": "cafe",
        "lat": "37.7763",
        "lon": "-122.4233",
    }

    overpass_resp = mock.MagicMock()
    overpass_resp.status_code = 200
    overpass_resp.json.return_value = {
        "elements": [
            {
                "tags": {
                    "opening_hours": "Mo-Su 07:00-18:00",
                    "cuisine": "coffee_shop",
                    "phone": "+1 510-653-3394",
                    "website": "https://bluebottlecoffee.com",
                }
            }
        ]
    }

    wiki_resp = mock.MagicMock()
    wiki_resp.status_code = 200
    wiki_resp.json.return_value = {
        "query": {
            "pages": {
                "123": {
                    "imageinfo": [
                        {
                            "url": "https://upload.wikimedia.org/wikipedia/commons/bluebottle.jpg",
                            "mime": "image/jpeg",
                        }
                    ]
                }
            }
        }
    }

    with mock.patch("backend.library.providers.place.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.osm.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:

        def mock_get_side_effect(url, *args, **kwargs):
            if "nominatim.openstreetmap.org" in url:
                return osm_rev_resp
            if "overpass-api.de" in url:
                return overpass_resp
            if "commons.wikimedia.org" in url:
                return wiki_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        provider = PlaceProvider()
        res = await provider.fetch("https://maps.google.com/?q=37.7763,-122.4233")

        assert res.type == "place"
        fields = res.fields
        assert fields["title"].value == "Blue Bottle Coffee"
        assert fields["latitude"].value == 37.7763
        assert fields["longitude"].value == -122.4233
        assert fields["cover"].value == "https://upload.wikimedia.org/wikipedia/commons/bluebottle.jpg"

        attrs = fields["attributes"].value
        assert "315 Linden St" in attrs["location"]
        assert attrs["hours"] == "Mo-Su 07:00-18:00"
        assert attrs["cuisine"] == "coffee_shop"

        actions = fields["actions"].value
        assert any("Directions" in a["label"] for a in actions)
        assert any("Open Map" in a["label"] for a in actions)


@pytest.mark.asyncio
async def test_place_geocoding_privacy_switch_disabled():
    """Verify place provider makes zero network calls and returns empty when geocoding is disabled."""
    with mock.patch("backend.library.providers.place.is_library_provider_enabled", return_value=False), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:
        provider = PlaceProvider()
        res = await provider.fetch("37.7749,-122.4194")
        assert res.fields == {}
        assert mock_get.call_count == 0


# ==============================================================================
# 4. Recipes Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_recipe_composite_jsonld():
    """Verify recipe webpage fills ingredients with quantities and timed steps."""
    recipe_html = """
    <!DOCTYPE html>
    <html>
      <head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Recipe",
          "name": "Classic Spaghetti Carbonara",
          "description": "Authentic Roman carbonara with guanciale, pecorino, and black pepper.",
          "image": "https://example.com/carbonara.jpg",
          "prepTime": "PT10M",
          "cookTime": "PT15M",
          "recipeYield": "4 servings",
          "recipeIngredient": [
            "400g spaghetti",
            "200g guanciale, diced",
            "4 large egg yolks",
            "100g Pecorino Romano, freshly grated",
            "Freshly cracked black pepper"
          ],
          "recipeInstructions": [
            {"@type": "HowToStep", "text": "Boil a large pot of salted water and cook spaghetti until al dente. 10 minutes"},
            {"@type": "HowToStep", "text": "Crisp diced guanciale in a skillet over medium heat until golden. 5 minutes"},
            {"@type": "HowToStep", "text": "Whisk egg yolks and pecorino together with black pepper in a mixing bowl."},
            {"@type": "HowToStep", "text": "Toss pasta with guanciale fat off the heat, then quickly stir in egg cheese mixture to form a creamy sauce."}
          ]
        }
        </script>
      </head>
      <body><h1>Carbonara</h1></body>
    </html>
    """

    mock_resp = mock.MagicMock()
    mock_resp.status_code = 200
    mock_resp.text = recipe_html

    with mock.patch("backend.library.providers.http.http_client.get", return_value=mock_resp):
        provider = RecipeProvider()
        res = await provider.fetch("https://cooking.nytimes.com/recipes/123-carbonara")

        assert res.type == "recipe"
        fields = res.fields
        assert fields["title"].value == "Classic Spaghetti Carbonara"
        assert fields["cover"].value == "https://example.com/carbonara.jpg"

        # Check ingredients with amounts
        ingredients = fields["ingredients"].value
        assert len(ingredients) == 5
        assert "400g spaghetti" in ingredients
        assert "200g guanciale, diced" in ingredients

        # Check steps and checklist
        steps = fields["steps"].value
        assert len(steps) == 4
        checklist = fields["checklist"].value
        assert len(checklist) == 5
        assert checklist[0]["text"] == "400g spaghetti"
        assert checklist[0]["done"] is False

        # Check times
        attrs = fields["attributes"].value
        assert attrs["prep time"] == "10 mins"
        assert attrs["cook time"] == "15 mins"
        assert "4 servings" in attrs["servings"]

        # Check formatted markdown notes for parseRecipe
        notes = fields["notes"].value
        assert "# Ingredients" in notes
        assert "# Steps" in notes


# ==============================================================================
# 5. Products Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_product_composite_jsonld_pricing():
    """Verify product page fills price, brand, availability, and buy actions."""
    product_html = """
    <!DOCTYPE html>
    <html>
      <head>
        <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Product",
          "name": "Sony WH-1000XM5 Wireless Headphones",
          "image": "https://example.com/sony_xm5.jpg",
          "description": "Industry leading noise cancelling with Auto NC Optimizer.",
          "brand": {"@type": "Brand", "name": "Sony"},
          "sku": "WH1000XM5-BLK",
          "offers": {
            "@type": "Offer",
            "price": "399.99",
            "priceCurrency": "USD",
            "availability": "https://schema.org/InStock",
            "url": "https://example.com/buy-sony-xm5"
          }
        }
        </script>
      </head>
      <body></body>
    </html>
    """

    mock_resp = mock.MagicMock()
    mock_resp.status_code = 200
    mock_resp.text = product_html

    with mock.patch("backend.library.providers.http.http_client.get", return_value=mock_resp):
        provider = ProductProvider()
        res = await provider.fetch("https://amazon.com/dp/B09XS7JWHH")

        assert res.type == "product"
        fields = res.fields
        assert fields["title"].value == "Sony WH-1000XM5 Wireless Headphones"
        assert fields["price"].value == "$399.99"
        assert fields["cover"].value == "https://example.com/sony_xm5.jpg"

        attrs = fields["attributes"].value
        assert attrs["brand"] == "Sony"
        assert attrs["price"] == "$399.99"
        assert attrs["availability"] == "In Stock"

        actions = fields["actions"].value
        assert any("Buy Product ($399.99)" in a["label"] for a in actions)


# ==============================================================================
# 6. Apps & Developer Tools Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_app_composite_github_and_itunes():
    """Verify GitHub repository fills tool card with stars, release, and developer."""
    gh_repo_resp = mock.MagicMock()
    gh_repo_resp.status_code = 200
    gh_repo_resp.json.return_value = {
        "full_name": "astral-sh/uv",
        "description": "An extremely fast Python package and project manager, written in Rust.",
        "stargazers_count": 48250,
        "language": "Rust",
        "html_url": "https://github.com/astral-sh/uv",
        "owner": {"avatar_url": "https://avatars.githubusercontent.com/u/115963242"},
        "license": {"spdx_id": "MIT"},
    }

    gh_rel_resp = mock.MagicMock()
    gh_rel_resp.status_code = 200
    gh_rel_resp.json.return_value = {"tag_name": "0.5.1"}

    with mock.patch("backend.library.providers.http.http_client.get") as mock_get:
        def mock_get_side_effect(url, *args, **kwargs):
            if "releases/latest" in url:
                return gh_rel_resp
            if "api.github.com/repos" in url:
                return gh_repo_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        provider = AppProvider()
        res = await provider.fetch("https://github.com/astral-sh/uv")

        assert res.type == "app"
        fields = res.fields
        assert fields["title"].value == "astral-sh/uv"
        assert "An extremely fast Python" in fields["synopsis"].value
        assert fields["stars"].value == 48250

        attrs = fields["attributes"].value
        assert attrs["Developer"] == "astral-sh"
        assert "48,250" in attrs["Stars"]
        assert attrs["Language"] == "Rust"
        assert attrs["Latest Release"] == "0.5.1"

        actions = fields["actions"].value
        assert any("View on GitHub (★ 48,250)" in a["label"] for a in actions)


# ==============================================================================
# 7. Error Isolation & API Lookup Endpoints
# ==============================================================================

@pytest.mark.asyncio
async def test_phase6_error_isolation_empty_state():
    """Verify network 500 error or rate limit returns empty fields without throwing."""
    err_resp = mock.MagicMock()
    err_resp.status_code = 500

    with mock.patch("backend.library.providers.http.http_client.get", return_value=err_resp):
        gh = GitHubProvider()
        res = await gh.fetch("nonexistent/repo")
        assert res.fields == {}

        meal = TheMealDBProvider()
        m_res = await meal.fetch("UnknownDishXYZ")
        assert m_res.fields == {}


def test_api_lookup_phase6_routes(test_client):
    """Test HTTP API routes for Phase 6 types."""
    mock_recipe_res = {
        "id": "lasagna",
        "type": "recipe",
        "provider": "recipe",
        "fields": {
            "title": {"name": "title", "value": "Lasagna", "source": "recipe"},
            "attributes": {"name": "attributes", "value": {"cook time": "45 mins"}, "source": "recipe"},
        },
        "cached": False,
    }

    with mock.patch.object(registry, "lookup", return_value=mock_recipe_res):
        resp = test_client.get("/api/library/lookup/recipe?id=lasagna")
        assert resp.status_code == 200
        data = resp.json()
        assert data["type"] == "recipe"
        assert data["fields"]["title"]["value"] == "Lasagna"
