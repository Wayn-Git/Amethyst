# Native phone hub

- `/today` renders `frontend/src/views/PhoneHub.jsx`; `/dashboard` remains the widget dashboard.
- The desktop UI invokes the separately built NectarLink CLI through a local Electron bridge and the backend gateway. It does not embed Qt, fetch binaries at runtime, or fabricate phone data.
- The hub exposes engine readiness, QR/nearby pairing, paired-device discovery, ringing, and the bounded phone-feature catalog described in [phone-features.md](phone-features.md). Discovery is an explicit short-lived session, not a persistent connection.
- Pairing secrets and QR/link contents are private. Nearby pairing requires comparing the six-digit safety code. Gateway controls and pairing secrets are restricted to same-origin loopback requests; state-changing operations require consent.
- This is not Amethyst's existing mobile/sync pairing. It does not imply a continuously connected phone or automatic synchronization.

## Build and verification

- Build the native CLI with `npm run build:nectarlink` from the repository root on the target platform with Rust and its native compiler available. `AMETHYST_NECTARLINK_BIN` selects an executable; packaged builds use the Electron launcher. CLI identity and pairing state are stored under `AMETHYST_HOME/nectarlink`.
- Focused backend tests and an API acceptance run through the ASGI gateway with an isolated native paired peer passed capability lookup, SMS-thread listing, contact search, storage listing, upload, and session start/stop. This validates the gateway/native-peer path, not a physical Android phone.
- No Android devices were attached during verification (`adb devices` was empty). Android identity presentation, permission prompts and denial/revocation, device-specific feature availability, and real-device pairing/transfers remain unverified. Never describe gateway acceptance or a successful build as complete Android verification.
- NectarLink CLI is GPL-3.0-or-later with an upstream additional permission; core libraries use MPL-2.0. Preserve source/license notices and review redistribution obligations and NectarLink name/logo rights.

## Native companion bridge (milestone 1)

Amethyst's own Capacitor companion now carries the core phone features
natively. NectarLink remains the source of the older catalog in
[phone-features.md](phone-features.md), but the new path needs no CLI and no
third-party APK.

- **Transport.** The existing LAN pairing and device token. The phone presents
  the same bearer it already holds for sync; `RemoteCallerGuard` maps
  `/api/phone/*` to the new `phone` device permission (default `false`).
- **Host → phone.** `backend/phone/store.py` is a durable queue.
  `POST /api/phone/commands` enqueues a whitelisted operation;
  `GET /api/phone/commands/next` lets one phone claim it; the phone posts the
  answer to `POST /api/phone/commands/{id}/result`. Commands expire after 60
  seconds so a sleeping phone never rings late. A result row is small JSON, so
  files use `POST /api/phone/files` instead.
- **Phone → host.** `POST /api/phone/events` accepts bounded, whitelisted event
  kinds (battery, notification, clipboard, connectivity, ...). The host drains
  them with `GET /api/phone/events`; drain deletes, and retention is one hour or
  2,000 rows, whichever comes first.
- **Android.** `apps/web/android/app/src/main/java/app/amethyst/companion/NativePhonePlugin.java`
  runs the operations (status, ring, clipboard, notifications, files, controls)
  and owns the poll loop. `NotificationRelayService.java` is a
  `NotificationListenerService` that keeps a bounded snapshot and can dismiss or
  reply to a notification by key. `MainActivity` registers the plugin.
- **JS.** `apps/web/src/lib/phone/native.js` configures the plugin from the
  stored sync identity and starts it. `Companion.jsx` starts it when paired;
  `MobileSettings` → Phone bridge shows the permission prompts. The desktop
  panel is `apps/web/src/views/NativePhonePanel.jsx`, rendered at the top of
  `PhoneHub.jsx`.
- **Controls.** Volume, brightness, DND, and flashlight are applied directly.
  Android forbids apps from toggling Wi-Fi or Bluetooth, so those report
  `requiresUserAction` and open the system panel on the phone.
- **Files.** The plugin only browses the companion's own app storage. Sending a
  file uploads it to the host's `~/Downloads/Amethyst Transfers` directory.

### Verification

- `tests/test_phone_bridge.py` covers queue lifecycle, the `phone` grant,
  remote-caller refusal, TTL expiry, event bounds, and transfer upload.
- `apps/web` production build succeeds with the new panel and wrapper.
- The Android Java has not been compiled in this environment: the installed SDK
  has no `android-36` platform. Permission prompts, notification mirroring,
  ringing, controls, and file transfer remain unverified on a physical phone.
