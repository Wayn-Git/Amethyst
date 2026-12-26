# Amethyst Real-Time Bidirectional Sync, Sub-50ms Transport & Permission Prompting Design

**Date**: 2026-12-14  
**Reference Architecture**: Patterns adapted from `/home/wayne/Documents/GitHub/nectarlink` (`PermissionAsks.kt`, `FirstUsePermissions.kt`, `vcam.rs`, `screen_portal.rs`, `local_api.rs`, `daemon`) with 100% Amethyst branding and zero upstream name leakage.

## Problem Statement

1. **No Live Sync**: Desktop `PhoneHub` never subscribes to incoming `/api/phone/events` or live state pushes; Android `NotificationRelayService` buffers events for up to 15 seconds; `NativePhonePlugin` does not watch Android clipboard changes; Mobile `Companion` only opens `/api/remote/ws` lazily when pointer input starts.
2. **>500ms Latency & Event-Loop Stalls**: `reel.py` executes synchronous `urllib.request.urlopen` calls inside `async def` enrichment, stalling Uvicorn's main event loop up to ~1.9s; `/api/remote/status` and `/api/remote/media` run uncached subprocess probes synchronously inside async paths.
3. **Silent Permission Failures**: Missing Android permissions (`POST_NOTIFICATIONS`, `CAMERA`, `RECORD_AUDIO`, `BLUETOOTH_CONNECT`, `READ_MEDIA_IMAGES`/`READ_EXTERNAL_STORAGE`, `BIND_NOTIFICATION_LISTENER_SERVICE`, `ACCESS_NOTIFICATION_POLICY`, `WRITE_SETTINGS`) fail silently instead of prompting in-place and posting actionable Android notifications that deep-link to Settings.

## Architecture

### 1. Real-Time Backend Sync Hub (`backend/phone/sync_hub.py` + `phone/router.py`)
- **In-memory per-device live state**: Tracks latest `status`, `battery`, `connectivity`, `controls`, `notifications`, `clipboard`, `permissions`, and `files` without locking SQLite on hot reads.
- **SSE Stream (`GET /api/phone/events/stream`)**: Pushes every incoming phone event, clipboard update, file arrival, and permission change to desktop UI subscribers in `< 10ms`.
- **Snapshot Endpoint (`GET /api/phone/state`)**: Returns current live device snapshots + last-known telemetry instantly on load.
- **Permission Ask Endpoint (`POST /api/phone/permissions/ask`)**: Enqueues a `perm.ask` command and wakes the long-polling phone connection immediately.
- **Event-Loop Unblocking (`backend/media/reel.py`, `backend/remote/router.py`)**: Move synchronous `urllib.request.urlopen` calls in `reel.py` into `asyncio.to_thread`, and ensure blocking OS probes (`media`, `system`) never stall `/api/ping` or WebSockets.

### 2. Android Native Push, Clipboard Listener & Permission Notifications
- **`NotificationRelayService.java`**: Trigger `NativePhonePlugin.notifyEventsAvailable()` immediately inside `onListenerConnected`, `onNotificationPosted`, and `onNotificationRemoved` so notifications stream to PC in `< 50ms`.
- **`NativePhonePlugin.java`**:
  - Replace 15s wait with wakeable `pollWakeLock` for outbound event flushing (`Battery`, `Connectivity`, `Notifications`, `Clipboard`, `Permissions`).
  - Attach `ClipboardManager.OnPrimaryClipChangedListener` to stream copied phone text to PC immediately (with echo suppression when set by PC).
  - Add `@PluginMethod requestRuntimePermission` + `perm.ask` / `perm.check` native ops:
    - Prompt Android runtime permissions (`POST_NOTIFICATIONS`, `CAMERA`, `RECORD_AUDIO`, `BLUETOOTH_CONNECT`, `READ_MEDIA_IMAGES` / `READ_EXTERNAL_STORAGE`) via `ActivityCompat.requestPermissions` when needed.
    - Post high-priority actionable Android notification (`amethyst_permissions` channel) with `PendingIntent` opening the exact Android permission settings page (`Notification Access`, `Do Not Disturb`, `Write System Settings`, `App Permissions`) whenever a feature needs user approval, mirroring the user-prompt + notification contract.
  - Enforce Android `POST_NOTIFICATIONS` channel & prompt on startup / feature trigger so notifications always work on Android 13+.

### 3. Bidirectional Desktop & Mobile Sync
- **Desktop (`PhoneHub.jsx`, `phoneHubClient.js`)**:
  - Connect `EventSource` to `/api/phone/events/stream` on mount -> live notifications, battery, clipboard, files, controls, and missing-permission alerts update immediately.
  - Display actionable missing-permission banners (e.g. `Notification Access needed on phone` -> `Prompt phone`) calling `POST /api/phone/permissions/ask`.
- **Mobile (`liveBridge.js`, `Companion.jsx`)**:
  - Connect `/api/remote/ws` proactively on paired startup; receive `sync_event` pushes (`clipboard_updated`, `files_updated`, `media_updated`) and apply them immediately.
  - Surface clean in-app permission prompt banners and invoke native runtime permission requests before Camera, Mic, Scanner, or Files run.

### 4. Rebranding & Real Hardware Verification
- Scrub any remaining user-visible external name from backend HTTP messages (`backend/nectarlink/service.py` error strings, `backend/phone/*`) and frontend UI (`PhoneHub.jsx`, `PhoneFeatures.jsx`, `NativePhonePanel.jsx`) where non-test-breaking.
- Verify on real live `:8000` server + ADB phone `10BD6N042K000F3`:
  - `20x` `/api/ping` latency (`max < 50ms` even under load).
  - Real queued command -> Android execution -> SSE delivery timing (`< 150ms`).
  - Real file transfer upload & list verification.
  - Real `perm.ask` notification posted on `10BD6N042K000F3` verified via `adb shell dumpsys notification`.

