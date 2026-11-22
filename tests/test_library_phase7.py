"""Acceptance tests for Phase 7: Video, summaries, grounding, overview blocks, and routing."""

import json
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import pytest_asyncio

from backend.library.enrichment.card_description import build_card_description
from backend.library.enrichment.grounding import filter_grounded_entities, is_grounded
from backend.library.enrichment.links_resolver import (
    detect_url_kind,
    favicon_for_url,
    resolve_links_and_entities,
    resolve_named_entity,
)
from backend.library.enrichment.overview_block import (
    build_overview_block,
    detect_overview_block_type,
    render_overview_block_markdown,
)
from backend.library.enrichment.summarizer import LibrarySummarizer, chunk_and_cap_text
from backend.library.enrichment.wayback import (
    WaybackClient,
    should_trigger_wayback_fallback,
)
from backend.library.providers.fake import FakeProvider
from backend.library.providers.registry import ProviderRegistry
from backend.library.service import LibraryService
from backend.library.store import LibraryStore


@pytest.fixture
def fake_registry():
    reg = ProviderRegistry()
    movie_p = FakeProvider(name="tmdb", type="movie")
    movie_p.set_item(
        "dune-2",
        {
            "title": "Dune: Part Two",
            "year": 2024,
            "url": "https://www.themoviedb.org/movie/693134",
            "provider": "tmdb",
        },
    )
    reg.register(movie_p)

    game_p = FakeProvider(name="steam", type="game")
    game_p.set_item(
        "hades-2",
        {
            "title": "Hades II",
            "year": 2024,
            "url": "https://store.steampowered.com/app/1145350/Hades_II/",
            "provider": "steam",
        },
    )
    reg.register(game_p)
    return reg


# 1. Video & Reel Enrichment Check
@pytest.mark.asyncio
async def test_video_reel_enrichment_fields(tmp_path):
    import sqlite3
    from backend.db.migrations.runner import migrate
    db_path = tmp_path / "test.db"
    conn = sqlite3.connect(db_path)
    migrate(conn)
    store = LibraryStore(conn)
    service = LibraryService(store=store)

    from backend.media.reel import Reel
    test_reel = Reel(
        url="https://www.instagram.com/reel/C123456789/",
        title="Homemade Neapolitan Pizza Dough",
        caption="Secret recipe for the best pizza dough! #pizza #baking #foodie",
        author="chefluigi",
        duration=45.0,
        thumbnail_url="https://instagram.com/thumb.jpg",
        video_path=None,
        direct_video_url="https://instagram.com/video.mp4",
        hashtags=["pizza", "baking", "foodie"],
        tagged_location="Naples, Italy",
        pinned_comment="Use 00 flour and 65% hydration for best results!",
    )

    from backend.library.reels import ReelCapture
    rc = ReelCapture(service, fetcher=AsyncMock(return_value=test_reel))

    with patch.object(rc, "_add_thumbnail", new_callable=AsyncMock) as mock_thumb:
        mock_thumb.return_value = ""
        captured = await rc.capture("https://www.instagram.com/reel/C123456789/")

    item_id = captured.item["id"]
    item = service.store.get(item_id)
    assert item is not None

    extra = json.loads(item["extra_data"])
    assert extra.get("hashtags") == ["pizza", "baking", "foodie"]
    assert extra.get("tagged_location") == "Naples, Italy"
    assert extra.get("pinned_comment") == "Use 00 flour and 65% hydration for best results!"

    # Tags populated from hashtags
    tags = json.loads(item["tags"])
    assert "pizza" in tags
    assert "baking" in tags


# 2. Recipe Overview Block Check: Ingredients & Steps with amounts and attribution
def test_recipe_overview_block_ingredients_and_steps():
    raw_recipe = {
        "ingredients": [
            {"name": "All-purpose flour", "amount": "500g"},
            {"name": "Warm water", "amount": "325ml"},
            {"name": "Active dry yeast", "amount": "7g"},
            {"name": "Sea salt", "amount": "10g"},
        ],
        "steps": [
            {"step": 1, "instruction": "Whisk yeast and warm water in a bowl.", "time": "5m"},
            {"step": 2, "instruction": "Mix in flour and salt until shaggy dough forms."},
            {"step": 3, "instruction": "Knead for 10 minutes until smooth and elastic.", "time": "10m"},
        ],
    }

    block = build_overview_block("ingredients_and_steps", raw_recipe, source_attribution="video")
    assert block["type"] == "ingredients_and_steps"
    assert len(block["ingredients"]) == 4
    assert block["ingredients"][0]["name"] == "All-purpose flour"
    assert block["ingredients"][0]["amount"] == "500g"
    assert block["ingredients"][0]["source"] == "video"

    assert len(block["steps"]) == 3
    assert block["steps"][0]["step"] == 1
    assert "Whisk yeast" in block["steps"][0]["instruction"]

    # Render markdown check
    md = render_overview_block_markdown(block)
    assert "### Ingredients and Steps" in md
    assert "- All-purpose flour (500g) *[from video]*" in md
    assert "1. Whisk yeast and warm water in a bowl. (5m)" in md


# 3. Content Block Selection for Different Subjects
def test_overview_block_type_detection():
    assert detect_overview_block_type("recipe", "food") == "ingredients_and_steps"
    assert detect_overview_block_type("video", "general", text="2 cups sugar and 1 tbsp butter") == "ingredients_and_steps"
    assert detect_overview_block_type("place", "travel") == "places_and_tips"
    assert detect_overview_block_type("video", "travel", title="10 Best Places to Visit in Kyoto") == "places_and_tips"
    assert detect_overview_block_type("video", "general", text="Pros and cons of switching to Neovim") == "pros_and_cons"
    assert detect_overview_block_type("article", "tool", text="Step-by-step tutorial on deploying with Docker") == "steps"
    assert detect_overview_block_type("article", "general", text="Reflections on distributed systems") == "takeaways"


# 4. Links Tab: Grounded Entity Resolution through Providers
@pytest.mark.asyncio
async def test_links_tab_entity_resolution(fake_registry):
    urls = ["https://github.com/astral-sh/uv"]
    entities = [
        {"name": "Dune: Part Two", "type": "movie"},
        {"name": "Hades II", "type": "game"},
        {"name": "Unknown Ghost Entity", "type": "movie"},
    ]
    source_text = "Today we discuss Dune: Part Two and the gameplay mechanics in Hades II."

    resolved = await resolve_links_and_entities(
        urls=urls,
        named_entities=entities,
        source_text=source_text,
        registry=fake_registry,
    )

    # 1. github URL
    direct_link = next(r for r in resolved if "github.com" in r["url"])
    assert direct_link["type"] == "tool"
    assert "google.com/s2/favicons" in direct_link["favicon"]

    # 2. Movie entity resolved through fake TMDB provider
    movie_link = next(r for r in resolved if r["name"] == "Dune: Part Two")
    assert movie_link["type"] == "movie"
    assert movie_link["provider"] == "tmdb"
    assert "themoviedb.org" in movie_link["url"]

    # 3. Game entity resolved through fake Steam provider
    game_link = next(r for r in resolved if r["name"] == "Hades II")
    assert game_link["type"] == "game"
    assert game_link["provider"] == "steam"
    assert "steampowered.com" in game_link["url"]

    # 4. "Unknown Ghost Entity" was NOT in source_text, so grounding check dropped it!
    assert not any(r["name"] == "Unknown Ghost Entity" for r in resolved)


# 5. Grounding Check & Hallucination Elimination
def test_grounding_filter_drops_hallucinations():
    source_text = """
    In this video we review the new M3 MacBook Air and compare it against the ThinkPad X1 Carbon.
    The battery life on Apple silicon is unbeatable.
    """

    candidate_entities = [
        {"name": "MacBook Air", "type": "tool"},
        {"name": "ThinkPad X1 Carbon", "type": "tool"},
        {"name": "Apple", "type": "tool"},
        {"name": "Dell XPS 15", "type": "tool"},          # Hallucination: not in text
        {"name": "Google Pixel 8", "type": "tool"},        # Hallucination: not in text
    ]

    grounded, dropped = filter_grounded_entities(candidate_entities, source_text)

    grounded_names = [g["name"] for g in grounded]
    dropped_names = [d["name"] for d in dropped]

    assert "MacBook Air" in grounded_names
    assert "ThinkPad X1 Carbon" in grounded_names
    assert "Apple" in grounded_names

    assert "Dell XPS 15" in dropped_names
    assert "Google Pixel 8" in dropped_names

    # Check evidence attribution
    macbook = next(g for g in grounded if g["name"] == "MacBook Air")
    assert macbook.get("grounded") is True
    assert "MacBook Air" in macbook.get("evidence", "")


# 6. Model Call Resilience: Failure Never Fails Save
@pytest.mark.asyncio
async def test_summarizer_failure_falls_back_cleanly():
    summarizer = LibrarySummarizer()

    failing_client = AsyncMock()
    failing_client.complete.side_effect = TimeoutError("model timed out after 12s")

    res = await summarizer.summarize_item(
        title="Async Python Concurrency Patterns",
        text="Concurrency in Python can be achieved with asyncio, threading, or multiprocessing.",
        kind="article",
        client=failing_client,
    )

    assert res is not None
    assert res.get("grounded") is True
    # Clean fallback text
    assert "Concurrency in Python" in res["summary"]
    assert "model fallback" in res.get("note", "")


# 7. Card Description Line Format (Max 2 lines, <= 140 chars)
def test_card_description_line_per_type():
    # Movie
    movie_item = {
        "kind": "movie",
        "entity": {
            "rating": "8.6 IMDb",
            "attributes": {"Year": "2024", "Genre": "Sci-Fi, Adventure", "Director": "Denis Villeneuve"},
        },
    }
    desc, fields = build_card_description(movie_item)
    assert "2024" in desc
    assert "Sci-Fi" in desc
    assert "Dir. Denis Villeneuve" in desc
    assert "8.6 IMDb" in desc
    assert len(desc) <= 140

    # Recipe
    recipe_item = {
        "kind": "recipe",
        "extra_data": {"cuisine": "Italian", "prep_time": "25 mins", "ingredient_count": 8},
    }
    desc, fields = build_card_description(recipe_item)
    assert "Italian" in desc
    assert "25 mins" in desc
    assert "8 ingredients" in desc
    assert len(desc) <= 140

    # Book
    book_item = {
        "kind": "book",
        "author": "Frank Herbert",
        "extra_data": {"year": "1965", "pages": "544"},
    }
    desc, fields = build_card_description(book_item)
    assert "by Frank Herbert" in desc
    assert "1965" in desc
    assert "544pp" in desc
    assert len(desc) <= 140


# 8. Wayback Machine Fallback for Dead/Paywalled Pages
@pytest.mark.asyncio
async def test_wayback_fallback_retrieves_snapshot():
    fake_http = AsyncMock()
    mock_avail_resp = MagicMock()
    mock_avail_resp.status_code = 200
    mock_avail_resp.json.return_value = {
        "archived_snapshots": {
            "closest": {
                "available": True,
                "url": "https://web.archive.org/web/20230101/https://example.com/dead-article",
                "timestamp": "20230101120000",
                "status": "200",
            }
        }
    }

    mock_content_resp = MagicMock()
    mock_content_resp.status_code = 200
    mock_content_resp.text = "<html><head><title>Preserved Article</title></head><body><p>This article was preserved by Wayback Machine.</p></body></html>"

    fake_http.get.side_effect = [mock_avail_resp, mock_content_resp]

    wb = WaybackClient(http_client=fake_http)
    snapshot = await wb.fetch_archived_content("https://example.com/dead-article")

    assert snapshot is not None
    assert snapshot["url"] == "https://web.archive.org/web/20230101/https://example.com/dead-article"
    assert "Preserved Article" in snapshot["html"]

    assert should_trigger_wayback_fallback(404) is True
    assert should_trigger_wayback_fallback(403) is True
    assert should_trigger_wayback_fallback(200, "Subscribe now to read the full article") is True
    assert should_trigger_wayback_fallback(200, "Clean article content") is False


# 9. Transcript Chunking & Input Capping
def test_transcript_chunking_and_capping():
    # Generate 15,000 char dummy transcript
    large_transcript = "Beginning section of long speech. " * 50
    large_transcript += "Middle section discussing key techniques. " * 100
    large_transcript += "Concluding section with summary advice. " * 50

    assert len(large_transcript) > 6000

    capped = chunk_and_cap_text(large_transcript, max_chars=4000)
    assert len(capped) <= 4500
    assert "Beginning section" in capped
    assert "Middle section" in capped
    assert "Concluding section" in capped
    assert "[... transcript middle excerpt ...]" in capped
