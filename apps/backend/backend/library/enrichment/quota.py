"""Shared quota circuit-breaker for Library enrichment, vision, and summarization.

Prevents the background sweep runner and multi-slide/multi-candidate fallbacks
from repeatedly hammering Gemini/LLM providers after HTTP 429 / RESOURCE_EXHAUSTED
daily or per-minute quota exhaustion, and surfaces the latest quota error to the
Desktop/Mobile Library UI via `/api/library/keys`.
"""
from __future__ import annotations

import re
import threading
import time
from typing import Any

_LOCK = threading.Lock()
_MODEL_COOLDOWNS: dict[str, float] = {}
_SWEEP_PAUSED_UNTIL: float = 0.0
_LAST_QUOTA_ERROR: dict[str, Any] | None = None

DEFAULT_QUOTA_COOLDOWN_SECONDS = 1800.0  # 30 minutes


def is_quota_error(exc_or_msg: Any) -> bool:
    """Return True when an exception or message indicates API quota/rate exhaustion."""
    if exc_or_msg is None:
        return False
    text = str(exc_or_msg)
    if not text:
        return False
    low = text.lower()
    return (
        "resource_exhausted" in low
        or "quotaexceeded" in low
        or "generate_content_free_tier_requests" in low
        or "quota exceeded" in low
        or "exceeded your current quota" in low
        or "rate limit exceeded" in low
        or bool(re.search(r"\bstatus[=:\s]+429\b|\bcode[\"':\s]+429\b|\bhttp\s*429\b|\b429\b", low))
    )


def extract_quota_reason(exc_or_msg: Any, model: str | None = None) -> str:
    """Produce a concise single-line user-facing description from raw 429 payloads."""
    raw = str(exc_or_msg or "").strip()
    detected_model = model
    if not detected_model:
        m_model = re.search(r"model:\s*([a-zA-Z0-9._-]+)", raw)
        if m_model:
            detected_model = m_model.group(1)
    m_limit = re.search(r"limit:\s*(\d+)", raw)
    m_metric = re.search(r"generate_content_free_tier_requests|free_tier", raw, re.IGNORECASE)
    if m_metric and m_limit:
        mod_part = f" ({detected_model})" if detected_model else ""
        return (
            f"Gemini free-tier daily quota exceeded{mod_part}: {m_limit.group(1)} requests/day limit reached. "
            "Auto-enrichment paused."
        )
    if "quota exceeded" in raw.lower() or "resource_exhausted" in raw.lower():
        mod_part = f" ({detected_model})" if detected_model else ""
        return f"Gemini API quota exceeded (429 RESOURCE_EXHAUSTED){mod_part}. Auto-enrichment paused."
    if raw:
        clean = re.sub(r"\s+", " ", raw)
        return clean[:240]
    return "API quota exceeded (429). Auto-enrichment paused."


def is_model_quota_exhausted(model: str | None) -> bool:
    """Return True if *model* is currently inside a 429 cooldown window."""
    if not model:
        return False
    now = time.monotonic()
    with _LOCK:
        deadline = _MODEL_COOLDOWNS.get(model, 0.0)
        if deadline > now:
            return True
        if model in _MODEL_COOLDOWNS:
            _MODEL_COOLDOWNS.pop(model, None)
        return False


def record_quota_exhausted(
    model: str | None = None,
    message: Any = "",
    provider: str = "google",
    cooldown: float = DEFAULT_QUOTA_COOLDOWN_SECONDS,
) -> str:
    """Record model quota exhaustion and store a clean user-facing summary."""
    global _LAST_QUOTA_ERROR
    now_m = time.monotonic()
    now_wall = time.time()
    reason = extract_quota_reason(message, model=model)
    with _LOCK:
        if model:
            _MODEL_COOLDOWNS[model] = max(_MODEL_COOLDOWNS.get(model, 0.0), now_m + float(cooldown))
        _LAST_QUOTA_ERROR = {
            "provider": provider or "google",
            "model": model,
            "message": reason,
            "recorded_at": now_wall,
            "cooldown_seconds": int(cooldown),
        }
    return reason


def pause_sweep(
    message: Any = "",
    *,
    model: str | None = None,
    provider: str = "google",
    cooldown: float = DEFAULT_QUOTA_COOLDOWN_SECONDS,
) -> str:
    """Pause automatic background enrichment sweeps for *cooldown* seconds."""
    global _SWEEP_PAUSED_UNTIL
    reason = record_quota_exhausted(model=model, message=message, provider=provider, cooldown=cooldown)
    now_m = time.monotonic()
    with _LOCK:
        _SWEEP_PAUSED_UNTIL = max(_SWEEP_PAUSED_UNTIL, now_m + float(cooldown))
    return reason


def is_sweep_paused() -> bool:
    """Return True if background enrichment sweeps are paused due to quota."""
    now_m = time.monotonic()
    with _LOCK:
        return _SWEEP_PAUSED_UNTIL > now_m


def record_model_success(model: str | None = None) -> None:
    """Clear active sweep pause when an enrichment call succeeds cleanly."""
    global _SWEEP_PAUSED_UNTIL, _LAST_QUOTA_ERROR
    with _LOCK:
        if model:
            _MODEL_COOLDOWNS.pop(model, None)
        _SWEEP_PAUSED_UNTIL = 0.0
        _LAST_QUOTA_ERROR = None


def clear_quota_state() -> None:
    """Reset all quota cooldowns and sweep pauses (e.g., on settings/key update or manual retry)."""
    global _SWEEP_PAUSED_UNTIL, _LAST_QUOTA_ERROR
    with _LOCK:
        _MODEL_COOLDOWNS.clear()
        _SWEEP_PAUSED_UNTIL = 0.0
        _LAST_QUOTA_ERROR = None


def get_quota_status() -> dict[str, Any]:
    """Return a JSON-serializable quota status snapshot for `/api/library/keys`."""
    now_m = time.monotonic()
    with _LOCK:
        paused_remaining = max(0, int(_SWEEP_PAUSED_UNTIL - now_m))
        active_models = [m for m, dl in _MODEL_COOLDOWNS.items() if dl > now_m]
        err = dict(_LAST_QUOTA_ERROR) if _LAST_QUOTA_ERROR else None
    exhausted = paused_remaining > 0 or bool(active_models)
    if not exhausted or err is None:
        return {
            "exhausted": False,
            "provider": None,
            "model": None,
            "message": None,
            "retry_after_seconds": 0,
            "recorded_at": None,
            "exhausted_models": [],
        }
    return {
        "exhausted": True,
        "provider": err.get("provider") or "google",
        "model": err.get("model"),
        "message": err.get("message"),
        "retry_after_seconds": paused_remaining,
        "recorded_at": err.get("recorded_at"),
        "exhausted_models": sorted(active_models),
    }

