"""GNOME/Wayland screen capture via XDG Desktop Portal ScreenCast + GStreamer PipeWire."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
import subprocess
import sys
import uuid
from typing import AsyncGenerator

log = logging.getLogger(__name__)

_RESTORE_TOKEN_KEY = "remote.screencast.restore_token"

# System Python (outside .venv) typically has PyGObject (`gi`) preinstalled on Linux.
_HELPER_SCRIPT = r"""
import json, os, signal, subprocess, sys, time, uuid
import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

restore_token = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] != "-" else ""
width = int(sys.argv[2]) if len(sys.argv) > 2 else 1280
height = int(sys.argv[3]) if len(sys.argv) > 3 else 720
fps = int(sys.argv[4]) if len(sys.argv) > 4 else 12
quality = int(sys.argv[5]) if len(sys.argv) > 5 else 70

bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
sender = bus.get_unique_name().lstrip(":").replace(".", "_")
loop = GLib.MainLoop()

def call_portal(method, args, sig):
    tok = "amethyst_" + uuid.uuid4().hex[:10]
    req_path = f"/org/freedesktop/portal/desktop/request/{sender}/{tok}"
    box = {}
    def on_resp(_conn, _sender, _path, _iface, _sig, params):
        code, results = params.unpack()
        box["code"] = code
        box["results"] = results
        loop.quit()
    sub = bus.signal_subscribe(
        "org.freedesktop.portal.Desktop",
        "org.freedesktop.portal.Request",
        "Response",
        req_path,
        None,
        Gio.DBusSignalFlags.NONE,
        on_resp,
    )
    def _timeout():
        box.setdefault("code", 1)
        loop.quit()
        return False
    tid = GLib.timeout_add_seconds(30, _timeout)
    try:
        opts = args[0] if isinstance(args[0], dict) else None
        if opts is not None:
            opts["handle_token"] = GLib.Variant("s", tok)
        bus.call_sync(
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.ScreenCast",
            method,
            GLib.Variant(sig, tuple(args)),
            None,
            Gio.DBusCallFlags.NONE,
            -1,
            None,
        )
        loop.run()
    finally:
        GLib.source_remove(tid)
        bus.signal_unsubscribe(sub)
    return box.get("code", 1), box.get("results", {})

sess_tok = "amethyst_s_" + uuid.uuid4().hex[:10]
code, res = call_portal("CreateSession", [{"session_handle_token": GLib.Variant("s", sess_tok)}], "(a{sv})")
if code != 0 or "session_handle" not in res:
    sys.stderr.write(json.dumps({"error": f"CreateSession failed: {code}"}) + "\n")
    sys.exit(2)
session_handle = res["session_handle"]

sel_opts = {
    "types": GLib.Variant("u", 1),       # MONITOR
    "multiple": GLib.Variant("b", False),
    "cursor_mode": GLib.Variant("u", 2), # EMBEDDED
    "persist_mode": GLib.Variant("u", 2),
}
if restore_token:
    sel_opts["restore_token"] = GLib.Variant("s", restore_token)

# Note: SelectSources takes (o, a{sv}), handle_token injected cleanly inside helper
tok = "amethyst_" + uuid.uuid4().hex[:10]
req_path = f"/org/freedesktop/portal/desktop/request/{sender}/{tok}"
sel_opts["handle_token"] = GLib.Variant("s", tok)
box = {}
def on_sel(_c, _s, _p, _i, _sig, params):
    box["code"], box["results"] = params.unpack()
    loop.quit()
sub = bus.signal_subscribe("org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response", req_path, None, Gio.DBusSignalFlags.NONE, on_sel)
tid = GLib.timeout_add_seconds(30, lambda: (box.setdefault("code", 1), loop.quit(), False)[2])
bus.call_sync(
    "org.freedesktop.portal.Desktop",
    "/org/freedesktop/portal/desktop",
    "org.freedesktop.portal.ScreenCast",
    "SelectSources",
    GLib.Variant("(oa{sv})", (session_handle, sel_opts)),
    None,
    Gio.DBusCallFlags.NONE,
    -1,
    None,
)
loop.run()
GLib.source_remove(tid)
bus.signal_unsubscribe(sub)
if box.get("code", 1) != 0:
    sys.stderr.write(json.dumps({"error": f"SelectSources failed: {box.get('code')}"}) + "\n")
    sys.exit(3)

tok2 = "amethyst_" + uuid.uuid4().hex[:10]
req_path2 = f"/org/freedesktop/portal/desktop/request/{sender}/{tok2}"
box2 = {}
def on_start(_c, _s, _p, _i, _sig, params):
    box2["code"], box2["results"] = params.unpack()
    loop.quit()
sub2 = bus.signal_subscribe("org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response", req_path2, None, Gio.DBusSignalFlags.NONE, on_start)
tid2 = GLib.timeout_add_seconds(45, lambda: (box2.setdefault("code", 1), loop.quit(), False)[2])
bus.call_sync(
    "org.freedesktop.portal.Desktop",
    "/org/freedesktop/portal/desktop",
    "org.freedesktop.portal.ScreenCast",
    "Start",
    GLib.Variant("(osa{sv})", (session_handle, "", {"handle_token": GLib.Variant("s", tok2)})),
    None,
    Gio.DBusCallFlags.NONE,
    -1,
    None,
)
loop.run()
GLib.source_remove(tid2)
bus.signal_unsubscribe(sub2)
if box2.get("code", 1) != 0:
    sys.stderr.write(json.dumps({"error": f"Portal Start denied/cancelled: {box2.get('code')}"}) + "\n")
    sys.exit(4)

results2 = box2.get("results", {})
new_token = results2.get("restore_token", "")
streams = results2.get("streams", [])
if not streams:
    sys.stderr.write(json.dumps({"error": "No PipeWire streams returned"}) + "\n")
    sys.exit(5)
node_id = streams[0][0]

# OpenPipeWireRemote -> returns UNIX fd list
msg = Gio.DBusMessage.new_method_call(
    "org.freedesktop.portal.Desktop",
    "/org/freedesktop/portal/desktop",
    "org.freedesktop.portal.ScreenCast",
    "OpenPipeWireRemote",
)
msg.set_body(GLib.Variant("(oa{sv})", (session_handle, {})))
reply = bus.send_message_with_reply_sync(msg, Gio.DBusSendMessageFlags.NONE, -1, None)
fd_list = reply.get_unix_fd_list()
if not fd_list or fd_list.get_length() < 1:
    sys.stderr.write(json.dumps({"error": "No PipeWire fd returned"}) + "\n")
    sys.exit(6)
pw_fd = fd_list.get(0)
os.set_inheritable(pw_fd, True)

sys.stderr.write("RESTORE_TOKEN:" + json.dumps({"restore_token": new_token, "node_id": node_id}) + "\n")
sys.stderr.flush()

gst_cmd = [
    "gst-launch-1.0", "-q",
    "pipewiresrc", f"fd={pw_fd}", f"path={node_id}", "do-timestamp=true", "keepalive-time=1000",
    "!", "videoconvert",
    "!", "videoscale",
    "!", f"video/x-raw,max-width={width},max-height={height}",
    "!", "videorate",
    "!", f"video/x-raw,framerate={fps}/1",
    "!", "jpegenc", f"quality={quality}",
    "!", "multipartmux", "boundary=frame",
    "!", "fdsink", "fd=1",
]
proc = subprocess.Popen(gst_cmd, pass_fds=(pw_fd,), stdout=sys.stdout, stderr=subprocess.DEVNULL)
def _stop(_sig, _frm):
    proc.terminate()
    sys.exit(0)
signal.signal(signal.SIGTERM, _stop)
signal.signal(signal.SIGINT, _stop)
sys.exit(proc.wait())
"""


def _system_python() -> str | None:
    for cand in ("/usr/bin/python3", shutil.which("python3")):
        if cand and os.path.exists(cand):
            return cand
    return None


def is_wayland_portal_available() -> bool:
    if os.environ.get("XDG_SESSION_TYPE", "").lower() != "wayland":
        return False
    return bool(_system_python() and shutil.which("gst-launch-1.0"))


def _get_saved_restore_token() -> str:
    try:
        from backend.db.connection import get_connection
        row = get_connection().execute(
            "SELECT value FROM app_settings WHERE key=?", (_RESTORE_TOKEN_KEY,)
        ).fetchone()
        return str(row["value"] or "") if row else ""
    except Exception:
        return ""


def _save_restore_token(token: str) -> None:
    if not token:
        return
    try:
        from backend.db.connection import transaction
        with transaction() as conn:
            conn.execute(
                "INSERT INTO app_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (_RESTORE_TOKEN_KEY, token),
            )
    except Exception:
        pass


def capture_wayland_screenshot(video_size: str = "1280x720") -> bytes | None:
    """Grab one JPEG frame via XDG ScreenCast Portal + PipeWire."""
    py = _system_python()
    if not py or not shutil.which("gst-launch-1.0"):
        return None
    try:
        w, h = [int(x) for x in video_size.lower().split("x", 1)]
    except Exception:
        w, h = 1280, 720
    token = _get_saved_restore_token() or "-"
    proc = subprocess.Popen(
        [py, "-c", _HELPER_SCRIPT, token, str(w), str(h), "10", "80"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    buf = bytearray()
    soi = b"\xff\xd8"
    eoi = b"\xff\xd9"
    try:
        assert proc.stdout is not None
        os.set_blocking(proc.stdout.fileno(), True)
        import time
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            chunk = proc.stdout.read(8192)
            if not chunk:
                break
            buf.extend(chunk)
            s = buf.find(soi)
            if s != -1:
                e = buf.find(eoi, s + 2)
                if e != -1:
                    frame = bytes(buf[s : e + 2])
                    return frame
    finally:
        proc.terminate()
        try:
            _, err = proc.communicate(timeout=2)
            for line in (err or b"").decode("utf-8", errors="ignore").splitlines():
                if line.startswith("RESTORE_TOKEN:"):
                    info = json.loads(line.split(":", 1)[1])
                    if info.get("restore_token"):
                        _save_restore_token(info["restore_token"])
        except Exception:
            proc.kill()
    return None


async def wayland_screen_stream_generator(
    fps: int = 12,
    video_size: str = "1280x720",
    quality: int = 70,
) -> AsyncGenerator[bytes, None]:
    """Stream multipart JPEG frames via XDG ScreenCast Portal + PipeWire."""
    py = _system_python()
    if not py or not shutil.which("gst-launch-1.0"):
        return
    try:
        w, h = [int(x) for x in video_size.lower().split("x", 1)]
    except Exception:
        w, h = 1280, 720
    token = _get_saved_restore_token() or "-"
    proc = await asyncio.create_subprocess_exec(
        py, "-c", _HELPER_SCRIPT, token, str(w), str(h), str(fps), str(quality),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )

    async def _watch_stderr():
        assert proc.stderr is not None
        while True:
            line_b = await proc.stderr.readline()
            if not line_b:
                break
            line = line_b.decode("utf-8", errors="ignore").strip()
            if line.startswith("RESTORE_TOKEN:"):
                try:
                    info = json.loads(line.split(":", 1)[1])
                    if info.get("restore_token"):
                        _save_restore_token(info["restore_token"])
                except Exception:
                    pass

    err_task = asyncio.create_task(_watch_stderr())
    buffer = bytearray()
    soi = b"\xff\xd8"
    eoi = b"\xff\xd9"
    try:
        assert proc.stdout is not None
        while True:
            chunk = await proc.stdout.read(16384)
            if not chunk:
                break
            buffer.extend(chunk)
            while True:
                s = buffer.find(soi)
                if s == -1:
                    buffer.clear()
                    break
                e = buffer.find(eoi, s + 2)
                if e == -1:
                    if s > 0:
                        del buffer[:s]
                    break
                frame = bytes(buffer[s : e + 2])
                del buffer[: e + 2]
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    b"Content-Length: " + str(len(frame)).encode() + b"\r\n\r\n"
                    + frame + b"\r\n"
                )
    except (asyncio.CancelledError, GeneratorExit):
        pass
    finally:
        err_task.cancel()
        try:
            proc.terminate()
            await proc.wait()
        except Exception:
            pass

