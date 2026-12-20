"""In-memory real-time phone sync hub for sub-50ms state and event propagation."""

from __future__ import annotations

import asyncio
import time
from typing import Any

_device_states: dict[str, dict[str, Any]] = {}
_subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
_clipboard_latest: dict[str, Any] = {"text": "", "source": "", "ts": 0.0}
_sound_prefs: dict[str, Any] = {"enabled": True, "volume": 100}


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
        }
        _device_states[device_id] = slot
    return slot


def subscribe() -> asyncio.Queue[dict[str, Any]]:
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
    _subscribers.add(q)
    return q


def unsubscribe(q: asyncio.Queue[dict[str, Any]]) -> None:
    _subscribers.discard(q)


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
    for q in list(_subscribers):
        try:
            q.put_nowait(msg)
        except asyncio.QueueFull:
            try:
                q.get_nowait()
                q.put_nowait(msg)
            except Exception:
                pass


def record_events(device_id: str, events: list[dict[str, Any]]) -> None:
    """Fold inbound phone events into the live snapshot and push to subscribers."""
    slot = _ensure_device(device_id)
    now = time.time()
    slot["last_seen"] = now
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
    slot = _ensure_device(device_id)
    slot["last_seen"] = time.time()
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
        return {
            "device": dict(_ensure_device(device_id)),
            "clipboard": dict(_clipboard_latest),
            "sound_prefs": dict(_sound_prefs),
        }
    return {
        "devices": {k: dict(v) for k, v in _device_states.items()},
        "clipboard": dict(_clipboard_latest),
        "sound_prefs": dict(_sound_prefs),
    }

