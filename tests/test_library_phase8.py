"""Phase 8 tests: Saving, Share Confirmation, Live Events, and Failure Reason Codes."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import pytest
from fastapi.testclient import TestClient

from backend.api.main import app
from backend.library.capture_jobs import (
    classify_failure_reason,
    get_capture_tracker,
    REASON_BLOCKED,
    REASON_LOGIN_REQUIRED,
    REASON_NETWORK,
    REASON_UNSUPPORTED,
)
from backend.library.events import get_event_bus
from backend.library.service import LibraryService
from backend.library.store import LibraryStore


@pytest.fixture(autouse=True)
def clean_singletons():
    get_capture_tracker().clear()
    get_event_bus().clear()
    yield
    get_capture_tracker().clear()
    get_event_bus().clear()


def test_failure_reason_classifier():
    """Verify classification into login_required, blocked, network, and unsupported."""
    assert classify_failure_reason("HTTP 401 Unauthorized: please log in") == REASON_LOGIN_REQUIRED
    assert classify_failure_reason("Instagram requires login to view reel") == REASON_LOGIN_REQUIRED
    assert classify_failure_reason("Article is behind a paywall") == REASON_LOGIN_REQUIRED

    assert classify_failure_reason("UnsafeURL: 127.0.0.1 is a loopback address") == REASON_BLOCKED
    assert classify_failure_reason("HTTP 403 Forbidden Cloudflare bot challenge") == REASON_BLOCKED
    assert classify_failure_reason("Capture denied by permission policy") == REASON_BLOCKED

    assert classify_failure_reason("httpx.ConnectTimeout: timed out connecting to server") == REASON_NETWORK
    assert classify_failure_reason("Connection refused by peer") == REASON_NETWORK
    assert classify_failure_reason("DNS name resolution failure") == REASON_NETWORK

    assert classify_failure_reason("Invalid URL scheme ftp://") == REASON_UNSUPPORTED
    assert classify_failure_reason(None) == REASON_UNSUPPORTED


def test_detect_endpoint_returns_required_fields(db, monkeypatch):
    """Detection endpoint returns type, confidence, title, collection_suggestion, already_saved, and existing_item."""
    async def fake_fetch(u):
        from backend.web.reader import FetchedPage
        return FetchedPage(url=u, final_url=u, title="Calculus and Linear Algebra", text="Math textbook", site="openlibrary.org")

    monkeypatch.setattr("backend.web.reader.fetch_readable", fake_fetch)

    client = TestClient(app)
    res = client.post("/api/library/detect", json={"url": "https://openlibrary.org/books/OL123M"})
    assert res.status_code == 200
    data = res.json()

    assert data["type"] == "book"
    assert data["detected_kind"] == "book"
    assert isinstance(data["confidence"], float)
    assert 0.0 <= data["confidence"] <= 1.0
    assert data["title"] == "Calculus and Linear Algebra"
    assert "collection_suggestion" in data
    assert data["collection_suggestion"] is not None
    assert data["already_saved"] is False
    assert data["existing_item"] is None


def test_detect_endpoint_detects_duplicate_and_returns_existing_item(db, monkeypatch):
    """When a URL is already in the library, detect returns already_saved=True and existing_item dict."""
    store = LibraryStore()
    item_id = store.create(kind="article", title="Already Stored Article", url="https://example.com/already-stored")

    client = TestClient(app)
    res = client.post("/api/library/detect", json={"url": "https://example.com/already-stored"})
    assert res.status_code == 200
    data = res.json()

    assert data["already_saved"] is True
    assert data["exists"] is True
    assert data["existing_item"] is not None
    assert data["existing_item"]["id"] == item_id
    assert data["existing_item"]["title"] == "Already Stored Article"


def test_mobile_capture_outcomes_saved_and_duplicate(db):
    """GET /api/mobile/captures/{job_id} returns {outcome: saved | duplicate | failed, item_id, reason}."""
    tracker = get_capture_tracker()
    client = TestClient(app)

    # 1. Saved outcome
    tracker.create_job(url="https://example.com/saved", job_id="job-saved-1")
    tracker.complete_job("job-saved-1", outcome="saved", item_id=42)

    res1 = client.get("/api/mobile/captures/job-saved-1")
    assert res1.status_code == 200
    assert res1.json() == {"outcome": "saved", "item_id": 42, "reason": None}

    # 2. Duplicate outcome
    tracker.create_job(url="https://example.com/dup", job_id="job-dup-1")
    tracker.complete_job("job-dup-1", outcome="duplicate", item_id=88, reason="already_saved")

    res2 = client.get("/api/mobile/captures/job-dup-1")
    assert res2.status_code == 200
    assert res2.json() == {"outcome": "duplicate", "item_id": 88, "reason": "already_saved"}


def test_mobile_capture_outcomes_failed_reasons(db):
    """GET /api/mobile/captures/{job_id} returns outcome=failed with classified reason code."""
    tracker = get_capture_tracker()
    client = TestClient(app)

    # Blocked link
    tracker.create_job(url="http://127.0.0.1:8000/admin", job_id="job-blocked")
    tracker.complete_job("job-blocked", outcome="failed", error="UnsafeURL private loopback blocked")
    res_b = client.get("/api/mobile/captures/job-blocked")
    assert res_b.status_code == 200
    assert res_b.json() == {"outcome": "failed", "item_id": None, "reason": "blocked"}

    # Login required
    tracker.create_job(url="https://nytimes.com/paywalled", job_id="job-login")
    tracker.complete_job("job-login", outcome="failed", error="HTTP 401 Unauthorized: paywall login required")
    res_l = client.get("/api/mobile/captures/job-login")
    assert res_l.status_code == 200
    assert res_l.json() == {"outcome": "failed", "item_id": None, "reason": "login_required"}

    # Network error
    tracker.create_job(url="https://flaky-server.xyz", job_id="job-net")
    tracker.complete_job("job-net", outcome="failed", error="httpx.ConnectTimeout: timed out connecting")
    res_n = client.get("/api/mobile/captures/job-net")
    assert res_n.status_code == 200
    assert res_n.json() == {"outcome": "failed", "item_id": None, "reason": "network"}


def test_library_events_polling_fallback(db):
    """GET /api/library/events?poll=1 returns recent events as JSON."""
    bus = get_event_bus()
    bus.publish("item_created", item_id=101, status="received", data={"title": "Test 101"})
    bus.publish("item_ready", item_id=101, status="ready", data={"title": "Test 101"})

    client = TestClient(app)
    res = client.get("/api/library/events?poll=1&since=0")
    assert res.status_code == 200
    payload = res.json()
    assert "events" in payload
    assert len(payload["events"]) == 2
    assert payload["events"][0]["item_id"] == 101
    assert payload["events"][0]["status"] == "received"
    assert payload["events"][1]["status"] == "ready"


def test_library_events_sse_stream_format(db):
    """GET /api/library/events provides SSE text/event-stream content."""
    bus = get_event_bus()
    ev = bus.publish("item_created", item_id=202, status="received", data={"title": "Live Item"})

    sse_text = ev.to_sse()
    assert sse_text.startswith(f"id: {ev.id}\n")
    assert "event: item_created\n" in sse_text
    assert '"item_id": 202' in sse_text
    assert '"status": "received"' in sse_text


@pytest.mark.asyncio
async def test_stage_skeleton_creates_instant_card(db, monkeypatch):
    """Clipboard / share-sheet saves create skeleton item first and return immediately."""
    async def slow_fetch(u):
        await asyncio.sleep(5)  # Simulate slow network
        from backend.web.reader import FetchedPage
        return FetchedPage(url=u, final_url=u, title="Slow Title", text="Slow text", site="example.com")

    monkeypatch.setattr("backend.web.reader.fetch_readable", slow_fetch)

    service = LibraryService()
    captured = await service.stage_skeleton("https://example.com/fast-card", title="Fast Draft")

    assert captured.already_logged is False
    assert captured.item["id"] is not None
    assert captured.item["status"] == "received"
    assert captured.item["title"] == "Fast Draft"

    # Confirm item exists in database immediately
    stored = service.store.get(captured.item["id"])
    assert stored is not None
    assert stored["status"] == "received"


@pytest.mark.asyncio
async def test_post_library_supports_fast_skeleton_creation(db):
    """POST /api/library with fast=True creates skeleton row immediately."""
    client = TestClient(app)
    res = client.post("/api/library", json={
        "url": "https://example.com/quick-share-link",
        "title": "Quick Link",
        "fast": True,
    })
    assert res.status_code == 201
    data = res.json()
    assert data["id"] is not None
    assert data["title"] == "Quick Link"
    assert data["status"] in ("received", "processing", "ready")


def test_retry_failed_capture_job(db, monkeypatch):
    """POST /api/library/captures/{job_id}/retry re-attempts capture."""
    async def successful_fetch(u):
        from backend.web.reader import FetchedPage
        return FetchedPage(url=u, final_url=u, title="Recovered Title", text="Good text", site="example.com")

    monkeypatch.setattr("backend.web.reader.fetch_readable", successful_fetch)

    tracker = get_capture_tracker()
    tracker.create_job(url="https://example.com/failed-then-retried", title="Retry Me", job_id="job-retry-1")
    tracker.complete_job("job-retry-1", outcome="failed", error="httpx.ConnectTimeout: timed out")

    client = TestClient(app)
    res = client.post("/api/library/captures/job-retry-1/retry")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "retried"
    assert data["outcome"] == "saved"
    assert data["item_id"] is not None

