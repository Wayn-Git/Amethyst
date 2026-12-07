import pytest
from starlette.testclient import TestClient
from backend.api.main import app


@pytest.fixture
def client():
    return TestClient(app)


def test_cors_chrome_extension_preflight(client):
    origin = "chrome-extension://nmgcefdhjpjefhgcpocffdlibknajbmj"
    headers = {
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
    }
    response = client.options("/api/library", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin
    assert "POST" in response.headers.get("access-control-allow-methods", "")


def test_cors_firefox_extension_preflight(client):
    origin = "moz-extension://4b4b4b4b-4b4b-4b4b-4b4b-4b4b4b4b4b4b"
    headers = {
        "Origin": origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
    }
    response = client.options("/api/library", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin


def test_cors_chrome_extension_delete_preflight(client):
    origin = "chrome-extension://nmgcefdhjpjefhgcpocffdlibknajbmj"
    headers = {
        "Origin": origin,
        "Access-Control-Request-Method": "DELETE",
        "Access-Control-Request-Headers": "content-type,authorization",
    }
    response = client.options("/api/library/1", headers=headers)
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == origin
    assert "DELETE" in response.headers.get("access-control-allow-methods", "")


def test_extension_capture_collection_tags_and_undo(tmp_path, monkeypatch):
    from backend.db.connection import reset_connection
    from backend.library.service import LibraryService

    isolated_home = tmp_path / "isolated-amethyst-home"
    isolated_home.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("AMETHYST_HOME", str(isolated_home))
    monkeypatch.setattr(LibraryService, "_enrich_later", lambda self, item_id: None)
    reset_connection()
    try:
        client = TestClient(app)
        create_resp = client.post(
            "/api/library",
            json={
                "title": "Saved selection",
                "kind": "note",
                "text": "Design notes from extension capture",
                "tags": ["design"],
                "collection": "Reading",
            },
        )
        assert create_resp.status_code == 201
        created = create_resp.json()
        assert isinstance(created.get("id"), int) and created["id"] > 0
        assert "design" in (created.get("tags") or [])

        lists_resp = client.get("/api/library/lists")
        assert lists_resp.status_code == 200
        lists = lists_resp.json()
        assert any(lst.get("title") == "Reading" for lst in lists)

        item_id = created["id"]
        delete_resp = client.delete(f"/api/library/{item_id}")
        assert delete_resp.status_code == 200
        assert delete_resp.json().get("status") == "deleted"

        get_after = client.get(f"/api/library/{item_id}")
        assert get_after.status_code == 404
    finally:
        reset_connection()


def test_extension_selection_captures_preserve_text_extra_data_and_allow_multiple_per_url(
    tmp_path, monkeypatch
):
    from backend.db.connection import reset_connection
    from backend.library.service import LibraryService

    isolated_home = tmp_path / "isolated-amethyst-selection"
    isolated_home.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("AMETHYST_HOME", str(isolated_home))
    monkeypatch.setattr(LibraryService, "_enrich_later", lambda self, item_id: None)
    reset_connection()
    try:
        client = TestClient(app)
        source_url = "http://localhost:5173/essays/quiet"
        payload_one = {
            "kind": "note",
            "title": "Why quiet software wins",
            "text": f"> First selected passage.\n\nSource: [Why quiet software wins]({source_url})",
            "notes": f"Captured highlight from {source_url}",
            "tags": ["highlight"],
            "extra_data": {
                "capture_mode": "highlight",
                "source_url": source_url,
                "source_title": "Why quiet software wins",
                "site_name": "localhost",
                "selection_text": "First selected passage.",
            },
        }
        payload_two = {
            "kind": "note",
            "title": "Why quiet software wins",
            "text": f"> Second selected passage.\n\nSource: [Why quiet software wins]({source_url})",
            "notes": f"Captured highlight from {source_url}",
            "tags": ["highlight"],
            "extra_data": {
                "capture_mode": "highlight",
                "source_url": source_url,
                "source_title": "Why quiet software wins",
                "site_name": "localhost",
                "selection_text": "Second selected passage.",
            },
        }

        resp1 = client.post("/api/library", json=payload_one)
        assert resp1.status_code == 201, resp1.text
        item1 = resp1.json()
        assert item1.get("already_logged") is False
        assert "First selected passage." in (item1.get("content") or "")
        assert "First selected passage." in (item1.get("excerpt") or "")
        assert item1.get("extra_data", {}).get("capture_mode") == "highlight"
        assert item1.get("extra_data", {}).get("selection_text") == "First selected passage."

        resp2 = client.post("/api/library", json=payload_two)
        assert resp2.status_code == 201, resp2.text
        item2 = resp2.json()
        assert item2.get("already_logged") is False
        assert item2["id"] != item1["id"]
        assert "Second selected passage." in (item2.get("content") or "")
        assert item2.get("extra_data", {}).get("selection_text") == "Second selected passage."

        del_resp = client.delete(f"/api/library/{item2['id']}")
        assert del_resp.status_code == 200
        assert client.get(f"/api/library/{item2['id']}").status_code == 404
        assert client.get(f"/api/library/{item1['id']}").status_code == 200
    finally:
        reset_connection()
