"""The explicit API surface granted to paired companion devices.

Local administration is deliberately absent. New routes do not automatically
become reachable by a phone holding an otherwise valid token.
"""

import re

from backend.db.connection import get_connection
from backend.sync import devices


def capability(path: str, method: str) -> str | None:
    rules = (
        ("GET", r"/api/mobile/update(?:/apk)?", "paired"),
        ("GET", r"/api/remote/capabilities", "paired"),
        ("GET|PATCH", r"/api/(?:preferences)", "paired"),
        ("GET", r"/api/(?:health|capabilities|setup/status|user/profile|auth/microsoft/status)", "paired"),
        ("POST", r"/api/remote/actions/[^/]+/decision", "paired"),
        ("GET", r"/api/remote/status", "paired"),
        ("GET", r"/api/remote/processes", "system"),
        ("GET", r"/api/remote/applications(?:/icon)?", "system"),
        ("POST", r"/api/remote/applications/focus", "system"),
        ("POST", r"/api/remote/(?:command|applications/launch)", "terminal"),
        ("POST", r"/api/remote/processes/kill", "terminal"),
        ("GET|POST", r"/api/remote/power(?:/[^/]+)?", "power"),
        ("GET|POST", r"/api/remote/media(?:/(?:volume|mute|mic|action|sink|seek|artwork))?", "audio"),
        ("GET|POST", r"/api/remote/system/radios", "system"),
        ("GET", r"/api/remote/(?:screenshot|screen/stream|monitors)", "screen"),
        ("WS", r"/api/remote/screen/ws", "screen"),
        ("GET|POST", r"/api/remote/camera/(?:list|snapshot|frame|stream|stop)", "webcam"),
        ("GET|POST", r"/api/remote/phone-camera/(?:frame|stop|status|snapshot|stream)", "webcam"),
        ("WS", r"/api/remote/phone-camera/ws", "webcam"),
        ("POST", r"/api/remote/input/(?:mouse|keyboard|gamepad|touch)", "input"),
        ("POST", r"/api/remote/present/overlay", "input"),
        ("GET|POST", r"/api/remote/clipboard", "clipboard"),
        ("GET|POST|DELETE", r"/api/remote/files(?:/(?:upload|(?:download|thumbnail|preview)/[^/]+|[^/]+))?", "files"),
        ("GET|POST|PATCH|DELETE", r"/api/remote/shared(?:/(?:upload|(?:download|thumbnail|preview|files)/[^/]+|notes(?:/[^/]+)?))?", "files"),
        ("GET", r"/api/remote/fs/(?:list|download|thumbnail|preview|icon)", "files"),
        ("WS", r"/api/remote/ws", "paired"),
        ("GET", r"/api/terminal/(?:shells|sessions)", "terminal"),
        ("POST", r"/api/terminal/sessions", "terminal"),
        ("DELETE", r"/api/terminal/sessions/[^/]+", "terminal"),
        ("WS", r"/api/terminal/ws", "terminal"),
        ("GET|POST", r"/api/conversations", "agent"),
        ("PATCH|DELETE", r"/api/conversations/[^/]+", "agent"),
        ("GET", r"/api/conversations/[^/]+/(?:messages|run)", "agent"),
        ("POST", r"/api/conversations/[^/]+/turn(?:/stop)?", "agent"),
        ("GET|POST", r"/api/tasks", "agent"),
        ("GET", r"/api/tasks/buckets", "agent"),
        ("POST", r"/api/tasks/sync", "agent"),
        ("PATCH|DELETE", r"/api/tasks/[^/]+", "agent"),
        ("GET|POST", r"/api/task-lists", "agent"),
        ("GET", r"/api/confirmations", "agent"),
        ("POST", r"/api/confirmations/[^/]+", "agent"),
        ("GET", r"/api/jobs(?:/[^/]+)?", "agent"),
        ("POST", r"/api/jobs/[^/]+/(?:retry|cancel|pause|resume)", "agent"),
        ("GET|POST|PUT|PATCH|DELETE", r"/api/library(?:/browse/[^/]+|/lookup(?:/[^/]+)?|/providers/health|/counts|/resume|/links|/keys(?:/[^/]+)?|/media/purge|/bulk/(?:delete|restore|collect|tag)|/tags(?:/(?:rename|merge|[^/]+))?|/events|/lists(?:/[^/]+(?:/members)?)?|/[^/]+(?:/(?:thumbnail|media|slides/\d+|enrich|reindex|open|position|restore|job-status))?)?", "library"),
        ("GET|PUT|PATCH", r"/api/(?:library/settings(?:/[^/]+)?|settings/library)", "library"),
        ("GET|PATCH", r"/api/storage/(?:config|stats)", "library"),
        ("GET|POST", r"/api/storage/migration/(?:status|start|retry)", "library"),
        ("GET|POST|DELETE", r"/api/connectors(?:/(?:catalog|connected|tools|[^/]+/(?:authorize|status|test|accounts/[^/]+)|[^/]+))?", "library"),
        ("GET|POST|DELETE", r"/api/share(?:/(?:token|capture))?", "library"),
        ("POST", r"/api/library/sync/(?:start|detect|detect-path|cancel)", "library"),
        ("GET", r"/api/library/sync/status", "library"),
        ("POST", r"/api/mobile/captures", "library"),
        ("GET", r"/api/phone/commands/next", "phone"),
        ("POST", r"/api/phone/commands/[^/]+/result", "phone"),
        ("POST", r"/api/phone/events", "phone"),
        ("POST", r"/api/phone/files", "phone"),
        ("WS", r"/api/phone/ws", "phone"),
        ("WS", r"/api/phone/screen/ws", "phone"),
        ("GET", r"/api/phone/screen/status", "phone"),
        ("POST", r"/api/ai/transform", "paired"),
        ("GET", r"/api/remote/credentials/bundle", "paired"),
        ("POST", r"/api/remote/revoke", "paired"),
        ("POST", r"/api/remote/disconnect", "paired"),
        ("GET", r"/api/remote/reconnect-pending", "paired"),
        ("POST", r"/api/remote/reconnect-response", "paired"),
        ("POST", r"/api/remote/link/register", "paired"),
        ("GET", r"/api/link/status", "paired"),
        ("GET", r"/api/remote/audit", "terminal"),
        ("GET", r"/api/widgets(?:/[^/]+/(?:data|settings))?", "dashboard"),
        ("POST", r"/api/widgets/[^/]+/refresh", "dashboard"),
        ("GET|PUT", r"/api/layout", "dashboard"),
    )
    for methods, pattern, permission in rules:
        if method in methods.split("|") and re.fullmatch(pattern, path.rstrip("/")):
            return permission
    return None


def allowed(device, permission: str | None) -> bool:
    return bool(
        device and device.revoked_at is None and device.role == "control"
        and permission is not None
        and (permission == "paired" or device.permissions.get(permission) is True)
    )


def current_device(scope):
    """Re-read grants so an open socket does not retain revoked permissions."""
    device = scope.get("device")
    return devices.get_device(get_connection(), device.id) if device else None


def socket_allowed(scope, permission: str) -> bool:
    # Local sockets have no device principal; the outer guard authenticates
    # remote connections before accepting them.
    return "device" not in scope or allowed(current_device(scope), permission)


def frame_capability(payload) -> str | None:
    if isinstance(payload, bytes):
        return "mic"
    if not isinstance(payload, dict):
        return None
    kind = payload.get("type")
    if kind in {"ping", "get_status", "auth_hello", "client_disconnect"}:
        return "paired"
    if kind in {
        "set_volume",
        "set_mute",
        "set_mic_mute",
        "set_sink",
        "set_source",
        "media_action",
        "media_seek",
        "speaker_start",
        "speaker_stop",
    }:
        return "audio"
    if kind in {"set_radio", "app_focus"}:
        return "system"
    if kind in {"mouse_move", "mouse_click", "mouse_down", "mouse_up", "mouse_scroll", "touch_event", "keyboard_type", "keyboard_press", "keyboard_combo", "gamepad_state", "present_black", "present_white", "present_laser"}:
        return "input"
    if kind in {"webcam_frame", "webcam_meta", "webcam_stop"}:
        return "webcam"
    if kind in {"mic_start", "mic_stop"}:
        return "mic"
    return None
