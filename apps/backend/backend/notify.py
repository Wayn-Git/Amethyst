"""Persistent local notification center with best-effort desktop delivery."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
import contextlib
import logging
import shutil
import sys
import time

log = logging.getLogger(__name__)

# Said once per process. A machine with no notifier is a normal configuration
# (a server, a container, a stripped desktop), not an error to repeat every
# thirty seconds for as long as AMETHYST runs.
# Duplicate-delivery guard for phone mirror / transfer notifications across reconnects.
_phone_fingerprints: OrderedDict[str, float] = OrderedDict()
_PHONE_FP_MAX = 256
_PHONE_FP_TTL = 120.0


def _notifier() -> list[str] | None:
    """The argv prefix that shows a notification here, or None.

    Mirrors `desktop._opener`: ask the platform what it has rather than assume
    a compositor or a desktop environment.
    """
    if sys.platform == "darwin":
        return ["osascript", "-e"]
    if sys.platform == "win32":
        return ["powershell", "-NoProfile", "-Command"]
    if shutil.which("notify-send"):
        return ["notify-send"]
    if shutil.which("kdialog"):
        return ["kdialog", "--passivepopup"]
    return None


def _argv(prefix: list[str], title: str, body: str) -> list[str]:
    return _rich_argv(prefix, title, body)


def _rich_argv(
    prefix: list[str],
    title: str,
    body: str,
    *,
    urgency: str = "normal",
    category: str = "",
    sync_key: str = "",
    icon: str = "",
    timeout_ms: int | None = None,
) -> list[str]:
    if sys.platform == "darwin":
        # AppleScript string literals: only the quote and the backslash matter.
        def quote(value: str) -> str:
            return value.replace("\\", "\\\\").replace('"', '\\"')

        return [*prefix, f'display notification "{quote(body)}" with title "{quote(title)}"']
    if sys.platform == "win32":

        def quote(value: str) -> str:
            return value.replace("'", "''")

        return [
            *prefix,
            "[reflection.assembly]::LoadWithPartialName('System.Windows.Forms') > $null;"
            "$n = New-Object System.Windows.Forms.NotifyIcon;"
            "$n.Icon = [System.Drawing.SystemIcons]::Information;"
            "$n.Visible = $true;"
            f"$n.ShowBalloonTip(10000, '{quote(title)}', '{quote(body)}', 'Info')",
        ]
    if prefix[0] == "kdialog":
        return [*prefix, f"{title}\n{body}", "10"]
    argv = [*prefix, "--app-name=AMETHYST"]
    if urgency in ("low", "normal", "critical"):
        argv.extend(["-u", urgency])
    if timeout_ms and timeout_ms > 0:
        argv.extend(["-t", str(int(timeout_ms))])
    if category:
        argv.extend(["-c", category])
    if icon:
        argv.extend(["-i", icon])
    if sync_key:
        argv.extend(["-h", f"string:x-canonical-private-synchronous:{sync_key}"])
    argv.extend([title, body])
    return argv


def available() -> bool:
    return _notifier() is not None


async def notify(title: str, body: str, *, source_key: str | None = None) -> bool:
    """Save before desktop delivery; a source key prevents repeated reminder ticks."""
    from backend.dashboard.service import quiet_active
    from backend.dashboard.store import stamp
    from backend.db.connection import transaction

    with transaction() as conn:
        inserted = conn.execute(
            "INSERT OR IGNORE INTO notifications(source_key,title,body,created_at) VALUES(?,?,?,?)",
            (source_key, title, body, stamp()),
        ).rowcount
        if inserted:
            conn.execute("UPDATE widget_cache SET state='stale' WHERE widget_id='sys.notify'")
    if not inserted or quiet_active():
        return False
    return await _desktop_notify(title, body)


async def _run_notifier_argv(argv: list[str], *, timeout: float = 10.0) -> bool:
    process = None
    try:
        process = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout)
        if process.returncode != 0:
            log.warning(
                "notifier exited %s: %s", process.returncode, stderr.decode(errors="replace").strip()
            )
            return False
        return True
    except TimeoutError:
        # communicate() gave up, but the notifier itself is still running --
        # killing it here is the difference between a dropped notification and
        # a leaked process per reminder.
        if process is not None:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
        log.warning("notifier did not exit; giving up on this notification")
        return False
    except OSError as exc:
        log.warning("could not run the desktop notifier: %s", exc)
        return False


def _record_phone_fingerprint(fp: str) -> bool:
    """Return True if this fingerprint is fresh (not recently shown)."""
    now = time.monotonic()
    expired = [k for k, ts in _phone_fingerprints.items() if now - ts > _PHONE_FP_TTL]
    for k in expired:
        _phone_fingerprints.pop(k, None)
    if fp in _phone_fingerprints:
        return False
    _phone_fingerprints[fp] = now
    _phone_fingerprints.move_to_end(fp)
    while len(_phone_fingerprints) > _PHONE_FP_MAX:
        _phone_fingerprints.popitem(last=False)
    return True


async def notify_phone(
    title: str,
    body: str,
    *,
    key: str = "",
    category: str = "",
    urgency: str = "normal",
    icon: str = "phone",
    timeout_ms: int = 6500,
) -> bool:
    """Mirror a live phone alert or transfer completion to the PC OS notification tray."""
    prefix = _notifier()
    if prefix is None:
        return False
    clean_title = (title or "Amethyst Phone").strip()[:180]
    clean_body = (body or "").strip()[:500]
    fp = f"{key}|{clean_title}|{clean_body}"
    if not _record_phone_fingerprint(fp):
        return False
    sync_key = f"amethyst-phone-{key}" if key else ""
    argv = _rich_argv(
        prefix,
        clean_title,
        clean_body,
        urgency=urgency,
        category=category,
        sync_key=sync_key,
        icon=icon,
        timeout_ms=timeout_ms,
    )
    return await _run_notifier_argv(argv, timeout=3.0)


async def _desktop_notify(title: str, body: str) -> bool:
    """Show one notification. Returns whether it was handed off successfully.

    Never raises. The caller is a background tick, and a missing notification
    daemon must not be able to stop reminders from being marked as fired -- a
    reminder that cannot be shown is still a reminder that came due, and
    retrying it forever would produce a burst of them the moment a desktop
    session appeared.
    """
    global _warned
    prefix = _notifier()
    if prefix is None:
        if not _warned:
            _warned = True
            log.warning(
                "no desktop notifier on this system (looked for notify-send, kdialog);"
                " reminders will be recorded but not shown"
            )
        return False

    return await _run_notifier_argv(_argv(prefix, title, body), timeout=10.0)
