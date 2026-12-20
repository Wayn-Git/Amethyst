"""Real Linux Wi-Fi and Bluetooth radio inspection and toggling.

Reads and controls Wi-Fi via NetworkManager (`nmcli` / D-Bus) and Bluetooth
via BlueZ + `/sys/class/rfkill` + `/dev/rfkill` unblock, mirroring NectarLink's
`linux/radios.rs` behavior without guessing from `/proc/net/dev` byte counts.
"""

from __future__ import annotations

import glob
import os
import shutil
import struct
import subprocess
import time
from pathlib import Path
from typing import Any

_RFKILL_SYSFS = "/sys/class/rfkill"
_RFKILL_DEVICE = "/dev/rfkill"
_RFKILL_TYPE_BLUETOOTH = 2
_RFKILL_OP_CHANGE_ALL = 3


def has_wifi_device() -> bool:
    """Return True if at least one wireless network interface exists in sysfs."""
    try:
        for entry in Path("/sys/class/net").iterdir():
            if (entry / "wireless").exists() or (entry / "phy80211").exists():
                return True
    except OSError:
        pass
    return False


def _read_rfkill_switches() -> list[dict[str, bool]]:
    switches: list[dict[str, bool]] = []
    try:
        for entry in Path(_RFKILL_SYSFS).iterdir():
            try:
                kind = (entry / "type").read_text(encoding="utf-8", errors="ignore").strip()
                soft = (entry / "soft").read_text(encoding="utf-8", errors="ignore").strip() == "1"
                hard = (entry / "hard").read_text(encoding="utf-8", errors="ignore").strip() == "1"
                switches.append(
                    {
                        "bluetooth": kind == "bluetooth",
                        "wlan": kind == "wlan",
                        "soft": soft,
                        "hard": hard,
                    }
                )
            except OSError:
                continue
    except OSError:
        pass
    return switches


def get_wifi_state() -> bool | None:
    """Read real Wi-Fi enabled state via NetworkManager (`nmcli` / D-Bus) or rfkill."""
    if not has_wifi_device():
        return None
    if shutil.which("nmcli"):
        try:
            res = subprocess.run(
                ["nmcli", "radio", "wifi"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            val = res.stdout.strip().lower()
            if val in ("enabled", "on", "true"):
                return True
            if val in ("disabled", "off", "false"):
                return False
        except Exception:
            pass
    if shutil.which("busctl"):
        try:
            res = subprocess.run(
                [
                    "busctl",
                    "--system",
                    "get-property",
                    "org.freedesktop.NetworkManager",
                    "/org/freedesktop/NetworkManager",
                    "org.freedesktop.NetworkManager",
                    "WirelessEnabled",
                ],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                out = res.stdout.strip().lower()
                if out.endswith("true"):
                    return True
                if out.endswith("false"):
                    return False
        except Exception:
            pass
    wlan_switches = [s for s in _read_rfkill_switches() if s["wlan"]]
    if wlan_switches:
        return not any(s["soft"] or s["hard"] for s in wlan_switches)
    return None


def _get_bluez_adapter_path() -> str | None:
    if shutil.which("busctl"):
        try:
            res = subprocess.run(
                [
                    "busctl",
                    "--system",
                    "--json=short",
                    "call",
                    "org.bluez",
                    "/",
                    "org.freedesktop.DBus.ObjectManager",
                    "GetManagedObjects",
                ],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0 and res.stdout:
                import json

                data = json.loads(res.stdout)
                objects = data.get("data", [{}])[0] if isinstance(data.get("data"), list) else {}
                candidates = sorted(
                    path for path, ifaces in objects.items() if "org.bluez.Adapter1" in ifaces
                )
                if candidates:
                    return candidates[0]
        except Exception:
            pass
    # Fallback sysfs / hci check
    hcis = sorted(glob.glob("/sys/class/bluetooth/hci*"))
    if hcis:
        return f"/org/bluez/{os.path.basename(hcis[0])}"
    return None


def get_bluetooth_state() -> bool | None:
    """Read real Bluetooth power state via BlueZ D-Bus + rfkill."""
    switches = _read_rfkill_switches()
    bt_switches = [s for s in switches if s["bluetooth"]]

    if shutil.which("busctl"):
        adapter = _get_bluez_adapter_path()
        if adapter:
            try:
                res = subprocess.run(
                    [
                        "busctl",
                        "--system",
                        "get-property",
                        "org.bluez",
                        adapter,
                        "org.bluez.Adapter1",
                        "Powered",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=1.5,
                )
                if res.returncode == 0:
                    out = res.stdout.strip().lower()
                    if out.endswith("true"):
                        return True
                    if out.endswith("false"):
                        return False
            except Exception:
                pass

    if shutil.which("bluetoothctl"):
        try:
            res = subprocess.run(
                ["bluetoothctl", "show"],
                capture_output=True,
                text=True,
                timeout=1.5,
            )
            if res.returncode == 0:
                for line in res.stdout.splitlines():
                    if "Powered:" in line:
                        return "yes" in line.lower()
        except Exception:
            pass

    # If BlueZ hides the adapter while rfkill blocks it, report False rather than None.
    if any(s["soft"] or s["hard"] for s in bt_switches):
        return False
    if bt_switches or glob.glob("/sys/class/bluetooth/hci*"):
        return False
    return None


def get_radios_state() -> dict[str, Any]:
    """Return real-time Wi-Fi and Bluetooth states and hardware availability."""
    wifi = get_wifi_state()
    bluetooth = get_bluetooth_state()
    return {
        "wifi": wifi,
        "bluetooth": bluetooth,
        "wifi_available": wifi is not None,
        "bluetooth_available": bluetooth is not None,
    }


def _unblock_bluetooth_rfkill() -> tuple[bool, str | None]:
    switches = [s for s in _read_rfkill_switches() if s["bluetooth"]]
    if switches and all(s["hard"] for s in switches):
        return False, "Bluetooth is disabled by a hardware switch on the PC"
    if not any(s["soft"] for s in switches):
        return True, None
    # Kernel rfkill_event struct (8 bytes: idx u32, type u8, op u8, soft u8, hard u8)
    event = struct.pack("<IBBBB", 0, _RFKILL_TYPE_BLUETOOTH, _RFKILL_OP_CHANGE_ALL, 0, 0)
    try:
        with open(_RFKILL_DEVICE, "wb") as fh:
            fh.write(event)
        return True, None
    except OSError:
        pass
    if shutil.which("rfkill"):
        try:
            res = subprocess.run(["rfkill", "unblock", "bluetooth"], capture_output=True, text=True, timeout=2)
            if res.returncode == 0:
                return True, None
            return False, res.stderr.strip() or "Failed to unblock Bluetooth"
        except Exception as exc:
            return False, str(exc)
    return False, "Unable to unblock Bluetooth rfkill"


def set_radios(*, wifi: bool | None = None, bluetooth: bool | None = None) -> dict[str, Any]:
    """Toggle PC Wi-Fi and/or Bluetooth radios and return updated states."""
    errors: list[str] = []

    if wifi is not None:
        if not has_wifi_device():
            errors.append("No Wi-Fi adapter found")
        elif shutil.which("nmcli"):
            res = subprocess.run(
                ["nmcli", "radio", "wifi", "on" if wifi else "off"],
                capture_output=True,
                text=True,
                timeout=3,
            )
            if res.returncode != 0:
                errors.append(res.stderr.strip() or "Failed to toggle Wi-Fi")
        elif shutil.which("busctl"):
            res = subprocess.run(
                [
                    "busctl",
                    "--system",
                    "set-property",
                    "org.freedesktop.NetworkManager",
                    "/org/freedesktop/NetworkManager",
                    "org.freedesktop.NetworkManager",
                    "WirelessEnabled",
                    "b",
                    "true" if wifi else "false",
                ],
                capture_output=True,
                text=True,
                timeout=3,
            )
            if res.returncode != 0:
                errors.append(res.stderr.strip() or "Failed to toggle Wi-Fi")
        else:
            errors.append("NetworkManager tools unavailable")

    if bluetooth is not None:
        if bluetooth:
            ok_unblock, err = _unblock_bluetooth_rfkill()
            if not ok_unblock and err:
                errors.append(err)
            adapter = _get_bluez_adapter_path()
            if not adapter:
                deadline = time.monotonic() + 2.0
                while time.monotonic() < deadline and not adapter:
                    time.sleep(0.1)
                    adapter = _get_bluez_adapter_path()
        else:
            adapter = _get_bluez_adapter_path()

        if adapter and shutil.which("busctl"):
            res = subprocess.run(
                [
                    "busctl",
                    "--system",
                    "set-property",
                    "org.bluez",
                    adapter,
                    "org.bluez.Adapter1",
                    "Powered",
                    "b",
                    "true" if bluetooth else "false",
                ],
                capture_output=True,
                text=True,
                timeout=3,
            )
            if res.returncode != 0 and shutil.which("bluetoothctl"):
                res2 = subprocess.run(
                    ["bluetoothctl", "power", "on" if bluetooth else "off"],
                    capture_output=True,
                    text=True,
                    timeout=3,
                )
                if res2.returncode != 0:
                    errors.append(res.stderr.strip() or res2.stderr.strip() or "Failed to toggle Bluetooth")
            elif res.returncode != 0:
                errors.append(res.stderr.strip() or "Failed to toggle Bluetooth")
        elif shutil.which("bluetoothctl"):
            res = subprocess.run(
                ["bluetoothctl", "power", "on" if bluetooth else "off"],
                capture_output=True,
                text=True,
                timeout=3,
            )
            if res.returncode != 0:
                errors.append(res.stderr.strip() or "Failed to toggle Bluetooth")
        elif bluetooth or not any(s["bluetooth"] for s in _read_rfkill_switches()):
            errors.append("No Bluetooth adapter available")

    state = get_radios_state()
    return {
        "ok": len(errors) == 0,
        **({"error": "; ".join(errors)} if errors else {}),
        **state,
    }

