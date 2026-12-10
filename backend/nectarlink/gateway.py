from __future__ import annotations

import mimetypes
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StrictBool

from .features import FeatureError, FeatureService
from .files import PhoneFiles
from .router import ExplicitConsent, _raise, require_consent, require_loopback, service
from .service import NectarLinkError
from .session import NativeSession

router = APIRouter(
    prefix="/api/nectarlink", tags=["nectarlink"], dependencies=[Depends(require_loopback)]
)
files = PhoneFiles(service.data_dir / "files")
service.download_dir = files.downloads


@router.post("/files")
async def upload_file(file: Annotated[UploadFile, File()], confirmed: str = Form(...)):
    await require_consent(ExplicitConsent(confirmed=confirmed == "true"), "upload_file")
    try:
        return await files.upload(file)
    except NectarLinkError as error:
        _raise(error)


@router.get("/files")
async def received_files():
    return {"files": files.list_received()}


@router.get("/files/{token}")
async def received_file(token: str):
    try:
        path = files.received(token)
    except NectarLinkError as error:
        _raise(error)
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    safe_inline = mime in {
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
        "video/mp4",
        "video/webm",
        "audio/wav",
        "audio/mpeg",
        "audio/ogg",
    }
    return FileResponse(
        path,
        media_type=mime if safe_inline else "application/octet-stream",
        filename=path.name,
        content_disposition_type="inline" if safe_inline else "attachment",
        headers={
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


session = NativeSession(service)
features = FeatureService(service, resolve_upload=files.resolve_upload)


class FeatureRequest(BaseModel):
    feature: str = Field(min_length=1, max_length=80)
    device: str | None = Field(default=None, max_length=128)
    params: dict[str, Any] = Field(default_factory=dict)
    confirmed: StrictBool


@router.get("/features")
async def feature_catalog():
    catalog = features.catalog()
    return {
        "features": catalog["features"],
        "limitations": catalog["limitations"]
        + [
            (
                "Phone capabilities and Android permissions determine which actions are "
                "available. Check capabilities before use."
            ),
            (
                "Screen capture is a bounded recording, not an embedded interactive "
                "NectarLink desktop window."
            ),
            (
                "Live events pause briefly while a device command runs. Start the session "
                "again after pairing."
            ),
            (
                "Phone-only simulator commands and the separate NectarLink desktop AI-agent "
                "gateway are not exposed."
            ),
        ],
    }


@router.post("/features/execute")
async def execute_feature(body: FeatureRequest):
    await require_consent(ExplicitConsent(confirmed=body.confirmed), body.feature)
    try:
        async with session.paused():
            output = await features.execute(body.feature, body.device or "", body.params)
            return output if isinstance(output, dict) else {"output": output}
    except NectarLinkError as error:
        _raise(error)
    except FeatureError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error


@router.get("/session")
async def session_status():
    return session_payload(await session.status())


@router.post("/session/start")
async def session_start(body: ExplicitConsent):
    await require_consent(body, "start_session")
    try:
        files.prepare()
        return session_payload(await session.start())
    except NectarLinkError as error:
        _raise(error)


@router.post("/session/stop")
async def session_stop(body: ExplicitConsent):
    await require_consent(body, "stop_session")
    try:
        return session_payload(await session.stop())
    except NectarLinkError as error:
        _raise(error)


def session_payload(state: dict) -> dict:
    return {
        **state,
        "running": state.get("state") == "running",
        "events": [
            {
                "id": f"{index}-{event.get('timestamp', '')}",
                "text": event.get("message", ""),
                **event,
            }
            for index, event in enumerate(state.get("events", []))
        ],
    }
