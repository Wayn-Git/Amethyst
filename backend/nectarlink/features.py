"""Validated, bounded access to supported NectarLink PC-to-device commands."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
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
    Feature("toggles", "Quick settings", "device", "Read phone quick settings or set one value", (_f("setting", required=False), _f("value", required=False)), "write", command=("toggles",)),
    Feature("send", "Send files", "files", "Send a managed upload to a paired device", (_f("file", "file"), _f("open", "boolean", False)), "write", 30, ("send",)),
    Feature("clip", "Clipboard", "device", "Set the paired device clipboard text", (_f("text", "textarea"),), "write", command=("clip",)),
    Feature("open", "Open link", "device", "Open a web, video, or geo link on the device", (_f("url"),), "write", command=("open",)),
    Feature("apps", "Apps", "device", "List apps available to open on the device", command=("apps",)),
    Feature("deck", "Deck", "presentation", "Browse deck pages, press a tile, or adjust volume", (_f("action", "select", False, ("list", "press", "volume", "mute")), _f("value", required=False)), "write", command=("deck",)),
    Feature("call", "Calls", "communications", "List recent calls or call a number", (_f("number", required=False),), "write", command=("call",)),
    Feature("contacts", "Contacts", "communications", "List or search phone contacts", (_f("query", required=False),), command=("contacts",)),
)
LIMITATIONS = (
    "Unbounded streaming sessions (run, mirror, watch, mic, screen, webcam, calls) are not exposed.",
    "Phone simulators, phone-emulation commands, and agent gateway commands are excluded.",
    "Storage mutations, photos download, and SMS are omitted until managed download and per-command payload validation are implemented.",
    "Notification actions, media controls, power, wake, connect, and unpair are omitted; their safe bounded operation forms are not implemented here.",
)

MAX_OUTPUT = 64 * 1024
MAX_TEXT = 4096
_DEVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")


class FeatureError(ValueError):
    """Sanitized feature request or execution failure."""


class FeatureService:
    def __init__(self, service: Any, resolve_upload: Any | None = None):
        self.service = service
        self.resolve_upload = resolve_upload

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
        values = {}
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
                values[name] = value
                continue
            elif field.type == "file":
                if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{32}-[A-Za-z0-9_. -]{1,180}", value):
                    raise FeatureError("Invalid upload token")
            elif not isinstance(value, str) or len(value) > MAX_TEXT or "\x00" in value:
                raise FeatureError(f"{name} must be bounded text")
            values[name] = value
        if feature.device_required:
            values["device"] = device
        args = _build_args(feature, values)
        return args, feature

    async def execute(self, feature: str, device: str, params: dict[str, Any] | None = None) -> str:
        args, spec = self.build_args(device, feature, params or {})
        file_fields = [x for x in spec.fields if x.type == "file"]
        if file_fields:
            if self.resolve_upload is None:
                raise FeatureError("Managed upload resolver is unavailable")
            for field in file_fields:
                token = (params or {}).get(field.name)
                path = self.resolve_upload(token)
                if asyncio.iscoroutine(path):
                    path = await path
                args = [str(path) if a == token else a for a in args]
        try:
            result = await asyncio.wait_for(self.service._run(*args, timeout=spec.timeout), timeout=spec.timeout + 1)
        except asyncio.TimeoutError as exc:
            raise FeatureError("NectarLink command timed out") from exc
        except Exception as exc:
            raise FeatureError("NectarLink command failed") from exc
        output = result if isinstance(result, str) else str(result)
        return output[:MAX_OUTPUT]


def _build_args(feature: Feature, values: dict[str, Any]) -> list[str]:
    """Construct argv in the subcommand's positional grammar."""
    cmd = feature.id
    args = [cmd]
    if feature.device_required:
        args.append(values["device"])
    if cmd == "toggle":
        args.extend(values[k] for k in ("name", "value") if k in values)
    elif cmd == "toggles":
        if "setting" in values or "value" in values:
            if not values.get("setting") or not values.get("value"):
                raise FeatureError("Setting and value must be provided together")
            args += ["set", values["setting"], values["value"]]
    elif cmd == "send":
        args.append(values["file"])
        if values.get("open"):
            args.append("--open")
    elif cmd == "clip":
        args.append(values["text"])
    elif cmd == "open":
        url = values["url"]
        if not re.match(r"^(https?://|geo:)", url, re.I):
            raise FeatureError("URL must use http, https, or geo")
        args.append(url)
    elif cmd == "deck":
        action, value = values.get("action"), values.get("value")
        if action is None:
            return args
        if action == "press" and value:
            args += ["press", value]
        elif action == "volume" and value and value.isdecimal() and int(value) <= 100:
            args += ["volume", value]
        elif action == "mute" and value in ("on", "off"):
            args += ["mute", value]
        else:
            raise FeatureError("Invalid deck action or value")
    elif cmd == "call" and "number" in values:
        args.append(values["number"])
    elif cmd == "contacts" and "query" in values:
        args.append(values["query"])
    return args
