"""Explicit, validated command catalog for the bounded NectarLink device API."""

from __future__ import annotations

import asyncio
import ipaddress
import math
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .service import NectarLinkError


@dataclass(frozen=True)
class Field:
    name: str
    label: str
    type: str = "text"
    required: bool = False
    options: tuple[str, ...] = ()


@dataclass(frozen=True)
class Feature:
    id: str
    label: str
    category: str
    description: str
    fields: tuple[Field, ...]
    risk: str
    command: tuple[str, ...]
    timeout: float = 15
    device_required: bool = True


def f(name, type="text", required=False, options=()):
    return Field(name, name.replace("_", " ").title(), type, required, tuple(options))


# IDs represent one user operation, never a free-form subcommand.
FEATURES = (
    Feature(
        "caps", "Capabilities", "device", "Show capabilities and permissions", (), "read", ("caps",)
    ),
    Feature(
        "toggle.list",
        "List permissions",
        "device",
        "List paired-device permissions",
        (),
        "read",
        ("toggle",),
    ),
    Feature(
        "toggle.set",
        "Change permission",
        "device",
        "Enable or disable one device permission",
        (f("name", required=True), f("state", "select", True, ("on", "off"))),
        "write",
        ("toggle",),
    ),
    Feature(
        "toggles.list",
        "List quick settings",
        "device",
        "Show phone quick settings",
        (),
        "read",
        ("toggles",),
    ),
    Feature(
        "toggles.set",
        "Set quick setting",
        "device",
        "Set one supported phone quick setting",
        (
            f(
                "setting",
                "select",
                True,
                ("dnd", "ringer", "flashlight", "volume", "brightness", "wifi", "bluetooth"),
            ),
            f("value", required=True),
        ),
        "write",
        ("toggles", "set"),
    ),
    Feature(
        "send",
        "Send file",
        "files",
        "Send one managed uploaded file to device",
        (f("file", "file", True), f("open", "boolean")),
        "write",
        ("send",),
        30,
    ),
    Feature(
        "clip.text",
        "Set clipboard text",
        "device",
        "Set device clipboard text",
        (f("text", "textarea", True),),
        "write",
        ("clip",),
    ),
    Feature(
        "clip.image",
        "Set clipboard image",
        "device",
        "Set clipboard from managed image upload",
        (f("image", "file", True),),
        "write",
        ("clip",),
    ),
    Feature(
        "dismiss",
        "Dismiss notification",
        "notifications",
        "Dismiss a notification by its key",
        (f("key", required=True),),
        "write",
        ("dismiss",),
    ),
    Feature(
        "act",
        "Notification action",
        "notifications",
        "Run a notification action or reply",
        (f("key", required=True), f("action", required=True), f("reply", "textarea")),
        "write",
        ("act",),
    ),
    Feature(
        "media",
        "Media playback",
        "media",
        "Control device media player",
        (
            f("action", "select", True, ("play", "pause", "next", "previous", "seek")),
            f("player"),
            f("position", "integer"),
        ),
        "write",
        ("media",),
    ),
    Feature(
        "power",
        "Power",
        "device",
        "Lock, sleep, hibernate, or shut down paired PC",
        (f("action", "select", True, ("lock", "sleep", "hibernate", "shutdown")),),
        "write",
        ("power",),
    ),
    Feature(
        "wake",
        "Wake",
        "device",
        "Wake paired PC using stored Wake-on-LAN address",
        (),
        "write",
        ("wake",),
    ),
    Feature(
        "open",
        "Open link",
        "device",
        "Open HTTP(S) or geo link on device",
        (f("url", required=True), f("at_seconds", "integer")),
        "write",
        ("open",),
    ),
    Feature(
        "photos.albums",
        "Photo albums",
        "photos",
        "List phone photo and video albums",
        (),
        "read",
        ("photos", "albums"),
    ),
    Feature(
        "photos.list",
        "Photos",
        "photos",
        "List phone photos and videos",
        (f("album"), f("before"), f("limit", "integer")),
        "read",
        ("photos", "list"),
    ),
    Feature(
        "photos.thumbs",
        "Photo thumbnails",
        "photos",
        "Save selected thumbnails into managed downloads",
        (f("ids", "text", True),),
        "read",
        ("photos", "thumbs"),
    ),
    Feature(
        "photos.get",
        "Download photos",
        "photos",
        "Download selected full-size media to managed downloads",
        (f("ids", "text", True),),
        "read",
        ("photos", "get"),
        30,
    ),
    Feature(
        "mirror",
        "Screen capture",
        "screen",
        "Capture a bounded H.264 screen snapshot",
        (f("seconds", "integer"), f("app")),
        "read",
        ("mirror",),
        65,
    ),
    Feature("apps", "Apps", "device", "List apps available on phone", (), "read", ("apps",)),
    Feature(
        "input.tap",
        "Tap",
        "input",
        "Tap normalized screen coordinates",
        (f("x", "number", True), f("y", "number", True), f("session")),
        "write",
        ("input", "tap"),
    ),
    Feature(
        "input.swipe",
        "Swipe",
        "input",
        "Swipe between normalized screen coordinates",
        (
            f("x1", "number", True),
            f("y1", "number", True),
            f("x2", "number", True),
            f("y2", "number", True),
            f("session"),
        ),
        "write",
        ("input", "swipe"),
    ),
    Feature(
        "input.scroll",
        "Scroll",
        "input",
        "Scroll at normalized location",
        (
            f("x", "number", True),
            f("y", "number", True),
            f("notches", "number", True),
            f("session"),
        ),
        "write",
        ("input", "scroll"),
    ),
    Feature(
        "input.key",
        "Press key",
        "input",
        "Press a device key",
        (f("key", required=True), f("session")),
        "write",
        ("input", "key"),
    ),
    Feature(
        "input.type",
        "Type text",
        "input",
        "Type text on the device",
        (f("text", "textarea", True), f("session")),
        "write",
        ("input", "type"),
    ),
    Feature(
        "remote.move",
        "Move mouse",
        "remote",
        "Move paired PC mouse by pixel offsets",
        (f("dx", "number", True), f("dy", "number", True)),
        "write",
        ("remote", "move"),
    ),
    Feature(
        "remote.click",
        "Mouse click",
        "remote",
        "Click or hold/release a PC mouse button",
        (
            f("button", "select", False, ("left", "right", "middle")),
            f("state", "select", False, ("click", "down", "up")),
        ),
        "write",
        ("remote", "click"),
    ),
    Feature(
        "remote.scroll",
        "Mouse scroll",
        "remote",
        "Scroll paired PC mouse wheel",
        (f("dx", "number", True), f("dy", "number", True)),
        "write",
        ("remote", "scroll"),
    ),
    Feature(
        "remote.type",
        "Type on PC",
        "remote",
        "Type text on paired PC",
        (f("text", "textarea", True),),
        "write",
        ("remote", "type"),
    ),
    Feature(
        "remote.key",
        "PC key",
        "remote",
        "Press PC key or shortcut",
        (
            f("key", required=True),
            f("ctrl", "boolean"),
            f("alt", "boolean"),
            f("shift", "boolean"),
            f("win", "boolean"),
        ),
        "write",
        ("remote", "key"),
    ),
    Feature(
        "remote.slide",
        "Presentation",
        "remote",
        "Control PC presentation",
        (f("action", "select", True, ("next", "previous", "start", "stop", "black")),),
        "write",
        ("remote", "slide"),
    ),
    Feature(
        "remote.laser",
        "Laser pointer",
        "remote",
        "Position or hide presentation laser",
        (f("off", "boolean"), f("x", "number"), f("y", "number")),
        "write",
        ("remote", "laser"),
    ),
    Feature(
        "deck",
        "Deck",
        "presentation",
        "View or operate paired PC deck",
        (f("action", "select", False, ("press", "volume", "mute")), f("value")),
        "write",
        ("deck",),
    ),
    Feature(
        "storage.ls",
        "Browse storage",
        "storage",
        "List phone shared storage directory",
        (f("path"),),
        "read",
        ("storage", "ls"),
    ),
    Feature(
        "storage.get",
        "Download storage file",
        "storage",
        "Download phone file to managed downloads",
        (f("remote", required=True), f("offset", "integer"), f("length", "integer")),
        "read",
        ("storage", "get"),
        30,
    ),
    Feature(
        "storage.put",
        "Upload storage file",
        "storage",
        "Upload managed file to phone shared storage",
        (f("file", "file", True), f("remote", required=True)),
        "write",
        ("storage", "put"),
        30,
    ),
    Feature(
        "storage.mkdir",
        "Create storage folder",
        "storage",
        "Create folder in phone shared storage",
        (f("path", required=True),),
        "write",
        ("storage", "mkdir"),
    ),
    Feature(
        "storage.rm",
        "Delete storage item",
        "storage",
        "Delete item from phone shared storage",
        (f("path", required=True),),
        "write",
        ("storage", "rm"),
    ),
    Feature(
        "storage.mv",
        "Move storage item",
        "storage",
        "Move or rename phone shared storage item",
        (f("source", required=True), f("destination", required=True)),
        "write",
        ("storage", "mv"),
    ),
    Feature(
        "sms.threads",
        "Message threads",
        "communications",
        "List recent phone message threads",
        (f("limit", "integer"),),
        "read",
        ("sms", "threads"),
    ),
    Feature(
        "sms.show",
        "Thread messages",
        "communications",
        "Show messages in one conversation",
        (f("thread", required=True), f("limit", "integer")),
        "read",
        ("sms", "show"),
    ),
    Feature(
        "sms.send",
        "Send message",
        "communications",
        "Send SMS or MMS",
        (f("to", required=True), f("body", "textarea"), f("images", "file")),
        "write",
        ("sms", "send"),
    ),
    Feature(
        "call",
        "Calls",
        "communications",
        "List recent calls or call a number",
        (f("number"), f("limit", "integer")),
        "write",
        ("call",),
    ),
    Feature(
        "contacts",
        "Contacts",
        "communications",
        "List or search phone contacts",
        (f("query"), f("offset", "integer"), f("limit", "integer")),
        "read",
        ("contacts",),
    ),
    Feature(
        "connect",
        "Connect",
        "device",
        "Add a validated reachable socket address and wait briefly for the paired device",
        (f("address", required=True), f("wait", "integer")),
        "write",
        ("connect",),
        8,
    ),
    Feature("unpair", "Unpair", "device", "Remove paired device", (), "write", ("unpair",)),
    Feature(
        "ring",
        "Ring",
        "device",
        "Ring or stop ringing paired device",
        (f("off", "boolean"),),
        "write",
        ("ring",),
    ),
)
LIMITATIONS = (
    (
        "Continuous microphone/webcam streams and standalone CLI watchers are excluded; "
        "screen recording is bounded to at most 60 seconds."
    ),
    "Live call session controls and record/voice-transfer workflows are not exposed.",
)
MAX_OUTPUT = 65536
_DEVICE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")
_TOKEN = re.compile(r"^[0-9a-f]{32}-[A-Za-z0-9_. -]{1,180}$")


class FeatureError(ValueError):
    pass


class FeatureService:
    def __init__(self, service: Any, resolve_upload=None):
        self.service = service
        self.resolve_upload = resolve_upload

    def catalog(self):
        return {
            "features": [
                {
                    "id": x.id,
                    "label": x.label,
                    "category": x.category,
                    "description": x.description,
                    "fields": [
                        {
                            "name": v.name,
                            "label": v.label,
                            "type": v.type,
                            "required": v.required,
                            "options": list(v.options),
                        }
                        for v in x.fields
                    ],
                    "risk": x.risk,
                    "device_required": x.device_required,
                }
                for x in FEATURES
            ],
            "limitations": list(LIMITATIONS),
        }

    def build_args(self, device, feature_id, params):
        spec = next((x for x in FEATURES if x.id == feature_id), None)
        if not spec:
            raise FeatureError("Unknown feature")
        if not isinstance(params, dict):
            raise FeatureError("Parameters must be an object")
        if spec.device_required and (not isinstance(device, str) or not _DEVICE.fullmatch(device)):
            raise FeatureError("Invalid device")
        fields = {x.name: x for x in spec.fields}
        if set(params) - set(fields):
            raise FeatureError("Unsupported parameter")
        for x in spec.fields:
            if x.required and x.name not in params:
                raise FeatureError("Missing required parameter: " + x.name)
        p = {}
        for name, val in params.items():
            fld = fields[name]
            if fld.type == "boolean":
                if not isinstance(val, bool):
                    raise FeatureError(f"{name} must be boolean")
            elif fld.type in ("integer", "number"):
                if fld.type == "integer":
                    if isinstance(val, bool) or not isinstance(val, int):
                        raise FeatureError(f"{name} must be integer")
                elif (
                    isinstance(val, bool)
                    or not isinstance(val, (float, int))
                    or not math.isfinite(val)
                ):
                    raise FeatureError(f"{name} must be finite number")
            elif fld.type == "select":
                if not isinstance(val, str) or val not in fld.options:
                    raise FeatureError(f"Invalid {name}")
            elif fld.type == "file":
                vals = val if isinstance(val, list) else [val]
                if (
                    not vals
                    or len(vals) > 3
                    or any(not isinstance(t, str) or not _TOKEN.fullmatch(t) for t in vals)
                ):
                    raise FeatureError("Invalid managed upload token")
            elif not isinstance(val, str) or len(val) > 4096 or "\0" in val:
                raise FeatureError(f"Invalid {name}")
            p[name] = val
            if isinstance(val, str) and (
                (val.startswith("-") and not (spec.id == "photos.list" and name == "before"))
                or any(ord(c) < 32 and c not in "\n\t\r" for c in val)
            ):
                raise FeatureError(f"Unsafe positional value for {name}")
            if isinstance(val, int) and not isinstance(val, bool) and abs(val) > 1_000_000_000:
                raise FeatureError(f"Invalid {name}")
        for name, val in p.items():
            if name in {"limit"} and not 1 <= val <= 100:
                raise FeatureError("Limit must be 1..100")
            if name == "wait" and not 1 <= val <= 8:
                raise FeatureError("Wait must be 1..8 seconds")
            if (
                name in {"offset", "length", "position", "at_seconds"}
                and not 0 <= val <= 1_000_000_000
            ):
                raise FeatureError(f"Invalid {name}")
        if spec.id == "photos.list" and "before" in p:
            date = p["before"].split(":", 1)[0]
            if not re.fullmatch(r"[+-]?[0-9]+", date) or not -(2**63) <= int(date) < 2**63:
                raise FeatureError("Before must be a signed millisecond timestamp, optionally :id")
        return self._argv(spec, device, p), spec

    def _download_dir(self):
        path = getattr(self.service, "download_dir", None)
        if path is None:
            path = Path(self.service.data_dir) / "downloads"
        path = Path(path)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def _argv(self, spec, device, p):
        cmd = list(spec.command)
        a = [cmd[0]] + ([device] if spec.device_required else []) + cmd[1:]
        op = spec.id

        def opts(mapping):
            for key, flag in mapping:
                if key in p and p[key] is not None:
                    a.extend([flag, str(p[key])])

        def output(ext):
            root = self._download_dir()
            return str(root / (uuid.uuid4().hex + ext))

        if op in ("caps", "toggle.list", "toggles.list", "apps", "wake", "unpair"):
            pass
        elif op == "toggle.set":
            a.extend([p["name"], p["state"]])
        elif op == "toggles.set":
            a.extend([p["setting"], p["value"]])
        elif op == "send":
            a += ["{upload:" + p["file"] + "}"]
            if p.get("open"):
                a.append("--open")
        elif op == "clip.text":
            a.append(p["text"])
        elif op == "clip.image":
            a += ["--image", "{upload:" + p["image"] + "}"]
        elif op == "dismiss":
            a.append(p["key"])
        elif op == "act":
            a += [p["key"], p["action"]]
            opts([("reply", "--reply")])
        elif op == "media":
            a.append(p["action"])
            opts([("player", "--player"), ("position", "--position")])
            if p["action"] == "seek" and "position" not in p:
                raise FeatureError("Seek requires position")
        elif op == "power":
            a.append(p["action"])
        elif op == "open":
            if not re.match(r"^(https?://|geo:)", p["url"], re.I):
                raise FeatureError("Invalid URL scheme")
            a.append(p["url"])
            opts([("at_seconds", "--at-seconds")])
        elif op.startswith("photos."):
            sub = op.split(".")[1]
            if sub in ("albums",):
                pass
            elif sub == "list":
                opts([("album", "--album")])
                if "before" in p:
                    if p["before"].startswith("-"):
                        a.append("--before=" + p["before"])
                    else:
                        a.extend(["--before", p["before"]])
                opts([("limit", "--limit")])
            elif sub in ("thumbs", "get"):
                ids = p["ids"].split(",")
                if not all(re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", i) for i in ids):
                    raise FeatureError("Invalid item ids")
                a.extend(ids)
                if sub == "thumbs":
                    a += ["--out", str(self._download_dir())]
                else:
                    a[:0] = ["--downloads-dir", str(self._download_dir())]
            else:
                raise FeatureError("Unsupported photos command")
        elif op == "mirror":
            secs = p["seconds"]
            if not 1 <= secs <= 60:
                raise FeatureError("Capture must be 1–60 seconds")
            a += [output(".h264"), "--seconds", str(secs)]
            opts([("app", "--app")])
        elif op.startswith("input."):
            sub = op.split(".")[1]
            for k in ("x", "y", "x1", "y1", "x2", "y2", "notches", "key", "text"):
                if k in p:
                    a.append(str(p[k]))
            opts([("session", "--session")])
            self._coords(p, ("x", "y", "x1", "y1", "x2", "y2"))
        elif op.startswith("remote."):
            sub = op.split(".")[1]
            if sub in ("move", "scroll"):
                a.extend(str(p[k]) for k in ("dx", "dy"))
            elif sub == "click":
                if "button" in p:
                    a.append(p["button"])
                state = p.get("state")
                if state in ("down", "up"):
                    a.append("--" + state)
            elif sub == "type":
                a.append(p["text"])
            elif sub == "key":
                a.append(p["key"])
                for k in ("ctrl", "alt", "shift", "win"):
                    if p.get(k):
                        a.append("--" + k)
            elif sub == "slide":
                a.append(p["action"])
            elif sub == "laser":
                if p.get("off") and ("x" in p or "y" in p):
                    raise FeatureError("Use laser coordinates or off, not both")
                if p.get("off"):
                    a.append("--off")
                elif 0 <= p.get("x", -1) <= 1 and 0 <= p.get("y", -1) <= 1:
                    a += [str(p["x"]), str(p["y"])]
                else:
                    raise FeatureError("Laser coordinates must be 0..1 or off")
        elif op == "deck":
            action = p.get("action")
            if action == "press":
                a += ["press", p["value"]]
            elif action == "volume":
                if not p.get("value", " ").isdigit() or int(p["value"]) > 100:
                    raise FeatureError("Volume must be 0..100")
                a += ["volume", p["value"]]
            elif action == "mute":
                a += ["mute", p["value"]]
        elif op.startswith("storage."):
            sub = op.split(".")[1]
            for k in ("path", "remote", "source", "destination"):
                if k in p and (p[k].startswith("/") or "\\" in p[k] or ".." in Path(p[k]).parts):
                    raise FeatureError("Storage paths must stay relative")
            if sub == "ls":
                a.append(p.get("path", ""))
            elif sub == "get":
                a.append(p["remote"])
                a.append(output(".download"))
                opts([("offset", "--offset"), ("length", "--length")])
            elif sub == "put":
                a += ["{upload:" + p["file"] + "}", p["remote"]]
            elif sub == "mkdir":
                a.append(p["path"])
            elif sub == "rm":
                a.append(p["path"])
            else:
                a += [p["source"], p["destination"]]
        elif op.startswith("sms."):
            sub = op.split(".")[1]
            if sub == "threads":
                opts([("limit", "--limit")])
            elif sub == "show":
                a.append(p["thread"])
                opts([("limit", "--limit")])
            elif sub == "send":
                a += [p["to"], p.get("body", "")]
                images = p.get("images", [])
                if isinstance(images, str):
                    images = [images]
                if len(images) > 3:
                    raise FeatureError("Maximum 3 images")
                for image in images:
                    a += ["--image", "{upload:" + image + "}"]
        elif op == "call":
            if "number" in p:
                a.append(p["number"])
            opts([("limit", "--limit")])
        elif op == "contacts":
            if "query" in p:
                a.append(p["query"])
            opts([("offset", "--offset"), ("limit", "--limit")])
        elif op == "connect":
            try:
                host, port = p["address"].rsplit(":", 1)
                if host.startswith("[") and host.endswith("]"):
                    host = host[1:-1]
                ipaddress.ip_address(host)
                if not port.isdecimal() or not 1 <= int(port) <= 65535:
                    raise ValueError
            except (ValueError, AttributeError) as exc:
                raise FeatureError(
                    "Address must be an IP socket address with a valid port"
                ) from exc
            a.append(p["address"])
        elif op == "ring":
            if p.get("off"):
                a.append("--off")
        return a

    @staticmethod
    def _coords(p, keys):
        for k in keys:
            if k in p and not 0 <= p[k] <= 1:
                raise FeatureError("Screen coordinates must be 0..1")

    async def execute(self, feature, device, params=None):
        params = dict(params or {})
        args, spec = self.build_args(device, feature, params)
        # Resolve upload-token placeholders only using PhoneFiles' trusted callback.
        if "{upload:" in " ".join(args):
            if self.resolve_upload is None:
                raise FeatureError("Upload resolver unavailable")
            resolved = []
            for arg in args:
                m = re.fullmatch(r"\{upload:([^}]+)\}", arg)
                if m:
                    path = self.resolve_upload(m.group(1))
                    path = await path if asyncio.iscoroutine(path) else path
                    resolved.append(str(path))
                else:
                    resolved.append(arg)
            args = resolved
        run_timeout = min(spec.timeout, float(params.get("wait", spec.timeout)))
        if run_timeout <= 0:
            raise FeatureError("Timeout must be positive")
        try:
            result = await asyncio.wait_for(
                self.service._run(*args, timeout=run_timeout), timeout=run_timeout + 1
            )
        except NectarLinkError:
            raise
        except TimeoutError as e:
            raise FeatureError("NectarLink command timed out") from e
        except Exception as e:
            raise FeatureError("NectarLink command failed") from e
        return (result if isinstance(result, str) else str(result))[:MAX_OUTPUT]
