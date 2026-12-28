from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

from backend.library.enrich import _clean_tag, body_of, canonicalize_tags
from backend.library.markdown_utils import (
    merge_frontmatter_preserving_body,
    split_frontmatter,
    strip_frontmatter,
)
from backend.library.storage.migration import ensure_item_markdown_file
from backend.library.storage.sync_engine import LibrarySyncEngine
from backend.library.store import LibraryStore
from backend.library.tag_utils import normalize_tags, parse_raw_tags


def test_parse_raw_tags_handles_json_yaml_and_garbage():
    assert parse_raw_tags('["ai", "tools", "design"]') == ["ai", "tools", "design"]
    assert parse_raw_tags("#ai, #Productivity, []") == ["ai", "productivity"]
    assert parse_raw_tags("[action, crime, []]") == ["action", "crime"]
    assert parse_raw_tags(["#AI", "null", "none", "[]", "---", "!!", "", "ai"]) == ["ai"]
    assert parse_raw_tags("  c++ , v1.21.4 , next-js \x00\x07 , ---") == [
        "c++",
        "v1.21.4",
        "next-js",
    ]
    assert parse_raw_tags(None) == []


def test_normalize_tags_preserves_cinematic_and_applies_safe_synonyms():
    assert normalize_tags(["cinematic", "#Instagram", "instagram"]) == [
        "cinematic",
        "instagram",
    ]
    assert normalize_tags(["Machine Learning", "ai", "Tool", "tools"]) == [
        "ai",
        "tools",
    ]
    assert normalize_tags(["Machine Learning", "tool"], apply_synonyms=False) == [
        "machine learning",
        "tool",
    ]
    assert len(normalize_tags([f"tag-{i}" for i in range(20)], max_tags=5)) == 5


def test_enrich_tag_helpers_preserve_cinematic_and_reject_garbage():
    assert _clean_tag("#Productivity") == "productivity"
    assert _clean_tag("[]") is None
    assert _clean_tag("null") is None
    assert _clean_tag("---") is None
    assert canonicalize_tags(["cinematic", "films", "#Instagram"]) == [
        "cinematic",
        "cinema",
        "instagram",
    ]
    assert "movie" not in canonicalize_tags(["cinematic"])
    assert "cinema" not in canonicalize_tags(["cinematic"])


def test_split_and_strip_frontmatter_handles_yaml_and_undelimited_blocks():
    yaml_md = (
        '---\n'
        'id: 42\n'
        'category: "general"\n'
        'title: "Sample: Test"\n'
        'consumed_on: 2026-12-26\n'
        'tags: ["dev", "ai"]\n'
        '---\n\n'
        '## Caption\n'
        'Real post text.\n'
    )
    meta, body = split_frontmatter(yaml_md)
    assert meta["id"] == 42
    assert meta["category"] == "general"
    assert meta["title"] == "Sample: Test"
    assert meta["consumed_on"] == "2026-12-26"
    assert meta["tags"] == ["dev", "ai"]
    assert body.strip().startswith("## Caption")

    undelimited_md = (
        'category: "general"\n'
        'title: "Sample"\n'
        'consumed_on: "2026-12-26"\n'
        'tags: ["dev"]\n\n'
        '## Caption\n'
        'Real post text.\n'
    )
    meta2, body2 = split_frontmatter(undelimited_md)
    assert meta2["category"] == "general"
    assert meta2["title"] == "Sample"
    assert "category:" not in body2
    assert strip_frontmatter(undelimited_md).startswith("## Caption")

    prose_with_colon = "Note: keep this single line untouched.\n\nMore prose here.\n"
    meta3, body3 = split_frontmatter(prose_with_colon)
    assert meta3 == {}
    assert "Note: keep this single line untouched." in body3


def test_body_of_strips_yaml_frontmatter_and_unclosed_metadata():
    md = '---\ncategory: "general"\ntitle: "Sample"\ntags: ["dev"]\n---\n\n## Caption\nReal post text.\n'
    body, heading = body_of(md)
    assert heading == "Caption"
    assert "category:" not in body
    assert body == "Real post text."

    unclosed_md = '---\ncategory: "general"\ntitle: "Sample"\ntags: ["dev"]\n\nReal post text.\n'
    body2, heading2 = body_of(unclosed_md)
    assert heading2 == "Text"
    assert "category:" not in body2
    assert body2 == "Real post text."

    undelimited_md = (
        'category: "general"\n'
        'title: "Sample"\n'
        'consumed_on: "2026-12-26"\n'
        'tags: ["dev"]\n\n'
        'Real post text.\n'
    )
    body3, _ = body_of(undelimited_md)
    assert "category:" not in body3
    assert "consumed_on:" not in body3
    assert body3 == "Real post text."


def test_merge_frontmatter_preserving_body_retains_sections_and_is_idempotent():
    existing = (
        "# Old Title\n\n"
        "## Caption\nImportant caption\n\n"
        "## Pinned Comment\nCreator note\n\n"
        "## Transcript\nSpoken details\n\n"
        "## Visual Content\nOn screen text\n\n"
        "## Slide Analysis\nSlide 1\n"
    )
    meta = {
        "id": 7,
        "kind": "video",
        "title": "New Title",
        "tags": ["dev", "video"],
    }
    sections = ["# New Title", "## Summary\nAlready summarized"]
    merged = merge_frontmatter_preserving_body(existing, meta, body_sections=sections)
    assert merged.startswith("---\n")
    assert "## Summary\nAlready summarized" in merged
    assert "## Caption\nImportant caption" in merged
    assert "## Pinned Comment\nCreator note" in merged
    assert "## Transcript\nSpoken details" in merged
    assert "## Visual Content\nOn screen text" in merged
    assert "## Slide Analysis\nSlide 1" in merged

    merged_again = merge_frontmatter_preserving_body(merged, meta, body_sections=sections)
    assert merged_again.count("## Summary") == 1
    assert merged_again.count("## Caption") == 1
    assert merged_again.count("## Transcript") == 1


def test_ensure_item_markdown_file_preserves_existing_raw_sections(tmp_path, monkeypatch):
    from backend.db.connection import get_connection, reset_connection

    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    db_conn = get_connection()
    raw_file = tmp_path / "item.md"
    raw_file.write_text(
        "# Old\n\n## Caption\nImportant caption\n\n## Pinned Comment\nPinned text\n\n## Transcript\nSpoken details\n\n## Visual Content\nFrame notes\n\n## Slide Analysis\nSlide notes\n\n## Content\nRaw body\n",
        encoding="utf-8",
    )
    db_conn.execute(
        "INSERT INTO library_items (id, kind, title, consumed_on, summary, text_path, tags) VALUES (1, 'video', 'Sample', '2026-12-26', 'Already summarized', ?, '[\"dev\"]')",
        (str(raw_file),),
    )
    out = ensure_item_markdown_file(db_conn, 1)
    assert out is not None
    content = out.read_text(encoding="utf-8")
    assert "## Caption\nImportant caption" in content
    assert "## Pinned Comment\nPinned text" in content
    assert "## Transcript\nSpoken details" in content
    assert "## Visual Content\nFrame notes" in content
    assert "## Slide Analysis\nSlide notes" in content
    assert "## Content\nRaw body" in content
    assert "## Summary\nAlready summarized" in content
    assert content.startswith("---\n")

    # Force rebuild on already-frontmattered file must also preserve raw sections
    out_forced = ensure_item_markdown_file(db_conn, 1, force=True)
    assert out_forced is not None
    forced_content = out_forced.read_text(encoding="utf-8")
    assert "## Caption\nImportant caption" in forced_content
    assert "## Transcript\nSpoken details" in forced_content
    assert forced_content.count("## Summary") == 1


@pytest.mark.asyncio
async def test_sync_engine_parses_json_array_frontmatter_tags(db):
    conn = db
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    drive_md = {
        "id": "drive_fm_json_tags_1",
        "name": "json-tags-post.md",
        "mimeType": "text/markdown",
        "parent_folder": "articles",
    }
    md_payload = (
        "---\n"
        'title: "JSON Array Tags"\n'
        'url: "https://example.com/json-tags"\n'
        'tags: ["ai", "tools", "design"]\n'
        "---\n"
        "# JSON Array Tags\n\n"
        "Body content here.\n"
    ).encode("utf-8")

    with patch.object(engine.bridge, "download_file", new_callable=AsyncMock) as mock_down:
        mock_down.return_value = md_payload
        res = await engine.ingest_inbound_item(drive_md)

    assert res["status"] == "imported"
    item = store.get(res["item_id"])
    assert item is not None
    assert json.loads(item["tags"]) == ["ai", "tools", "design"]
