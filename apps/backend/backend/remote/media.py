"""Volume control, audio device management, MPRIS media playback, and artwork caching."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlsplit


_ART_MAX_SIDE = 360
_ART_MAX_BYTES = 256 * 1024
_ART_SOURCE_LIMIT = 32 * 1024 * 1024
_ART_CACHE_CAP = 128

_art_lock = threading.Lock()
_art_by_url: OrderedDict[str, str | None] = OrderedDict()
_art_by_key: OrderedDict[str, tuple[bytes, str]] = OrderedDict()


def _parse_wpctl_volume(out: str) -> tuple[int, bool] | None:
    if "Volume:" not in out:
        return None
    muted = "[MUTED]" in out
    after = out.split("Volume:", 1)[1].strip()
    token = after.split()[0] if after else ""
    try:
        val = float(token)
    except ValueError:
        return None
    if val < 0:
        return None
    pct = max(0, min(100, int(round(val * 100.0))))
    return pct, muted


def get_volume_and_mute() -> tuple[int, bool]:
    """Read default sink (volume_percent, muted) via PipeWire wpctl first, then pactl."""
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                parsed = _parse_wpctl_volume(res.stdout)
                if parsed is not None:
                    return parsed
        except Exception:
            pass
    vol = 50
    muted = False
    if shutil.which("pactl"):
        try:
            out = subprocess.run(
                ["pactl", "get-sink-volume", "@DEFAULT_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            ).stdout
            match = re.search(r"(\d+)%", out)
            if match:
                vol = max(0, min(100, int(match.group(1))))
        except Exception:
            pass
        try:
            mout = subprocess.run(
                ["pactl", "get-sink-mute", "@DEFAULT_SINK@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            ).stdout
            muted = "yes" in mout.lower()
        except Exception:
            pass
    return vol, muted


def get_volume() -> int:
    """Get default sink volume percentage (0-100)."""
    return get_volume_and_mute()[0]


def set_volume(level: int) -> dict[str, Any]:
    """Set default sink volume (0-100)."""
    clamped = max(0, min(100, int(level)))
    arg = f"{clamped}%"
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                vol, muted = get_volume_and_mute()
                return {"ok": True, "volume": vol, "muted": muted}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-sink-volume", "@DEFAULT_SINK@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        return {"ok": res.returncode == 0, "volume": clamped}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_mute() -> bool:
    """Check if default sink is muted."""
    return get_volume_and_mute()[1]


def set_mute(mute: bool | None = None) -> dict[str, Any]:
    """Set or toggle mute on default sink."""
    arg = "toggle" if mute is None else ("1" if mute else "0")
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-mute", "@DEFAULT_AUDIO_SINK@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                vol, new_mute = get_volume_and_mute()
                return {"ok": True, "volume": vol, "muted": new_mute}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-sink-mute", "@DEFAULT_SINK@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        new_mute = get_mute()
        return {"ok": res.returncode == 0, "muted": new_mute}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_mic_mute() -> bool:
    """Check if default audio source (microphone) is muted."""
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "get-volume", "@DEFAULT_AUDIO_SOURCE@"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                parsed = _parse_wpctl_volume(res.stdout)
                if parsed is not None:
                    return parsed[1]
        except Exception:
            pass
    try:
        out = subprocess.run(
            ["pactl", "get-source-mute", "@DEFAULT_SOURCE@"],
            capture_output=True,
            text=True,
            timeout=1.5,
        ).stdout
        return "yes" in out.lower()
    except Exception:
        return False


def set_mic_mute(mute: bool | None = None) -> dict[str, Any]:
    """Set or toggle mute on default microphone source."""
    arg = "toggle" if mute is None else ("1" if mute else "0")
    if shutil.which("wpctl"):
        try:
            res = subprocess.run(
                ["wpctl", "set-mute", "@DEFAULT_AUDIO_SOURCE@", arg],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return {"ok": True, "muted": get_mic_mute()}
        except Exception:
            pass
    try:
        res = subprocess.run(
            ["pactl", "set-source-mute", "@DEFAULT_SOURCE@", arg],
            capture_output=True,
            text=True,
            timeout=1.5,
        )
        return {"ok": res.returncode == 0, "muted": get_mic_mute()}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def get_default_sink_name() -> str:
    if shutil.which("pactl"):
        try:
            res = subprocess.run(
                ["pactl", "get-default-sink"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return res.stdout.strip()
        except Exception:
            pass
    return ""


def parse_pactl_sinks(list_out: str, default_sink: str = "") -> list[dict[str, Any]]:
    """Parse `pactl list sinks` into sinks with human-friendly Descriptions."""
    sinks: list[dict[str, Any]] = []
    cur_id = ""
    cur_name = ""
    cur_desc = ""
    cur_driver = "PipeWire"

    def _flush() -> None:
        if cur_name:
            display = cur_desc or cur_name
            sinks.append(
                {
                    "id": cur_id or cur_name,
                    "name": cur_name,
                    "display_name": display,
                    "description": display,
                    "driver": cur_driver,
                    "is_default": bool(default_sink and cur_name == default_sink),
                }
            )

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Sink #"):
            _flush()
            cur_id = line.split("#", 1)[1].strip()
            cur_name = ""
            cur_desc = ""
            cur_driver = "PipeWire"
        elif line.startswith("Name:") and not cur_name:
            cur_name = line.split(":", 1)[1].strip()
        elif line.startswith("Description:") and not cur_desc:
            cur_desc = line.split(":", 1)[1].strip()
        elif line.startswith("Driver:"):
            cur_driver = line.split(":", 1)[1].strip()
    _flush()

    sinks.sort(key=lambda s: (not s["is_default"], s["display_name"].lower()))
    return sinks


def list_sinks() -> list[dict[str, Any]]:
    """List available audio output sinks with human-readable descriptions."""
    default_sink = get_default_sink_name()
    if shutil.which("pactl"):
        try:
            res = subprocess.run(
                ["pactl", "list", "sinks"],
                capture_output=True,
                text=True,
                timeout=2,
            )
            if res.returncode == 0 and res.stdout.strip():
                sinks = parse_pactl_sinks(res.stdout, default_sink)
                if sinks:
                    return sinks
        except Exception:
            pass
    sinks = []
    try:
        out = subprocess.run(
            ["pactl", "list", "sinks", "short"],
            capture_output=True,
            text=True,
            timeout=2,
        ).stdout
        for line in out.strip().split("\n"):
            parts = line.split()
            if len(parts) >= 2:
                sink_id = parts[0]
                name = parts[1]
                display_name = name
                if "Speaker" in name:
                    display_name = "Speaker"
                elif "HDMI" in name:
                    display_name = f"HDMI Output ({name.split('__')[-1].replace('__sink', '')})"
                elif "Headphone" in name:
                    display_name = "Headphones"
                sinks.append(
                    {
                        "id": sink_id,
                        "name": name,
                        "display_name": display_name,
                        "description": display_name,
                        "driver": parts[2] if len(parts) > 2 else "PulseAudio",
                        "is_default": bool(default_sink and name == default_sink),
                    }
                )
    except Exception:
        pass
    return sinks


def set_default_sink(sink_name: str) -> dict[str, Any]:
    """Set the default audio output sink."""
    try:
        res = subprocess.run(
            ["pactl", "set-default-sink", sink_name],
            capture_output=True,
            text=True,
            timeout=2,
        )
        return {"ok": res.returncode == 0, "sink": sink_name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _pactl_bin() -> str | None:
    """Return pactl path only when `which` resolved an actual pactl binary."""
    found = shutil.which("pactl")
    if found and Path(found).name == "pactl":
        return found
    return None


def get_default_source_name() -> str:
    if _pactl_bin():
        try:
            res = subprocess.run(
                ["pactl", "get-default-source"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                return res.stdout.strip()
        except Exception:
            pass
    return ""


def parse_pactl_sources(list_out: str, default_source: str = "") -> list[dict[str, Any]]:
    """Parse `pactl list sources` into real microphone inputs, excluding monitor sinks."""
    sources: list[dict[str, Any]] = []
    cur_id = ""
    cur_name = ""
    cur_desc = ""
    cur_driver = "PipeWire"
    cur_muted = False
    cur_monitor = False

    def _flush() -> None:
        if not cur_name or cur_monitor:
            return
        display = cur_desc or cur_name
        sources.append(
            {
                "id": cur_id or cur_name,
                "name": cur_name,
                "display_name": display,
                "description": display,
                "driver": cur_driver,
                "muted": cur_muted,
                "is_default": bool(default_source and cur_name == default_source),
            }
        )

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Source #"):
            _flush()
            cur_id = line.split("#", 1)[1].strip()
            cur_name = ""
            cur_desc = ""
            cur_driver = "PipeWire"
            cur_muted = False
            cur_monitor = False
        elif line.startswith("Name:") and not cur_name:
            cur_name = line.split(":", 1)[1].strip()
        elif line.startswith("Description:") and not cur_desc:
            cur_desc = line.split(":", 1)[1].strip()
        elif line.startswith("Driver:"):
            cur_driver = line.split(":", 1)[1].strip()
        elif line.startswith("Mute:"):
            cur_muted = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Monitor of Sink:"):
            monitor_value = line.split(":", 1)[1].strip().lower()
            if monitor_value and monitor_value != "n/a":
                cur_monitor = True
    _flush()

    filtered = [s for s in sources if not s["name"].endswith(".monitor")]
    filtered.sort(key=lambda s: (not s["is_default"], s["display_name"].lower()))
    return filtered


def list_sources() -> list[dict[str, Any]]:
    """List available microphone sources with human-readable descriptions."""
    default_source = get_default_source_name()
    if _pactl_bin():
        try:
            res = subprocess.run(
                ["pactl", "list", "sources"],
                capture_output=True,
                text=True,
                timeout=2,
            )
            if res.returncode == 0 and res.stdout.strip():
                sources = parse_pactl_sources(res.stdout, default_source)
                if sources:
                    return sources
        except Exception:
            pass
    return []


def set_default_source(source_name: str) -> dict[str, Any]:
    """Set the default microphone source."""
    try:
        res = subprocess.run(
            ["pactl", "set-default-source", source_name],
            capture_output=True,
            text=True,
            timeout=2,
        )
        return {"ok": res.returncode == 0, "source": source_name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def parse_pactl_source_outputs(
    list_out: str, sources: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Parse microphone consumers, dropping monitor captures and internal apps."""
    by_id = {str(s.get("id")): s for s in sources if s.get("id") is not None}
    raw_entries: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None

    def _flush() -> None:
        if cur is not None:
            raw_entries.append(dict(cur))

    for raw_line in list_out.splitlines():
        line = raw_line.strip()
        if line.startswith("Source Output #"):
            _flush()
            cur = {
                "id": line.split("#", 1)[1].strip(),
                "source_id": "",
                "app": "",
                "binary": "",
                "title": "",
                "muted": False,
                "corked": False,
                "volume": None,
                "monitor_capture": False,
            }
            continue
        if cur is None:
            continue
        if line.startswith("Source:"):
            cur["source_id"] = line.split(":", 1)[1].strip()
        elif line.startswith("Mute:"):
            cur["muted"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Corked:"):
            cur["corked"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Volume:"):
            match = re.search(r"(\d+)%", line)
            if match:
                cur["volume"] = int(match.group(1))
        elif line.startswith("application.name ="):
            cur["app"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("application.process.binary ="):
            cur["binary"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("media.name ="):
            cur["title"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("stream.capture.sink ="):
            cur["monitor_capture"] = line.split("=", 1)[1].strip().strip('"').lower() == "true"
    _flush()

    out: list[dict[str, Any]] = []
    for entry in raw_entries:
        if entry["monitor_capture"]:
            continue
        source = by_id.get(str(entry["source_id"]))
        if source is None:
            continue
        app_raw = entry["app"]
        binary_raw = entry.get("binary", "")
        identity_low = f"{app_raw} {binary_raw}".lower()
        if not app_raw or "amethyst" in identity_low or "nectarlink" in identity_low:
            continue
        title_raw = entry["title"].strip().lower()
        if "peak detect" in title_raw:
            continue
        app_name, app_icon = _normalize_app_and_icon(app_raw, binary_raw)
        out.append(
            {
                "id": entry["id"],
                "source_id": entry["source_id"],
                "source_name": source["name"],
                "source_display_name": source["display_name"],
                "app_name": app_name,
                "app_icon": app_icon,
                "title": entry["title"],
                "muted": entry["muted"],
                "corked": entry["corked"],
                "volume": entry["volume"],
            }
        )
    out.sort(key=lambda item: (item["app_name"].lower(), item["title"].lower()))
    return out


def list_source_outputs(sources: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """List apps currently capturing a real microphone source."""
    if not sys.platform.startswith("linux") or not _pactl_bin():
        return []
    try:
        res = subprocess.run(
            ["pactl", "list", "source-outputs"],
            capture_output=True,
            text=True,
            timeout=2.0,
        )
        if res.returncode != 0 or not res.stdout:
            return []
    except (OSError, subprocess.SubprocessError):
        return []
    source_list = sources if sources is not None else list_sources()
    return parse_pactl_source_outputs(res.stdout, source_list)


def _busctl(*arguments):
    env = os.environ.copy()
    if not env.get("DBUS_SESSION_BUS_ADDRESS") and sys.platform.startswith("linux"):
        bus = Path(f"/run/user/{os.getuid()}/bus")
        if bus.exists():
            env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus}"
    return subprocess.run(
        ["busctl", "--user", *arguments],
        capture_output=True,
        text=True,
        timeout=2,
        check=True,
        env=env,
    ).stdout


def _get_mpris_players() -> list[str]:
    """Find named media players on the current user's session bus."""
    try:
        return sorted(
            line.split()[0]
            for line in _busctl("list").splitlines()
            if line.startswith("org.mpris.MediaPlayer2.")
            and "amethyst" not in line.lower()
            and "nectarlink" not in line.lower()
        )
    except (OSError, subprocess.SubprocessError):
        return []


def _dbus_value(value):
    if isinstance(value, dict):
        if set(value) == {"type", "data"}:
            return _dbus_value(value["data"])
        return {key: _dbus_value(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_dbus_value(item) for item in value]
    return value


def _probe_player_identity(player_id: str) -> tuple[str, str]:
    """Read optional MPRIS Identity/DesktopEntry; tolerate test/non-identity responses."""
    try:
        raw = _busctl(
            "--json=short",
            "call",
            player_id,
            "/org/mpris/MediaPlayer2",
            "org.freedesktop.DBus.Properties",
            "GetAll",
            "s",
            "org.mpris.MediaPlayer2",
        )
        values = _dbus_value(json.loads(raw))[0]
        if not isinstance(values, dict):
            return "", ""
        identity = values.get("Identity")
        desktop = values.get("DesktopEntry")
        return (
            identity.strip() if isinstance(identity, str) else "",
            desktop.strip() if isinstance(desktop, str) else "",
        )
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        AttributeError,
    ):
        return "", ""


def _friendly_app_name(player_id: str, identity: str = "", desktop_entry: str = "") -> str:
    short = player_id.removeprefix("org.mpris.MediaPlayer2.").split(".instance")[0]
    probe = f"{identity} {desktop_entry} {short}".lower()
    mapping = [
        (("zen",), "Mozilla Zen"),
        (("firefox",), "Firefox"),
        (("chromium",), "Chromium"),
        (("chrome",), "Google Chrome"),
        (("brave",), "Brave"),
        (("vivaldi",), "Vivaldi"),
        (("spotify",), "Spotify"),
        (("vlc",), "VLC"),
        (("mpv",), "mpv"),
        (("celluloid",), "Celluloid"),
        (("rhythmbox",), "Rhythmbox"),
        (("elisa",), "Elisa"),
    ]
    for keys, label in mapping:
        if any(key in probe for key in keys):
            return label
    return short.replace("_", " ").replace("-", " ").title()


def _player_icon_name(player_id: str, identity: str = "", desktop_entry: str = "") -> str:
    short = player_id.removeprefix("org.mpris.MediaPlayer2.").split(".instance")[0]
    probe = f"{identity} {desktop_entry} {short}".lower()
    icon_map = [
        (("zen",), "zen-browser"),
        (("firefox",), "firefox"),
        (("chromium",), "chromium"),
        (("chrome",), "google-chrome"),
        (("brave",), "brave-browser"),
        (("vivaldi",), "vivaldi"),
        (("spotify",), "spotify-client"),
        (("vlc",), "vlc"),
        (("mpv",), "mpv"),
        (("celluloid",), "io.github.celluloid_player.Celluloid"),
        (("rhythmbox",), "rhythmbox"),
        (("elisa",), "elisa"),
    ]
    for keys, icon_name in icon_map:
        if any(key in probe for key in keys):
            return icon_name
    return short


def _normalize_app_and_icon(app_name: str, binary: str = "") -> tuple[str, str]:
    probe = f"{app_name or ''} {binary or ''}".strip()
    low = probe.lower()
    if "zen" in low:
        return "Mozilla Zen", "zen-browser"
    if "firefox" in low:
        return "Firefox", "firefox"
    if "spotify" in low:
        return "Spotify", "spotify-client"
    if "chrome" in low:
        return "Google Chrome", "google-chrome"
    if "chromium" in low:
        return "Chromium", "chromium"
    if "brave" in low:
        return "Brave", "brave-browser"
    if "vlc" in low:
        return "VLC", "vlc"
    if "mpv" in low:
        return "mpv", "mpv"
    if "discord" in low:
        return "Discord", "discord"
    return (app_name or binary or "Audio").strip(), (binary or app_name or "audio").strip().lower()


def _list_sink_inputs() -> list[dict[str, Any]]:
    """Parse active PulseAudio/PipeWire sink-inputs for per-tab/per-stream control."""
    if not sys.platform.startswith("linux") or not _pactl_bin():
        return []
    try:
        res = subprocess.run(
            ["pactl", "list", "sink-inputs"],
            capture_output=True,
            text=True,
            timeout=2.0,
        )
        if res.returncode != 0 or not res.stdout:
            return []
    except (OSError, subprocess.SubprocessError):
        return []

    streams: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    for raw_line in res.stdout.splitlines():
        line = raw_line.strip()
        if line.startswith("Sink Input #"):
            if cur is not None:
                streams.append(cur)
            sid = line.removeprefix("Sink Input #").strip()
            cur = {"id": sid, "corked": False, "muted": False, "volume": None, "app": "", "binary": "", "title": ""}
            continue
        if cur is None:
            continue
        if line.startswith("Corked:"):
            cur["corked"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Mute:"):
            cur["muted"] = line.split(":", 1)[1].strip().lower() == "yes"
        elif line.startswith("Volume:"):
            m = re.search(r"(\d+)%", line)
            if m:
                cur["volume"] = int(m.group(1))
        elif line.startswith("application.name ="):
            cur["app"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("application.process.binary ="):
            cur["binary"] = line.split("=", 1)[1].strip().strip('"')
        elif line.startswith("media.name ="):
            cur["title"] = line.split("=", 1)[1].strip().strip('"')
    if cur is not None:
        streams.append(cur)

    out: list[dict[str, Any]] = []
    for st in streams:
        app_raw = st["app"]
        binary_raw = st.get("binary", "")
        identity_low = f"{app_raw} {binary_raw}".lower()
        title = st["title"]
        if not app_raw or "amethyst" in identity_low or "nectarlink" in identity_low:
            continue
        if title.lower() in {"audiocallbackdriver", "playback", "playstream", "recstream"}:
            continue
        if app_raw.strip().lower() == "webrtc voiceengine":
            continue
        if not title:
            continue
        app_name, app_icon = _normalize_app_and_icon(app_raw, binary_raw)
        out.append({**st, "app_name": app_name, "app_icon": app_icon})
    return out


def artwork_url(value) -> str | None:
    """Keep local desktop / test contract for artwork URLs."""
    if not isinstance(value, str) or len(value) > 8192:
        return None
    try:
        url = urlsplit(value)
        if url.scheme == "https" and url.hostname and not url.username and not url.password:
            return value
        if url.scheme == "file" and url.netloc in ("", "localhost"):
            path = unquote(url.path)
            if Path(path).is_absolute() and Path(path).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
                return "/api/media/local?path=" + quote(path, safe="")
    except ValueError:
        pass
    return None


def _encode_artwork_bytes(raw: bytes) -> tuple[bytes, str] | None:
    if not raw or len(raw) > _ART_SOURCE_LIMIT:
        return None
    if (raw.startswith(b"\x89PNG") or raw.startswith(b"\xFF\xD8\xFF")) and len(raw) <= _ART_MAX_BYTES:
        mime = "image/png" if raw.startswith(b"\x89PNG") else "image/jpeg"
        return raw, mime
    try:
        from PIL import Image

        im = Image.open(io.BytesIO(raw)).convert("RGB")
        for max_side in (_ART_MAX_SIDE, 280, 220, 160):
            copy = im.copy()
            copy.thumbnail((max_side, max_side), Image.Resampling.BILINEAR)
            buf = io.BytesIO()
            copy.save(buf, format="JPEG", quality=85, optimize=True)
            encoded = buf.getvalue()
            if len(encoded) <= _ART_MAX_BYTES:
                return encoded, "image/jpeg"
    except Exception:
        pass
    return None


def cache_artwork(raw_art_url: Any) -> tuple[str | None, str | None]:
    """Resolve `file://`, `data:image/*`, or `https://` artUrl into `(art_key, remote_url)`."""
    if not isinstance(raw_art_url, str):
        return None, None
    cleaned = raw_art_url.strip().strip("'\"")
    if not cleaned:
        return None, None
    try:
        parsed = urlsplit(cleaned)
    except ValueError:
        return None, None

    if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
        return None, cleaned

    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        pass
    elif parsed.scheme not in ("file", "data"):
        return None, None

    with _art_lock:
        if cleaned in _art_by_url:
            _art_by_url.move_to_end(cleaned)
            cached_key = _art_by_url[cleaned]
            if cached_key and cached_key in _art_by_key:
                _art_by_key.move_to_end(cached_key)
                return cached_key, f"/api/remote/media/artwork?key={cached_key}"
            return None, None

    encoded_pair: tuple[bytes, str] | None = None
    if parsed.scheme == "file" and parsed.netloc in ("", "localhost"):
        path_str = unquote(parsed.path)
        try:
            p = Path(path_str)
            if p.is_absolute() and p.is_file() and p.stat().st_size <= _ART_SOURCE_LIMIT:
                encoded_pair = _encode_artwork_bytes(p.read_bytes())
        except OSError:
            encoded_pair = None
    elif parsed.scheme == "data" and cleaned.lower().startswith("data:image/"):
        try:
            head, b64_data = cleaned.split(",", 1)
            if ";base64" in head.lower() and len(b64_data) < _ART_SOURCE_LIMIT * 2:
                encoded_pair = _encode_artwork_bytes(base64.b64decode(b64_data, validate=False))
        except Exception:
            encoded_pair = None

    art_key: str | None = None
    if encoded_pair is not None:
        raw_bytes, mime = encoded_pair
        art_key = hashlib.sha256(raw_bytes).hexdigest()[:16]
        with _art_lock:
            _art_by_key[art_key] = (raw_bytes, mime)
            _art_by_key.move_to_end(art_key)
            while len(_art_by_key) > _ART_CACHE_CAP:
                _art_by_key.popitem(last=False)

    with _art_lock:
        _art_by_url[cleaned] = art_key
        _art_by_url.move_to_end(cleaned)
        while len(_art_by_url) > _ART_CACHE_CAP:
            _art_by_url.popitem(last=False)

    if art_key:
        return art_key, f"/api/remote/media/artwork?key={art_key}"
    return None, artwork_url(cleaned)


def get_cached_artwork(key: str) -> tuple[bytes, str] | None:
    """Return `(image_bytes, mime_type)` for a cached artwork key."""
    if not key or not re.fullmatch(r"[a-f0-9]{8,64}", key):
        return None
    with _art_lock:
        entry = _art_by_key.get(key)
        if entry is not None:
            _art_by_key.move_to_end(key)
        return entry


def get_playback_status(player: str | None = None) -> dict[str, Any]:
    """Expose all sessions; an explicit selection never falls back to another player."""
    supported = sys.platform.startswith("linux") and bool(shutil.which("busctl"))
    idle = {
        "supported": supported,
        "active_player": None,
        "player_id": None,
        "app_name": None,
        "status": "Stopped",
        "controls": {},
        "players": [],
        "duration": None,
        "position": 0,
        "position_ts": time.time(),
        "can_seek": False,
        "volume": None,
        "shuffle": None,
        "loop_status": None,
        "art_key": None,
        "artwork_url": None,
        "remote_artwork_url": None,
    }
    if not supported:
        return idle
    sessions = []
    now = time.time()
    for player_id in _get_mpris_players():
        try:
            values = _dbus_value(
                json.loads(
                    _busctl(
                        "--json=short",
                        "call",
                        player_id,
                        "/org/mpris/MediaPlayer2",
                        "org.freedesktop.DBus.Properties",
                        "GetAll",
                        "s",
                        "org.mpris.MediaPlayer2.Player",
                    )
                )
            )[0]
            metadata = values.get("Metadata", {})
            status = values.get("PlaybackStatus", "Stopped")
            artists = metadata.get("xesam:artist", [])
            if not isinstance(artists, list):
                artists = [artists]
            artists = [artist for artist in artists if isinstance(artist, str)]
            if status not in ("Playing", "Paused", "Stopped"):
                continue
            if not all(
                isinstance(metadata.get(key, ""), str)
                for key in ("xesam:title", "xesam:album", "mpris:trackid")
            ):
                continue
            title_val = metadata.get("xesam:title", "")
            if status == "Stopped" and not title_val.strip() and not metadata.get("mpris:artUrl"):
                continue
            controllable = values.get("CanControl", False) is True
            can_seek = controllable and values.get("CanSeek", False) is True
            length_us = metadata.get("mpris:length")
            duration_sec = int(length_us // 1_000_000) if isinstance(length_us, (int, float)) and length_us > 0 else None
            pos_us = values.get("Position")
            position_sec = int(pos_us // 1_000_000) if isinstance(pos_us, (int, float)) and pos_us >= 0 else 0
            volume_val = values.get("Volume")
            volume_pct = int(round(volume_val * 100)) if isinstance(volume_val, (int, float)) else None
            shuffle_val = values.get("Shuffle") if isinstance(values.get("Shuffle"), bool) else None
            loop_val = values.get("LoopStatus") if isinstance(values.get("LoopStatus"), str) else None
            raw_art = metadata.get("mpris:artUrl")
            local_art = artwork_url(raw_art)
            art_key, remote_art = cache_artwork(raw_art)
            identity, desktop_entry = _probe_player_identity(player_id)
            app_name = _friendly_app_name(player_id, identity, desktop_entry)
            app_icon = _player_icon_name(player_id, identity, desktop_entry)
            sessions.append(
                {
                    "supported": True,
                    "active_player": player_id.removeprefix("org.mpris.MediaPlayer2."),
                    "player_id": player_id,
                    "app_name": app_name,
                    "app_icon": app_icon,
                    "status": status,
                    "title": metadata.get("xesam:title", ""),
                    "artists": artists,
                    "artist": ", ".join(artists),
                    "album": metadata.get("xesam:album", ""),
                    "artwork_url": local_art,
                    "remote_artwork_url": remote_art or local_art,
                    "art_key": art_key,
                    "track_id": metadata.get("mpris:trackid", ""),
                    "duration": duration_sec,
                    "position": position_sec,
                    "position_ts": now,
                    "can_seek": can_seek,
                    "volume": volume_pct,
                    "shuffle": shuffle_val,
                    "loop_status": loop_val,
                    "controls": {
                        **{
                            action: controllable and values.get(prop, False) is True
                            for action, prop in (
                                ("previous", "CanGoPrevious"),
                                ("next", "CanGoNext"),
                                ("play", "CanPlay"),
                                ("pause", "CanPause"),
                            )
                        },
                        "seek": can_seek,
                    },
                }
            )
        except (
            OSError,
            subprocess.SubprocessError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            AttributeError,
        ):
            continue
    # Merge PipeWire/PulseAudio sink-inputs so multi-tab browser streams appear individually.
    sink_inputs = _list_sink_inputs()
    for si in sink_inputs:
        si_app = si["app_name"]
        si_title = si["title"]
        matched_mpris = next(
            (
                s for s in sessions
                if (s.get("app_name") or "").lower() == si_app.lower()
                and (
                    (s.get("title") or "").strip().lower() == si_title.strip().lower()
                    or si_title.strip().lower() in (s.get("title") or "").strip().lower()
                    or (s.get("title") or "").strip().lower() in si_title.strip().lower()
                    or (len([x for x in sink_inputs if x["app_name"].lower() == si_app.lower()]) == 1 and not s.get("sink_input_id"))
                )
            ),
            None,
        )
        if matched_mpris is not None and not matched_mpris.get("sink_input_id"):
            matched_mpris["sink_input_id"] = si["id"]
            if si.get("volume") is not None:
                matched_mpris["volume"] = si["volume"]
            continue
        is_active = not si["corked"] and not si["muted"]
        sessions.append(
            {
                "supported": True,
                "active_player": f"sink-input:{si['id']}",
                "player_id": f"sink-input:{si['id']}",
                "sink_input_id": si["id"],
                "app_name": si_app,
                "app_icon": si["app_icon"],
                "status": "Playing" if is_active else "Paused",
                "title": si_title,
                "artists": [si_app],
                "artist": si_app,
                "album": "",
                "artwork_url": None,
                "remote_artwork_url": None,
                "art_key": None,
                "track_id": f"sink-input:{si['id']}",
                "duration": None,
                "position": 0,
                "position_ts": now,
                "can_seek": False,
                "volume": si["volume"],
                "shuffle": None,
                "loop_status": None,
                "controls": {
                    "previous": False,
                    "next": False,
                    "play": True,
                    "pause": True,
                    "seek": False,
                },
            }
        )

    # Disambiguate multiple sessions from the same app (e.g. multiple browser tabs/windows)
    app_counts: dict[str, int] = {}
    for s in sessions:
        name = s.get("app_name") or "Media"
        app_counts[name] = app_counts.get(name, 0) + 1
    seen_app_idx: dict[str, int] = {}
    for s in sessions:
        name = s.get("app_name") or "Media"
        if app_counts.get(name, 0) > 1:
            idx = seen_app_idx.get(name, 0) + 1
            seen_app_idx[name] = idx
            title = (s.get("title") or "").strip()
            short_title = (title[:18] + "…") if len(title) > 18 else title
            s["session_label"] = f"{name} · {short_title}" if short_title else f"{name} #{idx}"
        else:
            s["session_label"] = name

    selected = next((session for session in sessions if session["player_id"] == player), None) if player else (
        min(sessions, key=lambda item: {"Playing": 0, "Paused": 1}.get(item["status"], 2)) if sessions else None
    )
    return {**(selected or idle), "players": sessions}


def media_control(action: str, player: str | None = None) -> dict[str, Any]:
    """Control one session (MPRIS or PipeWire sink-input), or pause all active sessions."""
    norm = action.lower().replace("_", "-")
    if norm == "pause-all":
        paused: list[str] = []
        for pid in _get_mpris_players():
            try:
                _busctl("call", pid, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", "Pause")
                paused.append(pid)
            except (OSError, subprocess.SubprocessError):
                continue
        for si in _list_sink_inputs():
            if not si["corked"] and not si["muted"] and _pactl_bin():
                try:
                    subprocess.run(["pactl", "set-sink-input-mute", si["id"], "1"], check=False, timeout=1.5)
                    paused.append(f"sink-input:{si['id']}")
                except (OSError, subprocess.SubprocessError):
                    continue
        return {"ok": True, "action": "pause-all", "players": paused}
    if player and player.startswith("sink-input:"):
        sid = player.split(":", 1)[1]
        if not sid.isdigit() or not _pactl_bin():
            return {"ok": False, "error": "Invalid audio stream"}
        arg = {"play": "0", "pause": "1", "play-pause": "toggle"}.get(norm)
        if arg is None:
            return {"ok": False, "error": f"Unsupported stream action: {action}"}
        try:
            subprocess.run(["pactl", "set-sink-input-mute", sid, arg], check=True, timeout=1.5)
            return {"ok": True, "action": action, "players": [player]}
        except (OSError, subprocess.SubprocessError):
            return {"ok": False, "error": "Could not update audio stream"}
    methods = {
        "play-pause": "PlayPause",
        "play": "Play",
        "pause": "Pause",
        "next": "Next",
        "previous": "Previous",
        "stop": "Stop",
    }
    method = methods.get(norm)
    if not method:
        return {"ok": False, "error": f"Invalid action: {action}"}
    player = player or get_playback_status().get("player_id")
    if not player or player not in _get_mpris_players():
        return {"ok": False, "error": "No active media player found"}
    try:
        _busctl("call", player, "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player", method)
        return {"ok": True, "action": action, "players": [player]}
    except (OSError, subprocess.SubprocessError):
        return {"ok": False, "error": "The desktop player could not accept this command"}


def media_seek(position_sec: int, player: str | None = None) -> dict[str, Any]:
    """Seek an MPRIS2 session to `position_sec` seconds."""
    playback = get_playback_status(player)
    target_player = playback.get("player_id")
    if not target_player or target_player not in _get_mpris_players():
        return {"ok": False, "error": "No active media player found"}
    pos_sec = max(0, int(position_sec))
    track_id = playback.get("track_id") or "/org/mpris/MediaPlayer2/TrackList/NoTrack"
    pos_us = pos_sec * 1_000_000
    try:
        _busctl(
            "call",
            target_player,
            "/org/mpris/MediaPlayer2",
            "org.mpris.MediaPlayer2.Player",
            "SetPosition",
            "ox",
            str(track_id),
            str(pos_us),
        )
        return {"ok": True, "player": target_player, "position": pos_sec}
    except (OSError, subprocess.SubprocessError):
        cur_pos = int(playback.get("position") or 0)
        offset_us = (pos_sec - cur_pos) * 1_000_000
        try:
            _busctl(
                "call",
                target_player,
                "/org/mpris/MediaPlayer2",
                "org.mpris.MediaPlayer2.Player",
                "Seek",
                "x",
                str(offset_us),
            )
            return {"ok": True, "player": target_player, "position": pos_sec}
        except (OSError, subprocess.SubprocessError):
            return {"ok": False, "error": "Player rejected seek"}


def get_media_status(player: str | None = None) -> dict[str, Any]:
    """Keep the remote audio contract while sharing all playback sessions and sink details."""
    vol, muted = get_volume_and_mute()
    mic_muted = get_mic_mute()
    sinks = list_sinks()
    default_sink = next((s for s in sinks if s.get("is_default")), sinks[0] if sinks else None)
    sources = list_sources()
    default_source = next((s for s in sources if s.get("is_default")), sources[0] if sources else None)
    source_outputs = list_source_outputs(sources)
    playback = get_playback_status(player=player)
    return {
        **playback,
        "volume": vol,
        "muted": muted,
        "mic_muted": mic_muted,
        "sinks": sinks,
        "default_sink": default_sink,
        "sources": sources,
        "default_source": default_source,
        "source_outputs": source_outputs,
        "artwork_url": playback.get("remote_artwork_url") or playback.get("artwork_url"),
        "artist": ", ".join(playback.get("artists", [])),
        "now_playing": {
            "player": playback["active_player"],
            "player_id": playback.get("player_id"),
            "app_name": playback.get("app_name"),
            "title": playback.get("title", ""),
            "artist": ", ".join(playback.get("artists", [])),
            "album": playback.get("album", ""),
            "artwork_url": playback.get("remote_artwork_url") or playback.get("artwork_url"),
            "duration": playback.get("duration"),
            "position": playback.get("position", 0),
            "can_seek": playback.get("can_seek", False),
        }
        if playback["active_player"]
        else None,
    }
