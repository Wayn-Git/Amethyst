"""Mouse, keyboard, and gamepad input synthesis (native /dev/uinput with pynput fallback)."""

from __future__ import annotations

import logging
from typing import Any

from backend.remote.uinput_driver import (
    apply_gamepad_state,
    get_uinput_input,
    get_uinput_touch,
    resolve_uinput_key,
)

log = logging.getLogger(__name__)

# Initialize controllers
_mouse = None
_keyboard = None


def _get_uinput():
    try:
        return get_uinput_input()
    except Exception as e:
        log.warning("Could not initialize /dev/uinput controller: %s", e)
        return None


def _get_mouse():
    global _mouse
    if _mouse is None:
        try:
            import pynput.mouse
            _mouse = pynput.mouse.Controller()
        except Exception as e:
            log.debug("pynput mouse controller unavailable: %s", e)
    return _mouse


def _get_keyboard():
    global _keyboard
    if _keyboard is None:
        try:
            import pynput.keyboard
            _keyboard = pynput.keyboard.Controller()
        except Exception as e:
            log.debug("pynput keyboard controller unavailable: %s", e)
    return _keyboard


def mouse_move(
    dx: float = 0.0,
    dy: float = 0.0,
    absolute: bool = False,
    x: float | None = None,
    y: float | None = None,
    screen_width: int = 0,
    screen_height: int = 0,
) -> dict[str, Any]:
    """Move the mouse cursor relatively or absolutely."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        try:
            if absolute and x is not None and y is not None:
                tx, ty = uinput_dev.move_abs_via_rel(float(x), float(y), screen_width, screen_height)
                from backend.remote.present_overlay import notify_laser_abs
                notify_laser_abs(tx, ty)
                return {"ok": True, "via": "uinput", "absolute": True, "x": tx, "y": ty}
            rx, ry = int(round(dx)), int(round(dy))
            uinput_dev.move_rel(rx, ry)
            from backend.remote.present_overlay import notify_laser_delta
            notify_laser_delta(rx, ry)
            return {"ok": True, "via": "uinput", "dx": rx, "dy": ry}
        except Exception as e:
            log.warning("uinput move failed: %s", e)

    mouse = _get_mouse()
    if not mouse:
        if uinput_dev:
            return {"ok": True, "via": "uinput"}
        return {"ok": False, "error": "Mouse controller unavailable"}
    try:
        if absolute and x is not None and y is not None:
            target_x = int(x * screen_width) if 0.0 <= x <= 1.0 else int(x)
            target_y = int(y * screen_height) if 0.0 <= y <= 1.0 else int(y)
            mouse.position = (target_x, target_y)
        else:
            mouse.move(int(dx), int(dy))
        return {"ok": True, "position": mouse.position}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def mouse_click(button: str = "left", double: bool = False) -> dict[str, Any]:
    """Click mouse button (left, right, middle)."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        try:
            uinput_dev.click(button=button, double=double)
            return {"ok": True, "via": "uinput", "button": button, "double": double}
        except Exception as e:
            log.warning("uinput click failed: %s", e)

    mouse = _get_mouse()
    if not mouse:
        return {"ok": False, "error": "Mouse controller unavailable"}
    try:
        import pynput.mouse
        btn_map = {
            "left": pynput.mouse.Button.left,
            "right": pynput.mouse.Button.right,
            "middle": pynput.mouse.Button.middle,
        }
        btn = btn_map.get(button.lower(), pynput.mouse.Button.left)
        count = 2 if double else 1
        mouse.click(btn, count)
        return {"ok": True, "button": button, "double": double}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def mouse_scroll(dx: int = 0, dy: int = 0) -> dict[str, Any]:
    """Scroll mouse wheel."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        try:
            uinput_dev.scroll(dx=int(dx), dy=int(dy))
            return {"ok": True, "via": "uinput", "dx": int(dx), "dy": int(dy)}
        except Exception as e:
            log.warning("uinput scroll failed: %s", e)

    mouse = _get_mouse()
    if not mouse:
        return {"ok": False, "error": "Mouse controller unavailable"}
    try:
        mouse.scroll(dx, dy)
        return {"ok": True, "dx": dx, "dy": dy}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def mouse_button(button: str = "left", pressed: bool = True) -> dict[str, Any]:
    """Press or release a mouse button (for drag-lock / touch drag)."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        try:
            uinput_dev.button_state(button=button, pressed=pressed)
            return {"ok": True, "via": "uinput", "button": button, "pressed": pressed}
        except Exception as e:
            log.warning("uinput button_state failed: %s", e)

    mouse = _get_mouse()
    if not mouse:
        return {"ok": False, "error": "Mouse controller unavailable"}
    try:
        import pynput.mouse
        btn_map = {
            "left": pynput.mouse.Button.left,
            "right": pynput.mouse.Button.right,
            "middle": pynput.mouse.Button.middle,
        }
        btn = btn_map.get(button.lower(), pynput.mouse.Button.left)
        if pressed:
            mouse.press(btn)
        else:
            mouse.release(btn)
        return {"ok": True, "button": button, "pressed": pressed}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def keyboard_type(text: str) -> dict[str, Any]:
    """Type a string of text directly into the focused window on PC."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        try:
            uinput_dev.type_text(text)
            return {"ok": True, "via": "uinput", "length": len(text)}
        except Exception as e:
            log.warning("uinput type failed: %s", e)

    kb = _get_keyboard()
    if not kb:
        return {"ok": False, "error": "Keyboard controller unavailable"}
    try:
        kb.type(text)
        return {"ok": True, "length": len(text)}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def _resolve_key(name: str):
    import pynput.keyboard
    k = name.lower().replace("-", "_").strip()
    special = {
        "enter": pynput.keyboard.Key.enter,
        "return": pynput.keyboard.Key.enter,
        "backspace": pynput.keyboard.Key.backspace,
        "tab": pynput.keyboard.Key.tab,
        "esc": pynput.keyboard.Key.esc,
        "escape": pynput.keyboard.Key.esc,
        "space": pynput.keyboard.Key.space,
        "ctrl": pynput.keyboard.Key.ctrl,
        "control": pynput.keyboard.Key.ctrl,
        "alt": pynput.keyboard.Key.alt,
        "shift": pynput.keyboard.Key.shift,
        "super": pynput.keyboard.Key.cmd,
        "cmd": pynput.keyboard.Key.cmd,
        "win": pynput.keyboard.Key.cmd,
        "up": pynput.keyboard.Key.up,
        "arrowup": pynput.keyboard.Key.up,
        "down": pynput.keyboard.Key.down,
        "arrowdown": pynput.keyboard.Key.down,
        "left": pynput.keyboard.Key.left,
        "arrowleft": pynput.keyboard.Key.left,
        "right": pynput.keyboard.Key.right,
        "arrowright": pynput.keyboard.Key.right,
        "delete": pynput.keyboard.Key.delete,
        "home": pynput.keyboard.Key.home,
        "end": pynput.keyboard.Key.end,
        "pageup": pynput.keyboard.Key.page_up,
        "pagedown": pynput.keyboard.Key.page_down,
    }
    if k in special:
        return special[k]
    if len(name) == 1:
        return name
    return None


def keyboard_press(key: str) -> dict[str, Any]:
    """Press and release a single key."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        mapped = resolve_uinput_key(key)
        if mapped is not None:
            try:
                uinput_dev.press_code(mapped[0], shift=mapped[1])
                return {"ok": True, "via": "uinput", "key": key}
            except Exception as e:
                log.warning("uinput press failed: %s", e)

    kb = _get_keyboard()
    if not kb:
        return {"ok": False, "error": "Keyboard controller unavailable"}
    resolved = _resolve_key(key)
    if resolved is None:
        return {"ok": False, "error": f"Unknown key: {key}"}
    try:
        kb.press(resolved)
        kb.release(resolved)
        return {"ok": True, "key": key}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def keyboard_combo(keys: list[str]) -> dict[str, Any]:
    """Press a key combination simultaneously (e.g. Ctrl+C, Alt+Tab)."""
    uinput_dev = _get_uinput()
    if uinput_dev:
        mapped = [resolve_uinput_key(k) for k in keys]
        if all(m is not None for m in mapped):
            try:
                uinput_dev.combo([m[0] for m in mapped if m is not None])
                return {"ok": True, "via": "uinput", "combo": keys}
            except Exception as e:
                log.warning("uinput combo failed: %s", e)

    kb = _get_keyboard()
    if not kb:
        return {"ok": False, "error": "Keyboard controller unavailable"}
    resolved_keys = [_resolve_key(k) for k in keys]
    if any(k is None for k in resolved_keys):
        return {"ok": False, "error": f"One or more keys unrecognized in {keys}"}
    try:
        for k in resolved_keys:
            kb.press(k)
        for k in reversed(resolved_keys):
            kb.release(k)
        return {"ok": True, "combo": keys}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def gamepad_state(state: dict[str, Any]) -> dict[str, Any]:
    """Apply virtual Xbox controller stick/trigger/button state via /dev/uinput."""
    return apply_gamepad_state(state)


def touch_event(action: str, x: float, y: float, monitor: int = 0) -> dict[str, Any]:
    """Emit OS-level direct touchscreen event mapped to the selected monitor."""
    from backend.remote.screen import get_monitors

    mons = get_monitors()
    mon = mons[monitor] if 0 <= monitor < len(mons) else (mons[0] if mons else {"x": 0, "y": 0, "width": 1920, "height": 1080})
    min_x = min(m.get("x", 0) for m in mons) if mons else 0
    min_y = min(m.get("y", 0) for m in mons) if mons else 0
    max_x = max(m.get("x", 0) + m.get("width", 1920) for m in mons) if mons else 1920
    max_y = max(m.get("y", 0) + m.get("height", 1080) for m in mons) if mons else 1080
    total_w = max(1, max_x - min_x)
    total_h = max(1, max_y - min_y)

    nx = max(0.0, min(1.0, float(x)))
    ny = max(0.0, min(1.0, float(y)))
    px = mon.get("x", 0) + nx * mon.get("width", 1920)
    py = mon.get("y", 0) + ny * mon.get("height", 1080)

    touch_dev = get_uinput_touch()
    if touch_dev:
        try:
            abs_x = int(round(((px - min_x) / total_w) * 32767))
            abs_y = int(round(((py - min_y) / total_h) * 32767))
            touch_dev.send(action, abs_x, abs_y)
            return {"ok": True, "via": "uinput_touch", "action": action, "monitor": monitor}
        except Exception as e:
            log.warning("uinput touch failed: %s", e)

    # Fallback: absolute pointer + button press/release
    res = mouse_move(absolute=True, x=px, y=py, screen_width=total_w, screen_height=total_h)
    if action == "down":
        mouse_button("left", pressed=True)
    elif action == "up":
        mouse_button("left", pressed=False)
    return res
