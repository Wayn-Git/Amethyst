"""PC-side fullscreen blackout/whiteout & click-through red laser overlay."""

from __future__ import annotations

import logging
import os
import shutil
import socket
import subprocess
import sys
import threading

from backend.remote.uinput_driver import get_primary_screen_size

log = logging.getLogger(__name__)

_LASER_UDP_PORT = 49173

_COVER_QT_SCRIPT = """
import sys
from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import QApplication, QWidget

BG = sys.argv[1]

class CoverOverlay(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setStyleSheet(f"background-color: {BG};")
        self.setCursor(Qt.CursorShape.BlankCursor)

    def keyPressEvent(self, ev):
        if ev.key() == Qt.Key.Key_Escape:
            QApplication.quit()

app = QApplication([])
w = CoverOverlay()
w.showFullScreen()
sys.exit(app.exec())
"""

_LASER_QT_SCRIPT = """
import socket, sys
from PyQt6.QtCore import Qt, QTimer
from PyQt6.QtGui import QColor, QPainter, QRadialGradient
from PyQt6.QtWidgets import QApplication, QWidget

PORT = int(sys.argv[1])
W, H = int(sys.argv[2]), int(sys.argv[3])

class LaserOverlay(QWidget):
    def __init__(self):
        super().__init__()
        self.lx = W // 2
        self.ly = H // 2
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(('127.0.0.1', PORT))
        self.sock.setblocking(False)
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
            | Qt.WindowType.WindowTransparentForInput
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.setGeometry(0, 0, W, H)
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.poll)
        self.timer.start(8)

    def poll(self):
        updated = False
        while True:
            try:
                data, _ = self.sock.recvfrom(64)
            except BlockingIOError:
                break
            except Exception:
                break
            parts = data.decode('ascii', 'ignore').split(',')
            if len(parts) == 2:
                try:
                    self.lx = max(0, min(W, int(parts[0])))
                    self.ly = max(0, min(H, int(parts[1])))
                    updated = True
                except ValueError:
                    pass
        if updated:
            self.update()

    def paintEvent(self, _ev):
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        grad = QRadialGradient(self.lx, self.ly, 22)
        grad.setColorAt(0.0, QColor(255, 45, 45, 255))
        grad.setColorAt(0.35, QColor(239, 68, 68, 225))
        grad.setColorAt(1.0, QColor(239, 68, 68, 0))
        p.setBrush(grad)
        p.setPen(Qt.PenStyle.NoPen)
        p.drawEllipse(self.lx - 22, self.ly - 22, 44, 44)
        p.setBrush(QColor(255, 230, 230, 255))
        p.drawEllipse(self.lx - 5, self.ly - 5, 10, 10)

app = QApplication([])
w = LaserOverlay()
w.showFullScreen()
sys.exit(app.exec())
"""


class _OverlayManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cover_proc: subprocess.Popen[bytes] | None = None
        self._cover_color: str | None = None
        self._laser_proc: subprocess.Popen[bytes] | None = None
        self._udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        w, h = get_primary_screen_size()
        self._w = w
        self._h = h
        self._lx = w // 2
        self._ly = h // 2

    def _gui_env(self) -> dict[str, str]:
        env = os.environ.copy()
        env.setdefault("DISPLAY", ":0")
        return env

    def _terminate(self, proc: subprocess.Popen[bytes] | None) -> None:
        if proc is None:
            return
        try:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=1.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

    def set_cover(self, color: str | None) -> dict:
        with self._lock:
            if color:
                hex_bg = "#FFFFFF" if color == "white" else "#000000"
                if self._cover_proc and self._cover_proc.poll() is None and self._cover_color == color:
                    return {"ok": True, "cover": color}
                self._terminate(self._cover_proc)
                py_bin = shutil.which("python3") or sys.executable
                self._cover_proc = subprocess.Popen(
                    [py_bin, "-c", _COVER_QT_SCRIPT, hex_bg],
                    env=self._gui_env(),
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                self._cover_color = color
                return {"ok": True, "cover": color}
            self._terminate(self._cover_proc)
            self._cover_proc = None
            self._cover_color = None
            return {"ok": True, "cover": None}

    def set_laser(self, active: bool) -> dict:
        with self._lock:
            if active:
                w, h = get_primary_screen_size()
                self._w, self._h = w, h
                self._lx, self._ly = w // 2, h // 2
                if self._laser_proc and self._laser_proc.poll() is None:
                    return {"ok": True, "laser": True}
                py_bin = shutil.which("python3") or sys.executable
                self._laser_proc = subprocess.Popen(
                    [py_bin, "-c", _LASER_QT_SCRIPT, str(_LASER_UDP_PORT), str(w), str(h)],
                    env=self._gui_env(),
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return {"ok": True, "laser": True}
            self._terminate(self._laser_proc)
            self._laser_proc = None
            return {"ok": True, "laser": False}

    def on_delta(self, dx: float, dy: float) -> None:
        if not self._laser_proc or self._laser_proc.poll() is not None:
            return
        self._lx = max(0, min(self._w, int(round(self._lx + dx))))
        self._ly = max(0, min(self._h, int(round(self._ly + dy))))
        try:
            self._udp.sendto(f"{self._lx},{self._ly}".encode("ascii"), ("127.0.0.1", _LASER_UDP_PORT))
        except Exception:
            pass

    def on_abs(self, x: int, y: int) -> None:
        if not self._laser_proc or self._laser_proc.poll() is not None:
            return
        self._lx = max(0, min(self._w, int(x)))
        self._ly = max(0, min(self._h, int(y)))
        try:
            self._udp.sendto(f"{self._lx},{self._ly}".encode("ascii"), ("127.0.0.1", _LASER_UDP_PORT))
        except Exception:
            pass

    def close_all(self) -> None:
        self.set_cover(None)
        self.set_laser(False)


_manager = _OverlayManager()


def set_black_screen(active: bool) -> dict:
    return _manager.set_cover("black" if active else None)


def set_white_screen(active: bool) -> dict:
    return _manager.set_cover("white" if active else None)


def set_laser_overlay(active: bool) -> dict:
    return _manager.set_laser(bool(active))


def notify_laser_delta(dx: float, dy: float) -> None:
    _manager.on_delta(dx, dy)


def notify_laser_abs(x: int, y: int) -> None:
    _manager.on_abs(x, y)


def close_present_overlays() -> None:
    _manager.close_all()
