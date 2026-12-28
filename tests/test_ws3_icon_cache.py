"""Tests and cold-vs-warm benchmarks for WS3 icon lookup & caching in backend/remote/system.py."""

from __future__ import annotations

import os
import time
from pathlib import Path

from backend.remote import system
from backend.remote.router import router as remote_router
from fastapi import FastAPI
from fastapi.testclient import TestClient


def test_simple_icons_resolves_from_apps_web_node_modules():
    system.clear_icon_cache()
    icons_dir = Path(system._SIMPLE_ICONS_DIR)
    assert icons_dir.is_dir(), f"Expected simple-icons directory at {icons_dir}"

    for name in ("1password", "vercel", "anthropic"):
        resolved = system.find_application_icon_path(name)
        assert resolved is not None, f"Expected simple-icons icon for {name}"
        assert resolved.endswith(f"{name}.svg")
        assert os.path.isfile(resolved)


def test_icon_lookup_security_and_invalid_inputs():
    system.clear_icon_cache()
    assert system.find_application_icon_path("") is None
    assert system.find_application_icon_path("   ") is None
    assert system.find_application_icon_path("../etc/passwd") is None
    assert system.find_application_icon_path("/nonexistent/absolute/path/icon.png") is None


def test_usr_share_index_walked_once_across_distinct_misses(monkeypatch, tmp_path):
    system.clear_icon_cache()
    fake_root = tmp_path / "icons"
    (fake_root / "hicolor" / "scalable" / "apps").mkdir(parents=True)
    sample_svg = fake_root / "hicolor" / "scalable" / "apps" / "ws3-sample-app.svg"
    sample_svg.write_text("<svg/>", encoding="utf-8")

    walk_calls = 0
    real_walk = os.walk

    def counting_walk(top, *args, **kwargs):
        nonlocal walk_calls
        if str(top) == "/usr/share/icons":
            walk_calls += 1
            return real_walk(str(fake_root), *args, **kwargs)
        return real_walk(top, *args, **kwargs)

    monkeypatch.setattr(system.os, "walk", counting_walk)
    monkeypatch.setattr(
        system.os.path,
        "isdir",
        lambda p: True if str(p) == "/usr/share/icons" else os.path.exists(p),
    )

    # First miss builds /usr/share/icons index once
    assert system.find_application_icon_path("ws3-missing-one") is None
    # Subsequent distinct miss + hit reuse the cached index without re-walking
    assert system.find_application_icon_path("ws3-missing-two") is None
    found = system.find_application_icon_path("ws3-sample-app")
    assert found == str(sample_svg)
    assert walk_calls == 1

    # Clearing cache allows fresh walk
    system.clear_icon_cache()
    assert system.find_application_icon_path("ws3-missing-three") is None
    assert walk_calls == 2


def test_icon_cache_cold_vs_warm_speedup_and_negative_cache():
    system.clear_icon_cache()
    # Warm up index on a cold miss
    t0 = time.perf_counter()
    first = system.find_application_icon_path("nonexistent-ws3-bench-app-alpha")
    cold_ms = (time.perf_counter() - t0) * 1000.0
    assert first is None

    # Second distinct miss should use indexed cache (no recursive re-walk)
    t1 = time.perf_counter()
    second = system.find_application_icon_path("nonexistent-ws3-bench-app-beta")
    indexed_miss_ms = (time.perf_counter() - t1) * 1000.0
    assert second is None

    # Repeated warm calls should hit O(1) result cache
    t2 = time.perf_counter()
    for _ in range(50):
        assert system.find_application_icon_path("nonexistent-ws3-bench-app-alpha") is None
    warm_50_ms = (time.perf_counter() - t2) * 1000.0
    warm_per_call_ms = warm_50_ms / 50.0

    # Warm hit on simple-icons
    t3 = time.perf_counter()
    assert system.find_application_icon_path("1password") is not None
    si_cold_ms = (time.perf_counter() - t3) * 1000.0

    t4 = time.perf_counter()
    for _ in range(50):
        assert system.find_application_icon_path("1password") is not None
    si_warm_per_call_ms = ((time.perf_counter() - t4) * 1000.0) / 50.0

    print(
        f"\n[WS3 Icon Cache Benchmark] cold_miss={cold_ms:.2f}ms, "
        f"indexed_distinct_miss={indexed_miss_ms:.3f}ms, "
        f"warm_negative={warm_per_call_ms:.4f}ms, "
        f"simple_icons_cold={si_cold_ms:.3f}ms, simple_icons_warm={si_warm_per_call_ms:.4f}ms"
    )
    assert warm_per_call_ms < 0.25
    assert indexed_miss_ms < max(15.0, cold_ms * 0.25)


def test_remote_applications_icon_endpoint_serves_simple_icon():
    system.clear_icon_cache()
    app = FastAPI()
    app.include_router(remote_router)
    client = TestClient(app)

    res = client.get("/api/remote/applications/icon", params={"name": "1password"})
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("image/svg+xml")
    assert "max-age=86400" in res.headers.get("cache-control", "")

    missing = client.get(
        "/api/remote/applications/icon",
        params={"name": "nonexistent-ws3-bench-app-alpha"},
    )
    assert missing.status_code == 404
