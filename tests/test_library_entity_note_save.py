from __future__ import annotations

import json
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.api.main import app
from backend.db.connection import get_connection, reset_connection
from backend.library.service import LibraryService


def test_post_library_entity_note_saves_without_scraping_and_dedups_by_source_ref(tmp_path, monkeypatch):
    monkeypatch.setenv("AMETHYST_HOME", str(tmp_path))
    reset_connection()
    _ = get_connection()

    payload = {
        "kind": "note",
        "title": "Photon Shaders",
        "text": "### What it does\nVolumetric lighting pack\n\nFrom: [Cinematic Visual Tools](https://example.com/post)",
        "notes": "### What it does\nVolumetric lighting pack\n\nFrom: [Cinematic Visual Tools](https://example.com/post)",
        "url": "https://modrinth.com/shader/photon",
        "source_ref": "entity:832351:photon shaders",
        "tags": ["shader", "minecraft"],
        "extra_data": {
            "source_ref": "entity:832351:photon shaders",
            "entity_type": "shader",
            "specs": {"version": "1.21.4", "compatibility": "Iris"},
            "links": [{"label": "modrinth.com", "url": "https://modrinth.com/shader/photon", "url_verified": True}],
            "parent_id": 832351,
            "parent_title": "Cinematic Visual Tools",
        },
    }

    with patch.object(LibraryService, "capture_url", new_callable=AsyncMock) as mock_capture:
        client = TestClient(app)
        resp1 = client.post("/api/library", json=payload)
        assert resp1.status_code == 201, resp1.text
        data1 = resp1.json()
        assert mock_capture.await_count == 0
        assert data1["kind"] == "note"
        assert data1["title"] == "Photon Shaders"
        assert data1["source_ref"] == "entity:832351:photon shaders"
        assert data1["already_logged"] is False
        extra1 = data1["extra_data"] if isinstance(data1["extra_data"], dict) else json.loads(data1["extra_data"])
        assert extra1["specs"]["version"] == "1.21.4"
        assert extra1["parent_title"] == "Cinematic Visual Tools"

        # Second POST with identical source_ref must return existing item idempotently
        resp2 = client.post("/api/library", json=payload)
        assert resp2.status_code == 201, resp2.text
        data2 = resp2.json()
        assert mock_capture.await_count == 0
        assert data2["id"] == data1["id"]
        assert data2["source_ref"] == "entity:832351:photon shaders"
        assert data2["already_logged"] is True
