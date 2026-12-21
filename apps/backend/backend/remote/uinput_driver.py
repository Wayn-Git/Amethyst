"""Native Linux /dev/uinput virtual mouse, keyboard, and Xbox-style gamepad."""

from __future__ import annotations

import errno
import fcntl
import logging
import os
import re
import shutil
import struct
import subprocess
import threading
import time
from typing import Any

log = logging.getLogger(__name__)

_SCREEN_CACHE: tuple[float, tuple[int, int]] | None = None


def get_primary_screen_size() -> tuple[int, int]:
    """Return cached (width, height) of the primary display (defaults to 1920x1080)."""
    global _SCREEN_CACHE
    now = time.monotonic()
    if _SCREEN_CACHE and now - _SCREEN_CACHE[0] < 30.0:
        return _SCREEN_CACHE[1]
    size = (1920, 1080)
    xrandr = shutil.which("xrandr")
    if xrandr:
        try:
            out = subprocess.run([xrandr, "--current"], capture_output=True, text=True, timeout=1.5).stdout
            m = re.search(r"connected(?:\s+primary)?\s+(\d+)x(\d+)\+\d+\+\d+", out)
            if m:
                size = (max(640, int(m.group(1))), max(480, int(m.group(2))))
        except Exception:
            pass
    _SCREEN_CACHE = (now, size)
    return size

# ioctl constants from <linux/uinput.h> on x86_64/arm64 Linux
_UI_DEV_CREATE = 0x5501
_UI_DEV_DESTROY = 0x5502
_UI_SET_EVBIT = 0x40045564
_UI_SET_KEYBIT = 0x40045565
_UI_SET_RELBIT = 0x40045566
_UI_SET_ABSBIT = 0x40045567
_UI_SET_PROPBIT = 0x4004556E
_UI_DEV_SETUP = 0x405C5503
_UI_ABS_SETUP = 0x401C5504
_INPUT_PROP_DIRECT = 0x01
_BTN_TOUCH = 0x14A

# Event types (<linux/input-event-codes.h>)
_EV_SYN = 0x00
_EV_KEY = 0x01
_EV_REL = 0x02
_EV_ABS = 0x03
_SYN_REPORT = 0x00

_BUS_USB = 0x03

# Relative axes
_REL_X = 0x00
_REL_Y = 0x01
_REL_HWHEEL = 0x06
_REL_WHEEL = 0x08

# Mouse buttons
_BTN_LEFT = 0x110
_BTN_RIGHT = 0x111
_BTN_MIDDLE = 0x112

# Common keyboard keys
_KEY_ESC = 1
_KEY_1 = 2
_KEY_2 = 3
_KEY_3 = 4
_KEY_4 = 5
_KEY_5 = 6
_KEY_6 = 7
_KEY_7 = 8
_KEY_8 = 9
_KEY_9 = 10
_KEY_0 = 11
_KEY_MINUS = 12
_KEY_EQUAL = 13
_KEY_BACKSPACE = 14
_KEY_TAB = 15
_KEY_Q = 16
_KEY_W = 17
_KEY_E = 18
_KEY_R = 19
_KEY_T = 20
_KEY_Y = 21
_KEY_U = 22
_KEY_I = 23
_KEY_O = 24
_KEY_P = 25
_KEY_LEFTBRACE = 26
_KEY_RIGHTBRACE = 27
_KEY_ENTER = 28
_KEY_LEFTCTRL = 29
_KEY_A = 30
_KEY_S = 31
_KEY_D = 32
_KEY_F = 33
_KEY_G = 34
_KEY_H = 35
_KEY_J = 36
_KEY_K = 37
_KEY_L = 38
_KEY_SEMICOLON = 39
_KEY_APOSTROPHE = 40
_KEY_GRAVE = 41
_KEY_LEFTSHIFT = 42
_KEY_BACKSLASH = 43
_KEY_Z = 44
_KEY_X = 45
_KEY_C = 46
_KEY_V = 47
_KEY_B = 48
_KEY_N = 49
_KEY_M = 50
_KEY_COMMA = 51
_KEY_DOT = 52
_KEY_SLASH = 53
_KEY_RIGHTSHIFT = 54
_KEY_LEFTALT = 56
_KEY_SPACE = 57
_KEY_CAPSLOCK = 58
_KEY_F1 = 59
_KEY_F2 = 60
_KEY_F3 = 61
_KEY_F4 = 62
_KEY_F5 = 63
_KEY_F6 = 64
_KEY_F7 = 65
_KEY_F8 = 66
_KEY_F9 = 67
_KEY_F10 = 68
_KEY_F11 = 87
_KEY_F12 = 88
_KEY_HOME = 102
_KEY_UP = 103
_KEY_PAGEUP = 104
_KEY_LEFT = 105
_KEY_RIGHT = 106
_KEY_END = 107
_KEY_DOWN = 108
_KEY_PAGEDOWN = 109
_KEY_DELETE = 111
_KEY_LEFTMETA = 125

# Gamepad buttons & axes
_BTN_SOUTH = 0x130  # A
_BTN_EAST = 0x131   # B
_BTN_NORTH = 0x133  # X (standard Linux evdev: 0x133=NORTH/X, 0x134=WEST/Y)
_BTN_WEST = 0x134   # Y
_BTN_TL = 0x136     # LB
_BTN_TR = 0x137     # RB
_BTN_TL2 = 0x138    # LT click
_BTN_TR2 = 0x139    # RT click
_BTN_SELECT = 0x13A # View / Back
_BTN_START = 0x13B  # Menu / Start
_BTN_MODE = 0x13C   # Guide
_BTN_THUMBL = 0x13D # LS
_BTN_THUMBR = 0x13E # RS
_BTN_DPAD_UP = 0x220
_BTN_DPAD_DOWN = 0x221
_BTN_DPAD_LEFT = 0x222
_BTN_DPAD_RIGHT = 0x223

_ABS_X = 0x00
_ABS_Y = 0x01
_ABS_Z = 0x02
_ABS_RX = 0x03
_ABS_RY = 0x04
_ABS_RZ = 0x05

_SPECIAL_KEY_CODES: dict[str, int] = {
    "enter": _KEY_ENTER,
    "return": _KEY_ENTER,
    "backspace": _KEY_BACKSPACE,
    "tab": _KEY_TAB,
    "esc": _KEY_ESC,
    "escape": _KEY_ESC,
    "space": _KEY_SPACE,
    "ctrl": _KEY_LEFTCTRL,
    "control": _KEY_LEFTCTRL,
    "alt": _KEY_LEFTALT,
    "shift": _KEY_LEFTSHIFT,
    "super": _KEY_LEFTMETA,
    "super_l": _KEY_LEFTMETA,
    "super_r": _KEY_LEFTMETA,
    "cmd": _KEY_LEFTMETA,
    "win": _KEY_LEFTMETA,
    "up": _KEY_UP,
    "arrowup": _KEY_UP,
    "down": _KEY_DOWN,
    "arrowdown": _KEY_DOWN,
    "left": _KEY_LEFT,
    "arrowleft": _KEY_LEFT,
    "right": _KEY_RIGHT,
    "arrowright": _KEY_RIGHT,
    "delete": _KEY_DELETE,
    "home": _KEY_HOME,
    "end": _KEY_END,
    "pageup": _KEY_PAGEUP,
    "pagedown": _KEY_PAGEDOWN,
    "f1": _KEY_F1,
    "f2": _KEY_F2,
    "f3": _KEY_F3,
    "f4": _KEY_F4,
    "f5": _KEY_F5,
    "f6": _KEY_F6,
    "f7": _KEY_F7,
    "f8": _KEY_F8,
    "f9": _KEY_F9,
    "f10": _KEY_F10,
    "f11": _KEY_F11,
    "f12": _KEY_F12,
}

_CHAR_MAP: dict[str, tuple[int, bool]] = {
    "a": (_KEY_A, False), "b": (_KEY_B, False), "c": (_KEY_C, False), "d": (_KEY_D, False),
    "e": (_KEY_E, False), "f": (_KEY_F, False), "g": (_KEY_G, False), "h": (_KEY_H, False),
    "i": (_KEY_I, False), "j": (_KEY_J, False), "k": (_KEY_K, False), "l": (_KEY_L, False),
    "m": (_KEY_M, False), "n": (_KEY_N, False), "o": (_KEY_O, False), "p": (_KEY_P, False),
    "q": (_KEY_Q, False), "r": (_KEY_R, False), "s": (_KEY_S, False), "t": (_KEY_T, False),
    "u": (_KEY_U, False), "v": (_KEY_V, False), "w": (_KEY_W, False), "x": (_KEY_X, False),
    "y": (_KEY_Y, False), "z": (_KEY_Z, False),
    "1": (_KEY_1, False), "2": (_KEY_2, False), "3": (_KEY_3, False), "4": (_KEY_4, False),
    "5": (_KEY_5, False), "6": (_KEY_6, False), "7": (_KEY_7, False), "8": (_KEY_8, False),
    "9": (_KEY_9, False), "0": (_KEY_0, False),
    "!": (_KEY_1, True), "@": (_KEY_2, True), "#": (_KEY_3, True), "$": (_KEY_4, True),
    "%": (_KEY_5, True), "^": (_KEY_6, True), "&": (_KEY_7, True), "*": (_KEY_8, True),
    "(": (_KEY_9, True), ")": (_KEY_0, True),
    "-": (_KEY_MINUS, False), "_": (_KEY_MINUS, True),
    "=": (_KEY_EQUAL, False), "+": (_KEY_EQUAL, True),
    "[": (_KEY_LEFTBRACE, False), "{": (_KEY_LEFTBRACE, True),
    "]": (_KEY_RIGHTBRACE, False), "}": (_KEY_RIGHTBRACE, True),
    "\\": (_KEY_BACKSLASH, False), "|": (_KEY_BACKSLASH, True),
    ";": (_KEY_SEMICOLON, False), ":": (_KEY_SEMICOLON, True),
    "'": (_KEY_APOSTROPHE, False), '"': (_KEY_APOSTROPHE, True),
    "`": (_KEY_GRAVE, False), "~": (_KEY_GRAVE, True),
    ",": (_KEY_COMMA, False), "<": (_KEY_COMMA, True),
    ".": (_KEY_DOT, False), ">": (_KEY_DOT, True),
    "/": (_KEY_SLASH, False), "?": (_KEY_SLASH, True),
    " ": (_KEY_SPACE, False), "\t": (_KEY_TAB, False), "\n": (_KEY_ENTER, False),
}
for _ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
    _CHAR_MAP[_ch] = (_CHAR_MAP[_ch.lower()][0], True)

_GAMEPAD_BUTTONS: dict[str, int] = {
    "A": _BTN_SOUTH,
    "B": _BTN_EAST,
    "X": _BTN_NORTH,
    "Y": _BTN_WEST,
    "LB": _BTN_TL,
    "RB": _BTN_TR,
    "LT": _BTN_TL2,
    "RT": _BTN_TR2,
    "SELECT": _BTN_SELECT,
    "BACK": _BTN_SELECT,
    "START": _BTN_START,
    "GUIDE": _BTN_MODE,
    "LS": _BTN_THUMBL,
    "RS": _BTN_THUMBR,
    "UP": _BTN_DPAD_UP,
    "DOWN": _BTN_DPAD_DOWN,
    "LEFT": _BTN_DPAD_LEFT,
    "RIGHT": _BTN_DPAD_RIGHT,
}


def _pack_event(ev_type: int, code: int, value: int) -> bytes:
    """Pack struct input_event (timeval 16 bytes + u16 type + u16 code + s32 value)."""
    sec = int(time.time())
    usec = int((time.time() % 1.0) * 1_000_000)
    return struct.pack("llHHi", sec, usec, ev_type, code, int(value))


def _uinput_setup(fd: int, name: bytes, vendor: int = 0x1D6B, product: int = 0x0001) -> None:
    """Call UI_DEV_SETUP (struct uinput_setup: id(HHHH) + 80s + I = 92 bytes)."""
    payload = struct.pack("HHHH80sI", _BUS_USB, vendor, product, 1, name[:79], 0)
    fcntl.ioctl(fd, _UI_DEV_SETUP, payload)


def _abs_setup(fd: int, code: int, minimum: int, maximum: int, fuzz: int = 0, flat: int = 0) -> None:
    """Call UI_ABS_SETUP (struct uinput_abs_setup: u16 code + 2-byte pad + 6xi32)."""
    payload = struct.pack("HHiiiiii", code, 0, 0, minimum, maximum, fuzz, flat, 0)
    fcntl.ioctl(fd, _UI_ABS_SETUP, payload)


class _UInputInputDevice:
    """Persistent virtual mouse + keyboard exposed via /dev/uinput."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fd: int | None = None

    def _ensure_open(self) -> int:
        if self._fd is not None:
            return self._fd
        fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        try:
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_KEY)
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_REL)
            for rel in (_REL_X, _REL_Y, _REL_WHEEL, _REL_HWHEEL):
                fcntl.ioctl(fd, _UI_SET_RELBIT, rel)
            for btn in (_BTN_LEFT, _BTN_RIGHT, _BTN_MIDDLE):
                fcntl.ioctl(fd, _UI_SET_KEYBIT, btn)
            # Register standard keyboard keys (1..130)
            for code in range(1, 130):
                fcntl.ioctl(fd, _UI_SET_KEYBIT, code)
            _uinput_setup(fd, b"Amethyst Virtual Input", 0x1D6B, 0x0101)
            fcntl.ioctl(fd, _UI_DEV_CREATE)
            time.sleep(0.08)
            self._fd = fd
            log.info("Initialized native /dev/uinput virtual mouse+keyboard")
            return fd
        except Exception:
            os.close(fd)
            raise

    def _emit(self, events: list[tuple[int, int, int]]) -> None:
        buf = b"".join(_pack_event(t, c, v) for t, c, v in events)
        buf += _pack_event(_EV_SYN, _SYN_REPORT, 0)
        fd = self._ensure_open()
        os.write(fd, buf)

    def move_rel(self, dx: int, dy: int) -> None:
        with self._lock:
            evs: list[tuple[int, int, int]] = []
            if dx:
                evs.append((_EV_REL, _REL_X, dx))
            if dy:
                evs.append((_EV_REL, _REL_Y, dy))
            if evs:
                self._emit(evs)

    def move_abs_via_rel(self, x: float, y: float, width: int = 0, height: int = 0) -> tuple[int, int]:
        """Move pointer to an absolute or fractional screen coordinate via /dev/uinput."""
        w, h = width, height
        if w <= 0 or h <= 0:
            w, h = get_primary_screen_size()
        tx = int(round(x * w)) if 0.0 <= x <= 1.0 else int(round(x))
        ty = int(round(y * h)) if 0.0 <= y <= 1.0 else int(round(y))
        tx = max(0, min(w, tx))
        ty = max(0, min(h, ty))
        with self._lock:
            # Slam to top-left origin then step to target; reliable across Wayland & X11.
            self._emit([(_EV_REL, _REL_X, -8192), (_EV_REL, _REL_Y, -8192)])
            time.sleep(0.004)
            evs: list[tuple[int, int, int]] = []
            if tx:
                evs.append((_EV_REL, _REL_X, tx))
            if ty:
                evs.append((_EV_REL, _REL_Y, ty))
            if evs:
                self._emit(evs)
        return tx, ty

    def click(self, button: str = "left", double: bool = False) -> None:
        code = {"left": _BTN_LEFT, "right": _BTN_RIGHT, "middle": _BTN_MIDDLE}.get(button.lower(), _BTN_LEFT)
        with self._lock:
            for _ in range(2 if double else 1):
                self._emit([(_EV_KEY, code, 1)])
                time.sleep(0.015)
                self._emit([(_EV_KEY, code, 0)])
                if double:
                    time.sleep(0.04)

    def button_state(self, button: str = "left", pressed: bool = True) -> None:
        code = {"left": _BTN_LEFT, "right": _BTN_RIGHT, "middle": _BTN_MIDDLE}.get(button.lower(), _BTN_LEFT)
        with self._lock:
            self._emit([(_EV_KEY, code, 1 if pressed else 0)])

    def scroll(self, dx: int = 0, dy: int = 0) -> None:
        with self._lock:
            evs: list[tuple[int, int, int]] = []
            if dy:
                evs.append((_EV_REL, _REL_WHEEL, int(dy)))
            if dx:
                evs.append((_EV_REL, _REL_HWHEEL, int(dx)))
            if evs:
                self._emit(evs)

    def press_code(self, code: int, shift: bool = False) -> None:
        with self._lock:
            if shift:
                self._emit([(_EV_KEY, _KEY_LEFTSHIFT, 1)])
            self._emit([(_EV_KEY, code, 1)])
            time.sleep(0.01)
            self._emit([(_EV_KEY, code, 0)])
            if shift:
                self._emit([(_EV_KEY, _KEY_LEFTSHIFT, 0)])
            time.sleep(0.004)

    def type_text(self, text: str) -> None:
        for ch in text:
            mapped = _CHAR_MAP.get(ch)
            if mapped:
                self.press_code(mapped[0], shift=mapped[1])

    def combo(self, codes: list[int]) -> None:
        with self._lock:
            for code in codes:
                self._emit([(_EV_KEY, code, 1)])
            time.sleep(0.015)
            for code in reversed(codes):
                self._emit([(_EV_KEY, code, 0)])


class _UInputGamepadDevice:
    """Persistent virtual Xbox-like controller via /dev/uinput."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fd: int | None = None
        self._pressed: set[str] = set()

    def _ensure_open(self) -> int:
        if self._fd is not None:
            return self._fd
        fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        try:
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_KEY)
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_ABS)
            for code in set(_GAMEPAD_BUTTONS.values()):
                fcntl.ioctl(fd, _UI_SET_KEYBIT, code)
            for axis in (_ABS_X, _ABS_Y, _ABS_RX, _ABS_RY):
                fcntl.ioctl(fd, _UI_SET_ABSBIT, axis)
                _abs_setup(fd, axis, -32767, 32767, fuzz=16, flat=128)
            for trig in (_ABS_Z, _ABS_RZ):
                fcntl.ioctl(fd, _UI_SET_ABSBIT, trig)
                _abs_setup(fd, trig, 0, 255)
            _uinput_setup(fd, b"Amethyst Virtual Gamepad", 0x045E, 0x028E)
            fcntl.ioctl(fd, _UI_DEV_CREATE)
            time.sleep(0.08)
            self._fd = fd
            log.info("Initialized native /dev/uinput virtual gamepad")
            return fd
        except Exception:
            os.close(fd)
            raise

    def apply_state(self, state: dict[str, Any]) -> dict[str, Any]:
        pressed_raw = state.get("pressed") or []
        next_pressed = {str(b).upper() for b in pressed_raw if str(b).upper() in _GAMEPAD_BUTTONS}
        left = state.get("left") or {}
        right = state.get("right") or {}
        lt = float(state.get("lt", 0.0) or 0.0)
        rt = float(state.get("rt", 0.0) or 0.0)

        def _stick(val: float) -> int:
            clamped = max(-1.0, min(1.0, float(val)))
            return int(round(clamped * 32767))

        def _trig(val: float) -> int:
            clamped = max(0.0, min(1.0, float(val)))
            return int(round(clamped * 255))

        with self._lock:
            fd = self._ensure_open()
            events: list[tuple[int, int, int]] = []
            for btn in self._pressed - next_pressed:
                events.append((_EV_KEY, _GAMEPAD_BUTTONS[btn], 0))
            for btn in next_pressed - self._pressed:
                events.append((_EV_KEY, _GAMEPAD_BUTTONS[btn], 1))
            self._pressed = next_pressed

            events.append((_EV_ABS, _ABS_X, _stick(left.get("x", 0.0))))
            events.append((_EV_ABS, _ABS_Y, _stick(left.get("y", 0.0))))
            events.append((_EV_ABS, _ABS_RX, _stick(right.get("x", 0.0))))
            events.append((_EV_ABS, _ABS_RY, _stick(right.get("y", 0.0))))
            events.append((_EV_ABS, _ABS_Z, _trig(1.0 if "LT" in next_pressed else lt)))
            events.append((_EV_ABS, _ABS_RZ, _trig(1.0 if "RT" in next_pressed else rt)))

            buf = b"".join(_pack_event(t, c, v) for t, c, v in events)
            buf += _pack_event(_EV_SYN, _SYN_REPORT, 0)
            os.write(fd, buf)
        return {"ok": True, "pressed": sorted(next_pressed)}


_input_dev: _UInputInputDevice | None = None
_touch_dev: "_UInputTouchDevice | None" = None
_gamepad_dev: _UInputGamepadDevice | None = None


class _UInputTouchDevice:
    """Persistent virtual OS touchscreen via /dev/uinput (INPUT_PROP_DIRECT)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fd: int | None = None

    def _ensure_open(self) -> int:
        if self._fd is not None:
            return self._fd
        fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        try:
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_KEY)
            fcntl.ioctl(fd, _UI_SET_EVBIT, _EV_ABS)
            fcntl.ioctl(fd, _UI_SET_KEYBIT, _BTN_TOUCH)
            fcntl.ioctl(fd, _UI_SET_ABSBIT, 0x00)  # ABS_X
            fcntl.ioctl(fd, _UI_SET_ABSBIT, 0x01)  # ABS_Y
            fcntl.ioctl(fd, _UI_SET_PROPBIT, _INPUT_PROP_DIRECT)
            _abs_setup(fd, 0x00, 0, 32767)
            _abs_setup(fd, 0x01, 0, 32767)
            _uinput_setup(fd, b"Amethyst Virtual Touchscreen", 0x1D6B, 0x0103)
            fcntl.ioctl(fd, _UI_DEV_CREATE)
            time.sleep(0.08)
            self._fd = fd
            log.info("Initialized native /dev/uinput virtual touchscreen")
            return fd
        except Exception:
            os.close(fd)
            raise

    def send(self, action: str, abs_x: int, abs_y: int) -> None:
        ax = max(0, min(32767, int(abs_x)))
        ay = max(0, min(32767, int(abs_y)))
        evs: list[tuple[int, int, int]] = [(_EV_ABS, 0x00, ax), (_EV_ABS, 0x01, ay)]
        if action == "down":
            evs.append((_EV_KEY, _BTN_TOUCH, 1))
        elif action == "up":
            evs.append((_EV_KEY, _BTN_TOUCH, 0))
        buf = b"".join(_pack_event(t, c, v) for t, c, v in evs)
        buf += _pack_event(_EV_SYN, _SYN_REPORT, 0)
        with self._lock:
            fd = self._ensure_open()
            os.write(fd, buf)


def get_uinput_touch() -> _UInputTouchDevice | None:
    global _touch_dev
    if not is_uinput_available():
        return None
    if _touch_dev is None:
        _touch_dev = _UInputTouchDevice()
    return _touch_dev


def is_uinput_available() -> bool:
    return os.path.exists("/dev/uinput") and os.access("/dev/uinput", os.R_OK | os.W_OK)


def get_uinput_input() -> _UInputInputDevice | None:
    global _input_dev
    if not is_uinput_available():
        return None
    if _input_dev is None:
        _input_dev = _UInputInputDevice()
    return _input_dev


def resolve_uinput_key(name: str) -> tuple[int, bool] | None:
    norm = name.lower().replace("-", "_").strip()
    if norm in _SPECIAL_KEY_CODES:
        return (_SPECIAL_KEY_CODES[norm], False)
    if len(name) == 1 and name in _CHAR_MAP:
        return _CHAR_MAP[name]
    return None


def apply_gamepad_state(state: dict[str, Any]) -> dict[str, Any]:
    global _gamepad_dev
    if not is_uinput_available():
        return {"ok": False, "error": "Virtual gamepad (/dev/uinput) is not accessible"}
    try:
        if _gamepad_dev is None:
            _gamepad_dev = _UInputGamepadDevice()
        return _gamepad_dev.apply_state(state)
    except OSError as exc:
        if exc.errno in (errno.EACCES, errno.EPERM):
            return {"ok": False, "error": "Permission denied opening /dev/uinput"}
        return {"ok": False, "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

