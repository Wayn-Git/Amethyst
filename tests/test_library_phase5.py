"""Acceptance tests for Phase 5: Movies, Games, and Books External Metadata Providers.

Verifies:
1. Movies & TV: TMDB details, credits, trailer, watch providers for India, recommendations + OMDb critical scores.
2. Games: Steam appdetails (INR pricing), RAWG platforms/series, CheapShark deals.
3. Books: Open Library covers/pages/borrow links + Google Books description/preview/buy links.
4. Composite providers mapping to MovieScreen, GameScreen, BookScreen entity schemas.
5. Error isolation: missing keys or upstream failures degrade to empty state, never 500.
6. Privacy settings disable providers cleanly.
7. Lookup and search API routes.
"""

from __future__ import annotations

import os
import unittest.mock as mock
import pytest
from starlette.testclient import TestClient

from backend.api.main import app
from backend.config import KNOWN_LIBRARY_PROVIDERS, save_library_provider_settings
from backend.library.providers.base import ProviderResult, SearchResult
from backend.library.providers.book import BookProvider
from backend.library.providers.cheapshark import CheapSharkProvider
from backend.library.providers.game import GameProvider
from backend.library.providers.googlebooks import GoogleBooksProvider
from backend.library.providers.movie import MovieProvider
from backend.library.providers.omdb import OMDbProvider
from backend.library.providers.openlibrary import OpenLibraryProvider
from backend.library.providers.rawg import RAWGProvider
from backend.library.providers.registry import ProviderRegistry, registry
from backend.library.providers.steam import SteamProvider
from backend.library.providers.tmdb import TMDBProvider


@pytest.fixture
def test_client():
    return TestClient(app)


# ==============================================================================
# 1. Movies & TV Tests (TMDB + OMDb + MovieProvider)
# ==============================================================================

@pytest.mark.asyncio
async def test_tmdb_and_omdb_movie_composite():
    """Verify TMDB + OMDb integration fills trailer, ratings, India watch providers, cast, and similar titles."""
    tmdb_mock_resp = mock.MagicMock()
    tmdb_mock_resp.status_code = 200
    tmdb_mock_resp.json.return_value = {
        "id": 693134,
        "title": "Dune: Part Two",
        "overview": "Paul Atreides unites with Chani and the Fremen while seeking revenge.",
        "release_date": "2024-03-01",
        "runtime": 166,
        "genres": [{"name": "Science Fiction"}, {"name": "Adventure"}],
        "poster_path": "/8b8R8l88Qje9dn9OE8PY05Nxl1X.jpg",
        "backdrop_path": "/xOMo8BRK7PfcJv9JCnx7s520b22.jpg",
        "vote_average": 8.2,
        "imdb_id": "tt15239678",
        "credits": {
            "crew": [{"job": "Director", "name": "Denis Villeneuve"}],
            "cast": [
                {"name": "Timothée Chalamet"},
                {"name": "Zendaya"},
                {"name": "Rebecca Ferguson"},
                {"name": "Javier Bardem"},
                {"name": "Austin Butler"},
            ],
        },
        "videos": {
            "results": [
                {
                    "site": "YouTube",
                    "type": "Trailer",
                    "key": "Way9Dexny3w",
                    "name": "Official Trailer 3",
                }
            ]
        },
        "watch/providers": {
            "results": {
                "IN": {
                    "link": "https://www.themoviedb.org/movie/693134/watch?locale=IN",
                    "flatrate": [{"provider_name": "JioCinema", "logo_path": "/jio.jpg"}],
                    "rent": [{"provider_name": "Apple TV", "logo_path": "/apple.jpg"}, {"provider_name": "Amazon Video", "logo_path": "/prime.jpg"}],
                    "buy": [{"provider_name": "Apple TV", "logo_path": "/apple.jpg"}],
                }
            }
        },
        "recommendations": {
            "results": [
                {"title": "Dune", "release_date": "2021-10-22", "poster_path": "/dune1.jpg", "id": 438631},
                {"title": "Blade Runner 2049", "release_date": "2017-10-06", "poster_path": "/br.jpg", "id": 335984},
                {"title": "Interstellar", "release_date": "2014-11-07", "poster_path": "/is.jpg", "id": 157336},
                {"title": "Arrival", "release_date": "2016-11-11", "poster_path": "/ar.jpg", "id": 329865},
            ]
        },
    }

    omdb_mock_resp = mock.MagicMock()
    omdb_mock_resp.status_code = 200
    omdb_mock_resp.json.return_value = {
        "Response": "True",
        "Title": "Dune: Part Two",
        "Year": "2024",
        "Rated": "PG-13",
        "Released": "01 Mar 2024",
        "Runtime": "166 min",
        "Genre": "Action, Adventure, Drama",
        "Director": "Denis Villeneuve",
        "Actors": "Timothée Chalamet, Zendaya, Rebecca Ferguson",
        "Plot": "Paul Atreides unites with Chani...",
        "imdbRating": "8.5",
        "Ratings": [
            {"Source": "Internet Movie Database", "Value": "8.5/10"},
            {"Source": "Rotten Tomatoes", "Value": "92%"},
            {"Source": "Metacritic", "Value": "79/100"},
        ],
        "Metascore": "79",
        "imdbID": "tt15239678",
    }

    with mock.patch("backend.library.providers.tmdb.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.tmdb.TMDBProvider._get_api_key", return_value="dummy_tmdb_key"), \
         mock.patch("backend.library.providers.omdb.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.omdb.OMDbProvider._get_api_key", return_value="dummy_omdb_key"), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:

        def mock_get_side_effect(url, *args, **kwargs):
            if "themoviedb.org" in url:
                return tmdb_mock_resp
            if "omdbapi.com" in url:
                return omdb_mock_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        movie_provider = MovieProvider()
        res = await movie_provider.fetch("tt15239678")

        assert res.id == "tt15239678"
        assert res.type == "movie"
        fields = res.fields

        # Check attributes mapped for MovieScreen
        attrs = fields["attributes"].value
        assert attrs["year"] == "2024"
        assert attrs["runtime"] == "166"
        assert "Denis Villeneuve" in attrs["director"]
        assert "Timothée Chalamet" in attrs["cast"]
        assert attrs["rated"] == "PG-13"
        assert "8.5 IMDb" in attrs["score"]
        assert "92% RT" in attrs["score"]

        # Check trailer action
        actions = fields["actions"].value
        trailer_action = next((a for a in actions if a.get("kind") == "trailer"), None)
        assert trailer_action is not None
        assert "youtube.com/watch?v=Way9Dexny3w" in trailer_action["url"]

        # Check India streaming watch actions
        watch_actions = [a for a in actions if a.get("kind") == "watch"]
        assert len(watch_actions) >= 1
        assert any("JioCinema" in a["label"] for a in watch_actions)
        assert all(a["url"].startswith("https://www.themoviedb.org/") for a in watch_actions)
        assert any(a.get("logo") == "https://image.tmdb.org/t/p/w92/jio.jpg" for a in watch_actions)

        # Real artwork and structured where-to-watch data survive the composite mapping
        assert fields["poster"].value == "https://image.tmdb.org/t/p/w500/8b8R8l88Qje9dn9OE8PY05Nxl1X.jpg"
        assert fields["backdrop"].value == "https://image.tmdb.org/t/p/w1280/xOMo8BRK7PfcJv9JCnx7s520b22.jpg"
        where = fields["where_to_watch"].value
        assert where["stream"][0]["name"] == "JioCinema"
        assert where["stream"][0]["url"].startswith("https://www.themoviedb.org/")
        assert where["stream"][0]["logo"].endswith("/jio.jpg")
        assert fields["cast_crew"].value[0]["name"] == "Denis Villeneuve"
        assert fields["cast_crew"].value[0]["role"] == "Director"

        # Check 4 similar titles
        similar = fields["similar"].value
        assert len(similar) == 4
        assert similar[0]["title"] == "Dune"
        assert similar[1]["title"] == "Blade Runner 2049"
        assert "Recommended" in similar[0]["reason"]


# ==============================================================================
# 2. Games Tests (Steam + RAWG + CheapShark + GameProvider)
# ==============================================================================

@pytest.mark.asyncio
async def test_steam_rawg_cheapshark_game_composite():
    """Verify Steam + RAWG + CheapShark fills cover, platforms, INR price, score, and similar games."""
    steam_mock_resp = mock.MagicMock()
    steam_mock_resp.status_code = 200
    steam_mock_resp.json.return_value = {
        "1091500": {
            "success": True,
            "data": {
                "name": "Cyberpunk 2077",
                "short_description": "An open-world action-adventure RPG set in Night City.",
                "header_image": "https://cdn.akamai.steamstatic.com/steam/apps/1091500/header.jpg",
                "is_free": False,
                "price_overview": {
                    "currency": "INR",
                    "final": 299900,
                    "final_formatted": "₹ 2,999",
                },
                "platforms": {"windows": True, "mac": False, "linux": False},
                "developers": ["CD PROJEKT RED"],
                "publishers": ["CD PROJEKT RED"],
                "release_date": {"date": "10 Dec, 2020"},
                "metacritic": {"score": 86, "url": "https://www.metacritic.com"},
            },
        }
    }

    rawg_mock_resp = mock.MagicMock()
    rawg_mock_resp.status_code = 200
    rawg_mock_resp.json.return_value = {
        "name": "Cyberpunk 2077",
        "description_raw": "RPG in Night City.",
        "background_image": "https://media.rawg.io/media/games/cyberpunk.jpg",
        "platforms": [
            {"platform": {"name": "PlayStation 5"}},
            {"platform": {"name": "Xbox Series S/X"}},
            {"platform": {"name": "PC"}},
        ],
        "metacritic": 86,
        "released": "2020-12-10",
    }

    rawg_series_resp = mock.MagicMock()
    rawg_series_resp.status_code = 200
    rawg_series_resp.json.return_value = {
        "results": [
            {"name": "The Witcher 3: Wild Hunt", "released": "2015-05-18", "background_image": "https://tw3.jpg"},
            {"name": "Cyberpunk 2077: Phantom Liberty", "released": "2023-09-26", "background_image": "https://pl.jpg"},
        ]
    }

    cheapshark_mock_resp = mock.MagicMock()
    cheapshark_mock_resp.status_code = 200
    cheapshark_mock_resp.json.return_value = [
        {
            "gameID": "214044",
            "steamAppID": "1091500",
            "cheapest": "29.99",
            "cheapestDealID": "deal123",
            "external": "Cyberpunk 2077",
            "thumb": "https://images.greenmangaming.com/cyberpunk.jpg",
        }
    ]

    with mock.patch("backend.library.providers.steam.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.rawg.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.rawg.RAWGProvider._get_api_key", return_value="dummy_rawg_key"), \
         mock.patch("backend.library.providers.cheapshark.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:

        def mock_get_side_effect(url, *args, **kwargs):
            if "steampowered.com" in url:
                return steam_mock_resp
            if "game-series" in url:
                return rawg_series_resp
            if "rawg.io" in url:
                return rawg_mock_resp
            if "cheapshark.com" in url:
                return cheapshark_mock_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        game_provider = GameProvider()
        res = await game_provider.fetch("https://store.steampowered.com/app/1091500/Cyberpunk_2077/")

        assert res.id == "https://store.steampowered.com/app/1091500/Cyberpunk_2077/"
        assert res.type == "game"
        fields = res.fields

        # Check attributes mapped for GameScreen
        attrs = fields["attributes"].value
        assert "₹ 2,999" in attrs["price"]
        assert "Windows" in attrs["platforms"]
        assert "PlayStation 5" in attrs["platforms"]
        assert "CD PROJEKT RED" in attrs["developer"]
        assert "86 Metacritic" in attrs["score"]

        # Check actions: Steam store link + CheapShark best deal
        actions = fields["actions"].value
        assert any("store.steampowered.com/app/1091500" in a.get("url", "") for a in actions)
        assert any("deal123" in a.get("url", "") or "cheapshark" in a.get("url", "") for a in actions)

        # Check similar games
        similar = fields["similar"].value
        assert len(similar) >= 1
        assert any("Witcher" in s["title"] for s in similar)


# ==============================================================================
# 3. Books Tests (Open Library + Google Books + BookProvider)
# ==============================================================================

@pytest.mark.asyncio
async def test_openlibrary_and_googlebooks_book_composite():
    """Verify Open Library + Google Books fills cover, pages, description, borrow/buy links, and similar books."""
    ol_isbn_resp = mock.MagicMock()
    ol_isbn_resp.status_code = 200
    ol_isbn_resp.json.return_value = {
        "title": "Dune",
        "by_statement": "Frank Herbert",
        "number_of_pages": 412,
        "publish_date": "August 1965",
        "publishers": ["Chilton Books"],
        "covers": [8231990],
        "works": [{"key": "/works/OL893415W"}],
    }

    ol_work_resp = mock.MagicMock()
    ol_work_resp.status_code = 200
    ol_work_resp.json.return_value = {
        "title": "Dune",
        "description": "Set on the desert planet Arrakis, Dune tells the story of Paul Atreides...",
        "subjects": ["Science fiction", "Space opera", "Planets"],
        "covers": [8231990],
    }

    ol_subjects_resp = mock.MagicMock()
    ol_subjects_resp.status_code = 200
    ol_subjects_resp.json.return_value = {
        "works": [
            {"title": "Dune Messiah", "first_publish_year": 1969, "cover_id": 8231991},
            {"title": "Children of Dune", "first_publish_year": 1976, "cover_id": 8231992},
            {"title": "Foundation", "first_publish_year": 1951, "cover_id": 8231993},
        ]
    }

    gb_mock_resp = mock.MagicMock()
    gb_mock_resp.status_code = 200
    gb_mock_resp.json.return_value = {
        "items": [
            {
                "id": "nggnmAEACAAJ",
                "volumeInfo": {
                    "title": "Dune",
                    "authors": ["Frank Herbert"],
                    "description": "Detailed synopsis from Google Books volume.",
                    "pageCount": 412,
                    "publishedDate": "1965",
                    "averageRating": 4.5,
                    "ratingsCount": 1250,
                    "imageLinks": {
                        "thumbnail": "https://books.google.com/books/content?id=nggnmAEACAAJ&printsec=frontcover&img=1"
                    },
                },
                "saleInfo": {
                    "buyLink": "https://play.google.com/store/books/details?id=nggnmAEACAAJ"
                },
                "accessInfo": {
                    "webReaderLink": "https://play.google.com/books/reader?id=nggnmAEACAAJ"
                },
            }
        ]
    }

    with mock.patch("backend.library.providers.openlibrary.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.googlebooks.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:

        def mock_get_side_effect(url, *args, **kwargs):
            if "isbn/9780441013593" in url:
                return ol_isbn_resp
            if "works/OL893415W" in url:
                return ol_work_resp
            if "subjects" in url:
                return ol_subjects_resp
            if "googleapis.com/books" in url:
                return gb_mock_resp
            return None

        mock_get.side_effect = mock_get_side_effect

        book_provider = BookProvider()
        res = await book_provider.fetch("9780441013593")

        assert res.id == "9780441013593"
        assert res.type == "book"
        fields = res.fields

        # Check attributes mapped for BookScreen
        attrs = fields["attributes"].value
        assert "Frank Herbert" in attrs["author"]
        assert "1965" in attrs["year"]
        assert attrs["pages"] == "412"
        assert "Chilton Books" in attrs["publisher"]
        assert "9780441013593" in attrs["isbn"]
        assert "4.5" in attrs["score"]

        # Check actions: borrow (Open Library) and buy (Google Play)
        actions = fields["actions"].value
        assert any("openlibrary.org" in a.get("url", "") for a in actions)
        assert any("play.google.com" in a.get("url", "") for a in actions)

        # Check similar books
        similar = fields["similar"].value
        assert len(similar) >= 1
        assert any("Dune Messiah" in s["title"] for s in similar)


@pytest.mark.asyncio
async def test_openlibrary_title_lookup_hydrates_edition_metadata():
    """Verify title/work lookup fetches edition pages, publisher, and ISBN."""
    ol_search_resp = mock.MagicMock()
    ol_search_resp.status_code = 200
    ol_search_resp.json.return_value = {
        "docs": [
            {
                "key": "/works/OL12345W",
                "title": "The Lucifer Effect",
                "first_publish_year": 2007,
                "cover_i": 554433,
                "author_name": ["Philip G. Zimbardo"],
            }
        ]
    }

    ol_work_resp = mock.MagicMock()
    ol_work_resp.status_code = 200
    ol_work_resp.json.return_value = {
        "title": "The Lucifer Effect",
        "description": "What makes good people do bad things?",
        "subjects": ["Psychology", "Social psychology", "Nonfiction"],
        "covers": [554433],
    }

    ol_editions_resp = mock.MagicMock()
    ol_editions_resp.status_code = 200
    ol_editions_resp.json.return_value = {
        "entries": [
            {
                "languages": [{"key": "/languages/eng"}],
                "number_of_pages": 551,
                "publishers": ["Random House"],
                "publish_date": "2007",
                "isbn_13": ["9781400064113"],
            }
        ]
    }

    ol_subjects_resp = mock.MagicMock()
    ol_subjects_resp.status_code = 200
    ol_subjects_resp.json.return_value = {"works": []}

    with mock.patch("backend.library.providers.openlibrary.is_library_provider_enabled", return_value=True), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:

        def side_effect(url, *args, **kwargs):
            if "search.json" in url:
                return ol_search_resp
            if "/works/OL12345W/editions.json" in url:
                return ol_editions_resp
            if "/works/OL12345W.json" in url:
                return ol_work_resp
            if "subjects/" in url:
                return ol_subjects_resp
            return None

        mock_get.side_effect = side_effect

        provider = OpenLibraryProvider()
        res = await provider.fetch("The Lucifer Effect")
        assert res.fields["pages"].value == 551
        assert res.fields["publisher"].value == "Random House"
        assert res.fields["isbn"].value == "9781400064113"
        assert res.fields["published"].value == "2007"
        assert "default=false" in (res.fields["cover"].value or "")


# ==============================================================================
# 4. Error Isolation & Privacy Settings Tests
# ==============================================================================

@pytest.mark.asyncio
async def test_missing_key_and_upstream_error_empty_state():
    """Verify missing keys or 500 errors degrade to empty state without throwing."""
    # TMDB with no key
    with mock.patch("backend.library.providers.tmdb.TMDBProvider._get_api_key", return_value=""):
        tmdb = TMDBProvider()
        res = await tmdb.fetch("Inception")
        assert res.fields == {}

    # RAWG with no key
    with mock.patch("backend.library.providers.rawg.RAWGProvider._get_api_key", return_value=""):
        rawg = RAWGProvider()
        res = await rawg.fetch("Hades")
        assert res.fields == {}

    # OMDb with 500 upstream server error
    err_resp = mock.MagicMock()
    err_resp.status_code = 500
    with mock.patch("backend.library.providers.omdb.OMDbProvider._get_api_key", return_value="some_key"), \
         mock.patch("backend.library.providers.http.http_client.get", return_value=err_resp):
        omdb = OMDbProvider()
        res = await omdb.fetch("Inception")
        assert res.fields == {}


@pytest.mark.asyncio
async def test_privacy_switch_blocks_provider():
    """Disabled provider in app_settings makes no requests and returns empty."""
    with mock.patch("backend.library.providers.steam.is_library_provider_enabled", return_value=False), \
         mock.patch("backend.library.providers.http.http_client.get") as mock_get:
        steam = SteamProvider()
        res = await steam.fetch("1091500")
        assert res.fields == {}
        assert mock_get.call_count == 0


# ==============================================================================
# 5. Lookup and Search API Endpoint Integration Tests
# ==============================================================================

def test_api_lookup_movie_and_game_routes(test_client):
    """Test HTTP API routes /api/library/lookup/{type} and search candidate caps."""
    mock_movie_result = {
        "id": "tt15239678",
        "type": "movie",
        "provider": "movie",
        "fields": {
            "title": {"name": "title", "value": "Dune: Part Two", "source": "movie"},
            "attributes": {"name": "attributes", "value": {"year": "2024", "rated": "PG-13"}, "source": "movie"},
            "actions": {"name": "actions", "value": [{"label": "Trailer", "kind": "trailer"}], "source": "movie"},
        },
        "cached": False,
    }

    with mock.patch.object(registry, "lookup", return_value=mock_movie_result) as mock_lookup:
        resp = test_client.get("/api/library/lookup/movie?id=tt15239678")
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == "tt15239678"
        assert data["type"] == "movie"
        assert data["fields"]["title"]["value"] == "Dune: Part Two"

    mock_search_results = [
        {"id": "1", "title": "Game 1", "year": 2020, "provider": "game", "type": "game"},
        {"id": "2", "title": "Game 2", "year": 2021, "provider": "game", "type": "game"},
    ]

    with mock.patch.object(registry, "search", return_value=mock_search_results) as mock_search:
        resp = test_client.get("/api/library/lookup/search?type=game&q=cyberpunk&limit=2")
        assert resp.status_code == 200
        data = resp.json()
        items = data.get("items", [])
        assert len(items) == 2
        assert items[0]["title"] == "Game 1"
