import json
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from backend.library.storage.sync_engine import LibrarySyncEngine
from backend.library.store import LibraryStore
from backend.db.connection import get_connection

@pytest.mark.asyncio
async def test_inbound_ingestion_and_deduplication(tmp_path):
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    mock_drive_file = {
        "id": "drive_file_abc_1",
        "name": "Design Principles.md",
        "mimeType": "text/markdown",
        "size": 250,
        "md5Checksum": "md5_hash_123",
        "parent_folder": "articles",
    }

    with patch.object(engine.bridge, "download_file", new_callable=AsyncMock) as mock_down:
        mock_down.return_value = b"# Design Principles\n\nContent here."
        res = await engine.ingest_inbound_item(mock_drive_file)
        assert res["status"] == "imported"
        assert res["item_id"] is not None

        # Verify second ingestion of identical file deduplicates and skips
        res_dup = await engine.ingest_inbound_item(mock_drive_file)
        assert res_dup["status"] == "skipped"

@pytest.mark.asyncio
async def test_scan_drive_items_traverses_subfolders():
    engine = LibrarySyncEngine()
    with patch.object(engine.bridge, "list_files_in_folder", new_callable=AsyncMock) as mock_list, \
         patch.object(engine.bridge, "_find_folder", new_callable=AsyncMock) as mock_find:
        
        # Mock subfolders
        mock_find.side_effect = lambda name, parent: f"folder_{name}_id"
        mock_list.side_effect = lambda fid: [
            {"id": f"file_{fid}_1", "name": f"doc_{fid}.md", "mimeType": "text/markdown"}
        ]

        items = await engine.scan_drive_items("root_123")
        assert len(items) >= 1
        assert any("doc_" in it["name"] for it in items)

@pytest.mark.asyncio
async def test_run_two_way_sync():
    engine = LibrarySyncEngine()
    with patch.object(engine, "scan_drive_items", new_callable=AsyncMock) as mock_scan, \
         patch.object(engine, "ingest_inbound_item", new_callable=AsyncMock) as mock_ingest, \
         patch("backend.library.storage.migration.MigrationEngine.step", new_callable=AsyncMock) as mock_step:
        
        mock_scan.return_value = [{"id": "f1", "name": "Test.md", "mimeType": "text/markdown"}]
        mock_ingest.return_value = {"status": "imported", "item_id": 100}
        mock_step.side_effect = [{"completed": 1, "failed": 0}, {"completed": 0, "failed": 0}]

        status = await engine.run_two_way_sync("root_123")
        assert status["is_running"] is False
        assert status["stage"] == "complete"
        assert status["inbound_imported"] == 1
        assert status["uploaded_outbound"] == 1

@pytest.mark.asyncio
async def test_gdrive_bridge_pagination():
    from backend.library.storage.gdrive_bridge import GoogleDriveBridge
    bridge = GoogleDriveBridge()
    with patch.object(bridge, "_execute", new_callable=AsyncMock) as mock_exec:
        # Simulate Composio offload on first call (no top-level 'files'), then clean page 1 & page 2
        mock_exec.side_effect = [
            {"results": [{"response": {"data_preview": {"files": []}}}], "remote_file_info": {"path": "/tmp/offload"}},
            {"files": [{"id": "1", "name": "f1"}, {"id": "2", "name": "f2"}], "nextPageToken": "token123"},
            {"files": [{"id": "2", "name": "f2"}, {"id": "3", "name": "f3"}]},
        ]
        files = await bridge.list_files_in_folder("dummy_folder")
        assert len(files) == 3
        assert [f["id"] for f in files] == ["1", "2", "3"]
        assert mock_exec.call_count == 3

        first_call_params = mock_exec.call_args_list[0].args[1]
        second_call_params = mock_exec.call_args_list[1].args[1]
        third_call_params = mock_exec.call_args_list[2].args[1]
        assert first_call_params["pageSize"] == 20
        assert second_call_params["pageSize"] == 10
        assert "pageToken" not in second_call_params
        assert third_call_params["pageToken"] == "token123"
        assert "nextPageToken" not in third_call_params

@pytest.mark.asyncio
async def test_inbound_preserves_item_id_and_merges_thumb(tmp_path):
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    md_file = {
        "id": "drive_md_999",
        "name": "000999-my-awesome-post.md",
        "mimeType": "text/markdown",
        "size": 250,
        "md5Checksum": "md5_hash_999",
        "parent_folder": "articles",
    }
    thumb_file = {
        "id": "drive_th_999",
        "name": "000999-thumb.jpg",
        "mimeType": "image/jpeg",
        "size": 1500,
        "md5Checksum": "md5_th_999",
        "parent_folder": "media",
    }

    with patch.object(engine.bridge, "download_file", new_callable=AsyncMock) as mock_down:
        mock_down.return_value = b"# My Awesome Post\n\nSome summary here.\n\n## Mentioned\n- tool - Figma: UI design (https://figma.com)\n"
        res_md = await engine.ingest_inbound_item(md_file)
        assert res_md["status"] == "imported"
        assert res_md["item_id"] == 999

        # Ingest thumbnail for item 999
        mock_down.return_value = b"FAKE_JPG_BYTES_12345"
        res_th = await engine.ingest_inbound_item(thumb_file)
        assert res_th["status"] == "merged_thumbnail"
        assert res_th["item_id"] == 999

        item = store.get(999)
        assert item is not None
        assert item["id"] == 999
        assert item["title"] == "My Awesome Post"
        assert item["url"] == "https://figma.com"
        assert "Figma" in item["resources"]
        assert item["thumbnail_path"] is not None


@pytest.mark.asyncio
async def test_scan_drive_items_ignores_summaries_and_inbox():
    engine = LibrarySyncEngine()

    async def fake_list(fid):
        if fid == "root_123":
            return [
                {"id": "sub_sum", "name": "summaries", "mimeType": "application/vnd.google-apps.folder"},
                {"id": "sub_inb", "name": "inbox", "mimeType": "application/vnd.google-apps.folder"},
                {"id": "sub_notes", "name": "notes", "mimeType": "application/vnd.google-apps.folder"},
            ]
        if fid == "sub_sum":
            return [{"id": "f_sum", "name": "e3b0c44298fc1c14.md", "mimeType": "text/markdown"}]
        if fid == "sub_inb":
            return [{"id": "f_inb", "name": "mobile-123.md", "mimeType": "text/plain"}]
        if fid == "sub_notes":
            return [{"id": "f_note", "name": "real-note.md", "mimeType": "text/markdown"}]
        return []

    with patch.object(engine.bridge, "list_files_in_folder", side_effect=fake_list), \
         patch.object(engine.bridge, "_find_folder", new_callable=AsyncMock, return_value=None):
        items = await engine.scan_drive_items("root_123")
        names = [it["name"] for it in items]
        assert "real-note.md" in names
        assert "e3b0c44298fc1c14.md" not in names
        assert "mobile-123.md" not in names


@pytest.mark.asyncio
async def test_ingest_skips_hex_hash_stubs_and_deduplicates_by_source_url():
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    # Stub hex file inside summaries or root should be skipped
    stub_file = {
        "id": "drive_stub_1",
        "name": "829054fdc618b077.md",
        "mimeType": "text/markdown",
        "parent_folder": "notes",
    }
    with patch.object(engine.bridge, "download_file", new_callable=AsyncMock) as mock_down:
        mock_down.return_value = b"# 829054fdc618b077\n\n**Date:** 2026-11-23\n"
        res_stub = await engine.ingest_inbound_item(stub_file)
        assert res_stub["status"] == "skipped"
        assert res_stub["reason"] == "stub_hash_file"
        assert store.get(829054) is None

        # File with **Source:** URL deduplicates against existing local item
        existing_id = store.create(kind="article", title="Amethyst Rust", url="https://github.com/amethyst/amethyst")
        conn.commit()
        dup_file = {
            "id": "drive_dup_gh",
            "name": "1T_eWdQJ-361a75b3ae7ab7c5.md",
            "mimeType": "text/markdown",
            "parent_folder": "notes",
        }
        mock_down.return_value = b"# Different Heading\n\n**Source:** https://github.com/amethyst/amethyst/\n"
        res_dup = await engine.ingest_inbound_item(dup_file)
        assert res_dup["status"] == "skipped"
        assert res_dup["reason"] == "url_match"
        assert res_dup["item_id"] == existing_id


@pytest.mark.asyncio
async def test_import_catalog_data_skips_job_stubs_deleted_and_duplicate_urls():
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    existing_id = store.create(kind="video", title="Existing Reel", url="https://www.instagram.com/reel/Dfh05eyAbIW/")
    conn.commit()

    catalog_data = {
        "items": [
            {"id": 9001, "kind": "note", "title": "Job a11be7fe8dc21be6", "url": None, "consumed_on": "2026-11-28"},
            {"id": 9002, "kind": "note", "title": "e3b0c44298fc1c14", "url": None, "consumed_on": "2026-11-28"},
            {"id": 9003, "kind": "article", "title": "Deleted Item", "url": "https://example.com/del", "deleted_at": "2026-11-20T00:00:00Z"},
            {"id": 9004, "kind": "video", "title": "Duplicate Reel", "url": "https://www.instagram.com/reel/Dfh05eyAbIW"},
            {"id": 9005, "kind": "article", "title": "Valid Fresh Article", "url": "https://example.com/fresh-article", "consumed_on": "2026-11-27"},
        ],
        "lists": [],
        "list_members": [],
    }

    await engine.import_catalog_data(catalog_data)

    assert store.get(9001) is None
    assert store.get(9002) is None
    assert store.get(9003) is None
    assert store.get(9004) is None
    fresh = store.get(9005)
    assert fresh is not None
    assert fresh["title"] == "Valid Fresh Article"
    assert store.get(existing_id) is not None


@pytest.mark.asyncio
async def test_export_catalog_to_drive_excludes_deleted_and_stub_items():
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    valid_id = store.create(kind="article", title="Clean Article", url="https://example.com/clean")
    stub_id = store.create(kind="note", title="Job 8a691b009db7da0c", url=None)
    del_id = store.create(kind="article", title="Deleted Article", url="https://example.com/deleted")
    store.soft_delete(del_id)
    conn.commit()

    uploaded_payloads: list[bytes] = []

    async def fake_execute(action, params):
        if action == "GOOGLEDRIVE_FIND_FILE":
            return {"files": []}
        return {"id": "new_cat_id"}

    async def fake_upload(name, content, mime_type="application/octet-stream", parent_id=None):
        uploaded_payloads.append(content)
        return {"id": "new_cat_id"}

    with patch.object(engine.bridge, "_execute", side_effect=fake_execute), \
         patch.object(engine.bridge, "upload_file", side_effect=fake_upload):
        await engine.export_catalog_to_drive("root_123")

    assert len(uploaded_payloads) == 1
    exported = json.loads(uploaded_payloads[0].decode("utf-8"))
    exported_ids = {it["id"] for it in exported["items"]}
    assert valid_id in exported_ids
    assert stub_id not in exported_ids
    assert del_id not in exported_ids


@pytest.mark.asyncio
async def test_ingest_json_payload_and_yaml_frontmatter_markdown():
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    drive_json = {
        "id": "drive_json_recipe_1",
        "name": "a1b2c3d4e5f60708.json",
        "mimeType": "application/json",
        "parent_folder": "items",
    }
    json_payload = {
        "id": "a1b2c3d4e5f60708",
        "title": "Crispy Chili Oil Noodles",
        "media_type": "recipe",
        "url": "https://example.com/recipes/chili-noodles",
        "summary": "Fast 15-minute noodles tossed in sizzling garlic chili oil.",
        "tags": ["noodles", "quick-dinner"],
        "author": "Chef Lin",
        "saved_at": "2026-11-30T10:00:00Z",
        "entity": {
            "attributes": {
                "serves": "2",
                "total_time": "15 min",
            }
        },
        "resources": [
            {"type": "recipe", "title": "Recipe", "detail": "Ingredients\n- 200g wheat noodles\n- 2 tbsp chili crisp\nSteps\n1. Boil noodles 4 min."},
        ],
    }

    drive_md = {
        "id": "drive_fm_movie_1",
        "name": "batman-begins.md",
        "mimeType": "text/markdown",
        "parent_folder": "articles",
    }
    md_payload = (
        "---\n"
        "id: deadbeef12345678\n"
        'title: "Batman Begins"\n'
        "media_type: movie\n"
        'url: "https://www.imdb.com/title/tt0372784/"\n'
        'author: "Christopher Nolan"\n'
        "tags: [action, crime]\n"
        "---\n"
        "# Batman Begins\n\n"
        "### Summary\n"
        "Bruce Wayne trains with the League of Shadows to reclaim Gotham.\n"
    ).encode("utf-8")

    with patch.object(engine.bridge, "download_file", new_callable=AsyncMock) as mock_down:
        mock_down.return_value = json.dumps(json_payload).encode("utf-8")
        res_json = await engine.ingest_inbound_item(drive_json)
        assert res_json["status"] == "imported"
        recipe_item = store.get(res_json["item_id"])
        assert recipe_item is not None
        assert recipe_item["title"] == "Crispy Chili Oil Noodles"
        assert recipe_item["kind"] == "recipe"
        assert recipe_item["url"] == "https://example.com/recipes/chili-noodles"
        assert "garlic chili oil" in (recipe_item["summary"] or "")
        assert recipe_item["author"] == "Chef Lin"
        assert "noodles" in (recipe_item["tags"] or "")

        mock_down.return_value = md_payload
        res_md = await engine.ingest_inbound_item(drive_md)
        assert res_md["status"] == "imported"
        movie_item = store.get(res_md["item_id"])
        assert movie_item is not None
        assert movie_item["title"] == "Batman Begins"
        assert movie_item["kind"] == "movie"
        assert movie_item["url"] == "https://www.imdb.com/title/tt0372784/"
        assert movie_item["author"] == "Christopher Nolan"
        assert movie_item["summary"].startswith("Bruce Wayne trains")
        assert "---" not in movie_item["summary"]

        # Drive markdown with **URL:**/**Author:** headers + ## Details (game inference)
        game_file = {
            "id": "drive_md_game_1",
            "name": "Hades II.md",
            "mimeType": "text/markdown",
            "parent_folder": "notes",
        }
        mock_down.return_value = (
            "# Hades II\n\n"
            "**URL:** https://store.steampowered.com/app/1145350\n\n"
            "**Author:** Supergiant Games\n\n"
            "**Date:** 2026-11-15\n\n"
            "## Summary\n"
            "Battle beyond the Underworld using dark sorcery as Melinoe, Princess of the Underworld.\n\n"
            "## Notes\n"
            "Early Access GOTY contender.\n\n"
            "## Details\n"
            "- **Developer:** Supergiant Games\n"
            "- **Platforms:** ['PC', 'macOS', 'Steam Deck']\n"
            "- **Release Date:** May 6, 2024\n"
            "- **Genre:** Action Roguelike\n"
            "- **Rating:** 9.5\n"
        ).encode("utf-8")
        res_game = await engine.ingest_inbound_item(game_file)
        assert res_game["status"] == "imported"
        game_item = store.get(res_game["item_id"])
        assert game_item is not None
        assert game_item["kind"] == "game"
        assert game_item["url"] == "https://store.steampowered.com/app/1145350"
        assert game_item["author"] == "Supergiant Games"
        assert game_item["summary"].startswith("Battle beyond the Underworld")
        assert "**URL:**" not in (game_item["summary"] or "")
        assert game_item["notes"] == "Early Access GOTY contender."
        ent = json.loads(game_item["entity"])
        assert ent["platforms"] == ["PC", "macOS", "Steam Deck"]
        assert ent["release_date"] == "May 6, 2024"

        # Verify stale Drive item with existing external_id and **URL:** summary repairs cleanly on re-ingest
        stale_id = game_item["id"]
        store.update(stale_id, kind="note", url=None, summary="**URL:** https://store.steampowered.com/app/1145350 **Author:** Supergiant Games")
        conn.commit()
        res_repaired = await engine.ingest_inbound_item(game_file)
        assert res_repaired["status"] == "imported"
        assert res_repaired["item_id"] == stale_id
        repaired = store.get(stale_id)
        assert repaired["kind"] == "game"
        assert repaired["url"] == "https://store.steampowered.com/app/1145350"
        assert repaired["summary"].startswith("Battle beyond the Underworld")


@pytest.mark.asyncio
async def test_export_and_import_sharded_catalog_preserves_enrichment_fields():
    conn = get_connection()
    store = LibraryStore(conn)
    engine = LibrarySyncEngine()

    entity_payload = {
        "category": "game",
        "title": "Grand Theft Auto VI",
        "synopsis": "Open-world action adventure set in Leonida.",
        "actions": [{"label": "Rockstar Games", "url": "https://www.rockstargames.com/VI"}],
    }
    extra_payload = {
        "entities": [
            {
                "name": "GTA 6 PC Port",
                "type": "tool",
                "detail": "DLSS & frame generation analysis.",
                "specs": ["PC Port", "DX12", "Ray Tracing"],
                "url": "https://www.rockstargames.com/VI",
                "url_verified": True,
                "evidence": {"blob": "X" * 30000},
            }
        ],
        "overview_block": {"type": "steps", "items": ["Step 1", "Step 2"]},
    }
    large_summary = "Detailed summary " + ("word " * 80000)
    created_ids = []
    for i in range(3):
        it_id = store.create(
            kind="video",
            title=f"Large Enriched Item {i}",
            url=f"https://example.com/item-{i}",
        )
        store.update(
            it_id,
            summary=large_summary,
            entity=json.dumps(entity_payload),
            extra_data=json.dumps(extra_payload),
            enrichment_model="gemini-2.5-flash",
            enriched_at="2026-12-31T12:00:00Z",
            text_source="vision+transcript",
            thumbnail_url="data:image/webp;base64," + ("A" * 5000),
        )
        created_ids.append(it_id)
    conn.commit()

    uploaded_files: dict[str, bytes] = {}

    async def fake_execute(action, params):
        if action == "GOOGLEDRIVE_FIND_FILE":
            return {"files": []}
        return {"id": f"file_{params.get('file_name', 'cat')}"}

    async def fake_upload(name, content, mime_type="application/octet-stream", parent_id=None):
        uploaded_files[name] = content
        return {"id": f"id_{name}"}

    with patch.object(engine.bridge, "_execute", side_effect=fake_execute), \
         patch.object(engine.bridge, "upload_file", side_effect=fake_upload):
        await engine.export_catalog_to_drive("root_123")

    assert "library-catalog.json" in uploaded_files
    manifest = json.loads(uploaded_files["library-catalog.json"].decode("utf-8"))
    assert manifest["version"] == 2
    assert len(manifest.get("shards") or []) >= 1
    assert len(manifest.get("items") or []) < 3

    for shard_name, raw_bytes in uploaded_files.items():
        assert len(raw_bytes) < 550 * 1024
        text_payload = raw_bytes.decode("utf-8")
        assert "data:image/webp;base64" not in text_payload

    for it_id in created_ids:
        conn.execute("DELETE FROM library_items WHERE id = ?", (it_id,))
    conn.commit()

    async def fake_download(file_id):
        name = file_id.replace("id_", "")
        return uploaded_files[name]

    async def fake_execute_inbound(action, params):
        if action == "GOOGLEDRIVE_FIND_FILE":
            return {
                "files": [
                    {"id": f"id_{fname}", "name": fname}
                    for fname in uploaded_files.keys()
                    if fname.startswith("library-catalog.part-")
                ]
            }
        return {"files": []}

    with patch.object(engine.bridge, "_execute", side_effect=fake_execute_inbound), \
         patch.object(engine.bridge, "download_file", side_effect=fake_download):
        res = await engine.ingest_inbound_item({
            "id": "id_library-catalog.json",
            "name": "library-catalog.json",
            "parents": ["root_123"],
        })

    assert res["status"] == "imported"

    for it_id in created_ids:
        restored = store.get(it_id)
        assert restored is not None
        assert restored["enrichment_model"] == "gemini-2.5-flash"
        assert restored["text_source"] == "vision+transcript"
        restored_ent = json.loads(restored["entity"])
        assert restored_ent["title"] == "Grand Theft Auto VI"
        restored_extra = json.loads(restored["extra_data"])
        assert restored_extra["entities"][0]["name"] == "GTA 6 PC Port"
        assert "evidence" not in restored_extra["entities"][0]





