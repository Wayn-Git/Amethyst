"""Validated, bounded access to NectarLink's PC-to-device commands."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from typing import Any, Literal


@dataclass(frozen=True)
class FeatureField:
    name: str
    label: str
    type: Literal["text", "select", "integer", "boolean", "file"]
    required: bool = False
    choices: tuple[str, ...] = ()
    minimum: int | None = None
    maximum: int | None = None


@dataclass(frozen=True)
class Feature:
    id: str
    label: str
    category: str
    description: str
    fields: tuple[FeatureField, ...] = ()
    device_required: bool = True
    risk: Literal["read", "write"] = "read"
    timeout: float = 15.0
    command: tuple[str, ...] = ()


def _field(name: str, kind: str = "text", required: bool = True, **kw: Any) -> FeatureField:
    return FeatureField(name, name.replace("_", " ").title(), kind, required, **kw)


_FEATURES = (
    Feature("caps", "Capabilities", "device", "Show device capabilities", risk="read", command=("caps",)),
    Feature("toggle", "Toggle", "device", "Read or set a device toggle", (_field("name"), _field("value", "boolean")), risk="write", command=("toggle",)),
    Feature("toggles", "Toggles", "device", "List device toggles", risk="read", command=("toggles",)),
    Feature("send", "Send file", "files", "Send an uploaded file to the device", (_field("file", "file"),), risk="write", timeout=30, command=("send",)),
    Feature("clip", "Clipboard", "device", "Read or write device clipboard", (_field("text", required=False),), risk="write", command=("clip",)),
    Feature("dismiss", "Dismiss", "notifications", "Dismiss a device notification", (_field("id"),), risk="write", command=("dismiss",)),
    Feature("act", "Act", "device", "Invoke a supported device action", (_field("action"),), risk="write", command=("act",)),
    Feature("media", "Media", "media", "Control device media playback", (_field("action", "select", choices=("play", "pause", "toggle", "next", "previous", "stop")),), risk="write", command=("media",)),
    Feature("power", "Power", "device", "Request a supported power action", (_field("action", "select", choices=("lock", "sleep", "shutdown", "restart")),), risk="write", command=("power",)),
    Feature("wake", "Wake", "device", "Wake a paired device", risk="write", command=("wake",)),
    Feature("open", "Open", "device", "Open an application or URL", (_field("target"),), risk="write", command=("open",)),
    Feature("photos", "Photos", "media", "List or browse device photos", (_field("cursor", required=False),), risk="read", command=("photos",)),
    Feature("screen", "Screen", "display", "Capture a bounded screen snapshot", (_field("format", "select", False, choices=("png", "jpeg")),), risk="read", timeout=20, command=("screen",)),
    Feature("input", "Input", "device", "Send a supported input event", (_field("text", required=False), _field("key", required=False)), risk="write", command=("input",)),
    Feature("remote", "Remote", "device", "Remote-control a paired device using a supported finite action", (_field("action", "select", choices=("mouse", "key", "type", "slides")), _field("value", required=False)), risk="write", timeout=15, command=("remote",)),
    Feature("storage", "Storage", "device", "Show device storage", risk="read", command=("storage",)),
    Feature("apps", "Apps", "device", "List applications available to open", risk="read", command=("apps",)),
    Feature("deck", "Deck", "device", "Browse presentation deck pages or press a tile", (_field("action", "select", choices=("list", "press")), _field("tile", required=False)), risk="write", command=("deck",)),
    Feature("contacts", "Contacts", "communications", "List or search device contacts", (_field("query", required=False),), risk="read", command=("contacts",)),
    Feature("texts", "Texts", "communications", "Browse device text conversations", (_field("conversation", required=False),), risk="read", command=("texts",)),
    Feature("call", "Call", "communications", "Place or control a call", (_field("action", "select", choices=("list", "call", "hangup")), _field("number", required=False)), risk="write", command=("call",)),
    Feature("sms", "SMS", "communications", "Send or list SMS messages", (_field("action", "select", choices=("list", "send")), _field("number", required=False), _field("text", required=False)), risk="write", command=("sms",)),
    Feature("connect", "Connect", "device", "Connect to a paired device", risk="write", command=("connect",)),
    Feature("unpair", "Unpair", "device", "Remove a paired device", risk="write", command=("unpair",)),
)
FEATURES = _FEATURES
MAX_OUTPUT = 64 * 1024
MAX_TEXT = 4096
_DEVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")


class FeatureError(ValueError):
    """Invalid feature request; message does not contain CLI output."""


class FeatureService:
    def __init__(self, service: Any):
        self.service = service

    def catalog(self) -> list[dict[str, Any]]:
        return [self._public(f) for f in FEATURES]

    @staticmethod
    def _public(f: Feature) -> dict[str, Any]:
        return {"id": f.id, "label": f.label, "category": f.category,
                "description": f.description, "device_required": f.device_required,
                "risk": f.risk, "timeout": f.timeout,
                "fields": [{"name": x.name, "label": x.label, "type": x.type,
                            "required": x.required, "choices": list(x.choices),
                            "minimum": x.minimum, "maximum": x.maximum} for x in f.fields]}

    def build_args(self, device: str, feature_id: str, params: dict[str, Any]) -> list[str]:
        feature = next((x for x in FEATURES if x.id == feature_id), None)
        if feature is None:
            raise FeatureError("Unknown NectarLink feature")
        if not isinstance(params, dict):
            raise FeatureError("Parameters must be an object")
        if feature.device_required and (not isinstance(device, str) or not _DEVICE.fullmatch(device)):
            raise FeatureError("Invalid device identifier")
        expected = {x.name: x for x in feature.fields}
        if set(params) - set(expected):
            raise FeatureError("Unsupported parameter")
        args = [*feature.command]
        if feature.device_required:
            args.append(device)
        for key, value in params.items():
            field = expected[key]
            if field.type == "boolean":
                if not isinstance(value, bool): raise FeatureError(f"{key} must be boolean")
                if value: args.append("--" + key.replace("_", "-"))
            elif field.type == "integer":
                if isinstance(value, bool) or not isinstance(value, int): raise FeatureError(f"{key} must be integer")
                if field.minimum is not None and value < field.minimum or field.maximum is not None and value > field.maximum: raise FeatureError(f"{key} is out of range")
                args.append(str(value))
            elif field.type == "select":
                if not isinstance(value, str) or value not in field.choices: raise FeatureError(f"Invalid {key}")
                args.append(value)
            elif field.type == "file":
                if not isinstance(value, str) or not re.fullmatch(r"upload:[A-Za-z0-9_-]{8,240}", value):
                    raise FeatureError("File must be a managed upload token")
                args.append(value)
            else:
                if not isinstance(value, str) or len(value) > MAX_TEXT or "\x00" in value:
                    raise FeatureError(f"{key} must be bounded text")
                args.append(value)
        missing = [f.name for f in feature.fields if f.required and f.name not in params]
        if missing:
            raise FeatureError("Missing required parameter: " + missing[0])
        return args

    async def execute(self, device: str, feature_id: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        feature = next((x for x in FEATURES if x.id == feature_id), None)
        args = self.build_args(device, feature_id, params or {})
        try:
            result = await asyncio.wait_for(self.service._run(*args, timeout=feature.timeout), timeout=feature.timeout + 1)
        except asyncio.TimeoutError as exc:
            raise FeatureError("NectarLink command timed out") from exc
        except Exception as exc:
            # _run owns CLI error sanitization; never relay arbitrary exception text.
            raise FeatureError("NectarLink command failed") from exc
        output = result if isinstance(result, str) else str(result)
        return {"feature": feature.id, "output": output[:MAX_OUTPUT], "truncated": len(output) > MAX_OUTPUT}
