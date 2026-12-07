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
    allow_methods = response.headers.get("access-control-allow-methods", "")
    assert "DELETE" in allow_methods or "*" in allow_methods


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
        titles = [item.get("title") for item in lists_resp.json()]
        assert "Reading" in titles

        tags_resp = client.get("/api/library/tags")
        assert tags_resp.status_code == 200
        tag_names = [t.get("name") for t in tags_resp.json().get("tags", [])]
        assert "design" in tag_names

        item_id = created["id"]
        delete_resp = client.delete(f"/api/library/{item_id}")
        assert delete_resp.status_code == 200

        after_delete = client.get(f"/api/library/{item_id}")
        assert after_delete.status_code == 404
    finally:
        reset_connection()


def test_extension_selection_captures_preserve_text_and_allow_multiple_per_url(
    tmp_path, monkeypatch
):
    from backend.db.connection import reset_connection
    from backend.library.service import LibraryService

    isolated_home = tmp_path / "isolated-amethyst-home"
    isolated_home.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("AMETHYST_HOME", str(isolated_home))
    monkeypatch.setattr(LibraryService, "_enrich_later", lambda self, item_id: None)
    reset_connection()
    try:
        client = TestClient(app)
        page_url = "http://localhost:5173/essays/quiet"
        first_payload = {
            "title": "Highlight: Why quiet software wins",
            "kind": "note",
            "text": f"> First highlighted passage.\n\nSource: [Why quiet software wins]({page_url})",
            "notes": f"Captured highlight from {page_url}",
            "tags": ["design", "highlight"],
            "extra_data": {
                "capture_mode": "highlight",
                "source_url": page_url,
                "source_title": "Why quiet software wins",
                "site_name": "Example Journal",
                "selection_text": "First highlighted passage.",
            },
        }
        second_payload = {
            "title": "Quote: Why quiet software wins",
            "kind": "note",
            "text": f"> Second quoted passage.\n\nSource: [Why quiet software wins]({page_url})",
            "notes": f"Captured quote from {page_url}",
            "tags": ["essays", "quote"],
            "extra_data": {
                "capture_mode": "quote",
                "source_url": page_url,
                "source_title": "Why quiet software wins",
                "site_name": "Example Journal",
                "selection_text": "Second quoted passage.",
            },
        }

        first_resp = client.post("/api/library", json=first_payload)
        assert first_resp.status_code == 201
        first = first_resp.json()
        assert first.get("already_logged") is False
        assert first.get("kind") == "note"
        assert "First highlighted passage." in (first.get("content") or first.get("text") or "")

        second_resp = client.post("/api/library", json=second_payload)
        assert second_resp.status_code == 201
        second = second_resp.json()
        assert second.get("already_logged") is False
        assert second["id"] != first["id"]
        assert "Second quoted passage." in (second.get("content") or second.get("text") or "")

        undo_resp = client.delete(f"/api/library/{second['id']}")
        assert undo_resp.status_code == 200

        assert client.get(f"/api/library/{second['id']}").status_code == 404
        assert client.get(f"/api/library/{first['id']}").status_code == 200
    finally:
        reset_connection()
