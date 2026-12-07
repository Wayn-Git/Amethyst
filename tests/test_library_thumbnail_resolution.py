"""Regression tests for full-resolution detail thumbnails and cache invalidation."""

from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.api.main import app
from backend.db.connection import get_connection
from backend.library.service import LibraryService
from backend.library.store import LibraryStore, opt_thumbnail_path, thumbnail_path
from backend.media.reel import _to_reel


def test_thumbnail_endpoint_serves_full_res_and_invalidates_stale_opt(db):
    conn = get_connection()
    store = LibraryStore(conn)
    item_id = store.create(title="High-Res Reel", kind="video", url="https://instagram.com/reel/xyz/")

    orig_path = thumbnail_path(item_id)
    orig_path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (1080, 1920), (20, 40, 80)).save(orig_path, "JPEG")
    store.update(item_id, thumbnail_path=str(orig_path))

    client = TestClient(app)

    # Default card mode downscales to <= 640
    card_res = client.get(f"/api/library/{item_id}/thumbnail")
    assert card_res.status_code == 200
    card_img = Image.open(io.BytesIO(card_res.content))
    assert max(card_img.size) <= 640

    # Detail mode (?size=full) serves full resolution without 640px downscale
    full_res = client.get(f"/api/library/{item_id}/thumbnail?size=full")
    assert full_res.status_code == 200
    full_img = Image.open(io.BytesIO(full_res.content))
    assert full_img.size == (1080, 1920)

    # Overwriting original thumbnail (e.g. high-res provider cover after enrichment)
    # must invalidate stale opt_thumbnail_path cache.
    Image.new("RGB", (1200, 1800), (220, 20, 20)).save(orig_path, "JPEG")
    import os
    future_ts = opt_thumbnail_path(item_id).stat().st_mtime + 10
    os.utime(orig_path, (future_ts, future_ts))

    refreshed_card = client.get(f"/api/library/{item_id}/thumbnail")
    assert refreshed_card.status_code == 200
    refreshed_img = Image.open(io.BytesIO(refreshed_card.content))
    r, g, b = refreshed_img.getpixel((10, 10))
    assert r > 180 and g < 60 and b < 60

    refreshed_full = client.get(f"/api/library/{item_id}/thumbnail?size=full")
    assert refreshed_full.status_code == 200
    assert Image.open(io.BytesIO(refreshed_full.content)).size == (1200, 1800)


@pytest.mark.asyncio
async def test_save_thumb_removes_stale_opt_cache(db, monkeypatch):
    conn = get_connection()
    store = LibraryStore(conn)
    service = LibraryService(store)
    item_id = store.create(title="Thumb Invalidator", kind="movie", url="https://instagram.com/reel/abc/")

    opt_path = opt_thumbnail_path(item_id)
    opt_path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (150, 150), (10, 10, 10)).save(opt_path, "JPEG")
    assert opt_path.is_file()

    buf = io.BytesIO()
    Image.new("RGB", (1000, 1500), (30, 140, 220)).save(buf, "JPEG")
    img_bytes = buf.getvalue()

    class _FakeResp:
        status_code = 200
        content = img_bytes

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            return _FakeResp()

    import httpx
    monkeypatch.setattr(httpx, "AsyncClient", _FakeClient)

    await service._save_thumb(item_id, "https://example.com/poster-large.jpg")
    assert not opt_path.exists()
    assert thumbnail_path(item_id).is_file()


def test_to_reel_picks_highest_resolution_thumbnail():
    info = {
        "webpage_url": "https://www.instagram.com/reel/XYZ/",
        "description": "Top movies",
        "thumbnail": "https://cdn.example.com/150x150.jpg",
        "thumbnails": [
            {"url": "https://cdn.example.com/150x150.jpg", "width": 150, "height": 150},
            {"url": "https://cdn.example.com/1080x1920.jpg", "width": 1080, "height": 1920},
            {"url": "https://cdn.example.com/640x1136.jpg", "width": 640, "height": 1136},
        ],
    }
    reel = _to_reel("https://www.instagram.com/reel/XYZ/", info, None, None)
    assert reel.thumbnail_url == "https://cdn.example.com/1080x1920.jpg"
    assert reel.slide_urls[0] == "https://cdn.example.com/1080x1920.jpg"


def test_to_reel_picks_full_res_instagram_carousel_slides_without_width_height():
    raw_info = {
        "_type": "playlist",
        "description": "5 books to read",
        "entries": [
            {
                "thumbnails": [
                    {"url": "https://cdn.example.com/v/img1.jpg?stp=c0.180.1440.1440a_dst-jpg_e35_s150x150_tt6"},
                    {"url": "https://cdn.example.com/v/img1.jpg?stp=dst-jpg_e35_p640x640_tt6"},
                    {"url": "https://cdn.example.com/v/img1.jpg?stp=dst-jpg_e35_p1080x1080_tt6"},
                    {"url": "https://cdn.example.com/v/img1.jpg?stp=dst-jpg_e35_tt6"},
                ]
            },
            {
                "thumbnails": [
                    {"url": "https://cdn.example.com/v/img2.webp?stp=c0.240.1440.1440a_dst-webp_s150x150"},
                    {"url": "https://cdn.example.com/v/img2.webp?stp=dst-webp_p1080x1080"},
                    {"url": "https://cdn.example.com/v/img2.webp"},
                ]
            },
        ],
    }
    reel = _to_reel("https://www.instagram.com/p/ABC/", raw_info["entries"][0], raw_info, None)
    assert reel.slide_urls == [
        "https://cdn.example.com/v/img1.jpg?stp=dst-jpg_e35_tt6",
        "https://cdn.example.com/v/img2.webp",
    ]
    assert reel.thumbnail_url == "https://cdn.example.com/v/img1.jpg?stp=dst-jpg_e35_tt6"


def test_thumbnail_endpoint_handles_sqlite_row_without_file_on_disk(db, monkeypatch):
    """Critical #1: missing file on disk must redirect to YouTube/http thumb, not crash Row.get()."""
    async def _no_fetch(self, item_id):
        return False

    monkeypatch.setattr(LibraryService, "fetch_thumbnail_for_item", _no_fetch)

    conn = get_connection()
    store = LibraryStore(conn)
    item_id = store.create(
        title="YouTube No Local Thumb",
        kind="video",
        url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    )
    client = TestClient(app)
    res = client.get(f"/api/library/{item_id}/thumbnail", follow_redirects=False)
    assert res.status_code == 307
    assert "img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg" in res.headers["location"]
