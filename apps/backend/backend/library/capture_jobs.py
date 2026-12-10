"""Capture jobs tracker and outcome resolver for share flow and Create sheet."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import logging
from typing import Any
import uuid

log = logging.getLogger(__name__)

# Standard reason codes required by Phase 8 spec
REASON_LOGIN_REQUIRED = "login_required"
REASON_BLOCKED = "blocked"
REASON_NETWORK = "network"
REASON_UNSUPPORTED = "unsupported"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def classify_failure_reason(error: Exception | str | None) -> str:
    """Classifies an error or note into one of four standard failure reasons."""
    if not error:
        return REASON_UNSUPPORTED
    msg = str(error).lower()

    if any(k in msg for k in ("login", "auth", "sign in", "signin", "unauthorized", "401", "paywall", "cookie", "credential")):
        return REASON_LOGIN_REQUIRED
    if any(k in msg for k in ("blocked", "forbidden", "403", "ssrf", "unsafe", "private network", "loopback", "captcha", "cloudflare", "waf", "denied")):
        return REASON_BLOCKED
    if any(k in msg for k in ("timeout", "timed out", "connect", "network", "dns", "resolution", "reset", "unreachable", "econnrefused")):
        return REASON_NETWORK
    return REASON_UNSUPPORTED


@dataclass
class CaptureOutcome:
    outcome: str  # "saved" | "duplicate" | "failed" | "processing"
    item_id: int | None = None
    reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "outcome": self.outcome,
            "item_id": self.item_id,
            "reason": self.reason,
        }


@dataclass
class CaptureJobRecord:
    job_id: str
    url: str = ""
    title: str = ""
    status: str = "queued"
    outcome: str = "processing"
    item_id: int | None = None
    reason: str | None = None
    error: str | None = None
    created_at: str = field(default_factory=_utc_now_iso)
    updated_at: str = field(default_factory=_utc_now_iso)

    def to_outcome_dict(self) -> dict[str, Any]:
        return {
            "outcome": self.outcome,
            "item_id": self.item_id,
            "reason": self.reason,
        }


class CaptureJobTracker:
    """Singleton tracker for in-flight and completed capture jobs."""

    _instance: CaptureJobTracker | None = None

    def __init__(self) -> None:
        self._jobs: dict[str, CaptureJobRecord] = {}

    @classmethod
    def get_instance(cls) -> CaptureJobTracker:
        if cls._instance is None:
            cls._instance = CaptureJobTracker()
        return cls._instance

    def create_job(self, url: str = "", title: str = "", job_id: str | None = None) -> CaptureJobRecord:
        jid = job_id or str(uuid.uuid4())
        rec = CaptureJobRecord(job_id=jid, url=url, title=title)
        self._jobs[jid] = rec
        return rec

    def complete_job(
        self,
        job_id: str,
        *,
        outcome: str,
        item_id: int | None = None,
        reason: str | None = None,
        error: str | None = None,
    ) -> CaptureJobRecord:
        rec = self._jobs.get(job_id)
        if rec is None:
            rec = CaptureJobRecord(job_id=job_id)
            self._jobs[job_id] = rec
        rec.status = "completed" if outcome in ("saved", "duplicate") else "failed"
        rec.outcome = outcome
        rec.item_id = item_id
        rec.reason = reason or (classify_failure_reason(error) if error else None)
        rec.error = error
        rec.updated_at = _utc_now_iso()
        return rec

    def get_outcome(self, job_id: str | int) -> dict[str, Any] | None:
        """Returns {outcome, item_id, reason} for job_id, item_id, or background job."""
        key = str(job_id).strip()

        # 1. In-memory tracker
        if key in self._jobs:
            return self._jobs[key].to_outcome_dict()

        # 2. Durable jobs runner (backend.jobs)
        try:
            from backend.jobs import store as jobs_store
            job = jobs_store.get(key)
            if job is not None:
                if job.state in ("completed", "done"):
                    res = job.result or {}
                    already = bool(res.get("already_logged") or res.get("already_saved"))
                    return {
                        "outcome": "duplicate" if already else "saved",
                        "item_id": res.get("item_id"),
                        "reason": "already_saved" if already else None,
                    }
                elif job.state in ("failed", "abandoned"):
                    return {
                        "outcome": "failed",
                        "item_id": None,
                        "reason": classify_failure_reason(job.last_error or "job failed"),
                    }
                else:
                    return {
                        "outcome": "processing",
                        "item_id": None,
                        "reason": None,
                    }
        except Exception as exc:
            log.debug("error checking jobs_store for %s: %s", key, exc)

        # 3. Check LibraryStore by item_id
        if key.isdigit():
            try:
                from backend.library.store import LibraryStore
                store = LibraryStore()
                item = store.get(int(key))
                if item is not None:
                    if item.get("deleted_at"):
                        return {"outcome": "failed", "item_id": int(key), "reason": "deleted"}
                    if item.get("status") == "failed":
                        reason = classify_failure_reason(item.get("capture_note") or "failed")
                        return {"outcome": "failed", "item_id": int(key), "reason": reason}
                    return {"outcome": "saved", "item_id": int(key), "reason": None}
            except Exception as exc:
                log.debug("error checking LibraryStore for %s: %s", key, exc)

        return None

    def clear(self) -> None:
        self._jobs.clear()


def get_capture_tracker() -> CaptureJobTracker:
    return CaptureJobTracker.get_instance()

