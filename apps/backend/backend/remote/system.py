"""System status, hardware telemetry, process management, and app launching."""

from __future__ import annotations

import glob
import os
import platform
import re
import shutil
import signal
import subprocess
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

from backend.remote.radios import get_radios_state

# Cache for CPU delta calculations
_prev_cpu_times: tuple[int, int] | None = None  # (idle, total)
_last_cpu_percent: float = 0.0


def _read_proc_stat_cpu() -> tuple[int, int] | None:
    try:
        with open("/proc/stat", "r") as f:
            line = f.readline()
        fields = [int(x) for x in line.split()[1:]]
        idle = fields[3] + fields[4]  # idle + iowait
        total = sum(fields)
        return idle, total
    except Exception:
        return None


def sample_cpu_usage() -> float:
    """Non-blocking CPU usage delta against the previous sample."""
    global _prev_cpu_times, _last_cpu_percent
    sample = _read_proc_stat_cpu()
    if sample is None:
        return _last_cpu_percent
    idle, total = sample
    if _prev_cpu_times is None:
        _prev_cpu_times = (idle, total)
        return _last_cpu_percent

    prev_idle, prev_total = _prev_cpu_times
    _prev_cpu_times = (idle, total)

    idle_delta = idle - prev_idle
    total_delta = total - prev_total
    if total_delta > 0:
        usage = 100.0 * (1.0 - (idle_delta / total_delta))
        _last_cpu_percent = max(0.0, min(100.0, round(usage, 1)))
    return _last_cpu_percent


def _get_cpu_usage() -> float:
    return sample_cpu_usage()


def _get_cpu_info() -> dict[str, Any]:
    info = {"model": "", "cores": os.cpu_count() or 1}
    try:
        with open("/proc/cpuinfo", "r") as f:
            for line in f:
                if "model name" in line:
                    info["model"] = line.split(":", 1)[1].strip()
                    break
    except Exception:
        pass
    return info


def _get_gpu_info() -> dict[str, Any] | None:
    for path in glob.glob("/sys/class/drm/card*/device/gpu_busy_percent"):
        try:
            with open(path, "r") as f:
                val = float(f.read().strip())
                return {"percent": max(0.0, min(100.0, round(val, 1)))}
        except Exception:
            continue
    if shutil.which("nvidia-smi"):
        try:
            res = subprocess.run(
                ["nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=0.5,
            )
            if res.returncode == 0 and res.stdout.strip():
                val = float(res.stdout.strip().splitlines()[0].strip())
                return {"percent": max(0.0, min(100.0, round(val, 1)))}
        except Exception:
            pass
    return None


def _get_memory_info() -> dict[str, Any]:
    mem: dict[str, int] = {}
    try:
        with open("/proc/meminfo", "r") as f:
            for line in f:
                parts = line.split(":")
                if len(parts) == 2:
                    val = parts[1].strip().split()[0]
                    mem[parts[0].strip()] = int(val)
        total_kb = mem.get("MemTotal", 0)
        avail_kb = mem.get("MemAvailable", mem.get("MemFree", 0))
        used_kb = total_kb - avail_kb
        return {
            "total_mb": round(total_kb / 1024, 1),
            "used_mb": round(used_kb / 1024, 1),
            "free_mb": round(avail_kb / 1024, 1),
            "percent": round((used_kb / total_kb) * 100, 1) if total_kb > 0 else 0.0,
        }
    except Exception:
        return {"total_mb": 0.0, "used_mb": 0.0, "free_mb": 0.0, "percent": 0.0}


def _get_disk_info() -> dict[str, Any]:
    try:
        total, used, free = shutil.disk_usage("/")
        return {
            "total_gb": round(total / (1024**3), 1),
            "used_gb": round(used / (1024**3), 1),
            "free_gb": round(free / (1024**3), 1),
            "percent": round((used / total) * 100, 1) if total > 0 else 0.0,
        }
    except Exception:
        return {"total_gb": 0.0, "used_gb": 0.0, "free_gb": 0.0, "percent": 0.0}


def _get_battery_info() -> dict[str, Any] | None:
    batteries = glob.glob("/sys/class/power_supply/BAT*")
    if not batteries:
        return None
    try:
        bat_dir = batteries[0]
        capacity_file = os.path.join(bat_dir, "capacity")
        status_file = os.path.join(bat_dir, "status")
        capacity = 100
        status = "Unknown"
        if os.path.exists(capacity_file):
            with open(capacity_file, "r") as f:
                capacity = int(f.read().strip())
        if os.path.exists(status_file):
            with open(status_file, "r") as f:
                status = f.read().strip()
        return {
            "capacity": capacity,
            "status": status,
            "is_charging": status.lower() in ("charging", "full"),
        }
    except Exception:
        return None


def _get_thermal_info() -> dict[str, Any]:
    temps: list[float] = []
    try:
        for p in glob.glob("/sys/class/thermal/thermal_zone*/temp"):
            try:
                with open(p, "r") as f:
                    val = int(f.read().strip()) / 1000.0
                    if 0 < val < 120:
                        temps.append(val)
            except Exception:
                continue
    except Exception:
        pass
    current_temp = round(max(temps), 1) if temps else None
    return {"cpu_temp_c": current_temp}


def _get_uptime_string() -> str:
    try:
        with open("/proc/uptime", "r") as f:
            total_seconds = int(float(f.readline().split()[0]))
        days, remainder = divmod(total_seconds, 86400)
        hours, remainder = divmod(remainder, 3600)
        minutes, _ = divmod(remainder, 60)
        parts = []
        if days > 0:
            parts.append(f"{days}d")
        if hours > 0:
            parts.append(f"{hours}h")
        parts.append(f"{minutes}m")
        return " ".join(parts)
    except Exception:
        return "Unknown"


def _get_network_info() -> dict[str, Any]:
    active_interfaces = []
    total_rx = 0
    total_tx = 0
    try:
        with open("/proc/net/dev", "r") as f:
            lines = f.readlines()[2:]
        for line in lines:
            parts = line.split(":")
            if len(parts) == 2:
                iface = parts[0].strip()
                if iface == "lo" or iface.startswith("docker") or iface.startswith("veth"):
                    continue
                stats = parts[1].split()
                rx = int(stats[0])
                tx = int(stats[8])
                total_rx += rx
                total_tx += tx
                oper_path = f"/sys/class/net/{iface}/operstate"
                try:
                    with open(oper_path, "r") as opf:
                        is_up = opf.read().strip().lower() == "up"
                except OSError:
                    is_up = False
                if is_up:
                    active_interfaces.append(iface)
    except Exception:
        pass
    return {
        "interfaces": active_interfaces,
        "total_rx_mb": round(total_rx / (1024**2), 1),
        "total_tx_mb": round(total_tx / (1024**2), 1),
    }


def get_system_status() -> dict[str, Any]:
    """Return real-time PC telemetry for the mobile dashboard."""
    radios = get_radios_state()
    return {
        "cpu": {
            "percent": _get_cpu_usage(),
            **_get_cpu_info(),
        },
        "memory": _get_memory_info(),
        "gpu": _get_gpu_info(),
        "disk": _get_disk_info(),
        "battery": _get_battery_info(),
        "thermal": _get_thermal_info(),
        "network": _get_network_info(),
        "radios": radios,
        "running_apps": get_running_deck_apps(),
        "app_defaults": get_deck_app_defaults(),
        "host": {
            "hostname": platform.node(),
            "os": platform.system(),
            "kernel": platform.release(),
            "uptime": _get_uptime_string(),
            "user": os.environ.get("USER", "user"),
            "session_type": os.environ.get("XDG_SESSION_TYPE", "x11"),
            "desktop": os.environ.get("XDG_CURRENT_DESKTOP", "Desktop"),
        },
        "timestamp": time.time(),
    }


def list_processes(limit: int = 30) -> list[dict[str, Any]]:
    """List running processes sorted by CPU usage."""
    try:
        out = subprocess.run(
            ["ps", "-eo", "pid,user,%cpu,%mem,comm,stat", "--sort=-%cpu"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout
        lines = out.strip().split("\n")
        procs = []
        for line in lines[1 : limit + 1]:
            parts = line.split(None, 5)
            if len(parts) >= 6:
                try:
                    procs.append({
                        "pid": int(parts[0]),
                        "user": parts[1],
                        "cpu": float(parts[2]),
                        "mem": float(parts[3]),
                        "name": parts[4],
                        "stat": parts[5],
                    })
                except ValueError:
                    continue
        return procs
    except Exception as e:
        return []


def kill_process(pid: int, signal_type: str = "SIGTERM") -> dict[str, Any]:
    """Terminate or kill a process by PID."""
    if pid <= 1:
        return {"ok": False, "error": "Cannot kill system root processes"}
    try:
        sig = signal.SIGKILL if signal_type.upper() == "SIGKILL" else signal.SIGTERM
        os.kill(pid, sig)
        return {"ok": True, "pid": pid, "signal": signal_type}
    except Exception as e:
        return {"ok": False, "error": str(e)}


_ICON_CACHE_TTL_SECONDS = 300.0
_ICON_RESULT_CACHE_MAX = 2048
_ICON_CACHE_LOCK = threading.Lock()
# Maps icon query string -> (expires_monotonic, resolved_path_or_None)
_ICON_RESULT_CACHE: dict[str, tuple[float, str | None]] = {}
# Cached stem -> best file path under /usr/share/icons
_USR_SHARE_ICON_INDEX: dict[str, str] | None = None
_USR_SHARE_ICON_INDEX_EXPIRES: float = 0.0
_SIMPLE_ICONS_DIR = os.path.abspath(
    os.path.join(
        os.path.dirname(__file__), "..", "..", "..", "web", "node_modules", "simple-icons", "icons"
    )
)


def clear_icon_cache() -> None:
    """Clear in-memory icon path and directory index caches."""
    global _USR_SHARE_ICON_INDEX, _USR_SHARE_ICON_INDEX_EXPIRES
    with _ICON_CACHE_LOCK:
        _ICON_RESULT_CACHE.clear()
        _USR_SHARE_ICON_INDEX = None
        _USR_SHARE_ICON_INDEX_EXPIRES = 0.0


def _icon_rank(path: str) -> tuple[int, int, int]:
    """Score icon candidates so scalable/apps/svg win deterministically."""
    low = path.lower()
    is_svg = 1 if low.endswith(".svg") else 0
    is_apps = 1 if "/apps/" in low or "/scalable/" in low else 0
    is_hicolor = 1 if "/hicolor/" in low else 0
    return (is_svg, is_apps, is_hicolor)


def _get_usr_share_icon_index(root: str = "/usr/share/icons") -> dict[str, str]:
    """Build or return a TTL-cached stem -> icon path index for /usr/share/icons."""
    global _USR_SHARE_ICON_INDEX, _USR_SHARE_ICON_INDEX_EXPIRES
    now = time.monotonic()
    with _ICON_CACHE_LOCK:
        if _USR_SHARE_ICON_INDEX is not None and now < _USR_SHARE_ICON_INDEX_EXPIRES:
            return _USR_SHARE_ICON_INDEX

    index: dict[str, str] = {}
    if os.path.isdir(root):
        visited_dirs: set[tuple[int, int]] = set()
        for dirpath, dirnames, filenames in os.walk(root, followlinks=True):
            try:
                st = os.stat(dirpath)
                dev_ino = (st.st_dev, st.st_ino)
                if dev_ino in visited_dirs:
                    dirnames[:] = []
                    continue
                visited_dirs.add(dev_ino)
            except OSError:
                dirnames[:] = []
                continue
            for fname in filenames:
                stem, ext = os.path.splitext(fname)
                if ext.lower() not in (".svg", ".png"):
                    continue
                full = os.path.join(dirpath, fname)
                prev = index.get(stem)
                if prev is None or _icon_rank(full) > _icon_rank(prev):
                    index[stem] = full

    with _ICON_CACHE_LOCK:
        _USR_SHARE_ICON_INDEX = index
        _USR_SHARE_ICON_INDEX_EXPIRES = time.monotonic() + _ICON_CACHE_TTL_SECONDS
    return index


def find_application_icon_path(name: str) -> str | None:
    """Resolve an icon name or path to an absolute image file on the host (TTL-cached)."""
    if not name or ".." in name:
        return None
    if os.path.isabs(name):
        return name if os.path.isfile(name) else None

    cache_key = name.strip()
    if not cache_key:
        return None

    now = time.monotonic()
    with _ICON_CACHE_LOCK:
        cached = _ICON_RESULT_CACHE.get(cache_key)
        if cached is not None:
            expires_at, cached_path = cached
            if now < expires_at and (cached_path is None or os.path.isfile(cached_path)):
                return cached_path
            _ICON_RESULT_CACHE.pop(cache_key, None)

    resolved = _resolve_application_icon_path_uncached(cache_key)

    with _ICON_CACHE_LOCK:
        if len(_ICON_RESULT_CACHE) >= _ICON_RESULT_CACHE_MAX:
            # Drop oldest quarter to keep cache bounded without churning everything
            drop_count = max(1, _ICON_RESULT_CACHE_MAX // 4)
            for k in list(_ICON_RESULT_CACHE.keys())[:drop_count]:
                _ICON_RESULT_CACHE.pop(k, None)
        _ICON_RESULT_CACHE[cache_key] = (time.monotonic() + _ICON_CACHE_TTL_SECONDS, resolved)

    return resolved


def _resolve_application_icon_path_uncached(raw_name: str) -> str | None:
    for ext in (".png", ".svg", ".xpm"):
        if raw_name.endswith(ext):
            raw_name = raw_name[:-len(ext)]
            break

    clean = raw_name.lower()
    aliases = [raw_name]
    if clean != raw_name:
        aliases.append(clean)

    if "." in raw_name:
        last = raw_name.split(".")[-1]
        aliases.append(last)
        if last.lower() != last:
            aliases.append(last.lower())
        hyphenated = re.sub(r'(?<!^)(?=[A-Z])', '-', last).lower()
        if hyphenated not in aliases:
            aliases.append(hyphenated)

    alias_map = {
        "code": ["visual-studio-code", "vscode", "com.visualstudio.code"],
        "spotify": ["spotify-client", "com.spotify.Client"],
        "terminal": (
            "utilities-terminal", "terminal", "org.gnome.Terminal", "kitty", "alacritty", "ptyxis"
        ),
        "files": ["system-file-manager", "org.gnome.Nautilus", "file-manager"],
        "nautilus": ["org.gnome.Nautilus", "system-file-manager"],
        "settings": ["preferences-system", "gnome-control-center"],
        "chrome": ["google-chrome", "chromium-browser", "chromium"],
        "firefox": ["firefox-esr", "org.mozilla.firefox"],
        "calculator": ["accessories-calculator", "org.gnome.Calculator", "calc"],
        "evince": ["org.gnome.Evince", "document-viewer", "org.gnome.Papers"],
        "papers": ["org.gnome.Papers", "org.gnome.Evince", "document-viewer"],
        "python": ["python", "python3", "text-x-python"],
    }
    for a in list(aliases):
        if a.lower() in alias_map:
            for extra in alias_map[a.lower()]:
                if extra not in aliases:
                    aliases.append(extra)

    home = Path.home()
    search_dirs = [
        str(home / "MacTahoe-icon-theme" / "src" / "apps" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "links" / "apps" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "src" / "mimes" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "links" / "mimes" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "src" / "places" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "bold" / "apps" / "symbolic"),
        str(home / ".local" / "share" / "icons" / "hicolor" / "scalable" / "apps"),
        str(home / ".local" / "share" / "icons" / "hicolor" / "256x256" / "apps"),
        "/usr/share/icons/hicolor/scalable/apps",
        "/usr/share/icons/hicolor/256x256/apps",
        "/usr/share/icons/hicolor/128x128/apps",
        "/usr/share/icons/hicolor/64x64/apps",
        "/usr/share/icons/hicolor/48x48/apps",
        "/usr/share/pixmaps",
    ]
    existing_dirs = [d for d in search_dirs if os.path.isdir(d)]

    for candidate_name in aliases:
        for d in existing_dirs:
            for ext in (".svg", ".png"):
                cand = os.path.join(d, f"{candidate_name}{ext}")
                if os.path.isfile(cand):
                    return cand

    # Simple icons in apps/web/node_modules/simple-icons/icons
    if os.path.isdir(_SIMPLE_ICONS_DIR):
        for candidate_name in aliases:
            slug = candidate_name.lower().replace(" ", "")
            for stem in (candidate_name, slug):
                simple_icon_path = os.path.join(_SIMPLE_ICONS_DIR, f"{stem}.svg")
                if os.path.isfile(simple_icon_path):
                    return simple_icon_path

    # Indexed fallback search across /usr/share/icons (avoids repeated recursive glob)
    icon_index = _get_usr_share_icon_index()
    for candidate_name in aliases:
        matched = icon_index.get(candidate_name)
        if matched and os.path.isfile(matched):
            return matched
    return None


def list_applications() -> list[dict[str, Any]]:
    """Scan and list installed desktop applications."""
    app_dirs = [
        Path("/usr/share/applications"),
        Path(os.path.expanduser("~/.local/share/applications")),
        Path("/var/lib/flatpak/exports/share/applications"),
        Path(os.path.expanduser("~/.local/share/flatpak/exports/share/applications")),
    ]
    apps: list[dict[str, Any]] = []
    seen_names = set()

    for app_dir in app_dirs:
        if not app_dir.is_dir():
            continue
        for desktop_file in app_dir.glob("*.desktop"):
            try:
                content = desktop_file.read_text(encoding="utf-8", errors="ignore")
                if "NoDisplay=true" in content or "Hidden=true" in content:
                    continue
                name_match = re.search(r"^Name=(.+)$", content, re.MULTILINE)
                exec_match = re.search(r"^Exec=(.+)$", content, re.MULTILINE)
                icon_match = re.search(r"^Icon=(.+)$", content, re.MULTILINE)
                comment_match = re.search(r"^Comment=(.+)$", content, re.MULTILINE)

                if name_match and exec_match:
                    name = name_match.group(1).strip()
                    if name in seen_names:
                        continue
                    seen_names.add(name)
                    icon_val = icon_match.group(1).strip() if icon_match else ""
                    icon_url = f"/api/remote/applications/icon?name={urllib.parse.quote(icon_val)}" if icon_val else ""
                    apps.append({
                        "id": desktop_file.name,
                        "name": name,
                        "exec": exec_match.group(1).strip(),
                        "icon": icon_val,
                        "icon_url": icon_url,
                        "comment": comment_match.group(1).strip() if comment_match else "",
                    })
            except Exception:
                continue

    apps.sort(key=lambda a: a["name"].lower())
    return apps[:300]


_DECK_APP_PROCS: dict[str, tuple[str, ...]] = {
    "editor": ("code", "cursor", "zed", "antigravity", "gnome-text-editor", "gedit", "kate", "mousepad", "nvim", "vim"),
    "terminal": ("ptyxis", "kgx", "gnome-terminal", "konsole", "kitty", "alacritty", "wezterm", "xfce4-terminal", "xterm"),
    "browser": ("zen", "zen-bin", "zen-browser", "firefox", "firefox-bin", "chrome", "chromium", "brave", "vivaldi"),
    "files": ("nautilus", "dolphin", "nemo", "thunar", "pcmanfm"),
    "mail": ("thunderbird", "geary", "evolution"),
    "chat": ("discord", "slack", "telegram-desktop", "element-desktop"),
    "meet": ("zoom", "teams", "meet"),
    "notes": ("obsidian", "notes"),
    "music": ("spotify", "rhythmbox", "elisa", "decibels", "audacious", "clementine"),
    "photos": ("loupe", "eog", "gwenview", "shotwell"),
    "video": ("showtime", "totem", "vlc", "mpv", "celluloid"),
    "recorder": ("gnome-sound-recorder", "audacity"),
}


_APP_DEFAULTS_CACHE: dict[str, dict[str, str]] | None = None


def get_deck_app_defaults() -> dict[str, dict[str, str]]:
    """Resolve each logical Deck app slot to its installed OS/default desktop app (cached)."""
    global _APP_DEFAULTS_CACHE
    if _APP_DEFAULTS_CACHE is not None:
        return _APP_DEFAULTS_CACHE
    apps = list_applications()
    by_id = {a["id"]: a for a in apps if a.get("id")}
    defaults: dict[str, dict[str, str]] = {}
    for app_id in _DECK_APP_PROCS:
        resolved = _resolve_logical_app_target(app_id)
        if not resolved:
            continue
        matched: dict[str, Any] | None = None
        if resolved[0] == "gtk-launch" and len(resolved) > 1:
            matched = by_id.get(resolved[1])
        else:
            cmd_base = os.path.basename(resolved[0]).lower()
            for a in apps:
                exec_tok = os.path.basename((a.get("exec") or "").split()[0]).lower() if a.get("exec") else ""
                desk_stem = (a.get("id") or "").removesuffix(".desktop").lower()
                if cmd_base and (exec_tok == cmd_base or desk_stem == cmd_base or desk_stem.endswith(f".{cmd_base}")):
                    matched = a
                    break
        if matched:
            defaults[app_id] = {
                "id": matched["id"],
                "name": matched["name"],
                "icon": matched.get("icon") or "",
            }
    _APP_DEFAULTS_CACHE = defaults
    return defaults


def get_running_deck_apps() -> dict[str, bool]:
    """Return running state for logical Deck app IDs via /proc/*/comm (<2ms)."""
    comms: set[str] = set()
    try:
        for entry in os.scandir("/proc"):
            if not entry.name.isdigit():
                continue
            try:
                with open(f"{entry.path}/comm", "r") as f:
                    comms.add(f.read().strip().lower())
            except OSError:
                continue
    except OSError:
        pass
    return {
        app_id: any(proc in comms for proc in procs)
        for app_id, procs in _DECK_APP_PROCS.items()
    }


def _xdg_default_desktop(mime: str) -> str | None:
    if not shutil.which("xdg-mime"):
        return None
    try:
        res = subprocess.run(
            ["xdg-mime", "query", "default", mime],
            capture_output=True,
            text=True,
            timeout=1.0,
        )
        desk = res.stdout.strip()
        return desk if res.returncode == 0 and desk.endswith(".desktop") else None
    except Exception:
        return None


def _resolve_logical_app_target(target: str) -> list[str] | None:
    """Resolve Deck logical aliases ('browser', 'terminal', etc.) to OS defaults or real Linux commands."""
    key = target.strip().lower()
    if key == "browser":
        try:
            desktop = subprocess.run(
                ["xdg-settings", "get", "default-web-browser"],
                capture_output=True,
                text=True,
                timeout=1.5,
            ).stdout.strip()
            if desktop and shutil.which("gtk-launch"):
                return ["gtk-launch", desktop]
        except Exception:
            pass
        for cand in ("zen-browser", "zen", "google-chrome", "chromium", "firefox", "brave", "vivaldi", "xdg-open"):
            if shutil.which(cand):
                return [cand, "about:blank"] if cand != "xdg-open" else ["xdg-open", "https://"]
    mime_map = {
        "files": "inode/directory",
        "mail": "x-scheme-handler/mailto",
        "photos": "image/png",
        "video": "video/mp4",
    }
    if key in mime_map and shutil.which("gtk-launch"):
        desktop = _xdg_default_desktop(mime_map[key])
        if desktop:
            return ["gtk-launch", desktop]
    candidates_map: dict[str, tuple[str, ...]] = {
        "terminal": ("xdg-terminal-exec", "ptyxis", "kgx", "gnome-terminal", "konsole", "kitty", "alacritty", "wezterm", "xfce4-terminal", "xterm"),
        "files": ("nautilus", "dolphin", "nemo", "thunar", "pcmanfm", "xdg-open"),
        "editor": ("code", "cursor", "zed", "antigravity", "gnome-text-editor", "gedit", "kate", "mousepad"),
        "notes": ("obsidian", "gnome-text-editor", "gedit", "kate"),
        "mail": ("thunderbird", "geary", "evolution"),
        "chat": ("discord", "slack", "telegram-desktop", "element-desktop"),
        "music": ("spotify", "rhythmbox", "elisa", "vlc"),
        "photos": ("loupe", "eog", "gwenview", "shotwell"),
        "video": ("showtime", "totem", "vlc", "mpv", "celluloid"),
        "recorder": ("gnome-sound-recorder", "audacity"),
    }
    if key in candidates_map:
        for cand in candidates_map[key]:
            if shutil.which(cand):
                return [cand]
        for app in list_applications():
            name_low = app.get("name", "").lower()
            if key in name_low and app.get("id"):
                return ["gtk-launch", app["id"]]
    if key in {"editor", "music"} and shutil.which("gtk-launch"):
        fallback_mime = "text/plain" if key == "editor" else "audio/mpeg"
        desktop = _xdg_default_desktop(fallback_mime)
        if desktop:
            return ["gtk-launch", desktop]
    return None


def focus_or_launch_app(target: str) -> dict[str, Any]:
    """Focus an already-open window matching `target` when possible, otherwise launch its OS default."""
    clean = target.strip()
    if not clean:
        return {"ok": False, "error": "Missing target"}
    key = clean.lower()
    terms = _DECK_APP_PROCS.get(key, (key,))
    if shutil.which("wmctrl"):
        for term in terms:
            try:
                res = subprocess.run(["wmctrl", "-a", term], capture_output=True, timeout=0.6)
                if res.returncode == 0:
                    return {"ok": True, "focused": True, "target": clean}
            except Exception:
                pass
    if shutil.which("kdotool"):
        for term in terms:
            try:
                out = subprocess.run(["kdotool", "search", "--name", term], capture_output=True, text=True, timeout=0.6).stdout.strip()
                if out:
                    wid = out.splitlines()[0]
                    subprocess.run(["kdotool", "windowactivate", wid], capture_output=True, timeout=0.6)
                    return {"ok": True, "focused": True, "target": clean}
            except Exception:
                pass
    return launch_application(clean)


def launch_application(target: str) -> dict[str, Any]:
    """Launch an application on the PC."""
    try:
        clean = target.strip()
        if clean.endswith(".desktop"):
            if shutil.which("gtk-launch"):
                subprocess.Popen(["gtk-launch", clean], start_new_session=True)
                return {"ok": True, "target": clean}
            if shutil.which("gio"):
                subprocess.Popen(["gio", "launch", clean], start_new_session=True)
                return {"ok": True, "target": clean}
        resolved = _resolve_logical_app_target(clean)
        if resolved:
            subprocess.Popen(resolved, start_new_session=True)
            return {"ok": True, "target": clean, "resolved": resolved[0]}
        # Match installed .desktop name before shell fallback
        for app in list_applications():
            if clean.lower() == app.get("name", "").lower() and app.get("id") and shutil.which("gtk-launch"):
                subprocess.Popen(["gtk-launch", app["id"]], start_new_session=True)
                return {"ok": True, "target": clean, "resolved": app["id"]}
        exe = clean.split()[0] if clean else ""
        if exe and not shutil.which(exe) and not os.path.exists(exe):
            return {"ok": False, "error": f"Application '{clean}' not found on this PC"}
        subprocess.Popen(clean, shell=True, start_new_session=True)
        return {"ok": True, "target": clean}
    except Exception as e:
        return {"ok": False, "error": str(e)}


BLOCKED_PATTERNS = [
    r"\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f*|-rf|-fr)\s+/\s*$",
    r"\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f*|-rf|-fr)\s+/\*",
    r":\(\)\s*\{\s*:\|:&\s*\};:",
    r"\bmkfs(\.[a-z0-9]+)?\s+",
    r"\bdd\s+.*of=/dev/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z]|vd[a-z])",
]


def is_command_safe(command: str) -> tuple[bool, str | None]:
    """Check if command passes remote safety boundaries and destructive command filter."""
    cmd = command.strip()
    import re
    for pat in BLOCKED_PATTERNS:
        if re.search(pat, cmd, re.IGNORECASE):
            return False, f"Command contains blocked destructive pattern: {pat}"
    return True, None


def run_terminal_command(command: str, elevated: bool = False, timeout: float = 30.0) -> dict[str, Any]:
    """Execute a shell command remotely."""
    safe, reason = is_command_safe(command)
    if not safe:
        return {
            "error": reason,
            "returncode": -1,
            "duration_ms": 0,
            "elevated": elevated,
        }

    cmd = command.strip()
    if elevated:
        if shutil.which("pkexec"):
            cmd = f"pkexec {cmd}"
        elif shutil.which("sudo"):
            cmd = f"sudo -n {cmd}"

    t0 = time.monotonic()
    try:
        res = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
        duration_ms = int((time.monotonic() - t0) * 1000)
        return {
            "stdout": res.stdout,
            "stderr": res.stderr,
            "returncode": res.returncode,
            "duration_ms": duration_ms,
            "elevated": elevated,
        }
    except subprocess.TimeoutExpired:
        return {
            "error": f"Command timed out after {timeout}s",
            "returncode": -1,
            "duration_ms": int((time.monotonic() - t0) * 1000),
            "elevated": elevated,
        }
    except Exception as e:
        return {
            "error": str(e),
            "returncode": -1,
            "duration_ms": int((time.monotonic() - t0) * 1000),
            "elevated": elevated,
        }
