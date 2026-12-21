# Implementation Plan: Real-Time Sync, <50ms Latency & Actionable Permission Prompts

1. **Event-Loop Unblocking (`backend/media/reel.py`, `backend/remote/router.py`)**
   - Wrap synchronous `urllib.request.urlopen` calls inside `reel.py` via `await asyncio.to_thread(...)`.
   - Ensure heavy synchronous remote probes run cleanly without blocking `/api/ping`.

2. **Real-Time Phone Sync Hub (`backend/phone/sync_hub.py`, `backend/phone/router.py`, `backend/remote/files.py`/`router.py`)**
   - Implement `sync_hub.py` holding live per-device snapshots & SSE subscriber queues (`subscribe()`, `publish()`, `snapshot()`).
   - Wire `POST /api/phone/events`, `POST /api/phone/commands/{id}/result`, `POST /api/phone/files`, `POST /api/remote/clipboard`, and `POST /api/remote/files/upload` to publish live updates to `sync_hub` + `/api/remote/ws` (`broadcast_remote_event`).
   - Add `GET /api/phone/state`, `GET /api/phone/events/stream` (SSE), and `POST /api/phone/permissions/ask` + add `perm.ask` / `perm.check` to `_ALLOWED_OPS`.

3. **Android Native Push, Clipboard Listener & Permission Prompts/Notifications (`apps/web/android/`)**
   - Update `NotificationRelayService.java` to call `NativePhonePlugin.notifyEventsChanged()` immediately on listener connect, notification post, and notification remove.
   - Update `AndroidManifest.xml` to include `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_EXTERNAL_STORAGE` (maxSdk 32), `ACCESS_WIFI_STATE`.
   - Update `NativePhonePlugin.java`:
     - Separate wakeable event-flush thread (`notifyEventsChanged()`) so notifications & clipboard changes arrive in `< 50ms`.
     - Add `ClipboardManager.OnPrimaryClipChangedListener` with echo guard.
     - Add `perm.check`, `perm.ask`, and Capacitor `@PluginMethod requestPermissionsForFeature`: prompts Android runtime dialogs when foregrounded and posts an actionable `NotificationCompat` (`PendingIntent` to exact Android Settings or app permission prompt) when permission is missing.
     - Report live `permissions` map (`notificationAccess`, `dndAccess`, `writeSettings`, `camera`, `microphone`, `notifications`, `bluetooth`, `media`) in `status.get` and `permissions` events.

4. **Frontend Real-Time Sync (`PhoneHub.jsx`, `phoneHubClient.js`, `liveBridge.js`, `Companion.jsx`, `CameraScreen.jsx`)**
   - Subscribe `PhoneHub.jsx` to `/api/phone/events/stream` SSE + hydrate live snapshot cleanly + add missing-permission prompt banner (`Prompt phone`).
   - Connect `ensureRemoteSocket()` on boot when paired in `Companion.jsx` and listen to `sync_event` pushes (`clipboard_updated`, `files_updated`, `media_updated`).
   - Trigger native runtime permission prompt via `NativePhone` before Camera / Mic / Files operations.
   - Scrub remaining external brand names from user-facing messages.

5. **Real Hardware Verification (Live `:8000` + ADB `10BD6N042K000F3`)**
   - Run pytest (`test_phone_bridge.py`, `test_remote_control.py`, `test_pairing_v2.py`, `test_api_remote_access.py`, `test_jobs*.py`) + `oxlint` + `npm run build` + mobile tests + `verify_desktop_phonehub.py`.
   - Rebuild & install debug APK on `10BD6N042K000F3`, restart `:8000`.
   - Measure live `20x` `/api/ping` latency, test real live `perm.ask` -> verify notification actually appears in `adb shell dumpsys notification`, test real command round-trip timing, and verify SSE sync!

