"""Event-driven Linux host telemetry hub for sub-20ms companion sync.

Maintains in-memory snapshots of host audio/volume/sinks, MPRIS2 media sessions,
Wi-Fi/Bluetooth radios, and CPU/system telemetry, fed by zero-poll OS watchers
(`pactl subscribe`, `dbus-monitor --session`, `nmcli monitor` / `dbus-monitor --system`)
and pushes updates immediately to subscribed WebSocket clients.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Any

from backend.remote.media import get_media_status
from backend.remote.radios import get_radios_state
from backend.remote.system import get_system_status, sample_cpu_usage

log = logging.getLogger("amethyst.host_hub")

_COALESCE_SEC = 0.08


class HostTelemetryHub:
    """In-memory host state cache + OS signal watchers + WebSocket pub/sub."""

    def __init__(self) -> None:
        self._running = False
        self._loop: asyncio.AbstractEventLoop | None = None
        self._tasks: list[asyncio.Task[None]] = []
        self._procs: set[asyncio.subprocess.Process] = set()
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._media: dict[str, Any] | None = None
        self._radios: dict[str, Any] | None = None
        self._status: dict[str, Any] | None = None
        self._media_lock: asyncio.Lock | None = None
        self._radios_lock: asyncio.Lock | None = None
        self._media_refresh_timer: asyncio.TimerHandle | None = None
        self._last_media_sig: str = ""
        self._last_radios_sig: str = ""
        self._last_status_sig: str = ""

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=64)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    def _broadcast(self, event_type: str, data: dict[str, Any]) -> None:
        if not self._subscribers:
            return
        msg = {"type": event_type, "data": data, "ts": time.time()}
        for q in list(self._subscribers):
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                with contextlib.suppress(Exception):
                    q.get_nowait()
                    q.put_nowait(msg)

    async def start(self) -> None:
        cur_loop = asyncio.get_running_loop()
        if self._running and self._loop is cur_loop:
            return
        if self._running:
            self._running = False
            for task in list(self._tasks):
                task.cancel()
            self._tasks.clear()
        self._running = True
        self._loop = cur_loop
        self._media_lock = asyncio.Lock()
        self._radios_lock = asyncio.Lock()
        # Prime initial state asynchronously without blocking startup.
        await asyncio.gather(
            self.refresh_media(force_broadcast=False),
            self.refresh_radios(force_broadcast=False),
            self.refresh_status(),
            return_exceptions=True,
        )
        # Skip spawning persistent OS child monitors inside pytest unless explicitly exercised.
        if os.environ.get("PYTEST_CURRENT_TEST") is not None:
            self._tasks = []
            return
        self._tasks = [
            asyncio.create_task(self._watch_audio(), name="host-watch-audio"),
            asyncio.create_task(self._watch_mpris(), name="host-watch-mpris"),
            asyncio.create_task(self._watch_radios(), name="host-watch-radios"),
            asyncio.create_task(self._periodic_tick(), name="host-watch-tick"),
        ]

    async def stop(self) -> None:
        self._running = False
        cur_loop = asyncio.get_running_loop()
        tasks = [t for t in self._tasks if t.get_loop() is cur_loop]
        self._tasks.clear()
        for task in tasks:
            task.cancel()
        for proc in list(self._procs):
            if proc.returncode is None:
                with contextlib.suppress(Exception):
                    proc.kill()
        self._procs.clear()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    def get_media_cached(self) -> dict[str, Any]:
        if self._media is not None:
            return dict(self._media)
        self._media = get_media_status()
        return dict(self._media)

    def patch_media_fields(self, **fields: Any) -> None:
        """Apply fast local delta (e.g. volume/muted) and broadcast immediately without blocking."""
        if self._media is None:
            return
        self._media = {**self._media, **{k: v for k, v in fields.items() if v is not None}}
        self._broadcast("media_state", self._media)

    def schedule_media_refresh(self, delay: float = 0.08) -> None:
        """Debounce a background refresh_media() run so rapid slider drags never queue subprocess storms."""
        if not self._running or self._loop is None:
            return
        if self._media_refresh_timer is not None:
            with contextlib.suppress(Exception):
                self._media_refresh_timer.cancel()

        def _kick() -> None:
            self._media_refresh_timer = None
            if self._running:
                asyncio.create_task(self.refresh_media(force_broadcast=False))

        self._media_refresh_timer = self._loop.call_later(max(0.01, delay), _kick)

    def get_radios_cached(self) -> dict[str, Any]:
        if self._radios is not None:
            return dict(self._radios)
        self._radios = get_radios_state()
        return dict(self._radios)

    def get_status_cached(self) -> dict[str, Any]:
        if self._status is not None:
            return dict(self._status)
        self._status = get_system_status()
        return dict(self._status)

    async def refresh_media(self, *, force_broadcast: bool = True) -> dict[str, Any]:
        if self._media_lock is None:
            self._media_lock = asyncio.Lock()
        async with self._media_lock:
            state = await asyncio.to_thread(get_media_status)
            self._media = state
            sig = repr(
                (
                    state.get("volume"),
                    state.get("muted"),
                    state.get("mic_muted"),
                    (state.get("default_sink") or {}).get("name"),
                    (state.get("default_source") or {}).get("name"),
                    tuple((s.get("name"), s.get("is_default"), s.get("muted")) for s in (state.get("sources") or [])),
                    tuple((o.get("id"), o.get("app_name"), o.get("source_name")) for o in (state.get("source_outputs") or [])),
                    state.get("player_id"),
                    state.get("status"),
                    state.get("title"),
                    state.get("artist"),
                    state.get("art_key"),
                    state.get("position"),
                    tuple((p.get("player_id"), p.get("status"), p.get("title")) for p in (state.get("players") or [])),
                )
            )
            if force_broadcast or sig != self._last_media_sig:
                self._last_media_sig = sig
                self._broadcast("media_state", state)
            return state

    async def refresh_radios(self, *, force_broadcast: bool = True) -> dict[str, Any]:
        if self._radios_lock is None:
            self._radios_lock = asyncio.Lock()
        async with self._radios_lock:
            state = await asyncio.to_thread(get_radios_state)
            self._radios = state
            sig = repr((state.get("wifi"), state.get("bluetooth")))
            if force_broadcast or sig != self._last_radios_sig:
                self._last_radios_sig = sig
                self._broadcast("radios_state", state)
                if self._status is not None:
                    self._status = {**self._status, "radios": state}
            return state

    async def refresh_status(self, *, force_broadcast: bool = False) -> dict[str, Any]:
        state = await asyncio.to_thread(get_system_status)
        if self._radios is not None:
            state["radios"] = dict(self._radios)
        self._status = state
        sig = repr((
            (state.get("cpu") or {}).get("percent"),
            (state.get("memory") or {}).get("percent"),
            (state.get("gpu") or {}).get("percent") if isinstance(state.get("gpu"), dict) else None,
            (state.get("battery") or {}).get("capacity") if isinstance(state.get("battery"), dict) else None,
            tuple(sorted((state.get("running_apps") or {}).items())),
        ))
        if force_broadcast or sig != self._last_status_sig:
            self._last_status_sig = sig
            self._broadcast("status_state", state)
        return state

    @staticmethod
    def _dbus_env() -> dict[str, str]:
        env = os.environ.copy()
        if not env.get("DBUS_SESSION_BUS_ADDRESS") and sys.platform.startswith("linux"):
            bus = Path(f"/run/user/{os.getuid()}/bus")
            if bus.exists():
                env["DBUS_SESSION_BUS_ADDRESS"] = f"unix:path={bus}"
        return env

    async def _watch_audio(self) -> None:
        if not sys.platform.startswith("linux") or not shutil.which("pactl"):
            return
        while self._running:
            proc: asyncio.subprocess.Process | None = None
            try:
                proc = await asyncio.create_subprocess_exec(
                    "pactl",
                    "subscribe",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                    env=self._dbus_env(),
                )
                assert proc.stdout is not None
                while self._running:
                    raw = await proc.stdout.readline()
                    if not raw:
                        break
                    line = raw.decode("utf-8", errors="ignore").strip()
                    if (
                        " on sink " in line
                        or line.endswith(" on sink")
                        or " on sink-input " in line
                        or line.endswith(" on sink-input")
                        or " on source " in line
                        or line.endswith(" on source")
                        or " on source-output " in line
                        or line.endswith(" on source-output")
                        or " on server " in line
                        or line.endswith(" on server")
                    ):
                        await asyncio.sleep(_COALESCE_SEC)
                        # Drain buffered lines so rapid key repeats coalesce into one read.
                        while True:
                            try:
                                extra = await asyncio.wait_for(proc.stdout.readline(), timeout=0.001)
                                if not extra:
                                    break
                            except TimeoutError:
                                break
                        await self.refresh_media(force_broadcast=False)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("audio watcher restarted: %s", exc)
                await asyncio.sleep(2.0)
            finally:
                if proc is not None and proc.returncode is None:
                    with contextlib.suppress(Exception):
                        proc.terminate()
                        await asyncio.wait_for(proc.wait(), timeout=1.0)

    async def _watch_mpris(self) -> None:
        if not sys.platform.startswith("linux") or not shutil.which("dbus-monitor"):
            return
        while self._running:
            proc: asyncio.subprocess.Process | None = None
            try:
                proc = await asyncio.create_subprocess_exec(
                    "dbus-monitor",
                    "--session",
                    "type='signal',path='/org/mpris/MediaPlayer2'",
                    "type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged'",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                    env=self._dbus_env(),
                )
                assert proc.stdout is not None
                while self._running:
                    raw = await proc.stdout.readline()
                    if not raw:
                        break
                    line = raw.decode("utf-8", errors="ignore")
                    if (
                        "PropertiesChanged" in line
                        or "Seeked" in line
                        or "org.mpris.MediaPlayer2." in line
                    ):
                        await asyncio.sleep(_COALESCE_SEC)
                        await self.refresh_media(force_broadcast=False)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("mpris watcher restarted: %s", exc)
                await asyncio.sleep(2.0)
            finally:
                if proc is not None and proc.returncode is None:
                    with contextlib.suppress(Exception):
                        proc.terminate()
                        await asyncio.wait_for(proc.wait(), timeout=1.0)

    async def _watch_radios(self) -> None:
        if not sys.platform.startswith("linux") or not shutil.which("dbus-monitor"):
            return
        while self._running:
            proc: asyncio.subprocess.Process | None = None
            try:
                proc = await asyncio.create_subprocess_exec(
                    "dbus-monitor",
                    "--system",
                    "type='signal',interface='org.freedesktop.DBus.Properties',member='PropertiesChanged',sender='org.freedesktop.NetworkManager'",
                    "type='signal',interface='org.freedesktop.DBus.Properties',member='PropertiesChanged',sender='org.bluez'",
                    "type='signal',interface='org.freedesktop.DBus.ObjectManager',sender='org.bluez'",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                assert proc.stdout is not None
                while self._running:
                    raw = await proc.stdout.readline()
                    if not raw:
                        break
                    line = raw.decode("utf-8", errors="ignore")
                    if (
                        "WirelessEnabled" in line
                        or "Powered" in line
                        or "org.bluez.Adapter1" in line
                        or "InterfacesAdded" in line
                        or "InterfacesRemoved" in line
                    ):
                        await asyncio.sleep(_COALESCE_SEC)
                        await self.refresh_radios(force_broadcast=False)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.debug("radios watcher restarted: %s", exc)
                await asyncio.sleep(2.0)
            finally:
                if proc is not None and proc.returncode is None:
                    with contextlib.suppress(Exception):
                        proc.terminate()
                        await asyncio.wait_for(proc.wait(), timeout=1.0)

    async def _periodic_tick(self) -> None:
        tick = 0
        while self._running:
            try:
                await asyncio.sleep(2.0)
                tick += 1
                sample_cpu_usage()
                # Refresh position while actively playing and re-check rfkill/radios periodically.
                if self._media and self._media.get("status") == "Playing":
                    await self.refresh_media(force_broadcast=False)
                if tick % 2 == 0:
                    await self.refresh_radios(force_broadcast=False)
                    await self.refresh_status()
            except asyncio.CancelledError:
                break
            except Exception:
                continue


host_hub = HostTelemetryHub()
