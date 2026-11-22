"""Durable phone captures imported by the existing library service."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from backend import jobs
from backend.db.connection import get_connection
from backend.db.repositories import ExecutionLogRepository
from backend.library.service import LibraryService
from backend.security.confirmation import ConfirmationService
from backend.security.remote_access import allowed
from backend.sync.devices import get_device
from backend.tools.base import RiskLevel, Tool

KIND = "mobile_capture"
router = APIRouter(prefix="/api/mobile", tags=["mobile"])


class Capture(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    title: str = Field(min_length=1, max_length=400)
    text: str = Field(default="", max_length=100000)
    url: str = Field(default="", max_length=8192)
    approved: Literal[True]

    @model_validator(mode="after")
    def content(self):
        from urllib.parse import urlsplit
        if not self.title.strip():
            raise ValueError("A title is required")
        if not self.text.strip() and not self.url.strip():
            raise ValueError("A title and text or URL are required")
        if self.url and urlsplit(self.url).scheme not in {"http", "https"}:
            raise ValueError("Only HTTP and HTTPS links can be captured")
        return self


async def run_capture(job, store):
    payload = job.payload
    from backend.library.capture_jobs import get_capture_tracker
    tracker = get_capture_tracker()

    job_id = getattr(job, "id", None)
    if payload["device_id"] != "local" and not allowed(
        get_device(get_connection(), payload["device_id"]), "library",
    ):
        if tracker and job_id:
            tracker.complete_job(job_id, outcome="failed", reason="blocked", error="device denied access")
        raise jobs.Unretryable("The capturing device no longer has library access")
    library = LibraryService()
    try:
        if payload["url"]:
            result = await library.capture_url(payload["url"], title=payload["title"], notes=payload["text"] or None)
        else:
            result = await library.log_manual(title=payload["title"], text=payload["text"],
                                              source_ref=f"mobile:{job.idempotency_key}")
        outcome = "duplicate" if result.already_logged else "saved"
        reason = "already_saved" if result.already_logged else None
        if tracker and job_id:
            tracker.complete_job(job_id, outcome=outcome, item_id=result.item["id"], reason=reason)
        return {
            "item_id": result.item["id"],
            "capture_note": result.item.get("capture_note"),
            "already_logged": result.already_logged,
            "outcome": outcome,
        }
    except Exception as exc:
        if tracker and job_id:
            tracker.complete_job(job_id, outcome="failed", error=str(exc))
        raise


jobs.register(jobs.Handler(kind=KIND, run=run_capture, max_attempts=3, auto_retry_after_crash=True))
lane = jobs.JobRunner([KIND], name="mobile-captures")


@router.post("/captures", status_code=202)
async def capture(body: Capture, request: Request):
    device = request.scope.get("device")
    owner = device.id if device else "local"
    payload = {"device_id": owner, "title": body.title, "text": body.text, "url": body.url}

    async def approve(_):
        return body.approved

    tool = Tool(name="mobile_capture", description="Save a reviewed phone capture to the library",
                parameters={}, handler=approve, risk=RiskLevel.MEDIUM)
    outcome = await ConfirmationService(callback=approve, require_write_approval=True).check(tool, payload)
    if not outcome.allowed:
        raise HTTPException(403, "Capture denied by permission policy")
    job = jobs.enqueue(KIND, f"mobile:{owner}:{body.id}", payload=payload)
    if job.payload != payload:
        raise HTTPException(409, "This capture ID already belongs to different content")

    from backend.library.capture_jobs import get_capture_tracker
    get_capture_tracker().create_job(url=body.url, title=body.title, job_id=job.id)

    ExecutionLogRepository().record(tool_name=tool.name, tool_source="builtin",
                                    arguments={"device_id": owner, "capture_id": str(body.id)},
                                    confirmation_decision=outcome.decision, risk_level="medium")
    lane.nudge()
    return {"job_id": job.id, "state": job.state}


@router.get("/captures/{job_id}")
async def get_capture_outcome(job_id: str):
    """Returns {outcome: saved | duplicate | failed, item_id, reason} for share confirmation."""
    from backend.library.capture_jobs import get_capture_tracker
    tracker = get_capture_tracker()
    res = tracker.get_outcome(job_id)
    if res is None:
        raise HTTPException(404, f"capture job {job_id} not found")
    return res


@router.post("/captures/{job_id}/retry")
async def retry_capture(job_id: str):
    """Retry a failed capture job."""
    from backend.library.capture_jobs import get_capture_tracker
    from backend.jobs import store as jobs_store
    tracker = get_capture_tracker()
    rec = tracker._jobs.get(job_id)
    url = rec.url if rec else None
    title = rec.title if rec else None

    if not url:
        job = jobs_store.get(job_id)
        if job:
            url = job.payload.get("url")
            title = job.payload.get("title")

    if not url:
        raise HTTPException(404, f"cannot retry capture {job_id}: no URL found")

    library = LibraryService()
    try:
        captured = await library.capture_url(url, title=title, force=True)
        outcome = "duplicate" if captured.already_logged else "saved"
        reason = "already_saved" if captured.already_logged else None
        tracker.complete_job(job_id, outcome=outcome, item_id=captured.item["id"], reason=reason)
        return {"status": "retried", "outcome": outcome, "item_id": captured.item["id"]}
    except Exception as exc:
        tracker.complete_job(job_id, outcome="failed", error=str(exc))
        from backend.library.capture_jobs import classify_failure_reason
        return {"status": "failed", "outcome": "failed", "reason": classify_failure_reason(exc)}

