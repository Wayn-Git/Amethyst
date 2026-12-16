"""Webcam discovery, frame capture, live streaming, and privacy indicators."""

from __future__ import annotations

import asyncio
import glob
import logging
import os
import subprocess
from typing import Any, AsyncGenerator

log = logging.getLogger(__name__)

_camera_active: bool = False
_active_camera_proc: asyncio.subprocess.Process | None = None
_camera_listeners: list[Any] = []


def add_camera_listener(listener: Any) -> None:
    if listener not in _camera_listeners:
        _camera_listeners.append(listener)


def is_camera_active() -> bool:
    return _camera_active


def _notify_camera_state(active: bool, device: str = "") -> None:
    global _camera_active
    _camera_active = active
    event = {"type": "camera_state", "active": active, "device": device}
    for l in list(_camera_listeners):
        try:
            l(event)
        except Exception:
            pass


def list_cameras() -> list[dict[str, Any]]:
    """Enumerate connected video capture devices."""
    devices = []
    dev_paths = sorted(glob.glob("/dev/video*"))
    for p in dev_paths:
        name = os.path.basename(p)
        # Try v4l2 device name
        sys_name_path = f"/sys/class/video4linux/{name}/name"
        card_name = ""
        if os.path.exists(sys_name_path):
            try:
                with open(sys_name_path, "r") as f:
                    card_name = f.read().strip()
            except Exception:
                pass
        devices.append({
            "device": p,
            "name": card_name or f"Camera {p}",
        })
    return devices


def capture_camera_frame(device: str = "/dev/video0", quality: int = 4) -> bytes | None:
    """Capture a single frame from webcam."""
    if not os.path.exists(device):
        return None
    cmd = [
        "ffmpeg",
        "-y",
        "-f", "v4l2",
        "-i", device,
        "-vframes", "1",
        "-f", "image2",
        "-c:v", "mjpeg",
        "-q:v", str(quality),
        "pipe:1",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, timeout=5)
        if res.returncode == 0 and res.stdout:
            return res.stdout
    except Exception as e:
        log.error("Webcam capture failed on %s: %s", device, e)
    return None


async def camera_stream_generator(device: str = "/dev/video0", fps: int = 15, quality: int = 5) -> AsyncGenerator[bytes, None]:
    """Continuous low-latency MJPEG multipart stream from webcam."""
    global _active_camera_proc
    if not os.path.exists(device):
        return

    _notify_camera_state(True, device)

    cmd = [
        "ffmpeg",
        "-f", "v4l2",
        "-r", str(fps),
        "-i", device,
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
    _active_camera_proc = proc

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
                    if soi_idx > 0:
                        del buffer[:soi_idx]
                    break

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
        _active_camera_proc = None
        _notify_camera_state(False, device)


def stop_camera() -> dict[str, Any]:
    """Terminate any currently active camera streaming process."""
    global _active_camera_proc
    if _active_camera_proc:
        try:
            _active_camera_proc.terminate()
        except Exception:
            pass
        _active_camera_proc = None
    _notify_camera_state(False)
    return {"ok": True, "active": False}


# -- Live Phone-as-Webcam Stream Buffer --

import time as _time

_phone_cam_frame: bytes | None = None
_phone_cam_seq: int = 0
_phone_cam_updated_at: float = 0.0
_phone_cam_active: bool = False
_phone_cam_meta: dict[str, Any] = {}
_phone_cam_waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()

_phone_cam_h264_chunk: bytes | None = None
_phone_cam_h264_keyframe: bytes | None = None
_phone_cam_h264_is_key: bool = False
_phone_cam_h264_seq: int = 0
_phone_cam_h264_waiters: set[tuple[asyncio.AbstractEventLoop, asyncio.Event]] = set()


def _notify_phone_cam_waiters() -> None:
    for loop, ev in list(_phone_cam_waiters):
        try:
            loop.call_soon_threadsafe(ev.set)
        except Exception:
            pass


def _notify_phone_cam_h264_waiters() -> None:
    for loop, ev in list(_phone_cam_h264_waiters):
        try:
            loop.call_soon_threadsafe(ev.set)
        except Exception:
            pass


def update_phone_camera_meta(
    *,
    facing: str | None = None,
    width: int | None = None,
    height: int | None = None,
    fps: int | None = None,
    zoom: float | None = None,
    codec: str | None = None,
    rotation: int | None = None,
) -> dict[str, Any]:
    """Update metadata for the active phone-as-webcam stream."""
    global _phone_cam_meta
    meta = dict(_phone_cam_meta)
    if facing is not None:
        meta["facing"] = facing
    if width is not None:
        meta["width"] = int(width)
    if height is not None:
        meta["height"] = int(height)
    if fps is not None:
        meta["fps"] = int(fps)
    if zoom is not None:
        meta["zoom"] = float(zoom)
    if codec is not None:
        meta["codec"] = str(codec)
    if rotation is not None:
        meta["rotation"] = int(rotation)
    _phone_cam_meta = meta
    return {"ok": True, **meta}


def update_phone_camera_h264(h264_bytes: bytes, *, is_key: bool = False) -> dict[str, Any]:
    """Store latest Annex-B H.264 chunk pushed from the native Android camera."""
    global _phone_cam_h264_chunk, _phone_cam_h264_keyframe, _phone_cam_h264_is_key
    global _phone_cam_h264_seq, _phone_cam_updated_at, _phone_cam_active
    if not h264_bytes:
        return {"ok": False, "error": "Empty H264 chunk"}
    _phone_cam_h264_chunk = h264_bytes
    _phone_cam_h264_is_key = is_key
    if is_key:
        _phone_cam_h264_keyframe = h264_bytes
    _phone_cam_h264_seq += 1
    _phone_cam_updated_at = _time.time()
    _phone_cam_active = True
    _notify_phone_cam_h264_waiters()
    return {"ok": True, "seq": _phone_cam_h264_seq}


def update_phone_camera_frame(
    jpeg_bytes: bytes,
    *,
    facing: str | None = None,
    width: int | None = None,
    height: int | None = None,
    fps: int | None = None,
    zoom: float | None = None,
) -> dict[str, Any]:
    """Store latest JPEG frame pushed from the paired phone camera."""
    global _phone_cam_frame, _phone_cam_seq, _phone_cam_updated_at, _phone_cam_active, _phone_cam_meta
    if not jpeg_bytes:
        return {"ok": False, "error": "Empty camera frame"}
    _phone_cam_frame = jpeg_bytes
    _phone_cam_seq += 1
    _phone_cam_updated_at = _time.time()
    _phone_cam_active = True
    meta = dict(_phone_cam_meta)
    meta["bytes"] = len(jpeg_bytes)
    if facing is not None:
        meta["facing"] = facing
    elif "facing" not in meta:
        meta["facing"] = "back"
    if width is not None:
        meta["width"] = int(width)
    if height is not None:
        meta["height"] = int(height)
    if fps is not None:
        meta["fps"] = int(fps)
    if zoom is not None:
        meta["zoom"] = float(zoom)
    _phone_cam_meta = meta
    _notify_phone_cam_waiters()
    return {"ok": True, "seq": _phone_cam_seq}


def stop_phone_camera() -> dict[str, Any]:
    """Mark the phone camera stream as stopped."""
    global _phone_cam_active
    _phone_cam_active = False
    _notify_phone_cam_waiters()
    _notify_phone_cam_h264_waiters()
    return {"ok": True, "active": False}


def get_phone_camera_status() -> dict[str, Any]:
    fresh = _phone_cam_active and (_time.time() - _phone_cam_updated_at < 8.0)
    return {
        "active": fresh,
        "has_frame": _phone_cam_frame is not None or _phone_cam_h264_keyframe is not None,
        "seq": _phone_cam_h264_seq or _phone_cam_seq,
        "updated_at": _phone_cam_updated_at,
        **_phone_cam_meta,
    }


def get_phone_camera_snapshot() -> bytes | None:
    if _phone_cam_frame and (_time.time() - _phone_cam_updated_at < 30.0):
        return _phone_cam_frame
    return None


async def phone_camera_latest_frames() -> AsyncGenerator[bytes, None]:
    """Yield raw JPEG bytes immediately as the phone pushes them, skipping stale frames."""
    loop = asyncio.get_running_loop()
    ev = asyncio.Event()
    waiter = (loop, ev)
    _phone_cam_waiters.add(waiter)
    last_seq = -1
    idle_since = _time.monotonic()
    try:
        while True:
            if _phone_cam_frame is not None and _phone_cam_seq != last_seq:
                last_seq = _phone_cam_seq
                idle_since = _time.monotonic()
                yield _phone_cam_frame
            else:
                if not _phone_cam_active and (_time.monotonic() - idle_since > 5.0):
                    break
                ev.clear()
                if _phone_cam_seq != last_seq:
                    continue
                try:
                    await asyncio.wait_for(ev.wait(), timeout=0.5)
                except asyncio.TimeoutError:
                    pass
    finally:
        _phone_cam_waiters.discard(waiter)


async def phone_camera_stream_generator() -> AsyncGenerator[bytes, None]:
    """Yield multipart MJPEG frames as the phone pushes them."""
    async for frame in phone_camera_latest_frames():
        yield (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n"
            b"Content-Length: " + str(len(frame)).encode() + b"\r\n\r\n"
            + frame + b"\r\n"
        )


async def phone_camera_h264_frames() -> AsyncGenerator[tuple[bool, bytes], None]:
    """Yield (is_key, annex_b_h264_bytes) as the native Android camera pushes them."""
    loop = asyncio.get_running_loop()
    ev = asyncio.Event()
    waiter = (loop, ev)
    _phone_cam_h264_waiters.add(waiter)
    last_seq = _phone_cam_h264_seq
    sent_initial_key = False
    idle_since = _time.monotonic()
    try:
        if _phone_cam_h264_keyframe is not None:
            sent_initial_key = True
            yield (True, _phone_cam_h264_keyframe)
        while True:
            if _phone_cam_h264_chunk is not None and _phone_cam_h264_seq != last_seq:
                last_seq = _phone_cam_h264_seq
                idle_since = _time.monotonic()
                if not sent_initial_key and not _phone_cam_h264_is_key:
                    continue
                sent_initial_key = True
                yield (_phone_cam_h264_is_key, _phone_cam_h264_chunk)
            else:
                if not _phone_cam_active and (_time.monotonic() - idle_since > 5.0):
                    break
                ev.clear()
                if _phone_cam_h264_seq != last_seq:
                    continue
                try:
                    await asyncio.wait_for(ev.wait(), timeout=0.5)
                except asyncio.TimeoutError:
                    pass
    finally:
        _phone_cam_h264_waiters.discard(waiter)
