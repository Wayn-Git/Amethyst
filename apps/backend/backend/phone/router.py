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

import asyncio
import base64
import io
import json
import os
import re
import shutil
import subprocess
from typing import Any, AsyncGenerator

from fastapi import APIRouter, Body, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from backend.db.connection import get_connection
from backend.phone import store, sync_hub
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
    "perm.check": {},
    "perm.ask": {"permission": ("str", 1, 64), "reason": ("str", 0, 256)},
    "apps.list": {"limit": ("int", 1, 1_000)},
    "apps.icons": {"packages": ("str", 1, 4_096)},
    "apps.launch": {"package": ("str", 1, 256)},
    "photos.list": {"limit": ("int", 1, 500), "album": ("str", 0, 128)},
    "photos.thumbnail": {"id": ("str", 1, 128), "size": ("int", 64, 512)},
    "sms.threads": {"limit": ("int", 1, 200), "offset": ("int", 0, 10_000)},
    "sms.messages": {"thread_id": ("str", 1, 128), "limit": ("int", 1, 300), "offset": ("int", 0, 50_000)},
    "sms.send": {"address": ("str", 1, 64), "text": ("str", 1, 2_000)},
    "contacts.list": {"limit": ("int", 1, 200)},
    "calls.recents": {"limit": ("int", 1, 50)},
    "calls.dial": {"number": ("str", 1, 64)},
    "audio.speaker": {"on": ("bool", 0, 1)},
    "audio.mic": {"on": ("bool", 0, 1)},
    "screen.touch": {
        "action": ("str", 1, 16),
        "x": ("any", 0, 0),
        "y": ("any", 0, 0),
        "x2": ("any", 0, 0),
        "y2": ("any", 0, 0),
        "duration_ms": ("int", 10, 2_000),
        "key": ("str", 1, 32),
    },
}

_CONTROL_NAMES = frozenset({"dnd", "volume", "brightness", "flashlight", "wifi", "bluetooth", "ringerMode"})

#: Event kinds the phone may post. Anything else is refused, so a compromised
#: companion cannot stuff the host inbox with arbitrary rows.
_ALLOWED_EVENTS = frozenset(
    {
        "battery",
        "controls",
        "notification",
        "notification_removed",
        "notification_sound",
        "clipboard",
        "connectivity",
        "status",
        "permissions",
        "device",
        "sms",
        "call",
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
        elif name == "ringerMode":
            if cleaned.get("value") not in {"ring", "vibrate", "silent"}:
                raise HTTPException(status_code=400, detail="ringerMode must be ring, vibrate, or silent")
    elif op == "screen.touch":
        action = cleaned.get("action")
        if action not in {"tap", "swipe", "key"}:
            raise HTTPException(status_code=400, detail="screen.touch action must be tap, swipe, or key")
        for coord in ("x", "y", "x2", "y2"):
            v = cleaned.get(coord)
            if v is not None:
                if not isinstance(v, (int, float)) or isinstance(v, bool) or not 0.0 <= float(v) <= 1.0:
                    raise HTTPException(status_code=400, detail=f"{coord} must be between 0 and 1")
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


_cmd_waiters: dict[str, set[asyncio.Event]] = {}
_res_waiters: dict[str, set[asyncio.Event]] = {}
_phone_sockets: dict[str, WebSocket] = {}


def _wake_waiters(pool: dict[str, set[asyncio.Event]], key: str) -> None:
    waiters = pool.get(key)
    if not waiters:
        return
    for evt in list(waiters):
        evt.set()


async def _push_command_over_ws(device_id: str, command: dict[str, Any]) -> bool:
    ws = _phone_sockets.get(device_id)
    if ws is None:
        return False
    try:
        await ws.send_text(json.dumps({"type": "command", "command": command}, separators=(",", ":")))
        return True
    except Exception:
        _phone_sockets.pop(device_id, None)
        return False


async def disconnect_phone_socket(device_id: str, reason: str = "host_disconnect") -> None:
    """Force-close an active /api/phone/ws socket for a device."""
    ws = _phone_sockets.pop(device_id, None)
    if ws is not None:
        try:
            await ws.send_text(json.dumps({"type": "host_disconnect", "reason": reason}, separators=(",", ":")))
        except Exception:
            pass
        try:
            await ws.close(code=1000)
        except Exception:
            pass
    from backend.phone.screen import screen_hub

    try:
        await screen_hub.phone_disconnected(device_id)
    except Exception:
        pass


async def _handle_inbound_phone_events(device_id: str, events: list[dict[str, Any]]) -> None:
    if not events:
        return
    sync_hub.record_events(device_id, events)
    for ev in events:
        kind = str(ev.get("kind") or "")
        payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
        if kind == "device" and payload.get("name"):
            real_name = str(payload["name"]).strip()
            if real_name:
                def _maybe_rename() -> str | None:
                    conn = get_connection()
                    return devices.rename_if_generic(conn, device_id, real_name)

                renamed = await asyncio.to_thread(_maybe_rename)
                if renamed:
                    sync_hub.mark_device_renamed(device_id, renamed)
        elif kind == "clipboard" and payload.get("text"):
            text = str(payload["text"])
            from backend.remote.clipboard import set_clipboard
            from backend.remote.router import broadcast_remote_event

            await asyncio.to_thread(set_clipboard, text)
            await broadcast_remote_event("clipboard_changed", {"text": text, "source": "phone"})
        elif kind == "notification_sound":
            sound_prefs = sync_hub.get_sound_prefs()
            if sound_prefs.get("enabled", True) and int(sound_prefs.get("volume", 100)) > 0:
                from backend.remote.audio import play_notification_chime

                await asyncio.to_thread(play_notification_chime, int(sound_prefs.get("volume", 100)))


@router.post("/commands")
async def enqueue_command(request: Request, body: CommandBody) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may queue phone commands")

    def _do() -> dict[str, Any]:
        conn = get_connection()
        device = devices.get_device(conn, body.device_id)
        if device is None or device.revoked_at is not None:
            raise HTTPException(status_code=404, detail="No such paired phone")
        if device.permissions.get("phone") is not True:
            raise HTTPException(status_code=403, detail="This phone has not been granted phone access")
        payload = _validate(body.op, body.payload)
        try:
            command = store.enqueue(store.get_phone_connection(), device.id, body.op, payload, ttl=body.ttl)
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        return {"device_id": device.id, "command": command}

    out = await asyncio.to_thread(_do)
    pushed = await _push_command_over_ws(out["device_id"], out["command"])
    if pushed:
        await asyncio.to_thread(lambda: store.mark_running(store.get_phone_connection(), out["command"]["id"]))
    else:
        _wake_waiters(_cmd_waiters, out["device_id"])
    return {"command": out["command"]}


@router.get("/commands/next")
async def next_command(
    request: Request,
    wait: float = Query(default=0.0, ge=0.0, le=15.0),
) -> dict[str, Any]:
    device = _device(request)
    sync_hub.mark_http_heartbeat(device.id)
    command = await asyncio.to_thread(lambda: store.claim_next(store.get_phone_connection(), device.id))
    if command is None and wait > 0:
        evt = asyncio.Event()
        bucket = _cmd_waiters.setdefault(device.id, set())
        bucket.add(evt)
        try:
            command = await asyncio.to_thread(lambda: store.claim_next(store.get_phone_connection(), device.id))
            if command is None:
                try:
                    await asyncio.wait_for(evt.wait(), timeout=wait)
                except TimeoutError:
                    pass
                command = await asyncio.to_thread(lambda: store.claim_next(store.get_phone_connection(), device.id))
        finally:
            bucket.discard(evt)
            if not bucket:
                _cmd_waiters.pop(device.id, None)
    return {"command": command}


@router.get("/commands/{command_id}")
async def command_status(
    request: Request,
    command_id: str,
    wait: float = Query(default=0.0, ge=0.0, le=15.0),
) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect phone commands")
    command = await asyncio.to_thread(lambda: store.get(store.get_phone_connection(), command_id))
    if command is None:
        raise HTTPException(status_code=404, detail="No such command")
    if wait > 0 and command.get("state") in {"pending", "running"}:
        evt = asyncio.Event()
        bucket = _res_waiters.setdefault(command_id, set())
        bucket.add(evt)
        try:
            command = await asyncio.to_thread(lambda: store.get(store.get_phone_connection(), command_id))
            if command is not None and command.get("state") in {"pending", "running"}:
                try:
                    await asyncio.wait_for(evt.wait(), timeout=wait)
                except TimeoutError:
                    pass
                command = await asyncio.to_thread(lambda: store.get(store.get_phone_connection(), command_id))
        finally:
            bucket.discard(evt)
            if not bucket:
                _res_waiters.pop(command_id, None)
    if command is None:
        raise HTTPException(status_code=404, detail="No such command")
    return {"command": command}


@router.post("/commands/{command_id}/result")
async def command_result(request: Request, command_id: str, body: ResultBody) -> dict[str, Any]:
    device = _device(request)

    def _complete() -> tuple[bool, dict[str, Any] | None]:
        conn = store.get_phone_connection()
        try:
            ok = store.complete(
                conn, device.id, command_id, result=body.result, error=body.error
            )
        except ValueError as error:
            raise HTTPException(status_code=413, detail=str(error)) from error
        cmd = store.get(conn, command_id) if ok and not body.error else None
        return ok, cmd

    ok, cmd = await asyncio.to_thread(_complete)
    if not ok:
        raise HTTPException(status_code=404, detail="No such live command for this phone")
    if cmd is not None and not body.error:
        sync_hub.record_command_result(device.id, str(cmd.get("op") or ""), body.result)
    _wake_waiters(_res_waiters, command_id)
    return {"ok": True}


@router.post("/events")
async def post_events(request: Request, body: EventBatch) -> dict[str, Any]:
    device = _device(request)

    def _store_batch() -> list[dict[str, Any]]:
        conn = store.get_phone_connection()
        stored: list[dict[str, Any]] = []
        for event in body.events:
            if event.kind not in _ALLOWED_EVENTS:
                continue
            try:
                store.push_event(conn, device.id, event.kind, event.payload)
            except ValueError as error:
                raise HTTPException(status_code=413, detail=str(error)) from error
            stored.append({"kind": event.kind, "payload": event.payload})
        return stored

    stored = await asyncio.to_thread(_store_batch)
    if stored:
        await _handle_inbound_phone_events(device.id, stored)
    return {"accepted": len(stored)}


@router.websocket("/ws")
async def phone_websocket(websocket: WebSocket, token: str | None = None, client: str | None = None):
    """Persistent <20ms WebSocket replacing NativePhonePlugin's 50ms HTTP poll loop."""
    from backend.security.remote_access import current_device, socket_allowed

    if client and "nectarlink" in client.lower():
        await websocket.close(code=1008)
        return
    if not socket_allowed(websocket.scope, "phone"):
        await websocket.close(code=1008)
        return
    device = await asyncio.to_thread(lambda: current_device(websocket.scope))
    if device is None:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    _phone_sockets[device.id] = websocket
    sync_hub.mark_channel_connected(device.id, "phone_ws")
    from backend.phone.screen import screen_hub

    screen_hub.phone_connected(device.id, websocket.send_text)

    # Flush any pending commands queued right before connect.
    for _ in range(20):
        pending = await asyncio.to_thread(lambda: store.claim_next(store.get_phone_connection(), device.id))
        if pending is None:
            break
        try:
            await websocket.send_text(
                json.dumps({"type": "command", "command": pending}, separators=(",", ":"))
            )
        except Exception:
            break

    try:
        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                break
            if not socket_allowed(websocket.scope, "phone"):
                await websocket.close(code=1008)
                break
            data_bytes = message.get("bytes")
            if data_bytes is not None:
                await screen_hub.handle_phone_binary(device.id, data_bytes)
                continue
            raw = message.get("text")
            if raw is None:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            msg_type = msg.get("type")
            if isinstance(msg_type, str) and msg_type.startswith("screen_"):
                await screen_hub.handle_phone_text(device.id, msg)
            elif msg_type == "client_disconnect":
                sync_hub.mark_device_offline(device.id, reason="client_disconnect")
                await websocket.close(code=1000)
                break
            elif msg_type == "ping":
                await websocket.send_text(
                    json.dumps({"type": "pong", "time": msg.get("time")}, separators=(",", ":"))
                )
            elif msg_type == "command_result":
                cmd_id = str(msg.get("id") or "")
                if not cmd_id:
                    continue
                res_val = msg.get("result")
                err_val = msg.get("error")

                def _complete_ws() -> tuple[bool, dict[str, Any] | None]:
                    conn = store.get_phone_connection()
                    try:
                        ok = store.complete(conn, device.id, cmd_id, result=res_val, error=err_val)
                    except ValueError:
                        return False, None
                    cmd = store.get(conn, cmd_id) if ok and not err_val else None
                    return ok, cmd

                ok, cmd = await asyncio.to_thread(_complete_ws)
                if ok and cmd is not None and not err_val:
                    sync_hub.record_command_result(device.id, str(cmd.get("op") or ""), res_val)
                _wake_waiters(_res_waiters, cmd_id)
            elif msg_type == "events":
                raw_events = msg.get("events")
                if not isinstance(raw_events, list):
                    continue
                candidate_events: list[tuple[str, dict[str, Any]]] = []
                for ev in raw_events[:MAX_EVENTS_PER_POST]:
                    if not isinstance(ev, dict):
                        continue
                    kind = str(ev.get("kind") or "")
                    if kind not in _ALLOWED_EVENTS:
                        continue
                    payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
                    candidate_events.append((kind, payload))

                def _push_events_ws() -> list[dict[str, Any]]:
                    conn = store.get_phone_connection()
                    stored: list[dict[str, Any]] = []
                    for kind, payload in candidate_events:
                        try:
                            store.push_event(conn, device.id, kind, payload)
                            stored.append({"kind": kind, "payload": payload})
                        except ValueError:
                            continue
                    return stored

                if candidate_events:
                    accepted = await asyncio.to_thread(_push_events_ws)
                    if accepted:
                        await _handle_inbound_phone_events(device.id, accepted)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        if _phone_sockets.get(device.id) is websocket:
            _phone_sockets.pop(device.id, None)
            sync_hub.mark_channel_disconnected(device.id, "phone_ws")
            await screen_hub.phone_disconnected(device.id)


class SoundPrefsBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool | None = None
    volume: int | None = Field(default=None, ge=0, le=100)


@router.get("/sound")
def get_phone_sound_prefs(request: Request) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect phone sound prefs")
    return sync_hub.get_sound_prefs()


@router.post("/sound")
def set_phone_sound_prefs(request: Request, body: SoundPrefsBody) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may update phone sound prefs")
    return sync_hub.set_sound_prefs(enabled=body.enabled, volume=body.volume)


@router.get("/state")
def phone_live_state(
    request: Request,
    device_id: str | None = Query(default=None, max_length=128),
) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect live phone state")
    return sync_hub.get_snapshot(device_id)


@router.get("/events/stream")
async def stream_phone_events(
    request: Request,
    device_id: str | None = Query(default=None, max_length=128),
    once: bool = Query(default=False),
) -> StreamingResponse:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may stream phone events")

    async def _gen() -> AsyncGenerator[str, None]:
        queue = sync_hub.subscribe()
        try:
            snap = sync_hub.get_snapshot(device_id)
            yield f"event: snapshot\ndata: {json.dumps(snap, separators=(',', ':'))}\n\n"
            if once:
                return
            idle_ticks = 0
            while True:
                if await request.is_disconnected():
                    break
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=0.5)
                    idle_ticks = 0
                except TimeoutError:
                    idle_ticks += 1
                    if idle_ticks >= 30:
                        idle_ticks = 0
                        yield ": keepalive\n\n"
                    continue
                if device_id and msg.get("device_id") and msg.get("device_id") != device_id:
                    continue
                yield f"event: sync\ndata: {json.dumps(msg, separators=(',', ':'))}\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            sync_hub.unsubscribe(queue)

    return StreamingResponse(
        _gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


class PermissionAskBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str = Field(min_length=1, max_length=128)
    permission: str = Field(min_length=1, max_length=64)
    reason: str = Field(default="", max_length=256)


@router.post("/permissions/ask")
async def ask_phone_permission(request: Request, body: PermissionAskBody) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may request phone permissions")

    def _do() -> dict[str, Any]:
        conn = get_connection()
        device = devices.get_device(conn, body.device_id)
        if device is None or device.revoked_at is not None:
            raise HTTPException(status_code=404, detail="No such paired phone")
        if device.permissions.get("phone") is not True:
            raise HTTPException(status_code=403, detail="This phone has not been granted phone access")
        payload = {"permission": body.permission, "reason": body.reason}
        command = store.enqueue(store.get_phone_connection(), device.id, "perm.ask", payload, ttl=60.0)
        return {"device_id": device.id, "command": command}

    out = await asyncio.to_thread(_do)
    _wake_waiters(_cmd_waiters, out["device_id"])
    sync_hub.publish(
        "permission_requested",
        {"permission": body.permission, "reason": body.reason},
        device_id=out["device_id"],
    )
    return {"command": out["command"]}


@router.get("/events")
def drain_events(
    request: Request,
    device_id: str | None = Query(default=None, max_length=128),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may read phone events")
    return {"events": store.drain_events(store.get_phone_connection(), device_id=device_id, limit=limit)}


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
            "online": sync_hub.is_device_online(device.id),
            "permissions": device.permissions,
        }
        for device in devices.live(conn)
    ]
    pconn = store.get_phone_connection()
    row = pconn.execute(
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
    device = _device(request)
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is too large")
    filename = name or file.filename or "phone-file.bin"
    saved = save_transfer_file(filename, data)
    sync_hub.publish("file_received", saved, device_id=device.id)
    return saved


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


_scrcpy_proc: subprocess.Popen | None = None
_scrcpy_app_procs: dict[str, subprocess.Popen] = {}
_adb_size_cache: dict[str, tuple[int, int]] = {}
_PKG_NAME_RE = re.compile(r"^[A-Za-z0-9_.]+$")


def _find_adb_bin() -> str | None:
    found = shutil.which("adb")
    if found:
        return found
    for candidate in (
        "/opt/android-sdk/platform-tools/adb",
        os.path.expanduser("~/Android/Sdk/platform-tools/adb"),
    ):
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _first_adb_serial() -> str | None:
    adb_bin = _find_adb_bin()
    if not adb_bin:
        return None
    try:
        out = subprocess.run([adb_bin, "devices"], capture_output=True, text=True, timeout=3).stdout
        for line in out.splitlines()[1:]:
            parts = line.split()
            if len(parts) >= 2 and parts[1] == "device":
                return parts[0]
    except Exception:
        pass
    return None


def _adb_display_size(adb_bin: str, serial: str) -> tuple[int, int]:
    cached = _adb_size_cache.get(serial)
    if cached:
        return cached
    try:
        out = subprocess.run([adb_bin, "-s", serial, "shell", "wm", "size"], capture_output=True, text=True, timeout=3).stdout
        matches = re.findall(r"(\d+)x(\d+)", out)
        if matches:
            w, h = int(matches[-1][0]), int(matches[-1][1])
            if w > 0 and h > 0:
                _adb_size_cache[serial] = (w, h)
                return (w, h)
    except Exception:
        pass
    return (1080, 2400)


def _capture_adb_jpeg(serial: str, max_width: int = 540, quality: int = 72) -> bytes | None:
    adb_bin = _find_adb_bin()
    if not adb_bin:
        return None
    try:
        res = subprocess.run(
            [adb_bin, "-s", serial, "exec-out", "screencap", "-p"],
            capture_output=True,
            timeout=5,
        )
        if res.returncode != 0 or not res.stdout:
            return None
        from PIL import Image
        im = Image.open(io.BytesIO(res.stdout)).convert("RGB")
        if im.width > max_width:
            ratio = max_width / float(im.width)
            im = im.resize((max_width, max(1, int(im.height * ratio))), Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=quality)
        return buf.getvalue()
    except Exception:
        return None


@router.get("/screen/snapshot")
def phone_screen_snapshot(request: Request, format: str = Query("json")) -> Any:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may view the phone screen")
    serial = _first_adb_serial()
    if not serial:
        raise HTTPException(status_code=404, detail="No ADB phone connected for live screen capture")
    data = _capture_adb_jpeg(serial)
    if not data:
        raise HTTPException(status_code=502, detail="Could not capture phone screen over ADB")
    if format == "binary":
        return Response(content=data, media_type="image/jpeg")
    b64 = base64.b64encode(data).decode("utf-8")
    return {"image": f"data:image/jpeg;base64,{b64}", "serial": serial, "size_bytes": len(data)}


async def _adb_screen_stream(serial: str) -> AsyncGenerator[bytes, None]:
    while True:
        frame = await asyncio.to_thread(_capture_adb_jpeg, serial, 480, 68)
        if not frame:
            break
        yield (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n"
            b"Content-Length: " + str(len(frame)).encode() + b"\r\n\r\n"
            + frame + b"\r\n"
        )
        await asyncio.sleep(0.25)


@router.get("/screen/stream")
def phone_screen_stream(request: Request) -> StreamingResponse:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may stream the phone screen")
    serial = _first_adb_serial()
    if not serial:
        raise HTTPException(status_code=404, detail="No ADB phone connected for screen streaming")
    return StreamingResponse(_adb_screen_stream(serial), media_type="multipart/x-mixed-replace; boundary=frame")


class MirrorBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    package: str | None = Field(default=None, max_length=256)
    app_name: str | None = Field(default=None, max_length=128)
    new_display: bool = True


@router.post("/mirror")
def phone_launch_mirror(request: Request, body: MirrorBody | None = Body(default=None)) -> dict[str, Any]:
    global _scrcpy_proc
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may open the mirror window")
    serial = _first_adb_serial()
    scrcpy_bin = shutil.which("scrcpy")
    if not serial or not scrcpy_bin:
        raise HTTPException(status_code=400, detail="USB/ADB connection and scrcpy are required to open a mirror window")
    env = os.environ.copy()
    adb_bin = _find_adb_bin()
    if adb_bin:
        env["ADB"] = adb_bin

    pkg = body.package.strip() if body and body.package else None
    if pkg:
        if not _PKG_NAME_RE.match(pkg):
            raise HTTPException(status_code=400, detail="Invalid app package name")
        existing = _scrcpy_app_procs.get(pkg)
        if existing and existing.poll() is None:
            return {"ok": True, "already_running": True, "serial": serial, "via": "scrcpy", "package": pkg, "pid": existing.pid}
        title = (body.app_name or pkg).strip() or pkg
        cmd = [scrcpy_bin, "-s", serial]
        if body is None or body.new_display:
            cmd.append("--new-display")
        cmd.extend([f"--start-app={pkg}", "--window-title", f"{title} — Phone Window"])
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=env,
            start_new_session=True,
        )
        _scrcpy_app_procs[pkg] = proc
        return {"ok": True, "serial": serial, "via": "scrcpy", "package": pkg, "new_display": body is None or body.new_display, "pid": proc.pid}

    if _scrcpy_proc and _scrcpy_proc.poll() is None:
        return {"ok": True, "already_running": True, "serial": serial, "via": "scrcpy"}
    _scrcpy_proc = subprocess.Popen(
        [scrcpy_bin, "-s", serial, "--window-title", "Amethyst Phone Mirror"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env=env,
        start_new_session=True,
    )
    return {"ok": True, "serial": serial, "via": "scrcpy", "pid": _scrcpy_proc.pid}


_ADB_KEYEVENTS = {
    "back": "4",
    "home": "3",
    "recents": "187",
    "power": "26",
    "enter": "66",
    "volume_up": "24",
    "volume_down": "25",
}


class PhoneInputBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str | None = Field(default=None, max_length=32)
    text: str | None = Field(default=None, max_length=500)
    action: str | None = Field(default=None, max_length=16)
    x: float | None = Field(default=None, ge=0.0, le=1.0)
    y: float | None = Field(default=None, ge=0.0, le=1.0)
    x2: float | None = Field(default=None, ge=0.0, le=1.0)
    y2: float | None = Field(default=None, ge=0.0, le=1.0)
    duration_ms: int | None = Field(default=None, ge=10, le=2000)
    landscape: bool = False
    device_id: str | None = Field(default=None, max_length=128)


def _scale_touch_coords(nx: float, ny: float, size: tuple[int, int], landscape: bool) -> tuple[int, int]:
    sw, sh = min(size), max(size)
    if landscape:
        sw, sh = max(size), min(size)
    return (max(0, min(sw - 1, round(nx * sw))), max(0, min(sh - 1, round(ny * sh))))


@router.post("/input")
def phone_adb_input(request: Request, body: PhoneInputBody) -> dict[str, Any]:
    """Send key, text, tap, or swipe directly to USB ADB phone or queued bridge."""
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may drive phone input")
    serial = _first_adb_serial()
    adb_bin = _find_adb_bin()
    if serial and adb_bin:
        if body.action == "tap":
            if body.x is None or body.y is None:
                raise HTTPException(status_code=400, detail="tap requires x and y coordinates")
            px, py = _scale_touch_coords(body.x, body.y, _adb_display_size(adb_bin, serial), body.landscape)
            res = subprocess.run([adb_bin, "-s", serial, "shell", "input", "tap", str(px), str(py)], capture_output=True, text=True, timeout=4)
            return {"ok": res.returncode == 0, "action": "tap", "x": px, "y": py, "via": "adb"}
        if body.action == "swipe":
            if None in (body.x, body.y, body.x2, body.y2):
                raise HTTPException(status_code=400, detail="swipe requires x, y, x2, and y2")
            size = _adb_display_size(adb_bin, serial)
            px1, py1 = _scale_touch_coords(body.x, body.y, size, body.landscape)
            px2, py2 = _scale_touch_coords(body.x2, body.y2, size, body.landscape)
            dur = str(body.duration_ms or 240)
            res = subprocess.run([adb_bin, "-s", serial, "shell", "input", "swipe", str(px1), str(py1), str(px2), str(py2), dur], capture_output=True, text=True, timeout=4)
            return {"ok": res.returncode == 0, "action": "swipe", "via": "adb"}
        if body.key:
            code = _ADB_KEYEVENTS.get(body.key.lower())
            if not code:
                raise HTTPException(status_code=400, detail=f"Unsupported key: {body.key}")
            res = subprocess.run([adb_bin, "-s", serial, "shell", "input", "keyevent", code], capture_output=True, text=True, timeout=4)
            return {"ok": res.returncode == 0, "key": body.key, "via": "adb"}
        if body.text is not None:
            safe_txt = body.text.replace(" ", "%s").replace('"', '\\"').replace("'", "\\'")
            res = subprocess.run([adb_bin, "-s", serial, "shell", "input", "text", safe_txt], capture_output=True, text=True, timeout=5)
            return {"ok": res.returncode == 0, "via": "adb"}
        raise HTTPException(status_code=400, detail="Provide key, text, or touch action")

    if body.device_id and (body.action in {"tap", "swipe"} or body.key):
        device = devices.get_device(get_connection(), body.device_id)
        if device is None or device.revoked_at is not None or device.permissions.get("phone") is not True:
            raise HTTPException(status_code=404, detail="No active paired phone for touch control")
        action = body.action or "key"
        payload: dict[str, Any] = {"action": action}
        if action == "key":
            if body.key and body.key.lower() not in _ADB_KEYEVENTS:
                raise HTTPException(status_code=400, detail=f"Unsupported key: {body.key}")
            payload["key"] = (body.key or "").lower()
        else:
            if body.x is None or body.y is None:
                raise HTTPException(status_code=400, detail="Touch requires x and y coordinates")
            payload["x"] = body.x
            payload["y"] = body.y
            if action == "swipe":
                if body.x2 is None or body.y2 is None:
                    raise HTTPException(status_code=400, detail="Swipe requires x2 and y2")
                payload["x2"] = body.x2
                payload["y2"] = body.y2
                payload["duration_ms"] = body.duration_ms or 240
        cmd = store.enqueue(store.get_phone_connection(), device.id, "screen.touch", payload, ttl=10.0)
        return {"ok": True, "via": "bridge", "command_id": cmd["id"]}

    raise HTTPException(status_code=404, detail="No USB ADB phone connected")


def _resolve_screen_device_id(scope: dict[str, Any], requested: str | None) -> str | None:
    """Resolve and validate the target device id for screen viewer routes."""
    from backend.db.connection import get_connection
    from backend.security.remote_access import current_device
    from backend.sync import devices

    if "device" in scope:
        dev = current_device(scope)
        if dev is None or dev.revoked_at is not None:
            return None
        if requested and requested != dev.id:
            return None
        return dev.id
    if not requested:
        return None
    dev = devices.get_device(get_connection(), requested)
    if dev is None or dev.revoked_at is not None:
        return None
    return dev.id


@router.websocket("/screen/ws")
async def phone_screen_websocket(
    websocket: WebSocket,
    device: str | None = None,
    client: str | None = None,
):
    """Viewer WebSocket for live H.264 phone screen mirroring."""
    from backend.phone.screen import screen_hub
    from backend.security.remote_access import socket_allowed

    if client and "nectarlink" in client.lower():
        await websocket.close(code=1008)
        return
    if not socket_allowed(websocket.scope, "phone"):
        await websocket.close(code=1008)
        return
    target_device = await asyncio.to_thread(_resolve_screen_device_id, websocket.scope, device)
    if target_device is None:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    if not await screen_hub.attach_viewer(target_device, websocket):
        await websocket.close(code=1008)
        return

    async def _reader() -> None:
        while True:
            raw = await websocket.receive_text()
            if not socket_allowed(websocket.scope, "phone"):
                await websocket.close(code=1008)
                break
            still_valid = await asyncio.to_thread(_resolve_screen_device_id, websocket.scope, target_device)
            if still_valid is None:
                await websocket.close(code=1008)
                break
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if isinstance(msg, dict):
                await screen_hub.handle_viewer_text(target_device, msg)

    reader_task = asyncio.create_task(_reader())
    writer_task = asyncio.create_task(screen_hub.viewer_writer(target_device, websocket))
    try:
        done, pending = await asyncio.wait(
            {reader_task, writer_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        for task in done:
            exc = task.exception()
            if exc and not isinstance(exc, (WebSocketDisconnect, asyncio.CancelledError)):
                raise exc
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        await screen_hub.detach_viewer(target_device, websocket)


@router.get("/screen/status")
def phone_screen_status(request: Request, device: str | None = None) -> dict[str, Any]:
    """Return current screen mirroring session state, config, and stats."""
    from backend.phone.screen import screen_hub

    if _local(request):
        target = device or next(iter(_phone_sockets), "")
        if not target:
            return {"device_id": "", "state": "idle", "phone_connected": False, "viewer_attached": False}
        return screen_hub.status(target)
    target = _resolve_screen_device_id(request.scope, device)
    if target is None:
        raise HTTPException(status_code=403, detail="Device not authorized")
    return screen_hub.status(target)


@router.post("/screen/stop")
async def phone_screen_stop(request: Request, device: str | None = None) -> dict[str, Any]:
    """Local force-stop for an active phone screen mirroring session."""
    from backend.phone.screen import screen_hub

    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may force-stop screen mirroring")
    target = device or next(iter(_phone_sockets), "")
    if not target:
        return {"device_id": "", "state": "idle"}
    return await screen_hub.force_stop(target, reason="viewer_stopped")
