"""Phase 9 tests: Concurrency Control, Rate Limiting, Retention Purge, Privacy Controls, and Link Unshortening."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from backend.api.main import app
from backend.library.enrich import _extractive_enrichment
from backend.library.enrichment.links_resolver import (
    INTERNAL_MEDIA_DOMAINS,
    SHORTENER_DOMAINS,
    resolve_links_and_entities,
    unshorten_url,
)
from backend.library.privacy import PrivacyManager, get_privacy_manager
from backend.library.providers.registry import ProviderRegistry
from backend.library.rate_limiter import RateLimiter, get_rate_limiter
from backend.library.store import LibraryStore
from backend.library.upkeep import hard_delete_item, purge_soft_deleted


@pytest.fixture(autouse=True)
def clean_singletons():
    get_rate_limiter().clear()
    get_privacy_manager().clear()
    yield
    get_rate_limiter().clear()
    get_privacy_manager().clear()


def test_if_match_concurrency_control(db):
    """Verify HTTP 412 Precondition Failed when ETag / If-Match does not match updated_at."""
    store = LibraryStore()
    item_id = store.create(
        url="https://example.com/etag-test",
        title="Original Title",
        kind="article",
    )
    # Set initial timestamp
    store.conn.execute("UPDATE library_items SET updated_at = '2026-01-01 12:00:00' WHERE id = ?", (item_id,))
    store.conn.commit()

    client = TestClient(app)

    # 1. Fetch item and check ETag header
    get_res = client.get(f"/api/library/{item_id}")
    assert get_res.status_code == 200
    etag = get_res.headers.get("ETag")
    assert etag == '"2026-01-01 12:00:00"'

    # 2. Update with matching ETag succeeds
    patch_res = client.patch(
        f"/api/library/{item_id}",
        json={"title": "Updated First Title"},
        headers={"If-Match": etag},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["title"] == "Updated First Title"
    new_etag = patch_res.headers.get("ETag")
    assert new_etag is not None
    assert new_etag != etag

    # 3. Update with stale ETag fails with 412 Precondition Failed
    stale_res = client.patch(
        f"/api/library/{item_id}",
        json={"title": "Conflicting Title"},
        headers={"If-Match": etag},
    )
    assert stale_res.status_code == 412
    assert "Precondition Failed" in stale_res.json()["detail"]

    # 4. Update with W/ weak prefix and stripped quotes also works if matching current
    weak_header = f"W/{new_etag}"
    weak_res = client.patch(
        f"/api/library/{item_id}",
        json={"title": "Weak Match Title"},
        headers={"If-Match": weak_header},
    )
    assert weak_res.status_code == 200
    assert weak_res.json()["title"] == "Weak Match Title"


def test_rate_limiter_sliding_window_and_retry_after():
    """Verify sliding-window limiter raises 429 with Retry-After header."""
    limiter = RateLimiter()

    # 2 requests allowed per window
    ok1, _ = limiter.check("test-key", max_requests=2, window_seconds=10.0)
    assert ok1 is True

    ok2, _ = limiter.check("test-key", max_requests=2, window_seconds=10.0)
    assert ok2 is True

    # 3rd request rejected
    ok3, retry_after = limiter.check("test-key", max_requests=2, window_seconds=10.0)
    assert ok3 is False
    assert 1 <= retry_after <= 10

    # Enforce raises HTTPException(429)
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as exc_info:
        limiter.enforce("test-key", max_requests=2, window_seconds=10.0)
    assert exc_info.value.status_code == 429
    assert exc_info.value.headers.get("Retry-After") == str(retry_after)


def test_endpoint_rate_limiting_detect(monkeypatch):
    """POST /api/library/detect triggers 429 when max threshold is exceeded."""
    client = TestClient(app)
    limiter = get_rate_limiter()

    # Artificially fill rate limit bucket to 60 hits
    for _ in range(60):
        limiter.check("detect", max_requests=60, window_seconds=60.0)

    res = client.post("/api/library/detect", json={"url": "https://example.com/throttled"})
    assert res.status_code == 429
    assert "Retry-After" in res.headers


def test_purge_soft_deleted_retention_and_disk_cleanup(db, tmp_path):
    """purge_soft_deleted removes records older than retention period and deletes disk files."""
    store = LibraryStore()

    # 1. Old soft-deleted item (> 30 days)
    old_file = tmp_path / "old_article.md"
    old_file.write_text("Old article text")
    old_thumb = tmp_path / "old_thumb.jpg"
    old_thumb.write_bytes(b"\xff\xd8\xff")

    item1_id = store.create(
        url="https://example.com/old-purged",
        title="Old Purged Item",
        kind="article",
    )
    store.update(item1_id, text_path=str(old_file), thumbnail_path=str(old_thumb))

    # Mark soft-deleted 40 days ago
    past_date = (datetime.now(timezone.utc) - timedelta(days=40)).isoformat()
    store.conn.execute("UPDATE library_items SET deleted_at = ? WHERE id = ?", (past_date, item1_id))
    store.conn.commit()

    # 2. Recently soft-deleted item (< 30 days)
    recent_file = tmp_path / "recent_article.md"
    recent_file.write_text("Recent article text")
    item2_id = store.create(
        url="https://example.com/recent-trash",
        title="Recent Trash Item",
        kind="article",
    )
    store.update(item2_id, text_path=str(recent_file))

    recent_date = (datetime.now(timezone.utc) - timedelta(days=5)).isoformat()
    store.conn.execute("UPDATE library_items SET deleted_at = ? WHERE id = ?", (recent_date, item2_id))
    store.conn.commit()

    assert old_file.exists()
    assert old_thumb.exists()
    assert recent_file.exists()

    # Run purge
    res = purge_soft_deleted(days=30, store=store)
    assert res["purged_items"] == 1
    assert res["purged_files"] >= 1

    # Old item and files are gone
    assert store.get(item1_id) is None
    assert not old_file.exists()
    assert not old_thumb.exists()

    # Recent item and file are preserved
    assert store.get(item2_id) is not None
    assert recent_file.exists()


def test_purge_endpoint(db):
    """POST /api/library/purge triggers upkeep successfully."""
    client = TestClient(app)
    res = client.post("/api/library/purge", json={"days": 30})
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert "purged_items" in data


def test_hard_delete_item_unlinks_disk_files(db, tmp_path):
    """hard_delete_item removes item and unlinks text, thumbnail, and media files."""
    store = LibraryStore()

    text_file = tmp_path / "sample.md"
    text_file.write_text("File content")
    thumb_file = tmp_path / "sample.jpg"
    thumb_file.write_bytes(b"\x00\x01\x02")

    item_id = store.create(
        url="https://example.com/hard-delete-me",
        title="To Be Deleted",
        kind="article",
    )
    store.update(item_id, text_path=str(text_file), thumbnail_path=str(thumb_file))

    assert text_file.exists()
    assert thumb_file.exists()

    ok = hard_delete_item(item_id, store=store)
    assert ok is True
    assert store.get(item_id) is None
    assert not text_file.exists()
    assert not thumb_file.exists()


@pytest.mark.asyncio
async def test_privacy_switches_and_disclosure_report():
    """Verify privacy capability disclosures and toggling provider switches."""
    client = TestClient(app)
    mgr = get_privacy_manager()

    # 1. Fetch privacy disclosures report
    res = client.get("/api/library/privacy")
    assert res.status_code == 200
    providers = res.json()["providers"]
    assert len(providers) >= 10

    tmdb = next((p for p in providers if p["provider"] == "tmdb"), None)
    assert tmdb is not None
    assert tmdb["name"] == "The Movie Database (TMDB)"
    assert tmdb["destination"] == "api.themoviedb.org"
    assert tmdb["enabled"] is True

    # 2. Toggle TMDB off
    toggle_res = client.patch("/api/library/privacy/tmdb", json={"enabled": False})
    assert toggle_res.status_code == 200
    assert toggle_res.json()["enabled"] is False
    assert mgr.is_enabled("tmdb") is False

    # 3. Provider lookup blocks outbound network calls when disabled
    reg = ProviderRegistry.get_instance()
    lookup_res = await reg.lookup("tmdb", "550")
    assert lookup_res.get("blocked_by_privacy") is True

    # 4. Toggle TMDB back on
    toggle_back = client.patch("/api/library/privacy/tmdb", json={"enabled": True})
    assert toggle_back.status_code == 200
    assert toggle_back.json()["enabled"] is True
    assert mgr.is_enabled("tmdb") is True


def test_provider_metrics_endpoint():
    """GET /api/library/providers/metrics returns health and cache stats."""
    client = TestClient(app)
    res = client.get("/api/library/providers/metrics")
    assert res.status_code == 200
    data = res.json()
    assert "health" in data
    assert "cache" in data
    assert "size" in data["cache"]


@pytest.mark.asyncio
async def test_link_unshortening_and_outbound_filtering():
    """Verify shortlinks unshorten to real targets and internal CDN links are filtered."""
    # 1. Verify domains categorization
    assert "t.co" in SHORTENER_DOMAINS
    assert "bit.ly" in SHORTENER_DOMAINS
    assert "video.twimg.com" in INTERNAL_MEDIA_DOMAINS
    assert "pbs.twimg.com" in INTERNAL_MEDIA_DOMAINS

    # 2. Mock unshorten_url
    async def mock_unshorten(url, client=None):
        if "t.co/JWsZe5XAoc" in url:
            return "https://chatcn.dev/docs/icons"
        return url

    with patch("backend.library.enrichment.links_resolver.unshorten_url", side_effect=mock_unshorten):
        text = (
            "say hi to the new chatcn icons https://t.co/JWsZe5XAoc "
            "and check media https://video.twimg.com/amplify_video/123/vid/avc.mp4 "
            "and tweet https://x.com/AadiChowdhury/status/12345"
        )
        urls = [
            "https://t.co/JWsZe5XAoc",
            "https://video.twimg.com/amplify_video/123/vid/avc.mp4",
            "https://x.com/AadiChowdhury/status/12345",
        ]
        resolved = await resolve_links_and_entities(urls=urls, named_entities=[], source_text=text)

        # The external outbound reference should be chatcn.dev/docs/icons
        out_urls = [r["url"] for r in resolved]
        assert "https://chatcn.dev/docs/icons" in out_urls

        # Internal media CDNs and self tweet status links must be filtered out
        assert not any("video.twimg.com" in u for u in out_urls)
        assert not any("x.com/AadiChowdhury/status" in u for u in out_urls)

        # Kind should be detected as tool or article
        chatcn_ref = next(r for r in resolved if "chatcn.dev" in r["url"])
        assert chatcn_ref["type"] in ("tool", "article")


def test_extractive_summary_no_executive_overview_duplication():
    """Verify extractive fallback never injects 'Executive Overview:' and deduplicates takeaways."""
    short_content = "say hi to the new chatcn icons 1,122 -> 2,417 from everyday UI to agents, evals and voice."

    # Using extractive enrichment
    result = _extractive_enrichment(short_content, title="New Chatcn Icons", kind="article")
    assert result is not None
    summary_text = result.summary
    assert summary_text is not None

    # Must NOT contain synthetic "Executive Overview:" prefix
    assert "Executive Overview:" not in summary_text

    # Takeaways must NOT duplicate the overview narrative
    if "Key Takeaways:" in summary_text:
        takeaway_block = summary_text.split("Key Takeaways:")[1]
        assert "say hi to the new chatcn icons" not in takeaway_block
