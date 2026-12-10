"""Validated, bounded access to supported NectarLink PC-to-device commands."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

FieldType = Literal["text", "textarea", "select", "integer", "boolean", "file"]


@dataclass(frozen=True)
class FeatureField:
    name: str
    label: str
    type: FieldType = "text"
    required: bool = False
    options: tuple[str, ...] = ()


@dataclass(frozen=True)
class Feature:
    id: str
    label: str
    category: str
    description: str
    fields: tuple[FeatureField, ...] = ()
    risk: Literal["read", "write"] = "read"
    timeout: float = 15
    command: tuple[str, ...] = ()
    device_required: bool = True


def _f(name: str, kind: FieldType = "text", required: bool = True, options: tuple[str, ...] = ()) -> FeatureField:
    return FeatureField(name, name.replace("_", " ").title(), kind, required, options)


# Keep this list to operations with stable, bounded CLI semantics. Test-phone and
# agent-server commands intentionally do not belong in the PC-to-device catalog.
FEATURES = (
    Feature("caps", "Capabilities", "device", "Show capabilities supported by a paired device", command=("caps",)),
    Feature("toggle", "Permissions", "device", "List or change a paired device permission", (_f("name", required=False), _f("value", "select", False, ("on", "off"))), "write", command=("toggle",)),
    Feature("toggles", "Quick settings", "device", "Read phone quick settings or set one value", (_f("action", "select", False, ("list", "set")), _f("setting", required=False), _f("value", required=False)), "write", command=("toggles",)),
    Feature("send", "Send files", "files", "Send managed uploaded files to a paired device", (_f("file", "file"),), "write", 30, ("send",)),
    Feature("clip", "Clipboard", "device", "Set the paired device clipboard text", (_f("text", "textarea"),), "write", command=("clip",)),
    Feature("open", "Open link", "device", "Open a web, video, or geo link on the device", (_f("url"),), "write", command=("open",)),
    Feature("apps", "Apps", "device", "List apps available to open on the device", command=("apps",)),
    Feature("input", "Input", "device", "Send a supported device input command", (_f("command"),), "write", command=("input",)),
    Feature("remote", "Remote control", "device", "Send a supported paired-PC remote command", (_f("command"),), "write", command=("remote",)),
    Feature("deck", "Deck", "presentation", "Browse deck pages or press a named tile", (_f("command", required=False), _f("tile", required=False)), "write", command=("deck",)),
    Feature("storage", "Storage", "files", "Browse shared device storage", (_f("command", "select", True, ("ls",)),), command=("storage",)),
    Feature("photos", "Photos", "media", "Browse or download items from a paired phone gallery", (_f("command", required=False),), command=("photos",)),
    Feature("sms", "Messages", "communications", "List, view, or send a phone message", (_f("command"),), "write", command=("sms",)),
    Feature("call", "Calls", "communications", "List recent calls or call a number", (_f("number", required=False),), "write", command=("call",)),
    Feature("contacts", "Contacts", "communications", "List or search phone contacts", (_f("query", required=False),), command=("contacts",)),
)
LIMITATIONS = (
    "Unbounded streaming sessions (run, mirror, watch, mic, screen, webcam, calls) are not exposed.",
    "Phone simulators, phone-emulation commands, and agent gateway commands are excluded.",
    "File transfer and storage mutations are not exposed until managed upload/download paths can be enforced end-to-end.",
    "Notification actions, media controls, power, wake, connect, and unpair are omitted because the pinned CLI does not provide a stable bounded invocation for all of them.",
)

MAX_OUTPUT = 64 * 1024
MAX_TEXT = 4096
_DEVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")


class FeatureError(ValueError):
    """Sanitized feature request or execution failure."""


class FeatureService:
    def __init__(self, service: Any):
        self.service = service

    def catalog(self) -> dict[str, Any]:
        return {
            "features": [{
                "id": f.id, "label": f.label, "category": f.category,
                "description": f.description,
                "fields": [{"name": x.name, "label": x.label, "type": x.type,
                            "required": x.required, "options": list(x.options)} for x in f.fields],
                "risk": f.risk, "device_required": f.device_required,
            } for f in FEATURES],
            "limitations": list(LIMITATIONS),
        }

    def build_args(self, device: str, feature_id: str, params: dict[str, Any]) -> tuple[list[str], Feature]:
        feature = next((x for x in FEATURES if x.id == feature_id), None)
        if feature is None:
            raise FeatureError("Unknown NectarLink feature")
        if not isinstance(params, dict):
            raise FeatureError("Parameters must be an object")
        if feature.device_required and (not isinstance(device, str) or not _DEVICE.fullmatch(device)):
            raise FeatureError("Invalid device identifier")
        fields = {x.name: x for x in feature.fields}
        if set(params) - set(fields):
            raise FeatureError("Unsupported parameter")
        missing = [x.name for x in feature.fields if x.required and x.name not in params]
        if missing:
            raise FeatureError("Missing required parameter: " + missing[0])
        args = [*feature.command]
        if feature.device_required:
            args.append(device)
        for name, value in params.items():
            field = fields[name]
            if field.type == "select":
                if not isinstance(value, str) or value not in field.options:
                    raise FeatureError(f"Invalid {name}")
            elif field.type == "integer":
                if isinstance(value, bool) or not isinstance(value, int):
                    raise FeatureError(f"{name} must be an integer")
                value = str(value)
            elif field.type == "boolean":
                if not isinstance(value, bool):
                    raise FeatureError(f"{name} must be boolean")
                if value:
                    args.append("--" + name.replace("_", "-"))
                continue
            elif field.type == "file":
                # Parent resolves opaque upload tokens before calling execute().
                if not isinstance(value, str) or not value or len(value) > 1024 or "\x00" in value:
                    raise FeatureError("Invalid managed upload")
            elif not isinstance(value, str) or len(value) > MAX_TEXT or "\x00" in value:
                raise FeatureError(f"{name} must be bounded text")
            if field.type == "file" and Path(value).name != value.rsplit("/", 1)[-1]:
                raise FeatureError("Invalid managed upload path")
            args.append(value)
        return args, feature

    async def execute(self, feature: str, device: str, params: dict[str, Any] | None = None) -> str:
        args, spec = self.build_args(device, feature, params or {})
        try:
            result = await asyncio.wait_for(self.service._run(*args, timeout=spec.timeout), timeout=spec.timeout + 1)
        except asyncio.TimeoutError as exc:
            raise FeatureError("NectarLink command timed out") from exc
        except Exception as exc:
            raise FeatureError("NectarLink command failed") from exc
        output = result if isinstance(result, str) else str(result)
        return output[:MAX_OUTPUT]
