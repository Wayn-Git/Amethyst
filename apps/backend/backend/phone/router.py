"""The native phone bridge: commands the host sends and events the phone sends back.

This is the endpoint half of what used to be a bundled CLI. A paired phone polls
`/api/phone/commands/next`, runs the operation natively, and posts the answer;
the host UI enqueues through the same router and polls the command row. Nothing
here grants a new capability: the device already presented a token, and the
middleware maps each route to the `phone` permission.

Every operation and event kind is named in a table below. A phone cannot invent
an operation by asking for it, and the host cannot ask for one that has no entry
here -- an unlisted name is a 400, not a generic dispatcher.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from backend.db.connection import get_connection
from backend.phone import store
from backend.remote.files import get_transfer_path, list_transfer_files, save_transfer_file
from backend.sync import devices

router = APIRouter(prefix="/api/phone", tags=["phone"])

#: Op -> the payload fields it accepts and their bounds. An empty dict means no
#: payload. `control.set` is the widest because a phone exposes several switches.
_ALLOWED_OPS: dict[str, dict[str, tuple[str, int, int] | None]] = {
    "status.get": {},
    "ring": {"on": ("bool", 0, 1)},
    "clipboard.get": {},
    "clipboard.set": {"text": ("str", 0, 100_000)},
    "notifications.list": {"limit": ("int", 1, 50)},
    "notification.dismiss": {"key": ("str", 1, 256)},
    "notification.reply": {"key": ("str", 1, 256), "text": ("str", 1, 2_000)},
    "files.list": {"path": ("str", 0, 1_024), "limit": ("int", 1, 200)},
    "files.download": {"uri": ("str", 1, 2_048)},
    "control.get": {},
    "control.set": {"name": ("str", 1, 32), "value": ("any", 0, 0)},
}

_CONTROL_NAMES = frozenset({"dnd", "volume", "brightness", "flashlight", "wifi", "bluetooth"})

#: Event kinds the phone may post. Anything else is refused, so a compromised
#: companion cannot stuff the host inbox with arbitrary rows.
_ALLOWED_EVENTS = frozenset(
    {
        "battery",
        "notification",
        "notification_removed",
        "clipboard",
        "connectivity",
        "status",
        "permissions",
        "device",
    }
)

MAX_EVENTS_PER_POST = 50

#: The largest file a phone may hand to the desktop in one upload.
MAX_UPLOAD_BYTES = 64 * 1024 * 1024


def _local(request: Request) -> bool:
    """Only this machine drives the queue; a paired phone only consumes it."""
    return request.scope.get("device") is None


def _device(request: Request) -> devices.Device:
    device = request.scope.get("device")
    if device is None:
        raise HTTPException(status_code=403, detail="A paired phone token is required")
    return device


def _validate(op: str, payload: dict[str, Any]) -> dict[str, Any]:
    spec = _ALLOWED_OPS.get(op)
    if spec is None:
        raise HTTPException(status_code=400, detail=f"Unknown phone operation: {op}")
    cleaned: dict[str, Any] = {}
    for field, rule in spec.items():
        if rule is None:
            continue
        kind, low, high = rule
        value = payload.get(field)
        if kind == "bool":
            if value is not None and not isinstance(value, bool):
                raise HTTPException(status_code=400, detail=f"{field} must be a boolean")
            cleaned[field] = bool(value)
        elif kind == "int":
            if value is None:
                continue
            if not isinstance(value, int) or isinstance(value, bool):
                raise HTTPException(status_code=400, detail=f"{field} must be an integer")
            if not low <= value <= high:
                raise HTTPException(status_code=400, detail=f"{field} is out of range")
            cleaned[field] = value
        elif kind == "str":
            if value is None:
                continue
            if not isinstance(value, str):
                raise HTTPException(status_code=400, detail=f"{field} must be text")
            if not low <= len(value) <= high:
                raise HTTPException(status_code=400, detail=f"{field} has an invalid length")
            cleaned[field] = value
        else:  # "any": control.set's value, validated by name below
            cleaned[field] = value
    if op == "control.set":
        name = cleaned.get("name")
        if name not in _CONTROL_NAMES:
            raise HTTPException(status_code=400, detail="Unknown phone control")
        if name == "volume":
            value = cleaned.get("value")
            if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 100:
                raise HTTPException(status_code=400, detail="volume must be 0 to 100")
        elif name == "brightness":
            value = cleaned.get("value")
            if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 255:
                raise HTTPException(status_code=400, detail="brightness must be 1 to 255")
        elif name == "flashlight":
            if not isinstance(cleaned.get("value"), bool):
                raise HTTPException(status_code=400, detail="flashlight must be a boolean")
        elif name in {"dnd", "wifi", "bluetooth"}:
            if not isinstance(cleaned.get("value"), bool):
                raise HTTPException(status_code=400, detail=f"{name} must be a boolean")
    unknown = set(payload) - set(spec)
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unexpected fields: {', '.join(sorted(unknown))}")
    return cleaned


class CommandBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str = Field(min_length=1, max_length=128)
    op: str = Field(min_length=1, max_length=64)
    payload: dict[str, Any] = Field(default_factory=dict)
    ttl: float = Field(default=store.COMMAND_TTL_SECONDS, gt=0, le=600)


class ResultBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    result: Any = None
    error: str | None = Field(default=None, max_length=2_000)


class EventBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = Field(min_length=1, max_length=64)
    payload: dict[str, Any] = Field(default_factory=dict)


class EventBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    events: list[EventBody] = Field(default_factory=list, max_length=MAX_EVENTS_PER_POST)


@router.post("/commands")
def enqueue_command(request: Request, body: CommandBody) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may queue phone commands")
    conn = get_connection()
    device = devices.get_device(conn, body.device_id)
    if device is None or device.revoked_at is not None:
        raise HTTPException(status_code=404, detail="No such paired phone")
    if device.permissions.get("phone") is not True:
        raise HTTPException(status_code=403, detail="This phone has not been granted phone access")
    payload = _validate(body.op, body.payload)
    try:
        command = store.enqueue(conn, device.id, body.op, payload, ttl=body.ttl)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return {"command": command}


@router.get("/commands/next")
def next_command(request: Request) -> dict[str, Any]:
    device = _device(request)
    command = store.claim_next(get_connection(), device.id)
    return {"command": command}


@router.get("/commands/{command_id}")
def command_status(request: Request, command_id: str) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect phone commands")
    command = store.get(get_connection(), command_id)
    if command is None:
        raise HTTPException(status_code=404, detail="No such command")
    return {"command": command}


@router.post("/commands/{command_id}/result")
def command_result(request: Request, command_id: str, body: ResultBody) -> dict[str, Any]:
    device = _device(request)
    try:
        ok = store.complete(
            get_connection(), device.id, command_id, result=body.result, error=body.error
        )
    except ValueError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error
    if not ok:
        raise HTTPException(status_code=404, detail="No such live command for this phone")
    return {"ok": True}


@router.post("/events")
def post_events(request: Request, body: EventBatch) -> dict[str, Any]:
    device = _device(request)
    conn = get_connection()
    accepted = 0
    for event in body.events:
        if event.kind not in _ALLOWED_EVENTS:
            continue
        try:
            store.push_event(conn, device.id, event.kind, event.payload)
        except ValueError as error:
            raise HTTPException(status_code=413, detail=str(error)) from error
        accepted += 1
    return {"accepted": accepted}


@router.get("/events")
def drain_events(
    request: Request,
    device_id: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may read phone events")
    return {"events": store.drain_events(get_connection(), device_id=device_id, limit=limit)}


@router.get("/status")
def phone_status(request: Request) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect the phone bridge")
    conn = get_connection()
    peers = [
        {
            "id": device.id,
            "name": device.name,
            "role": device.role,
            "revoked_at": device.revoked_at,
            "permissions": device.permissions,
        }
        for device in devices.live(conn)
    ]
    row = conn.execute(
        "SELECT COUNT(*) FROM phone_commands WHERE state IN ('pending', 'running')"
    ).fetchone()
    return {"devices": peers, "in_flight": int(row[0]) if row else 0}


@router.post("/files")
def upload_file(request: Request, file: UploadFile = File(...), name: str | None = Form(default=None)) -> dict[str, Any]:
    """A paired phone hands the desktop a file, into the transfer directory.

    The file never passes through the command queue: a result row is a small
    JSON document and would either truncate a photo or turn a 40 MB upload into
    a base64 string inside SQLite. The phone uploads, then reports the name.
    """
    _device(request)
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is too large")
    filename = name or file.filename or "phone-file.bin"
    return save_transfer_file(filename, data)


@router.get("/files")
def list_files(request: Request) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may list phone transfers")
    return {"files": list_transfer_files()}


@router.get("/files/{filename}")
def download_file(request: Request, filename: str) -> FileResponse:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may read phone transfers")
    path = get_transfer_path(filename)
    if path is None:
        raise HTTPException(status_code=404, detail="No such file")
    return FileResponse(path, filename=path.name)
