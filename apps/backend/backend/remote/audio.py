"""Two-way low-latency audio streaming: phone microphone to PC and PC audio to phone."""

from __future__ import annotations

import asyncio
import contextlib
import io
import logging
import math
import os
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import wave
from typing import Any

log = logging.getLogger(__name__)

_mic_active: bool = False
_speaker_active: bool = False
_mic_listeners: list[Any] = []


def add_mic_listener(listener: Any) -> None:
    if listener not in _mic_listeners:
        _mic_listeners.append(listener)


def is_mic_active() -> bool:
    return _mic_active


def set_mic_active(active: bool) -> None:
    global _mic_active
    _mic_active = active
    event = {"type": "mic_state", "active": active}
    for listener in list(_mic_listeners):
        try:
            listener(event)
        except Exception:
            pass


def set_speaker_active(active: bool) -> None:
    global _speaker_active
    _speaker_active = active


def get_audio_state() -> dict[str, Any]:
    return {
        "mic_active": _mic_active,
        "speaker_active": _speaker_active,
        "sample_rate": 24000,
        "channels": 1,
        "format": "s16le",
    }


def _resolve_default_monitor_source() -> str | None:
    if shutil.which("pactl"):
        try:
            res = subprocess.run(
                ["pactl", "get-default-sink"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            sink = res.stdout.strip()
            if sink:
                return sink if sink.endswith(".monitor") else f"{sink}.monitor"
        except Exception:
            pass
    return None


class SpeakerPlayer:
    """Routes incoming phone microphone PCM16 (24kHz mono) into a PC PipeWire/PulseAudio virtual mic or sink."""

    def __init__(self, sample_rate: int = 24000) -> None:
        self.sample_rate = sample_rate
        self.proc: asyncio.subprocess.Process | None = None
        self._pipe_path: str | None = None
        self._pipe_fd: int | None = None
        self._module_id: str | None = None

    async def start(self) -> None:
        set_mic_active(True)
        # Try creating a real PulseAudio/PipeWire virtual microphone source first.
        if shutil.which("pactl"):
            try:
                tmp_dir = tempfile.mkdtemp(prefix="amethyst-mic-")
                pipe_path = os.path.join(tmp_dir, "pcm.pipe")
                os.mkfifo(pipe_path, 0o600)
                res = await asyncio.to_thread(
                    subprocess.run,
                    [
                        "pactl",
                        "load-module",
                        "module-pipe-source",
                        "source_name=amethyst_phone_mic",
                        f"file={pipe_path}",
                        f"rate={self.sample_rate}",
                        "channels=1",
                        "format=s16le",
                        "source_properties=device.description='Amethyst Phone Microphone'",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=2.0,
                )
                if res.returncode == 0 and res.stdout.strip().isdigit():
                    self._module_id = res.stdout.strip()
                    self._pipe_path = pipe_path
                    self._pipe_fd = os.open(pipe_path, os.O_RDWR | os.O_NONBLOCK)
                    return
                with contextlib.suppress(OSError):
                    os.unlink(pipe_path)
                    os.rmdir(tmp_dir)
            except Exception as exc:
                log.debug("module-pipe-source unavailable, falling back to pw-play/paplay: %s", exc)

        if shutil.which("pw-play"):
            cmd = [
                "pw-play",
                "--raw",
                "--format=s16",
                f"--rate={self.sample_rate}",
                "--channels=1",
                "--latency=10ms",
                "-",
            ]
        elif shutil.which("paplay"):
            cmd = [
                "paplay",
                "--raw",
                "--format=s16le",
                f"--rate={self.sample_rate}",
                "--channels=1",
                "--latency-msec=10",
            ]
        else:
            cmd = ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", "-f", "s16le", "-ar", str(self.sample_rate), "-ac", "1", "-i", "-"]

        self.proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )

    async def write(self, data: bytes) -> None:
        if not data:
            return
        if self._pipe_fd is not None:
            try:
                os.write(self._pipe_fd, data)
            except BlockingIOError:
                pass
            except OSError:
                pass
            return
        if self.proc and self.proc.stdin:
            try:
                self.proc.stdin.write(data)
                await self.proc.stdin.drain()
            except Exception:
                pass

    async def close(self) -> None:
        set_mic_active(False)
        if self._pipe_fd is not None:
            with contextlib.suppress(OSError):
                os.close(self._pipe_fd)
            self._pipe_fd = None
        if self._module_id and shutil.which("pactl"):
            mod_id = self._module_id
            self._module_id = None
            with contextlib.suppress(Exception):
                await asyncio.to_thread(
                    subprocess.run,
                    ["pactl", "unload-module", mod_id],
                    capture_output=True,
                    timeout=1.5,
                )
        if self._pipe_path:
            pipe_path = self._pipe_path
            self._pipe_path = None
            with contextlib.suppress(OSError):
                os.unlink(pipe_path)
                os.rmdir(os.path.dirname(pipe_path))
        if self.proc:
            try:
                if self.proc.stdin:
                    self.proc.stdin.close()
                await asyncio.wait_for(self.proc.wait(), timeout=1.5)
            except Exception:
                with contextlib.suppress(Exception):
                    self.proc.terminate()
            self.proc = None


class IntercomRecorder:
    """Streams PC speaker loopback audio (24kHz s16le mono, 20ms chunks) to phone."""

    def __init__(self, sample_rate: int = 24000) -> None:
        self.sample_rate = sample_rate
        self.proc: asyncio.subprocess.Process | None = None

    async def start(self) -> None:
        set_speaker_active(True)
        monitor = await asyncio.to_thread(_resolve_default_monitor_source)
        if shutil.which("parec"):
            cmd = [
                "parec",
                "--raw",
                "--format=s16le",
                f"--rate={self.sample_rate}",
                "--channels=1",
                "--latency-msec=10",
            ]
            if monitor:
                cmd.extend(["-d", monitor])
        elif shutil.which("pw-record"):
            cmd = [
                "pw-record",
                "--format=s16",
                f"--rate={self.sample_rate}",
                "--channels=1",
                "--latency=10ms",
                "-",
            ]
        elif shutil.which("parecord"):
            cmd = [
                "parecord",
                "--raw",
                "--format=s16le",
                f"--rate={self.sample_rate}",
                "--channels=1",
                "--latency-msec=10",
            ]
            if monitor:
                cmd.extend(["-d", monitor])
        else:
            src = monitor or "default"
            cmd = [
                "ffmpeg",
                "-f",
                "pulse",
                "-i",
                src,
                "-f",
                "s16le",
                "-ar",
                str(self.sample_rate),
                "-ac",
                "1",
                "pipe:1",
            ]

        self.proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )

    async def read(self, n: int = 960) -> bytes:
        if self.proc and self.proc.stdout:
            try:
                return await self.proc.stdout.read(n)
            except Exception:
                pass
        return b""

    async def close(self) -> None:
        set_speaker_active(False)
        if self.proc:
            try:
                self.proc.terminate()
                await asyncio.wait_for(self.proc.wait(), timeout=1.5)
            except Exception:
                with contextlib.suppress(Exception):
                    self.proc.kill()
            self.proc = None


def _build_chime_wav(gain: float = 1.0) -> bytes:
    """Generate a short pleasant 2-tone chime WAV (24kHz mono s16le) for phone notifications."""
    buf = io.BytesIO()
    sample_rate = 24000
    scale = max(0.0, min(1.0, float(gain))) * 10000.0
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for freq, dur in ((783.99, 0.09), (1046.5, 0.16)):
            count = int(sample_rate * dur)
            for idx in range(count):
                env = math.sin(math.pi * idx / max(1, count - 1))
                val = int(scale * env * math.sin(2.0 * math.pi * freq * idx / sample_rate))
                frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


_CHIME_WAV = _build_chime_wav(1.0)
_CHIME_LOCK = threading.Lock()
_LAST_CHIME_AT = 0.0
_CHIME_MIN_INTERVAL_SEC = 2.0


def play_notification_chime(volume: int = 100, *, force: bool = False) -> bool:
    """Play a brief notification chime on the PC speakers tagged as Notification audio."""
    global _LAST_CHIME_AT
    if volume <= 0:
        return False
    with _CHIME_LOCK:
        now = time.monotonic()
        if not force and (now - _LAST_CHIME_AT) < _CHIME_MIN_INTERVAL_SEC:
            return False
        _LAST_CHIME_AT = now
    wav_bytes = _CHIME_WAV if volume >= 98 else _build_chime_wav(volume / 100.0)
    for player_cmd in (
        [
            "pw-play",
            "--media-category=Playback",
            "--media-role=Notification",
            "--properties=application.name=amethyst-chime media.role=Notification media.name=amethyst-chime",
            "-",
        ],
        [
            "paplay",
            "--property=media.role=event",
            "--client-name=amethyst-chime",
            "--stream-name=amethyst-chime",
        ],
        ["aplay", "-q", "-"],
    ):
        if shutil.which(player_cmd[0]):
            proc = None
            try:
                proc = subprocess.Popen(
                    player_cmd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                proc.communicate(input=wav_bytes, timeout=1.5)
                if proc.returncode == 0:
                    return True
            except subprocess.TimeoutExpired:
                if proc is not None:
                    with contextlib.suppress(Exception):
                        proc.kill()
                        proc.communicate(timeout=0.5)
                continue
            except Exception:
                if proc is not None:
                    with contextlib.suppress(Exception):
                        proc.kill()
                continue
    return False
