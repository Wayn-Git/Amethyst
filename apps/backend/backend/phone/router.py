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
import socket
import subprocess
import time
from pathlib import Path
from typing import Any, AsyncGenerator

from fastapi import APIRouter, Body, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from backend.config import amethyst_home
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
    "notification.action": {"key": ("str", 1, 256), "index": ("int", 0, 16)},
    "files.list": {"path": ("str", 0, 1_024), "limit": ("int", 1, 200)},
    "files.download": {"uri": ("str", 1, 2_048)},
    "files.listLocal": {"limit": ("int", 1, 200)},
    "files.pull": {
        "url": ("str", 1, 2_048),
        "name": ("str", 1, 256),
        "mime": ("str", 0, 128),
        "overwrite": ("bool", 0, 1),
    },
    "files.uploadShared": {
        "uri": ("str", 0, 2_048),
        "path": ("str", 0, 1_024),
        "name": ("str", 0, 256),
        "replace": ("bool", 0, 1),
    },
    "control.get": {},
    "control.set": {"name": ("str", 1, 32), "value": ("any", 0, 0)},
    "perm.check": {},
    "perm.ask": {"permission": ("str", 1, 64), "reason": ("str", 0, 256)},
    "apps.list": {"limit": ("int", 1, 1_000)},
    "apps.icons": {"packages": ("str", 1, 4_096)},
    "apps.launch": {"package": ("str", 1, 256)},
    "photos.list": {"limit": ("int", 1, 1000), "offset": ("int", 0, 100_000), "album": ("str", 0, 128)},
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
        "notifications_snapshot",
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
_phone_media_sockets: set[str] = set()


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


async def push_device_message(device_id: str, payload: dict[str, Any]) -> bool:
    """Push a direct JSON frame to an active /api/phone/ws socket for `device_id`."""
    ws = _phone_sockets.get(device_id)
    if ws is None:
        return False
    try:
        await ws.send_text(json.dumps(payload, separators=(",", ":")))
        return True
    except Exception:
        _phone_sockets.pop(device_id, None)
        return False


async def _deliver_command(device_id: str, command: dict[str, Any], *, preclaimed_running: bool) -> None:
    """Push `command` over WebSocket if preclaimed, or restore to pending for HTTP pollers."""
    pushed = await _push_command_over_ws(device_id, command)
    if pushed:
        if not preclaimed_running:
            await asyncio.to_thread(lambda: store.mark_running(store.get_phone_connection(), command["id"]))
    else:
        if preclaimed_running:
            await asyncio.to_thread(lambda: store.requeue_pending(store.get_phone_connection(), command["id"]))
        _wake_waiters(_cmd_waiters, device_id)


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


_OTP_HINT_RE = re.compile(r"\b(code|otp|verify|verification|pin|passcode|2fa|login|security)\b", re.I)
_OTP_DIGITS_RE = re.compile(r"\b(\d{4,8})\b")


def _extract_otp_code(text: str) -> str:
    if not text or not _OTP_HINT_RE.search(text):
        return ""
    match = _OTP_DIGITS_RE.search(text)
    return match.group(1) if match else ""


def _device_display_name(device_id: str) -> str:
    try:
        conn = get_connection()
        dev = devices.get_device(conn, device_id)
        if dev and dev.name:
            return dev.name
    except Exception:
        pass
    return "Phone"


def _compact_pc_media_for_phone(media: dict[str, Any] | None, *, pc_name: str, enabled: bool) -> dict[str, Any]:
    if not enabled or not media or not media.get("title"):
        return {"type": "pc_media", "pc_name": pc_name, "enabled": enabled, "media": None}
    return {
        "type": "pc_media",
        "pc_name": pc_name,
        "enabled": True,
        "media": {
            "status": str(media.get("status") or ""),
            "title": str(media.get("title") or ""),
            "artist": str(media.get("artist") or ""),
            "album": str(media.get("album") or ""),
            "app_name": str(media.get("app_name") or media.get("site_name") or "PC Media"),
            "player_id": str(media.get("player_id") or ""),
            "art_key": str(media.get("art_key") or ""),
            "artwork_url": str(media.get("artwork_url") or ""),
            "duration": media.get("duration"),
            "position": media.get("position") or 0,
            "can_play": bool(media.get("can_play", True)),
            "can_pause": bool(media.get("can_pause", True)),
            "can_next": bool(media.get("can_next", True)),
            "can_previous": bool(media.get("can_previous", True)),
        },
    }


async def _push_pc_media_to_phones() -> None:
    if not _phone_media_sockets:
        return
    try:
        from backend.remote.host_hub import host_hub

        media = host_hub._media
    except Exception:
        media = None
    enabled = bool(sync_hub.get_notification_prefs().get("phone_media_panel", True))
    pc_name = socket.gethostname() or "Desktop PC"
    frame = json.dumps(
        _compact_pc_media_for_phone(media, pc_name=pc_name, enabled=enabled),
        separators=(",", ":"),
    )
    for dev_id in list(_phone_media_sockets):
        ws = _phone_sockets.get(dev_id)
        if ws is None:
            _phone_media_sockets.discard(dev_id)
            continue
        try:
            await ws.send_text(frame)
        except Exception:
            _phone_media_sockets.discard(dev_id)
            _phone_sockets.pop(dev_id, None)


def _phone_icons_dir() -> Path:
    d = amethyst_home() / "phone_icons"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _safe_icon_pkg(package_name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", (package_name or "").strip())[:120]


def _get_cached_phone_icon_path(package_name: str) -> Path | None:
    slug = _safe_icon_pkg(package_name)
    if not slug:
        return None
    candidate = _phone_icons_dir() / f"{slug}.png"
    try:
        if candidate.is_file() and candidate.stat().st_size > 0:
            return candidate
    except OSError:
        pass
    return None


def _save_phone_icon_png(package_name: str, data_url: str) -> Path | None:
    slug = _safe_icon_pkg(package_name)
    if not slug or not isinstance(data_url, str) or ";base64," not in data_url:
        return None
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1], validate=False)
        if not raw:
            return None
        target = _phone_icons_dir() / f"{slug}.png"
        png_bytes = raw
        if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            from PIL import Image

            with Image.open(io.BytesIO(raw)) as im:
                rgba = im.convert("RGBA")
                buf = io.BytesIO()
                rgba.save(buf, format="PNG")
                png_bytes = buf.getvalue()
        tmp = target.with_suffix(".png.tmp")
        tmp.write_bytes(png_bytes)
        os.replace(tmp, target)
        return target
    except Exception:
        return None


async def _ensure_phone_icon_path(device_id: str, payload: dict[str, Any]) -> str | None:
    pkg = str(payload.get("package") or "").strip()
    if not pkg:
        return None
    inline_icon = payload.get("appIcon")
    if isinstance(inline_icon, str) and inline_icon.startswith("data:image/"):
        saved = await asyncio.to_thread(_save_phone_icon_png, pkg, inline_icon)
        if saved is not None:
            return str(saved)
    existing = await asyncio.to_thread(_get_cached_phone_icon_path, pkg)
    if existing is not None:
        return str(existing)
    if device_id not in _phone_sockets:
        return None
    try:
        command = await asyncio.to_thread(
            lambda: store.enqueue(
                store.get_phone_connection(),
                device_id,
                "apps.icons",
                {"packages": pkg},
                ttl=10.0,
                initial_state="running",
            )
        )
        evt = asyncio.Event()
        bucket = _res_waiters.setdefault(command["id"], set())
        bucket.add(evt)
        try:
            await _deliver_command(device_id, command, preclaimed_running=True)
            await asyncio.wait_for(evt.wait(), timeout=1.2)
            done = await asyncio.to_thread(lambda: store.get(store.get_phone_connection(), command["id"]))
            icons = (done or {}).get("result", {}).get("icons") if isinstance((done or {}).get("result"), dict) else None
            if isinstance(icons, dict) and isinstance(icons.get(pkg), str):
                saved = await asyncio.to_thread(_save_phone_icon_png, pkg, icons[pkg])
                if saved is not None:
                    return str(saved)
        finally:
            bucket.discard(evt)
            if not bucket:
                _res_waiters.pop(command["id"], None)
    except Exception:
        pass
    return None


def _format_phone_notification_for_pc(
    payload: dict[str, Any],
    device_name: str,
    *,
    icon_path: str | None = None,
) -> dict[str, str] | None:
    if payload.get("ongoing"):
        return None
    pkg = str(payload.get("package") or "")
    if pkg == "app.amethyst.companion":
        return None
    prefs = sync_hub.get_notification_prefs()
    if not prefs.get("desktop_notifications", True):
        return None
    app = str(payload.get("app") or pkg or "Phone").strip() or "Phone"
    blocked = {x.lower() for x in (prefs.get("blocked_apps") or [])}
    silent = {x.lower() for x in (prefs.get("silent_apps") or [])}
    if app.lower() in blocked or pkg.lower() in blocked or app.lower() in silent or pkg.lower() in silent:
        return None

    title_raw = str(payload.get("title") or "").strip()
    conv_title = str(payload.get("conversationTitle") or "").strip()
    subtext = str(payload.get("subtext") or payload.get("summary") or "").strip()
    category_raw = str(payload.get("category") or "").strip().lower()
    raw_messages = payload.get("messages") if isinstance(payload.get("messages"), list) else []

    if conv_title and conv_title.lower() != app.lower():
        if not title_raw or title_raw.lower() in conv_title.lower():
            head_subject = conv_title
        elif conv_title.lower() in title_raw.lower():
            head_subject = title_raw
        else:
            head_subject = f"{conv_title} ({title_raw})"
    else:
        head_subject = title_raw
    summary = (
        f"{app} · {head_subject}"
        if head_subject and head_subject.lower() != app.lower()
        else f"{app} · {device_name}"
    )

    lines: list[str] = []
    if (
        subtext
        and subtext.lower() not in (app.lower(), head_subject.lower(), title_raw.lower(), conv_title.lower())
    ):
        lines.append(subtext)
    if raw_messages:
        for msg in raw_messages[-3:]:
            if not isinstance(msg, dict):
                continue
            txt = str(msg.get("text") or "").strip()
            snd = str(msg.get("sender") or "").strip()
            if not txt:
                continue
            lines.append(f"{snd}: {txt}" if snd and snd.lower() != head_subject.lower() else txt)
    else:
        text_body = str(payload.get("bigText") or payload.get("text") or "").strip()
        if text_body:
            lines.append(text_body)

    body = "\n".join(lines).strip()
    otp = _extract_otp_code(f"{title_raw} {body}")
    if otp:
        body = f"{body}\nCode: {otp}".strip()

    urgency = "critical" if category_raw in {"call", "alarm"} else "normal"
    if category_raw == "call":
        category = "call.incoming"
        fallback_icon = "call-start"
    elif category_raw == "email":
        category = "email.arrived"
        fallback_icon = "mail-unread"
    elif category_raw == "msg" or raw_messages:
        category = "im.received"
        fallback_icon = "mail-unread"
    else:
        category = "device.added"
        fallback_icon = "phone"
    sync_key = re.sub(r"[^A-Za-z0-9._-]+", "_", str(payload.get("key") or f"{app}_{head_subject}"))[:64]
    return {
        "title": summary,
        "body": body or f"New notification on {device_name}",
        "category": category,
        "urgency": urgency,
        "icon": icon_path or fallback_icon,
        "key": sync_key,
    }


async def _mirror_notification_to_pc(device_id: str, payload: dict[str, Any]) -> None:
    try:
        from backend import notify as desktop_notify

        icon_path = await _ensure_phone_icon_path(device_id, payload)
        device_name = await asyncio.to_thread(_device_display_name, device_id)
        formatted = _format_phone_notification_for_pc(payload, device_name, icon_path=icon_path)
        if not formatted:
            return
        await desktop_notify.notify_phone(**formatted)
    except Exception:
        pass


async def _handle_inbound_phone_events(device_id: str, events: list[dict[str, Any]]) -> None:
    if not events:
        return
    sanitized_events: list[dict[str, Any]] = []
    icons_to_cache: list[tuple[str, str]] = []
    for ev in events:
        kind = str(ev.get("kind") or "")
        payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
        if kind == "notification" and isinstance(payload.get("appIcon"), str) and payload.get("package"):
            pkg = str(payload.get("package") or "").strip()
            icon_data = payload.get("appIcon", "")
            if pkg and icon_data.startswith("data:image/"):
                icons_to_cache.append((pkg, icon_data))
            cleaned_payload = {k: v for k, v in payload.items() if k != "appIcon"}
            sanitized_events.append({**ev, "payload": cleaned_payload})
        else:
            sanitized_events.append(ev)

    for pkg, icon_data in icons_to_cache:
        await asyncio.to_thread(_save_phone_icon_png, pkg, icon_data)

    sync_hub.record_events(device_id, sanitized_events)
    chime_candidate: dict[str, Any] | None = None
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
            chime_candidate = payload
        elif kind == "notification":
            await _mirror_notification_to_pc(device_id, payload)

    if chime_candidate is not None:
        sound_prefs = sync_hub.get_sound_prefs()
        notif_prefs = sync_hub.get_notification_prefs()
        chime_app = str(chime_candidate.get("app") or "").strip().lower()
        chime_pkg = str(chime_candidate.get("package") or "").strip().lower()
        blocked = {x.lower() for x in (notif_prefs.get("blocked_apps") or [])}
        silent = {x.lower() for x in (notif_prefs.get("silent_apps") or [])}
        is_muted_app = (chime_app and (chime_app in blocked or chime_app in silent)) or (
            chime_pkg and (chime_pkg in blocked or chime_pkg in silent)
        )
        ts_ms = chime_candidate.get("ts")
        stale = isinstance(ts_ms, (int, float)) and ts_ms > 0 and (time.time() * 1000.0 - float(ts_ms)) > 15_000.0
        if (
            not is_muted_app
            and not stale
            and chime_pkg != "app.amethyst.companion"
            and sound_prefs.get("enabled", True)
            and int(sound_prefs.get("volume", 100)) > 0
        ):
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
        ws_live = device.id in _phone_sockets
        try:
            command = store.enqueue(
                store.get_phone_connection(),
                device.id,
                body.op,
                payload,
                ttl=body.ttl,
                initial_state="running" if ws_live else "pending",
            )
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        return {"device_id": device.id, "command": command, "ws_live": ws_live}

    out = await asyncio.to_thread(_do)
    await _deliver_command(out["device_id"], out["command"], preclaimed_running=out["ws_live"])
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
    from backend.remote.host_hub import host_hub

    screen_hub.phone_connected(device.id, websocket.send_text)
    pc_name = socket.gethostname() or "Desktop PC"

    media_queue = host_hub.subscribe() if host_hub._running else None
    media_task: asyncio.Task[None] | None = None
    if media_queue is not None:
        async def _forward_pc_media() -> None:
            try:
                while True:
                    ev = await media_queue.get()
                    if ev.get("type") != "media_state":
                        continue
                    if device.id not in _phone_media_sockets:
                        continue
                    enabled_media = bool(sync_hub.get_notification_prefs().get("phone_media_panel", True))
                    frame = _compact_pc_media_for_phone(
                        ev.get("data") if isinstance(ev.get("data"), dict) else None,
                        pc_name=pc_name,
                        enabled=enabled_media,
                    )
                    await websocket.send_text(json.dumps(frame, separators=(",", ":")))
            except (asyncio.CancelledError, Exception):
                pass

        media_task = asyncio.create_task(_forward_pc_media())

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
            elif msg_type == "media_subscribe":
                _phone_media_sockets.add(device.id)
                enabled_media = bool(sync_hub.get_notification_prefs().get("phone_media_panel", True))
                await websocket.send_text(
                    json.dumps(
                        _compact_pc_media_for_phone(host_hub._media, pc_name=pc_name, enabled=enabled_media),
                        separators=(",", ":"),
                    )
                )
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
        _phone_media_sockets.discard(device.id)
        if media_task is not None:
            media_task.cancel()
        if media_queue is not None:
            host_hub.unsubscribe(media_queue)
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


class NotificationPrefsBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    desktop_notifications: bool | None = None
    phone_media_panel: bool | None = None
    blocked_apps: list[str] | None = None
    silent_apps: list[str] | None = None


@router.get("/notifications/prefs")
def get_phone_notification_prefs(request: Request) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect notification prefs")
    return sync_hub.get_notification_prefs()


@router.get("/app-icon")
def get_phone_app_icon(request: Request, package: str = Query(..., min_length=1, max_length=256)) -> FileResponse:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may read cached app icons")
    path = _get_cached_phone_icon_path(package)
    if path is None:
        raise HTTPException(status_code=404, detail="Icon not cached")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


@router.post("/notifications/prefs")
async def set_phone_notification_prefs(request: Request, body: NotificationPrefsBody) -> dict[str, Any]:
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may update notification prefs")
    updated = sync_hub.set_notification_prefs(
        desktop_notifications=body.desktop_notifications,
        phone_media_panel=body.phone_media_panel,
        blocked_apps=body.blocked_apps,
        silent_apps=body.silent_apps,
    )
    if body.phone_media_panel is not None:
        await _push_pc_media_to_phones()
    return updated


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
        ws_live = device.id in _phone_sockets
        command = store.enqueue(
            store.get_phone_connection(),
            device.id,
            "perm.ask",
            payload,
            ttl=60.0,
            initial_state="running" if ws_live else "pending",
        )
        return {"device_id": device.id, "command": command, "ws_live": ws_live}

    out = await asyncio.to_thread(_do)
    await _deliver_command(out["device_id"], out["command"], preclaimed_running=out["ws_live"])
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
async def upload_file(request: Request, file: UploadFile = File(...), name: str | None = Form(default=None)) -> dict[str, Any]:
    """A paired phone hands the desktop a file, into the transfer directory.

    The file never passes through the command queue: a result row is a small
    JSON document and would either truncate a photo or turn a 40 MB upload into
    a base64 string inside SQLite. The phone uploads, then reports the name.
    """
    device = _device(request)
    data = await asyncio.to_thread(file.file.read, MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is too large")
    filename = name or file.filename or "phone-file.bin"
    saved = await asyncio.to_thread(save_transfer_file, filename, data)
    sync_hub.publish("file_received", saved, device_id=device.id)
    sync_hub.publish("files_changed", {"file": saved}, device_id=device.id)
    try:
        from backend.remote.router import broadcast_remote_event

        await broadcast_remote_event("files_changed", {"file": saved})
    except Exception:
        pass
    if sync_hub.get_notification_prefs().get("desktop_notifications", True):
        try:
            from backend import notify as desktop_notify

            size_bytes = int(saved.get("size_bytes") or len(data))
            size_label = (
                f"{size_bytes / (1024 * 1024):.1f} MB"
                if size_bytes >= 1024 * 1024
                else f"{max(1, size_bytes // 1024)} KB"
            )
            saved_name = str(saved.get("name") or filename)
            await desktop_notify.notify_phone(
                f"Received from {device.name}",
                f"Saved {saved_name} ({size_label}) to Amethyst Transfers",
                key=f"transfer_{saved_name}",
                category="transfer.complete",
                icon="folder-download",
                timeout_ms=5500,
            )
        except Exception:
            pass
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


def _list_adb_devices(adb_bin: str | None) -> list[dict[str, Any]]:
    if not adb_bin:
        return []
    rows: list[dict[str, Any]] = []
    try:
        out = subprocess.run([adb_bin, "devices", "-l"], capture_output=True, text=True, timeout=3).stdout
        for line in out.splitlines()[1:]:
            parts = line.split()
            if len(parts) < 2:
                continue
            serial, state = parts[0], parts[1]
            if serial.startswith("*"):
                continue
            model = ""
            for token in parts[2:]:
                if token.startswith("model:"):
                    model = token.split(":", 1)[1].replace("_", " ").strip()
                    break
            is_wifi = bool(re.match(r"^\d+\.\d+\.\d+\.\d+:\d+$", serial)) or "._adb" in serial
            rows.append(
                {
                    "serial": serial,
                    "state": state,
                    "kind": "wifi" if is_wifi else "usb",
                    "authorized": state == "device",
                    "model": model,
                }
            )
    except Exception:
        pass
    return rows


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


def _discover_mdns_services(adb_bin: str | None) -> dict[str, list[dict[str, Any]]]:
    connect_list: list[dict[str, Any]] = []
    pairing_list: list[dict[str, Any]] = []
    seen_connect: set[str] = set()
    seen_pairing: set[str] = set()
    if not adb_bin:
        return {"connect": connect_list, "pairing": pairing_list}
    try:
        out = subprocess.run([adb_bin, "mdns", "services"], capture_output=True, text=True, timeout=2).stdout
        for line in out.splitlines():
            m = re.search(r"(\d+\.\d+\.\d+\.\d+):(\d+)", line)
            if not m:
                continue
            host, port = m.group(1), int(m.group(2))
            target = f"{host}:{port}"
            name = (line.split()[0] if line.split() else target).strip()
            entry = {"name": name, "host": host, "port": port, "target": target}
            if "_adb-tls-connect._tcp" in line and target not in seen_connect:
                seen_connect.add(target)
                connect_list.append(entry)
            elif "_adb-tls-pairing._tcp" in line and target not in seen_pairing:
                seen_pairing.add(target)
                pairing_list.append(entry)
    except Exception:
        pass
    return {"connect": connect_list, "pairing": pairing_list}


def _detect_phone_wifi_ip(adb_bin: str | None = None, usb_serial: str = "", device_id: str = "") -> str | None:
    target_id = device_id or next(iter(_phone_sockets), "")
    if target_id:
        try:
            snap = sync_hub.get_snapshot(target_id)
            dev_snap = snap.get("device") or (snap.get("devices") or {}).get(target_id) or {}
            conn = dev_snap.get("connectivity") or {}
            ip = str(conn.get("wifiIp") or conn.get("ip") or "").strip()
            if re.match(r"^\d+\.\d+\.\d+\.\d+$", ip) and not ip.startswith("127."):
                return ip
        except Exception:
            pass
        ws = _phone_sockets.get(target_id)
        if ws is not None and ws.client is not None:
            client_host = str(getattr(ws.client, "host", "") or "").strip()
            if re.match(r"^\d+\.\d+\.\d+\.\d+$", client_host) and not client_host.startswith("127."):
                return client_host
    if adb_bin and usb_serial:
        for cmd in (
            [adb_bin, "-s", usb_serial, "shell", "ip", "-f", "inet", "addr", "show", "wlan0"],
            [adb_bin, "-s", usb_serial, "shell", "ip", "route", "get", "1.1.1.1"],
        ):
            try:
                res = subprocess.run(cmd, capture_output=True, text=True, timeout=3)
                out = res.stdout or ""
                m = re.search(r"(?:inet|src)\s+(\d+\.\d+\.\d+\.\d+)", out)
                if m and not m.group(1).startswith("127."):
                    return m.group(1)
            except Exception:
                pass
    return None


def _tcp_port_open(host: str, port: int, timeout: float = 0.25) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _discover_wireless_adb_targets(adb_bin: str, device_id: str = "") -> list[str]:
    targets = [item["target"] for item in _discover_mdns_services(adb_bin)["connect"]]
    ip = _detect_phone_wifi_ip(adb_bin, "", device_id)
    if ip:
        cand = f"{ip}:5555"
        if cand not in targets:
            targets.append(cand)
    return targets


def _ensure_wireless_adb_serial(device_id: str = "") -> str | None:
    serial = _first_adb_serial()
    if serial:
        return serial
    adb_bin = _find_adb_bin()
    if not adb_bin or not shutil.which("scrcpy"):
        return None
    for target in _discover_wireless_adb_targets(adb_bin, device_id):
        try:
            res = subprocess.run([adb_bin, "connect", target], capture_output=True, text=True, timeout=2)
            if "connected to" in (res.stdout + res.stderr).lower():
                serial = _first_adb_serial()
                if serial:
                    return serial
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
    device_id: str | None = Field(default=None, max_length=128)


class AdbPairBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    host: str | None = Field(default=None, max_length=128)
    port: int | None = Field(default=None, ge=1, le=65535)
    code: str = Field(..., min_length=4, max_length=16)
    connect_port: int | None = Field(default=None, ge=1, le=65535)
    device_id: str | None = Field(default=None, max_length=128)


class AdbDeviceActionBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    device_id: str | None = Field(default=None, max_length=128)


@router.get("/adb/status")
async def phone_adb_status(
    request: Request,
    device_id: str = Query(default=""),
    auto_connect: bool = Query(default=True),
) -> dict[str, Any]:
    """Inspect ADB + scrcpy readiness, USB devices, and mDNS Wireless Debugging targets."""
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may inspect ADB status")
    clean_dev_id = device_id.strip()

    def _inspect() -> dict[str, Any]:
        adb_bin = _find_adb_bin()
        scrcpy_bin = shutil.which("scrcpy")
        rows = _list_adb_devices(adb_bin)
        mdns = _discover_mdns_services(adb_bin)
        usb_row = next((r for r in rows if r["kind"] == "usb" and r["authorized"]), None)
        wifi_row = next((r for r in rows if r["kind"] == "wifi" and r["authorized"]), None)
        unauth_row = next((r for r in rows if not r["authorized"]), None)
        phone_ip = _detect_phone_wifi_ip(adb_bin, usb_row["serial"] if usb_row else "", clean_dev_id)

        if adb_bin and auto_connect and not wifi_row:
            candidates = [item["target"] for item in mdns["connect"]]
            if phone_ip and _tcp_port_open(phone_ip, 5555):
                cand = f"{phone_ip}:5555"
                if cand not in candidates:
                    candidates.append(cand)
            for target in candidates:
                try:
                    res = subprocess.run([adb_bin, "connect", target], capture_output=True, text=True, timeout=2)
                    if "connected to" in (res.stdout + res.stderr).lower():
                        rows = _list_adb_devices(adb_bin)
                        wifi_row = next((r for r in rows if r["kind"] == "wifi" and r["authorized"]), None)
                        usb_row = next((r for r in rows if r["kind"] == "usb" and r["authorized"]), None)
                        if wifi_row:
                            break
                except Exception:
                    pass

        target_id = clean_dev_id or next(iter(_phone_sockets), "")
        dev_flags: dict[str, Any] = {"developerOptions": None, "wirelessDebug": None}
        if target_id:
            try:
                snap = sync_hub.get_snapshot(target_id)
                dev_snap = snap.get("device") or (snap.get("devices") or {}).get(target_id) or {}
                perms = dev_snap.get("permissions") or {}
                if "developerOptions" in perms:
                    dev_flags["developerOptions"] = bool(perms.get("developerOptions"))
                if "wirelessDebug" in perms:
                    dev_flags["wirelessDebug"] = bool(perms.get("wirelessDebug"))
            except Exception:
                pass

        adb_installed = adb_bin is not None
        scrcpy_installed = scrcpy_bin is not None
        if not adb_installed or not scrcpy_installed:
            mode = "missing_tools"
        elif wifi_row:
            mode = "ready_wireless"
        elif usb_row:
            mode = "ready_usb"
        elif unauth_row:
            mode = "usb_unauthorized"
        elif mdns["pairing"]:
            mode = "pairing_detected"
        else:
            mode = "needs_setup"

        pair_suggestion = None
        if mdns["pairing"]:
            pair_suggestion = {
                "host": mdns["pairing"][0]["host"],
                "port": mdns["pairing"][0]["port"],
                "source": "mdns",
            }
        elif phone_ip:
            pair_suggestion = {"host": phone_ip, "port": None, "source": "phone"}

        return {
            "adbInstalled": adb_installed,
            "scrcpyInstalled": scrcpy_installed,
            "ready": bool(adb_installed and scrcpy_installed and (wifi_row or usb_row)),
            "mode": mode,
            "usbSerial": usb_row["serial"] if usb_row else None,
            "wirelessSerial": wifi_row["serial"] if wifi_row else None,
            "unauthorizedSerial": unauth_row["serial"] if unauth_row else None,
            "devices": rows,
            "phoneIp": phone_ip,
            "mdnsPairing": mdns["pairing"],
            "mdnsConnect": mdns["connect"],
            "pairSuggestion": pair_suggestion,
            "phoneFlags": dev_flags,
        }

    return await asyncio.to_thread(_inspect)


@router.post("/adb/enable-wireless")
async def phone_adb_enable_wireless(
    request: Request,
    body: AdbDeviceActionBody | None = Body(default=None),
) -> dict[str, Any]:
    """One-click switch from a connected USB ADB session to Wireless ADB (tcpip 5555)."""
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may enable Wireless ADB")
    adb_bin = _find_adb_bin()
    if not adb_bin:
        raise HTTPException(status_code=400, detail="adb is not installed on this PC")
    clean_dev_id = (body.device_id or "").strip() if body and body.device_id else ""

    def _switch_to_wireless() -> dict[str, Any]:
        rows = _list_adb_devices(adb_bin)
        usb_row = next((r for r in rows if r["kind"] == "usb" and r["authorized"]), None)
        if not usb_row:
            unauth = next((r for r in rows if r["kind"] == "usb" and not r["authorized"]), None)
            if unauth:
                return {"ok": False, "error": "Tap 'Allow USB debugging' on your phone screen, then try again."}
            wifi_row = next((r for r in rows if r["kind"] == "wifi" and r["authorized"]), None)
            if wifi_row:
                return {"ok": True, "serial": wifi_row["serial"], "message": f"Already connected wirelessly ({wifi_row['serial']})."}
            return {"ok": False, "error": "Plug in a USB cable once for 1-click setup, or use the 6-digit wireless pairing code."}

        ip = _detect_phone_wifi_ip(adb_bin, usb_row["serial"], clean_dev_id)
        if not ip:
            return {"ok": False, "error": "Connect your phone to the same Wi-Fi network as this PC first."}

        tcp_res = subprocess.run(
            [adb_bin, "-s", usb_row["serial"], "tcpip", "5555"],
            capture_output=True,
            text=True,
            timeout=6,
        )
        tcp_out = (tcp_res.stdout + "\n" + tcp_res.stderr).strip()
        if tcp_res.returncode != 0:
            return {"ok": False, "error": tcp_out or "Could not switch USB ADB to wireless mode"}

        target = f"{ip}:5555"
        last_conn_out = ""
        for _ in range(2):
            time.sleep(0.8)
            conn_res = subprocess.run([adb_bin, "connect", target], capture_output=True, text=True, timeout=4)
            last_conn_out = (conn_res.stdout + "\n" + conn_res.stderr).strip()
            refreshed = _list_adb_devices(adb_bin)
            if any(r["serial"] == target and r["authorized"] for r in refreshed):
                return {
                    "ok": True,
                    "serial": target,
                    "ip": ip,
                    "message": f"Wireless ADB connected ({target}). You can unplug the USB cable now.",
                }
        return {"ok": False, "error": last_conn_out or f"Phone did not accept wireless ADB at {target}. Keep both devices on the same Wi-Fi."}

    out = await asyncio.to_thread(_switch_to_wireless)
    if not out.get("ok"):
        raise HTTPException(status_code=400, detail=out.get("error") or "Could not enable Wireless ADB")
    return out


@router.post("/adb/open-settings")
async def phone_adb_open_settings(
    request: Request,
    body: AdbDeviceActionBody | None = Body(default=None),
) -> dict[str, Any]:
    """Ask the connected phone to open Developer options / Wireless debugging settings."""
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may prompt phone settings")
    clean_dev_id = (body.device_id or "").strip() if body and body.device_id else ""

    def _enqueue() -> dict[str, Any] | None:
        target_id = clean_dev_id or next(iter(_phone_sockets), "")
        if not target_id:
            for dev in devices.live(get_connection()):
                if dev.permissions.get("phone") is True and sync_hub.is_device_online(dev.id):
                    target_id = dev.id
                    break
        if not target_id:
            return None
        dev = devices.get_device(get_connection(), target_id)
        if dev is None or dev.revoked_at is not None or dev.permissions.get("phone") is not True:
            return None
        ws_live = dev.id in _phone_sockets
        command = store.enqueue(
            store.get_phone_connection(),
            dev.id,
            "perm.ask",
            {"permission": "wireless", "reason": "Turn on Wireless debugging in Developer options."},
            ttl=30.0,
            initial_state="running" if ws_live else "pending",
        )
        return {"device_id": dev.id, "command": command, "ws_live": ws_live}

    queued = await asyncio.to_thread(_enqueue)
    if queued is None:
        raise HTTPException(status_code=400, detail="Connect your phone first so PC can open Wireless debugging settings on it.")
    await _deliver_command(
        queued["device_id"],
        queued["command"],
        preclaimed_running=queued["ws_live"],
    )
    return {"ok": True, "device_id": queued["device_id"], "command_id": queued["command"]["id"]}


@router.post("/adb/pair")
async def phone_adb_pair(request: Request, body: AdbPairBody) -> dict[str, Any]:
    """Pair Android Wireless Debugging (ADB over Wi-Fi) with optional auto-discovered IP/port."""
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may pair ADB")
    adb_bin = _find_adb_bin()
    if not adb_bin:
        raise HTTPException(status_code=400, detail="adb binary is not installed on this PC")
    clean_host = (body.host or "").strip()
    if clean_host and not re.match(r"^[A-Za-z0-9.\-:]+$", clean_host):
        raise HTTPException(status_code=400, detail="Invalid host address")
    clean_dev_id = (body.device_id or "").strip()

    def _pair_and_connect() -> dict[str, Any]:
        resolved_host = clean_host
        resolved_port = body.port
        if not resolved_host or not resolved_port:
            mdns_pair = _discover_mdns_services(adb_bin)["pairing"]
            if mdns_pair:
                if not resolved_host:
                    resolved_host = mdns_pair[0]["host"]
                if not resolved_port:
                    resolved_port = mdns_pair[0]["port"]
        if not resolved_host or not resolved_port:
            return {
                "ok": False,
                "error": "Could not auto-detect phone pairing port. Keep 'Pair device with pairing code' open on your phone, or enter the IP and port manually.",
            }

        pair_target = f"{resolved_host}:{resolved_port}"
        pair_res = subprocess.run(
            [adb_bin, "pair", pair_target, body.code.strip()],
            capture_output=True,
            text=True,
            timeout=10,
        )
        pair_out = (pair_res.stdout + "\n" + pair_res.stderr).strip()
        if pair_res.returncode != 0 and "successfully paired" not in pair_out.lower():
            return {"ok": False, "error": pair_out or "Wireless ADB pairing failed"}
        if body.connect_port:
            subprocess.run(
                [adb_bin, "connect", f"{resolved_host}:{body.connect_port}"],
                capture_output=True,
                text=True,
                timeout=4,
            )
        serial = _ensure_wireless_adb_serial(clean_dev_id)
        if not serial:
            for _ in range(2):
                time.sleep(0.5)
                serial = _ensure_wireless_adb_serial(clean_dev_id)
                if serial:
                    break
        return {"ok": True, "serial": serial, "output": pair_out, "pairedTarget": pair_target}

    out = await asyncio.to_thread(_pair_and_connect)
    if not out.get("ok"):
        raise HTTPException(status_code=400, detail=out.get("error") or "Wireless ADB pairing failed")
    return out


@router.post("/mirror")
async def phone_launch_mirror(request: Request, body: MirrorBody | None = Body(default=None)) -> dict[str, Any]:
    global _scrcpy_proc
    if not _local(request):
        raise HTTPException(status_code=403, detail="Only this machine may open the mirror window")
    pkg = body.package.strip() if body and body.package else None
    if pkg and not _PKG_NAME_RE.match(pkg):
        raise HTTPException(status_code=400, detail="Invalid app package name")

    serial = await asyncio.to_thread(_ensure_wireless_adb_serial, (body.device_id or "").strip() if body and body.device_id else "")
    scrcpy_bin = shutil.which("scrcpy")
    if not serial or not scrcpy_bin:
        if pkg:
            def _resolve_wireless() -> dict[str, Any] | None:
                target_id = (body.device_id or "").strip() if body and body.device_id else ""
                if not target_id:
                    target_id = next(iter(_phone_sockets), "")
                if not target_id:
                    for dev in devices.live(get_connection()):
                        if dev.permissions.get("phone") is True and sync_hub.is_device_online(dev.id):
                            target_id = dev.id
                            break
                if not target_id:
                    return None
                dev = devices.get_device(get_connection(), target_id)
                if dev is None or dev.revoked_at is not None or dev.permissions.get("phone") is not True:
                    return None
                if target_id not in _phone_sockets and not sync_hub.is_device_online(target_id):
                    return None
                ws_live = dev.id in _phone_sockets
                command = store.enqueue(
                    store.get_phone_connection(),
                    dev.id,
                    "apps.launch",
                    {"package": pkg},
                    ttl=30.0,
                    initial_state="running" if ws_live else "pending",
                )
                return {"device_id": dev.id, "command": command, "ws_live": ws_live}

            bridge_out = await asyncio.to_thread(_resolve_wireless)
            if bridge_out is not None:
                await _deliver_command(
                    bridge_out["device_id"],
                    bridge_out["command"],
                    preclaimed_running=bridge_out["ws_live"],
                )
                return {
                    "ok": True,
                    "via": "bridge",
                    "package": pkg,
                    "launched": True,
                    "mirrorAvailable": True,
                    "command_id": bridge_out["command"]["id"],
                }
        raise HTTPException(status_code=400, detail="USB/ADB connection and scrcpy are required to open a mirror window")
    env = os.environ.copy()
    adb_bin = _find_adb_bin()
    if adb_bin:
        env["ADB"] = adb_bin

    if pkg:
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
