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
- To remove the legacy CLI surface or fork and rebrand the protocol, follow [the isolation reference pack](../../reference/nectarlink-isolation/README.md). It lists every constant that separates Amethyst from NectarLink and the exact wrapper, UI, and build touchpoints.

## Native companion bridge (milestone 1)

Amethyst's own Capacitor companion now carries the core phone features
natively. NectarLink remains the source of the older catalog in
[phone-features.md](phone-features.md), but the new path needs no CLI and no
third-party APK.

- **Transport.** The existing LAN pairing and device token over a persistent RFC 6455 WebSocket (`WS /api/phone/ws`, `AmethystPhoneSocket.java`) with REST fallback (`/api/phone/commands/next`, `/api/phone/events`). The phone presents the same bearer it holds for sync plus `X-Amethyst-Client: app.amethyst.companion`; `RemoteCallerGuard` maps `/api/phone/*` to the `phone` permission and rejects external NectarLink clients (`nectarlink/0`, `User-Agent`/`X-Client` NectarLink probes). External `nectarlink` CLI network listeners are disabled by default unless `AMETHYST_ALLOW_LEGACY_NECTARLINK=1` is set.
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
- **Desktop Phone Hub (`/today`, `PhoneHub.jsx`):** Full-width native Amethyst surface matching the shell's neutral theme tokens (`--canvas-deep`, `--canvas`, `--surface-2`, `--surface-3`, `--hairline`, `--accent`) across light and dark modes, paired with `Inter` (`font-weight: 400/500/600` + `calt`/`liga`) and `Geist Mono` (`tabular-nums`) typography, auto-collapsed app sidebar on `/today`, Lucide icons + cached `96x96` Android app icons via `AppIconBadge.jsx`, 60fps compositor-only transitions, and recessed `NotchSlider` controls (also mirrored in `apps/web/src/mobile/components/NotchSlider.jsx` for the Android app). A top pill tab bar with live device status pill switches across `Home` (device hero card with 8 quick toggles + wide 2-column bento grid with live scrubbing & timestamp preview, synced phone sound mode, volume, and brightness sliders), `Notifications` (2-column card grid), `Messages` (paginated thread/message history via `offset` + `hasMore`), `Calls`, `Photos` (with `Files` tab), `Share`, `Apps` (full-width edge-to-edge `apps.list` grid up to 1,000 apps, `All`/`Installed`/`System` filter, `Open phone window` via `scrcpy --new-display --start-app=<package>`), `Screen` (Mirror with interactive `<canvas>` tap/swipe/wheel and Back/Home/Recents/Power controls, Webcam, Audio, Remote control), `Tools`, plus `Guide`, `Settings`, `Search` and `Pair`. Providers live in `apps/web/src/views/phonehub/` and `phone-hub.css`. Backed by `WS /api/remote/ws`, `SSE /api/phone/events/stream`, `WS /api/phone/ws`, `POST /api/phone/mirror`, and `POST /api/phone/input`.
- **Android.** `apps/web/android/app/src/main/java/app/amethyst/companion/NativePhonePlugin.java` and `AndroidManifest.xml` (`QUERY_ALL_PACKAGES` + `MAIN`/`LAUNCHER` `<queries>`) run operations (`status.get`, `ring`, `clipboard.*`, `notifications.list`/`dismiss`/`reply`, `files.*`, `controls`/`control.set` including `ringerMode` and real `TorchCallback`/`AudioManager`/`SCREEN_BRIGHTNESS` sync pushed via `controls` SSE events, `sms.*` with `offset`, `calls.*`, `contacts.list`, `photos.*`, `apps.list` up to 1,000, `96x96` `apps.icons`, `apps.launch`, and remote `audio.speaker`/`audio.mic`) over `WS /api/phone/ws` (`AmethystPhoneSocket.java`) with REST fallback. `NotificationRelayService.java` keeps a bounded snapshot, emits `notification_sound` events gated by `/api/phone/sound`, and dismisses/replies by key. `MainActivity` registers the plugin.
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
  remote-caller refusal, TTL expiry, event bounds, `controls`/`ringerMode` sync,
  `apps.list` `1000` limit, `/phone/input` bridge queuing, and transfer upload.
- `apps/web` production build (`npm run build`), `npx cap sync android`,
  `./gradlew assembleDebug`, and physical-device APK installation (`10BD6N042K000F3`,
  Android 15) succeeded and verified `apps.list`, `96x96` `apps.icons`, `controls`
  state sync, and virtual app window display routing (`scrcpy --new-display`).

### Screen mirroring

Live H.264 screen mirroring runs across `backend/phone/screen.py` (`ScreenHub`), `backend/phone/router.py` (`WS /api/phone/screen/ws`, `GET /api/phone/screen/status`, `POST /api/phone/screen/stop`, `POST /api/phone/input`, `0x05` binary branch on `/api/phone/ws`), `apps/web/src/views/phonehub/PhoneScreenMirror.jsx`, `apps/web/src/lib/phone/h264.js`, and Android `NativeScreenController.java` / `ScreenCaptureService.java`. The `<canvas>` viewport supports tap, swipe, and scroll-wheel interaction plus Back/Home/Recents/Power navigation controls, alongside `POST /api/phone/mirror` for standalone desktop windows (`scrcpy --new-display --start-app=<pkg>`).

### Off-LAN QUIC tunnel (`amethyst-link`)

`apps/native/amethyst-link` provides an isolated `iroh` 1.3 QUIC P2P + `n0` relay tunnel (`ALPN_TUNNEL = b"amethyst/0"`, `ALPN_PAIR = b"amethyst-pair/0"`, `amethyst-link://pair?v=0`, state in `AMETHYST_HOME/link`) completely separated from legacy NectarLink (`b"nectarlink/0"`, `AMETHYST_HOME/nectarlink`). `backend/link/service.py` runs `amethyst-link serve` against an internal `RemoteTunnelMiddleware`-wrapped loopback ingress (`scope["amethyst_tunnel"] = True` so `RemoteCallerGuard` always requires device bearer auth and permissions). On Android, `AmethystLinkPlugin.java` and `TransportManager` (`apps/web/src/lib/sync/transportManager.js`) race direct LAN/Tailscale hosts first and fall back to the local `127.0.0.1:<port>` QUIC tunnel when off-LAN. Building `libamethyst_link.so` for Android requires `ANDROID_NDK_HOME` + `cargo-ndk` (`python scripts/build_amethyst_link.py --android`).
