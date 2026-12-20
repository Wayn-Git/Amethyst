"""Screen capture and low-latency live screen streaming using ffmpeg."""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
from typing import AsyncGenerator

log = logging.getLogger(__name__)


def _save_screenshot_file(jpeg_bytes: bytes) -> None:
    try:
        from datetime import datetime
        out_dir = os.path.expanduser("~/Pictures/Amethyst")
        os.makedirs(out_dir, exist_ok=True)
        fname = datetime.now().strftime("screenshot-%Y%m%d-%H%M%S.jpg")
        with open(os.path.join(out_dir, fname), "wb") as f:
            f.write(jpeg_bytes)
    except Exception:
        pass


def capture_screenshot(quality: int = 4, video_size: str = "1280x720") -> bytes | None:
    """Capture a single PC screenshot and return JPEG bytes."""
    from backend.remote.wayland_portal import capture_wayland_screenshot, is_wayland_portal_available

    # Fast path: decode the latest H.264 keyframe if PcScreenBroadcaster is already active.
    kf = pc_screen_broadcaster._latest_keyframe
    if kf and len(kf) > 6:
        try:
            res = subprocess.run(
                [
                    "ffmpeg", "-y", "-f", "h264", "-i", "pipe:0",
                    "-frames:v", "1", "-f", "image2", "-c:v", "mjpeg", "-q:v", str(quality), "pipe:1",
                ],
                input=kf[6:],
                capture_output=True,
                timeout=3,
            )
            if res.returncode == 0 and res.stdout:
                _save_screenshot_file(res.stdout)
                return res.stdout
        except Exception:
            pass

    if is_wayland_portal_available():
        frame = capture_wayland_screenshot(video_size=video_size)
        if frame:
            _save_screenshot_file(frame)
            return frame

    display = os.environ.get("DISPLAY", ":0")
    cmd = [
        "ffmpeg",
        "-y",
        "-f", "x11grab",
        "-video_size", video_size,
        "-i", display,
        "-vframes", "1",
        "-f", "image2",
        "-c:v", "mjpeg",
        "-q:v", str(quality),
        "pipe:1",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, timeout=5)
        if res.returncode == 0 and res.stdout:
            _save_screenshot_file(res.stdout)
            return res.stdout
    except Exception as e:
        log.error("Screenshot capture failed: %s", e)
    return None


async def screen_stream_generator(fps: int = 15, video_size: str = "1280x720", quality: int = 5) -> AsyncGenerator[bytes, None]:
    """Continuous low-latency MJPEG multipart stream from PC display."""
    from backend.remote.wayland_portal import is_wayland_portal_available, wayland_screen_stream_generator

    if is_wayland_portal_available():
        async for frame_chunk in wayland_screen_stream_generator(
            fps=fps,
            video_size=video_size,
            quality=max(45, min(90, 95 - int(quality) * 2)),
        ):
            yield frame_chunk
        return

    display = os.environ.get("DISPLAY", ":0")
    cmd = [
        "ffmpeg",
        "-f", "x11grab",
        "-r", str(fps),
        "-video_size", video_size,
        "-i", display,
        "-f", "mjpeg",
        "-c:v", "mjpeg",
        "-q:v", str(quality),
        "-an",
        "pipe:1",
    ]

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )

    buffer = bytearray()
    SOI = b"\xff\xd8"
    EOI = b"\xff\xd9"

    try:
        while True:
            chunk = await proc.stdout.read(16384)
            if not chunk:
                break
            buffer.extend(chunk)

            while True:
                soi_idx = buffer.find(SOI)
                if soi_idx == -1:
                    buffer.clear()
                    break
                eoi_idx = buffer.find(EOI, soi_idx + 2)
                if eoi_idx == -1:
                    # Waiting for complete frame
                    if soi_idx > 0:
                        del buffer[:soi_idx]
                    break

                # Extract complete frame
                frame = bytes(buffer[soi_idx : eoi_idx + 2])
                del buffer[: eoi_idx + 2]

                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    b"Content-Length: " + str(len(frame)).encode() + b"\r\n\r\n"
                    + frame + b"\r\n"
                )
    except (asyncio.CancelledError, GeneratorExit):
        pass
    finally:
        try:
            proc.terminate()
            await proc.wait()
        except Exception:
            pass


class PcScreenBroadcaster:
    """Shared low-latency H.264 Annex B broadcaster for PC -> Phone screen streaming."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[bytes]] = set()
        self._proc: asyncio.subprocess.Process | None = None
        self._reader_task: asyncio.Task[None] | None = None
        self._stop_timer: asyncio.Task[None] | None = None
        self._latest_keyframe: bytes | None = None
        self._sps: bytes | None = None
        self._pps: bytes | None = None
        self._seq: int = 0
        self._fps: int = 30
        self._size: str = "1280x720"
        self._monitor: int = 0

    async def subscribe(self, fps: int = 30, size: str = "1280x720", monitor: int = 0) -> asyncio.Queue[bytes]:
        if self._stop_timer is not None and not self._stop_timer.done():
            self._stop_timer.cancel()
            self._stop_timer = None
        want_restart = (
            self._proc is not None
            and self._proc.returncode is None
            and (monitor != self._monitor or size != self._size)
        )
        if want_restart:
            await self._stop()
        q: asyncio.Queue[bytes] = asyncio.Queue(maxsize=4)
        self._subscribers.add(q)
        if self._latest_keyframe is not None:
            q.put_nowait(self._latest_keyframe)
        if self._proc is None or self._proc.returncode is not None:
            self._fps = max(1, min(60, fps))
            self._size = size
            self._monitor = max(0, monitor)
            await self._start()
        return q

    def unsubscribe(self, q: asyncio.Queue[bytes]) -> None:
        self._subscribers.discard(q)
        if not self._subscribers:
            self._schedule_stop()

    def _schedule_stop(self) -> None:
        if self._stop_timer is not None and not self._stop_timer.done():
            return

        async def _delayed_stop() -> None:
            try:
                await asyncio.sleep(3.0)
                if not self._subscribers:
                    await self._stop()
            except asyncio.CancelledError:
                pass

        self._stop_timer = asyncio.create_task(_delayed_stop())

    async def _start(self) -> None:
        from backend.remote.wayland_portal import is_wayland_portal_available, start_wayland_h264_process

        native_bin = self._native_screen_bin()
        if is_wayland_portal_available() and native_bin is not None:
            w, h = (self._size.lower().split("x", 1) + ["720"])[:2]
            home = os.environ.get("AMETHYST_HOME") or os.path.expanduser("~/.amethyst")
            token_file = os.path.join(home, f"screencast_token_{self._monitor}")
            if not os.path.exists(token_file) and self._monitor == 0:
                legacy = os.path.join(home, "screencast_token")
                if os.path.exists(legacy):
                    token_file = legacy
            proc = await asyncio.create_subprocess_exec(
                native_bin,
                "--width", str(int(w)),
                "--height", str(int(h)),
                "--fps", str(self._fps),
                "--bitrate", "4000000",
                "--monitor", str(self._monitor),
                "--token-file", token_file,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            self._proc = proc
            self._reader_task = asyncio.create_task(self._read_native_loop(proc))
            return

        if is_wayland_portal_available():
            proc = await start_wayland_h264_process(fps=self._fps, video_size=self._size, monitor=self._monitor)
        else:
            display = os.environ.get("DISPLAY", ":0")
            mons = get_monitors()
            mon = mons[self._monitor] if 0 <= self._monitor < len(mons) else None
            grab_size = f"{mon['width']}x{mon['height']}" if mon else self._size
            grab_in = f"{display}+{mon['x']},{mon['y']}" if mon else display
            cmd = [
                "ffmpeg",
                "-f", "x11grab",
                "-r", str(self._fps),
                "-video_size", grab_size,
                "-i", grab_in,
                "-vf", f"scale={self._size.replace('x', ':')}",
                "-c:v", "libx264",
                "-preset", "ultrafast",
                "-tune", "zerolatency",
                "-pix_fmt", "yuv420p",
                "-g", str(self._fps * 2),
                "-f", "h264",
                "pipe:1",
            ]
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
            )
        if proc is None:
            return
        self._proc = proc
        self._reader_task = asyncio.create_task(self._read_loop(proc))

    @staticmethod
    def _native_screen_bin() -> str | None:
        from pathlib import Path
        import shutil

        cand = Path(__file__).resolve().parents[3] / "native" / "amethyst-screen" / "target" / "release" / "amethyst-screen"
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)
        return shutil.which("amethyst-screen")

    async def _read_native_loop(self, proc: asyncio.subprocess.Process) -> None:
        import struct

        async def _log_err() -> None:
            if proc.stderr is None:
                return
            while True:
                line = await proc.stderr.readline()
                if not line:
                    break
                log.info("amethyst-screen: %s", line.decode("utf-8", errors="ignore").rstrip())

        err_task = asyncio.create_task(_log_err())
        try:
            assert proc.stdout is not None
            while True:
                hdr = await proc.stdout.readexactly(4)
                (payload_len,) = struct.unpack(">I", hdr)
                if payload_len < 5 or payload_len > 8 * 1024 * 1024:
                    break
                body = await proc.stdout.readexactly(payload_len)
                is_key = bool(body[0] & 0x01)
                au = body[5:]
                self._emit_au(au, is_key)
        except (asyncio.IncompleteReadError, asyncio.CancelledError, GeneratorExit):
            pass
        finally:
            err_task.cancel()
            if self._proc is proc:
                self._proc = None

    async def _stop(self) -> None:
        task = self._reader_task
        self._reader_task = None
        if task is not None and not task.done():
            task.cancel()
        proc = self._proc
        self._proc = None
        self._latest_keyframe = None
        self._sps = None
        self._pps = None
        if proc is not None and proc.returncode is None:
            try:
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    def _emit_au(self, au: bytes, is_key: bool) -> None:
        if not au:
            return
        import struct

        if is_key and len(au) >= 5:
            first_type = au[4] & 0x1F
            # Skip leading AUD (type 9) when checking if SPS (type 7) is already present.
            has_sps = first_type == 7 or (first_type == 9 and b"\x00\x00\x00\x01\x67" in au[:64])
            if not has_sps:
                prefix = (self._sps or b"") + (self._pps or b"")
                if prefix:
                    au = prefix + au
        pkt = struct.pack(">BBI", 0x06, 0x01 if is_key else 0x00, self._seq & 0xFFFFFFFF) + au
        self._seq += 1
        if is_key:
            self._latest_keyframe = pkt
        for q in list(self._subscribers):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(pkt)
            except asyncio.QueueFull:
                pass

    async def _read_loop(self, proc: asyncio.subprocess.Process) -> None:
        buf = bytearray()
        au_buf = bytearray()
        au_has_vcl = False
        au_has_key = False
        sc4 = b"\x00\x00\x00\x01"
        try:
            assert proc.stdout is not None
            while True:
                chunk = await proc.stdout.read(65536)
                if not chunk:
                    break
                buf.extend(chunk)
                while True:
                    first = buf.find(sc4)
                    if first == -1:
                        buf.clear()
                        break
                    if first > 0:
                        del buf[:first]
                    nxt = buf.find(sc4, 4)
                    if nxt == -1:
                        break
                    nal = bytes(buf[:nxt])
                    del buf[:nxt]
                    if len(nal) < 5:
                        continue
                    nal_type = nal[4] & 0x1F
                    if nal_type == 7:
                        self._sps = nal
                    elif nal_type == 8:
                        self._pps = nal
                    is_new_vcl_frame = nal_type in (1, 5) and len(nal) >= 6 and (nal[5] & 0x80) != 0
                    if au_has_vcl and (nal_type in (7, 8, 9) or is_new_vcl_frame):
                        self._emit_au(bytes(au_buf), au_has_key)
                        au_buf.clear()
                        au_has_vcl = False
                        au_has_key = False
                    au_buf.extend(nal)
                    if nal_type == 7 or nal_type == 5:
                        au_has_key = True
                    if nal_type in (1, 5):
                        au_has_vcl = True
        except (asyncio.CancelledError, GeneratorExit):
            pass
        finally:
            if self._proc is proc:
                self._proc = None


def _friendly_monitor_label(raw_name: str, primary: bool, index: int) -> str:
    name = (raw_name or "").strip()
    low = name.lower()
    if low.startswith("edp") or "lvds" in low or "dsi" in low:
        return f"Laptop ({name})"
    if low.startswith("hdmi") or low.startswith("dp") or low.startswith("vga") or low.startswith("dvi"):
        return f"Monitor ({name})"
    if name:
        return f"{'Primary' if primary else f'Display {index + 1}'} ({name})"
    return f"Display {index + 1}"


def get_monitors() -> list[dict]:
    """Detect connected displays via xrandr --listmonitors."""
    import re
    try:
        res = subprocess.run(["xrandr", "--listmonitors"], capture_output=True, text=True, timeout=3)
        if res.returncode == 0 and res.stdout:
            monitors = []
            for line in res.stdout.splitlines()[1:]:
                m = re.match(r"^\s*(\d+):\s+(\S+)\s+(\d+)(?:/\d+)?x(\d+)(?:/\d+)?([+-]\d+)([+-]\d+)\s+(.+)$", line)
                if m:
                    idx = int(m.group(1))
                    primary = "*" in m.group(2)
                    raw_name = m.group(7).strip()
                    monitors.append({
                        "index": idx,
                        "primary": primary,
                        "width": int(m.group(3)),
                        "height": int(m.group(4)),
                        "x": int(m.group(5)),
                        "y": int(m.group(6)),
                        "name": raw_name,
                        "label": _friendly_monitor_label(raw_name, primary, idx),
                    })
            if monitors:
                return monitors
    except Exception:
        pass
    return [{"index": 0, "primary": True, "width": 1920, "height": 1080, "x": 0, "y": 0, "name": "Primary", "label": "Primary"}]


pc_screen_broadcaster = PcScreenBroadcaster()
