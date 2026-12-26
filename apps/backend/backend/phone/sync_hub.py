"""In-memory real-time phone sync hub for sub-50ms state and event propagation."""

from __future__ import annotations

import asyncio
import time
from typing import Any

_device_states: dict[str, dict[str, Any]] = {}
_device_channels: dict[str, set[str]] = {}
_device_manually_offline: set[str] = set()
_offline_grace_handles: dict[str, asyncio.TimerHandle] = {}
_reconnect_requests: dict[str, dict[str, Any]] = {}
_subscribers: dict[asyncio.Queue[dict[str, Any]], asyncio.AbstractEventLoop | None] = {}
_clipboard_latest: dict[str, Any] = {"text": "", "source": "", "ts": 0.0}
_sound_prefs: dict[str, Any] = {"enabled": True, "volume": 100}
_notification_prefs: dict[str, Any] = {
    "desktop_notifications": True,
    "phone_media_panel": True,
    "blocked_apps": [],
    "silent_apps": [],
}

#: Idle timeout for HTTP-only clients that do not hold an open WebSocket.
HTTP_ONLINE_TTL_SECONDS = 45.0
#: Grace period before declaring a device offline after a silent WebSocket drop.
WS_RECONNECT_GRACE_SECONDS = 15.0


def _cancel_offline_grace(device_id: str) -> None:
    handle = _offline_grace_handles.pop(device_id, None)
    if handle is not None:
        try:
            handle.cancel()
        except Exception:
            pass


def _finalize_channel_disconnect(device_id: str, reason: str) -> None:
    _offline_grace_handles.pop(device_id, None)
    if not device_id or _device_channels.get(device_id):
        return
    slot = _ensure_device(device_id)
    last_seen = float(slot.get("last_seen") or 0.0)
    # Keep device online if HTTP heartbeat / poll was received very recently.
    if device_id not in _device_manually_offline and last_seen > 0.0 and (time.time() - last_seen) < WS_RECONNECT_GRACE_SECONDS:
        try:
            loop = asyncio.get_running_loop()
            remaining_wait = max(1.0, HTTP_ONLINE_TTL_SECONDS - (time.time() - last_seen))
            _offline_grace_handles[device_id] = loop.call_later(
                remaining_wait,
                _finalize_channel_disconnect,
                device_id,
                reason,
            )
            return
        except RuntimeError:
            pass
    was_slot_online = bool(slot.get("online"))
    slot["channels"] = []
    slot["online"] = False
    if was_slot_online or is_device_online(device_id):
        publish(
            "device_disconnected",
            {"device_id": device_id, "online": False, "channels": [], "reason": reason},
            device_id=device_id,
        )


def _enqueue(q: asyncio.Queue[dict[str, Any]], msg: dict[str, Any]) -> None:
    try:
        q.put_nowait(msg)
    except asyncio.QueueFull:
        try:
            q.get_nowait()
            q.put_nowait(msg)
        except Exception:
            pass


def get_sound_prefs() -> dict[str, Any]:
    return dict(_sound_prefs)


def set_sound_prefs(*, enabled: bool | None = None, volume: int | None = None) -> dict[str, Any]:
    if isinstance(enabled, bool):
        _sound_prefs["enabled"] = enabled
    if isinstance(volume, int) and not isinstance(volume, bool):
        _sound_prefs["volume"] = max(0, min(100, volume))
    out = dict(_sound_prefs)
    publish("sound_prefs", out)
    return out


def _desktop_notifier_available() -> bool:
    try:
        from backend import notify as desktop_notify

        return bool(desktop_notify.available())
    except Exception:
        return False


def get_notification_prefs() -> dict[str, Any]:
    return {
        "desktop_notifications": bool(_notification_prefs.get("desktop_notifications", True)),
        "phone_media_panel": bool(_notification_prefs.get("phone_media_panel", True)),
        "blocked_apps": list(_notification_prefs.get("blocked_apps") or []),
        "silent_apps": list(_notification_prefs.get("silent_apps") or []),
        "desktop_notifier_available": _desktop_notifier_available(),
    }


def set_notification_prefs(
    *,
    desktop_notifications: bool | None = None,
    phone_media_panel: bool | None = None,
    blocked_apps: list[str] | None = None,
    silent_apps: list[str] | None = None,
) -> dict[str, Any]:
    if isinstance(desktop_notifications, bool):
        _notification_prefs["desktop_notifications"] = desktop_notifications
    if isinstance(phone_media_panel, bool):
        _notification_prefs["phone_media_panel"] = phone_media_panel
    if isinstance(blocked_apps, list):
        _notification_prefs["blocked_apps"] = [str(x).strip() for x in blocked_apps if str(x).strip()][:128]
    if isinstance(silent_apps, list):
        _notification_prefs["silent_apps"] = [str(x).strip() for x in silent_apps if str(x).strip()][:128]
    out = get_notification_prefs()
    publish("notification_prefs", out)
    return out


def _ensure_device(device_id: str) -> dict[str, Any]:
    slot = _device_states.get(device_id)
    if slot is None:
        slot = {
            "device_id": device_id,
            "battery": None,
            "connectivity": None,
            "controls": None,
            "permissions": None,
            "notifications": [],
            "clipboard": "",
            "last_seen": 0.0,
            "online": False,
            "channels": [],
        }
        _device_states[device_id] = slot
    return slot


def is_device_online(device_id: str, *, max_idle_seconds: float = HTTP_ONLINE_TTL_SECONDS) -> bool:
    channels = _device_channels.get(device_id)
    if channels:
        return True
    if device_id in _device_manually_offline:
        return False
    slot = _device_states.get(device_id)
    if not slot:
        return False
    last_seen = float(slot.get("last_seen") or 0.0)
    return last_seen > 0.0 and (time.time() - last_seen) < max_idle_seconds


def device_presence(device_id: str) -> dict[str, Any]:
    slot = _device_states.get(device_id)
    channels = sorted(_device_channels.get(device_id, ()))
    online = is_device_online(device_id)
    last_seen = float(slot.get("last_seen") or 0.0) if slot else 0.0
    return {
        "online": online,
        "channels": channels,
        "last_seen": last_seen,
        "manually_disconnected": device_id in _device_manually_offline,
    }


def _sync_slot_presence(device_id: str) -> dict[str, Any]:
    slot = _ensure_device(device_id)
    channels = sorted(_device_channels.get(device_id, ()))
    slot["channels"] = channels
    slot["online"] = is_device_online(device_id)
    return slot


def mark_channel_connected(device_id: str, channel: str) -> None:
    if not device_id or not channel:
        return
    _cancel_offline_grace(device_id)
    was_online = is_device_online(device_id)
    _device_manually_offline.discard(device_id)
    _device_channels.setdefault(device_id, set()).add(channel)
    slot = _ensure_device(device_id)
    slot["last_seen"] = time.time()
    _sync_slot_presence(device_id)
    if not was_online:
        publish(
            "device_connected",
            {
                "device_id": device_id,
                "online": True,
                "channels": list(slot["channels"]),
                "last_seen": slot["last_seen"],
            },
            device_id=device_id,
        )


def mark_channel_disconnected(device_id: str, channel: str) -> None:
    if not device_id or not channel:
        return
    was_online = is_device_online(device_id)
    channels = _device_channels.get(device_id)
    if channels:
        channels.discard(channel)
        if not channels:
            _device_channels.pop(device_id, None)
    slot = _ensure_device(device_id)
    remaining = sorted(_device_channels.get(device_id, ()))
    slot["channels"] = remaining
    if not remaining:
        if device_id in _device_manually_offline:
            _cancel_offline_grace(device_id)
            slot["online"] = False
            return
        reason = f"{channel}_closed"
        try:
            loop = asyncio.get_running_loop()
            _cancel_offline_grace(device_id)
            _offline_grace_handles[device_id] = loop.call_later(
                WS_RECONNECT_GRACE_SECONDS,
                _finalize_channel_disconnect,
                device_id,
                reason,
            )
            return
        except RuntimeError:
            pass
        slot["online"] = False
        if was_online:
            publish(
                "device_disconnected",
                {"device_id": device_id, "online": False, "channels": [], "reason": reason},
                device_id=device_id,
            )
    else:
        slot["online"] = True


def mark_http_heartbeat(device_id: str, *, allow_clear_manual: bool = False) -> None:
    if not device_id:
        return
    if device_id in _device_manually_offline and not allow_clear_manual:
        return
    _cancel_offline_grace(device_id)
    was_online = is_device_online(device_id)
    if allow_clear_manual:
        _device_manually_offline.discard(device_id)
    slot = _ensure_device(device_id)
    slot["last_seen"] = time.time()
    _sync_slot_presence(device_id)
    if not was_online:
        publish(
            "device_connected",
            {
                "device_id": device_id,
                "online": True,
                "channels": list(slot["channels"]),
                "last_seen": slot["last_seen"],
            },
            device_id=device_id,
        )


def mark_device_offline(device_id: str, *, reason: str = "client_disconnect") -> None:
    if not device_id:
        return
    _cancel_offline_grace(device_id)
    was_online = is_device_online(device_id)
    already_manual = device_id in _device_manually_offline
    _device_channels.pop(device_id, None)
    _device_manually_offline.add(device_id)
    slot = _ensure_device(device_id)
    slot["channels"] = []
    slot["online"] = False
    slot["last_seen"] = 0.0
    if was_online or not already_manual:
        publish(
            "device_disconnected",
            {"device_id": device_id, "online": False, "channels": [], "reason": reason},
            device_id=device_id,
        )


def mark_device_revoked(device_id: str) -> None:
    if not device_id:
        return
    _device_channels.pop(device_id, None)
    _device_manually_offline.discard(device_id)
    _reconnect_requests.pop(device_id, None)
    _device_states.pop(device_id, None)
    publish("device_revoked", {"device_id": device_id}, device_id=device_id)


def create_reconnect_request(device_id: str, pc_name: str = "Desktop PC", ttl: float = 45.0) -> dict[str, Any]:
    import secrets

    req = {
        "request_id": f"rc_{secrets.token_hex(6)}",
        "device_id": device_id,
        "pc_name": pc_name or "Desktop PC",
        "created_at": time.time(),
        "expires_at": time.time() + ttl,
    }
    _reconnect_requests[device_id] = req
    publish("device_reconnect_requested", dict(req), device_id=device_id)
    return dict(req)


def get_reconnect_request(device_id: str) -> dict[str, Any] | None:
    req = _reconnect_requests.get(device_id)
    if not req:
        return None
    if time.time() > float(req.get("expires_at") or 0):
        _reconnect_requests.pop(device_id, None)
        return None
    return dict(req)


def resolve_reconnect_request(device_id: str, request_id: str | None, approved: bool) -> dict[str, Any] | None:
    req = _reconnect_requests.get(device_id)
    if not req:
        return None
    if request_id and req.get("request_id") != request_id:
        return None
    _reconnect_requests.pop(device_id, None)
    if approved:
        _device_manually_offline.discard(device_id)
        publish("device_reconnect_approved", {"device_id": device_id, "request_id": req["request_id"]}, device_id=device_id)
    else:
        publish("device_reconnect_declined", {"device_id": device_id, "request_id": req["request_id"]}, device_id=device_id)
    return {**req, "approved": approved}


def mark_device_paired(device_id: str, name: str = "") -> None:
    if not device_id:
        return
    _device_manually_offline.discard(device_id)
    slot = _ensure_device(device_id)
    slot["last_seen"] = time.time()
    _sync_slot_presence(device_id)
    publish("device_paired", {"device_id": device_id, "name": name}, device_id=device_id)


def mark_device_renamed(device_id: str, name: str) -> None:
    if not device_id or not name:
        return
    publish("device_renamed", {"device_id": device_id, "name": name}, device_id=device_id)


def subscribe() -> asyncio.Queue[dict[str, Any]]:
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
    try:
        loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
    except RuntimeError:
        loop = None
    _subscribers[q] = loop
    return q


def unsubscribe(q: asyncio.Queue[dict[str, Any]]) -> None:
    _subscribers.pop(q, None)


def publish(kind: str, payload: dict[str, Any], *, device_id: str | None = None) -> None:
    """Broadcast a real-time sync event to all SSE listeners without blocking."""
    now = time.time()
    if kind == "clipboard" and isinstance(payload, dict) and payload.get("text"):
        _clipboard_latest.update({
            "text": str(payload["text"]),
            "source": str(payload.get("source") or ("phone" if device_id else "pc")),
            "ts": now,
        })
    msg = {
        "kind": kind,
        "device_id": device_id,
        "payload": payload,
        "ts": now,
    }
    try:
        running_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
    except RuntimeError:
        running_loop = None
    for q, q_loop in list(_subscribers.items()):
        if q_loop is not None and not q_loop.is_closed() and q_loop is not running_loop:
            try:
                q_loop.call_soon_threadsafe(_enqueue, q, msg)
            except RuntimeError:
                _subscribers.pop(q, None)
        else:
            _enqueue(q, msg)


def record_events(device_id: str, events: list[dict[str, Any]]) -> None:
    """Fold inbound phone events into the live snapshot and push to subscribers."""
    was_online = is_device_online(device_id)
    _device_manually_offline.discard(device_id)
    slot = _ensure_device(device_id)
    now = time.time()
    slot["last_seen"] = now
    _sync_slot_presence(device_id)
    if not was_online:
        publish(
            "device_connected",
            {
                "device_id": device_id,
                "online": True,
                "channels": list(slot["channels"]),
                "last_seen": now,
            },
            device_id=device_id,
        )
    for ev in events:
        kind = str(ev.get("kind") or "")
        payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
        if kind == "battery":
            slot["battery"] = payload
        elif kind == "controls":
            slot["controls"] = payload
        elif kind == "connectivity":
            slot["connectivity"] = payload
        elif kind == "permissions":
            slot["permissions"] = payload
        elif kind == "device":
            if payload.get("name"):
                slot["device_name"] = str(payload["name"]).strip()
        elif kind == "clipboard":
            text = str(payload.get("text") or "")
            if text:
                slot["clipboard"] = text
                _clipboard_latest.update({"text": text, "source": "phone", "ts": now})
        elif kind == "notification":
            key = str(payload.get("key") or "")
            items = [n for n in slot["notifications"] if str(n.get("key") or "") != key]
            items.insert(0, payload)
            slot["notifications"] = items[:50]
        elif kind == "notifications_snapshot":
            items = payload.get("items")
            if isinstance(items, list):
                slot["notifications"] = items[:50]
            if "listenerConnected" in payload:
                perms = dict(slot.get("permissions") or {})
                perms["notificationListenerConnected"] = bool(payload["listenerConnected"])
                slot["permissions"] = perms
        elif kind == "notification_removed":
            key = str(payload.get("key") or "")
            if key:
                slot["notifications"] = [
                    n for n in slot["notifications"] if str(n.get("key") or "") != key
                ]
        elif kind == "status":
            if "battery" in payload:
                slot["battery"] = payload["battery"]
            if "connectivity" in payload:
                slot["connectivity"] = payload["connectivity"]
        elif kind in ("sms", "call", "notification_sound"):
            pass
        publish(kind, payload, device_id=device_id)


def record_command_result(device_id: str, op: str, result: Any) -> None:
    if not isinstance(result, dict):
        return
    was_online = is_device_online(device_id)
    _device_manually_offline.discard(device_id)
    slot = _ensure_device(device_id)
    slot["last_seen"] = time.time()
    _sync_slot_presence(device_id)
    if not was_online:
        publish(
            "device_connected",
            {
                "device_id": device_id,
                "online": True,
                "channels": list(slot["channels"]),
                "last_seen": slot["last_seen"],
            },
            device_id=device_id,
        )
    if op == "status.get":
        if "battery" in result:
            slot["battery"] = result["battery"]
        if "connectivity" in result:
            slot["connectivity"] = result["connectivity"]
        if "permissions" in result:
            slot["permissions"] = result["permissions"]
        publish("status", result, device_id=device_id)
    elif op in ("control.get", "control.set"):
        if "volumePercent" in result or "dnd" in result:
            slot["controls"] = result
            publish("controls", result, device_id=device_id)
    elif op == "notifications.list":
        if isinstance(result.get("items"), list):
            slot["notifications"] = result["items"][:50]
        if "listenerConnected" in result:
            perms = dict(slot.get("permissions") or {})
            perms["notificationListenerConnected"] = bool(result["listenerConnected"])
            slot["permissions"] = perms
        publish("notifications_snapshot", result, device_id=device_id)
    elif op == "clipboard.get" and isinstance(result.get("text"), str):
        slot["clipboard"] = result["text"]
        _clipboard_latest.update({"text": result["text"], "source": "phone", "ts": time.time()})
        publish("clipboard", {"text": result["text"]}, device_id=device_id)
    elif op == "perm.check":
        slot["permissions"] = result
        publish("permissions", result, device_id=device_id)


def get_snapshot(device_id: str | None = None) -> dict[str, Any]:
    if device_id:
        slot = dict(_sync_slot_presence(device_id))
        return {
            "device": slot,
            "clipboard": dict(_clipboard_latest),
            "sound_prefs": dict(_sound_prefs),
            "notification_prefs": get_notification_prefs(),
        }
    all_ids = set(_device_states.keys()) | set(_device_channels.keys())
    devices_map = {k: dict(_sync_slot_presence(k)) for k in all_ids}
    return {
        "devices": devices_map,
        "clipboard": dict(_clipboard_latest),
        "sound_prefs": dict(_sound_prefs),
        "notification_prefs": get_notification_prefs(),
    }

