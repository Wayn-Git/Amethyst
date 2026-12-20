# Amethyst Companion Sync, Sub-20ms Transport, and Exclusive Protocol Design

- **Date:** 2026-12-14
- **Branch:** `dev`
- **Status:** Draft — Pending User Review

## 1. Problem Statement & Goals

Amethyst's mobile companion (`apps/web/src/mobile/` + `apps/web/android/`) and remote backend (`backend/remote/`, `backend/phone/`, `backend/nectarlink/`) are functionally inspired by NectarLink (`/home/wayne/Documents/GitHub/nectarlink`), but currently suffer from four major gaps:

1. **Protocol Exposure to Official NectarLink App:** `backend/nectarlink/` wraps and runs the upstream `nectarlink` Rust CLI (`resources/bin/nectarlink`, ALPN `nectarlink/0`, `nectarlink://pair`, `NCTR\x02` beacon), allowing the official NectarLink app (`app.nectarlink`) to discover and connect to the host. The entire companion backend must be rebranded and locked exclusively to Amethyst (`app.amethyst.companion`).
2. **Broken Bidirectional State Sync:**
   - **Volume & Output Sink:** `backend/remote/media.py` only probes `pactl` on-demand, ignores PipeWire `wpctl` and sink `Description` (e.g. `Raptor Lake-P/U/H cAVS Speaker`), and `Companion.jsx` hydrates once on mount with no PC-side change listener.
   - **Media Players, Artwork & Seekbar:** `artwork_url()` emits `/api/media/local?path=...`, which is absent from `backend/security/remote_access.py` and returns `403 Forbidden` to paired phones. `liveBridge.js` discards `players`, `artwork_url`, `duration`, `position`, `sinks`, and `controls`, and `HomeTab.jsx` renders a single player with a static icon and no seekbar or player switcher.
   - **Wi-Fi & Bluetooth:** `backend/remote/system.py` infers Wi-Fi from cumulative `/proc/net/dev` byte counters (staying `true` after Wi-Fi is turned off), never queries Bluetooth at all, and `HomeTab.jsx` toggles update only local React state.
3. **Unwired Sound & Phase 3/4 Features:** `Use phone as speaker`, `Use phone as microphone`, and `Play phone sound on the PC` toggles are unwired; several Phase 3/4 surfaces (`PhotosScreen`, `AppsScreen`, `MessagesScreen`, `CallsScreen`, `ContactsScreen`, `ClipboardScreen`) rely on seeded data or partial one-shot fetches instead of live PC/Android bridges.
4. **High Latency (>20ms):** `NativePhonePlugin.java` polls `/api/phone/commands/next` over HTTP every 50 ms and flushes events every 5,000 ms; `media.py` spawns 5+ subprocesses per call; `system.py` blocks 50 ms in `time.sleep(0.05)`; and `hydratePhase2Snapshot()` measures latency across 8 parallel HTTP requests instead of a persistent multiplexed WebSocket.

**Target Outcome:**
- **Exclusive to Amethyst:** Official NectarLink app cannot discover, pair with, or authenticate against any Amethyst endpoint or listener.
- **Sub-20ms LAN Latency:** Event-driven OS watchers on the PC + persistent multiplexed WebSocket channels for both web/UI (`/api/remote/ws`) and Android native bridge (`/api/phone/ws`), achieving <20 ms round-trip latency for controls, telemetry, and state push.
- **Full Feature & Sync Parity:** Accurate bidirectional sync for volume/mute/sinks, all active MPRIS players with thumbnails and seekbar, real Wi-Fi & Bluetooth state/toggles, two-way low-latency PCM audio routing (phone-as-speaker, phone-as-mic, notification audio), and live Phase 3/4 bridges.

---

## 2. Architecture Overview

```mermaid
flowchart LR
    subgraph Android["Amethyst Android App (app.amethyst.companion)"]
        UI["React Companion UI (HomeTab, Phase 3/4)"]
        NP["NativePhonePlugin.java + NotificationRelayService"]
        AudioA["Low-Latency AudioTrack / AudioRecord"]
    end

    subgraph Transport["Authenticated LAN / Relay Transport (<20ms LAN)"]
        RWS["/api/remote/ws (JSON RPC + Binary Audio 0x01/0x02)"]
        PWS["/api/phone/ws (Native Command/Event Push)"]
        REST["/api/remote/* & /api/phone/* (HTTPS/REST Fallback + Media Art)"]
    end

    subgraph Host["Amethyst PC Backend (FastAPI)"]
        Guard["RemoteCallerGuard + Amethyst Client Lock"]
        Hub["HostTelemetryHub (In-Memory State + Subscribers)"]
        WatchAudio["Audio Watcher (pactl subscribe + wpctl/pactl)"]
        WatchMedia["MPRIS2 Watcher (dbus-monitor / gdbus + ArtCache)"]
        WatchRadio["Radios Watcher (NM WirelessEnabled + BlueZ + rfkill)"]
        AudioIO["PCM Audio Engine (IntercomRecorder + PhoneMic Virtual Source)"]
        SyncHub["backend/phone/sync_hub.py"]
    end

    UI <-->|"WS (<10ms)"| RWS
    NP <-->|"WS (<10ms)"| PWS
    AudioA <-->|"Binary PCM Frames"| RWS
    RWS --> Guard
    PWS --> Guard
    REST --> Guard
    Guard --> Hub
    Guard --> SyncHub
    WatchAudio --> Hub
    WatchMedia --> Hub
    WatchRadio --> Hub
    Hub --> RWS
    AudioIO <--> RWS
```

---

## 3. Component Design

### 3.1. Amethyst-Exclusive Protocol & NectarLink Isolation

1. **Retire/Lock NectarLink Protocol Exposure:**
   - Stop mounting or spawning any upstream `nectarlink` protocol daemon/listener (`nectarlink/0`, `nectarlink-pair/0`, `NCTR\x02` BLE beacon, `nectarlink://pair`).
   - Rebrand `backend/nectarlink/` routes or disable external `nectarlink` CLI execution (`backend/nectarlink/service.py` & `session.py`) unless explicitly converted to Amethyst-internal loopback tooling, ensuring no process listens with NectarLink ALPNs or mDNS services.
   - Update `apps/web/src/mobile/liveBridge.js`:
     - Remove `nectarlink://pair` acceptance in `normalizeQrOrUri()`; only `amethyst://pair` and CONTRACT v2 JSON are accepted.
     - Replace `api.nectarlinkDevices()` / `api.nectarlinkRing()` in `triggerRingPc()` and `scanLiveNearbyDevices()` with Amethyst's native `/api/phone/*` and `/api/remote/*` device APIs.
   - Update desktop `PhoneHub.jsx` (`apps/web/src/views/PhoneHub.jsx`) so native paired Amethyst devices are the primary device model and NectarLink external pairing tab is gated off or disabled when isolated.

2. **Amethyst Client Attestation & Auth Lock:**
   - Extend `RemoteCallerGuard` (`backend/api/main.py`) and `backend/security/remote_access.py`:
     - All `/api/remote/*` and `/api/phone/*` calls from paired devices require:
       1. Valid `devices` table bearer token (`role == "control"`, `revoked_at IS NULL`).
       2. `X-Amethyst-Client` header identifying `app.amethyst.companion` or `amethyst-mobile-web` with protocol signature (`amethyst-link/2`), or for WebSocket connections, query/header `client=amethyst-link-v2` verified on upgrade and optionally reinforced with an `auth_hello` HMAC proof derived from the device's `group_key` / token hash.
     - Any non-Amethyst user-agent or NectarLink client attempting to connect or probe pairing/remote routes is rejected with `403 Forbidden` (HTTP) or `1008 Policy Violation` (WS).
   - Register `GET /api/remote/media/artwork` in `backend/security/remote_access.py` under `"audio"` capability so paired phones load cached track artwork cleanly while unauthenticated callers are blocked.

---

### 3.2. Event-Driven Host Engine (`backend/remote/host_hub.py`)

Replace per-request subprocess spawning with a persistent `HostTelemetryHub` started in FastAPI's `_lifespan` (`backend/api/main.py`):

1. **Audio & Volume Watcher:**
   - Initial snapshot + continuous `pactl subscribe` reader task filtering `on sink`, `on source`, and `on server` events (15 ms coalesce window).
   - Reads volume & mute via `wpctl get-volume @DEFAULT_AUDIO_SINK@` (fallback `pactl get-sink-volume @DEFAULT_SINK@` / `get-sink-mute`), mic mute via `wpctl get-volume @DEFAULT_AUDIO_SOURCE@` (fallback `pactl get-source-mute`), default sink via `pactl get-default-sink`, and parses `pactl list sinks` to extract human-readable `Description:` (e.g., `"Raptor Lake-P/U/H cAVS Speaker"`).
   - Updates in-memory state and broadcasts `media_state` to all `/api/remote/ws` clients immediately on change.

2. **MPRIS2 Media & Artwork Watcher:**
   - Background monitor subscribing to session D-Bus signals (`PropertiesChanged` and `Seeked` on `/org/mpris/MediaPlayer2`, and `NameOwnerChanged` for `org.mpris.MediaPlayer2.*`) via a persistent `dbus-monitor --session` stream (or `gdbus monitor`), with a 15 ms coalesce window.
   - Queries active players via `busctl --user --json=short call` only when a signal fires (plus a 3 s fallback refresh while playing to keep position accurate, and 1 s in-memory position interpolation on clients).
   - Tracks **all** active sessions (`players: [...]`) with `player_id`, `app_name` (mapped cleanly e.g. `Zen Browser`, `Mozilla Firefox`, `Spotify`, `VLC`), `status`, `title`, `artists`, `artist`, `album`, `duration`, `position`, `position_ts`, `can_seek`, `controls`, `art_key`, and `artwork_url`.
   - **Artwork Resolver & In-Memory Cache (`ArtCache`):**
     - Supports `file://` (with percent-decoding and no extension assumption), `https://`, and `data:image/*;base64,...`.
     - Local files (up to 32 MB source) are decoded via Pillow (`PIL.Image`), scaled to max 360px side, JPEG-encoded (<=256 KB), hashed to `art_key`, cached in an LRU dict (max 128 entries), and served from memory at `/api/remote/media/artwork?key=<art_key>` (<1 ms response, `Cache-Control: private, max-age=3600`).
   - Supports per-player commands (`play`, `pause`, `play-pause`, `next`, `previous`, `stop`, and `seek` via MPRIS `SetPosition` / `Seek`).

3. **Wi-Fi & Bluetooth Watcher & Toggles (`backend/remote/radios.py`):**
   - **Wi-Fi State:** Checks `/sys/class/net/*/wireless` or `phy80211` for hardware presence; reads `nmcli radio wifi` (`enabled` -> `True`, `disabled` -> `False`), or NetworkManager D-Bus `org.freedesktop.NetworkManager` `WirelessEnabled` property, plus `/sys/class/rfkill` fallback. Never uses `/proc/net/dev` byte counts.
   - **Bluetooth State:** Checks `/sys/class/rfkill` for `type == "bluetooth"` (`soft == "1"` or `hard == "1"` -> `False` if adapter hidden) and queries `busctl --system call org.bluez / org.freedesktop.DBus.ObjectManager GetManagedObjects` / `Powered` property (or `bluetoothctl show`). Returns `None` only if no Bluetooth hardware exists.
   - **Event Subscription:** Monitors `nmcli monitor` / `dbus-monitor --system` signals (`PropertiesChanged` on `org.freedesktop.NetworkManager` and `org.bluez.Adapter1`) + rfkill changes, pushing `radios_state` to `/api/remote/ws` clients immediately.
   - **Toggles (`POST /api/remote/system/radios` & WS `set_radio`):**
     - Wi-Fi: `nmcli radio wifi on|off` (or NM D-Bus `Set` `WirelessEnabled`).
     - Bluetooth: if turning ON and soft-blocked in `/sys/class/rfkill`, unblocks via `/dev/rfkill` (8-byte `rfkill_event` `RFKILL_TYPE_BLUETOOTH=2, RFKILL_OP_CHANGE_ALL=3` or `rfkill unblock bluetooth`), then sets `org.bluez.Adapter1.Powered` (`true`/`false`) via `busctl --system` / `bluetoothctl power on|off`.

4. **Non-Blocking System Status (`backend/remote/system.py`):**
   - Remove `time.sleep(0.05)` from `_get_cpu_usage()`. Read `/proc/stat` non-blockingly against a background-updated `_prev_cpu_times` (sampled every 2 s by `HostTelemetryHub`).
   - Include `radios: { wifi, bluetooth, wifi_available, bluetooth_available }` in `get_system_status()`.

---

### 3.3. Sub-20ms Transport & Native Bridge

1. **Multiplexed `/api/remote/ws` (`backend/remote/router.py` & `apps/web/src/mobile/liveBridge.js`):**
   - Persistent WebSocket kept open whenever paired and app foregrounded (`visibilityState === 'visible'`), with exponential reconnect backoff.
   - **Server -> Client pushes:**
     - `snapshot`: sent immediately on connect with full `{ status, media, radios, clipboard, audio }`.
     - `media_state`: pushed immediately on any volume/mute/sink/MPRIS change.
     - `radios_state`: pushed immediately on Wi-Fi/Bluetooth change.
     - `clipboard_changed`, `files_changed`, `audio_state`, `credentials_updated`.
     - Binary frames (`0x01` + little-endian 8-byte timestamp/seq + PCM payload): PC-to-phone speaker audio stream (`IntercomRecorder`).
   - **Client -> Server fast-path RPCs (over open WS, no HTTP overhead):**
     - `ping` -> `pong` (measures true WS RTT for `pc.latencyMs`, target <20 ms on LAN).
     - `set_volume`, `set_mute`, `set_mic_mute`, `set_sink`
     - `media_action` (`{ action, player_id, position_sec }`)
     - `set_radio` (`{ wifi?, bluetooth? }`)
     - `speaker_start` / `speaker_stop` (toggles `IntercomRecorder` binary stream to this WS client)
     - `mic_start` / `mic_stop` + binary frames (`0x02` + PCM payload -> `SpeakerPlayer` / virtual PipeWire mic)
     - Existing `mouse_*`, `keyboard_*`, `gamepad_state`, `webcam_*`.

2. **Persistent `/api/phone/ws` (`backend/phone/router.py` & `NativePhonePlugin.java`):**
   - Replace `NativePhonePlugin.java`'s 50 ms HTTP `pollOnce()` loop and 5,000 ms `flushEvents()` HTTP batching with a persistent RFC 6455 WebSocket client (`AmethystPhoneSocket.java` using standard `Socket`/`SSLSocket` with zero extra Gradle network dependencies, `TCP_NODELAY = true`, and pinned cert/TLS support matching `PairingPlugin`).
   - Commands enqueued via `POST /api/phone/commands` are pushed directly over `/api/phone/ws` (`_wake_waiters` dispatches immediately to connected socket -> <5 ms delivery).
   - Phone events (clipboard changes via `OnPrimaryClipChangedListener`, notifications via `NotificationRelayService`, battery/connectivity broadcasts via `BroadcastReceiver`) push upstream immediately (<10 ms) rather than waiting up to 5 seconds.
   - Keep REST `/api/phone/commands/next` and `/api/phone/events` as backward-compatible fallback when WS is disconnected.

---

### 3.4. Bidirectional Audio Routing & Missing Feature Wiring

1. **Phone as Speaker (`pc.speakerOn`):**
   - **PC (`backend/remote/audio.py`):** `IntercomRecorder` discovers the active default sink's monitor source (`<default_sink>.monitor` via `pactl get-default-sink`) and spawns `parec --raw --format=s16le --rate=24000 --channels=1 --latency-msec=10 -d <sink>.monitor` (or `pw-record --target=<sink> --format=s16 --rate=24000 --channels=1 --latency=10ms -`), streaming 480-byte / 960-byte frames (10–20 ms chunks) as binary WS frames (`0x01`).
   - **Phone (`apps/web/src/mobile/audioBridge.js` + `NativePhonePlugin.java`):**
     - On native Android: stream directly to Android `AudioTrack` (`USAGE_MEDIA`, `ENCODING_PCM_16BIT`, 24kHz mono, `PERFORMANCE_MODE_LOW_LATENCY`) via native bridge or WebAudio `AudioWorklet` jitter buffer (10–20 ms target buffer) with a "Play sound on phone again" recovery control if OS audio focus was interrupted.

2. **Phone as Microphone (`pc.micOn`):**
   - **Phone:** Captures mic PCM (Android `AudioRecord` 16kHz/24kHz mono PCM16 with `VOICE_COMMUNICATION` / `MIC` source and `RECORD_AUDIO` permission check, or browser `getUserMedia` + `AudioWorklet` fallback) and sends binary WS frames (`0x02`).
   - **PC (`backend/remote/audio.py`):** Creates a low-latency virtual PulseAudio/PipeWire microphone source (`pactl load-module module-pipe-source source_name=amethyst_phone_mic ...` or `pw-cat` / `pw-play` fallback when PipeWire pipe-source isn't active), feeds incoming PCM directly with 10 ms framing, and unloads the virtual module cleanly on `mic_stop` or disconnect.

3. **Play Phone Sound on PC (`pc.playPhoneSoundOnPc`):**
   - When enabled, Android relays notification alert chimes / phone audio cues via `/api/phone/ws` (`notification_sound` or `audio_cue` event) and PC plays a crisp system/notification chime or streams captured notification audio cleanly without triggering loopback into `IntercomRecorder`.

4. **Home Tab UI (`apps/web/src/mobile/phase2/HomeTab.jsx`, `Companion.jsx`, `phase2Data.js`):**
   - Replace static `<Volume2 />` in Sound & Media with:
     - **Track artwork thumbnail** (48×48 rounded card with `<img>` authenticated via `appendAuthToken` + fallback gradient/icon).
     - **Seekbar + timestamps** (`elapsed / duration`, draggable seek when `can_seek`).
     - **Transport controls:** `Previous`, `Play/Pause`, `Next`.
     - **All Playing Media Switcher:** Horizontal pill/chip bar or expandable selector listing every active MPRIS player (`Zen Browser`, `Spotify`, `VLC`, etc.) so the user can view and switch between all playing media sessions.
     - **Output Sink Label & Picker:** Displays active sink description (`Raptor Lake-P/U/H cAVS Speaker`) under the volume slider and lets the user switch output sinks.
   - Latency badge shows real WS RTT (`pc.latencyMs`), updating live.
   - `DEFAULT_PC` / offline placeholders no longer overwrite live connected state with stale cached numbers (`volume: 16`, `wifi: true`, `bluetooth: true`).

5. **Phase 3 & Phase 4 Live Wiring:**
   - **Photos (`PhotosScreen.jsx`):** Hydrate from `NativePhonePlugin.listPhotos` (including content URI / thumbnail base64 preview endpoint in `NativePhonePlugin.java`) and wire `onSendSelectedPhotos` to real `uploadFileToPc()` uploads.
   - **Apps (`AppsScreen.jsx`):** Hydrate from live `GET /api/remote/applications` + `GET /api/remote/processes` and launch/focus real PC apps via `/api/remote/applications/launch`.
   - **Messages & Calls (`MessagesScreen.jsx`, `CallsScreen.jsx`, `ContactsScreen.jsx`):** Add permission-gated native Android `ContentResolver` queries in `NativePhonePlugin.java` (`sms.threads`, `sms.messages`, `sms.send`, `contacts.list`, `calls.recents`, `calls.dial`) when `READ_SMS` / `READ_CONTACTS` / `READ_CALL_LOG` / `CALL_PHONE` are granted, syncing live with `Companion.jsx` and `PhoneHub.jsx` instead of static seed arrays.
   - **Recorder (`RecorderScreen.jsx`):** Upload finished voice recording blob via `uploadFileToPc()` with marker metadata.

---

## 4. Verification & Acceptance Criteria

1. **Protocol Exclusivity Test:**
   - Automated backend tests verifying `/api/remote/*` and `/api/phone/*` reject requests without valid `X-Amethyst-Client` + paired Amethyst device token with `403`, WS rejects missing/invalid Amethyst client handshake with `1008`, `normalizeQrOrUri('nectarlink://pair?...')` fails, and no `nectarlink` daemon process is started on `/api/` boot.
2. **Latency Benchmark (<20ms on LAN):**
   - Automated WS round-trip test (`/api/remote/ws` `ping` -> `pong`, `set_volume`, `set_radio`, `media_action`, and `/api/phone/ws` command dispatch) verifying median and p95 LAN/loopback round-trip latency `< 20 ms`.
3. **Sync & Hardware Verification:**
   - Backend unit + integration tests for `HostTelemetryHub`, `media.py` (multi-player MPRIS, `ArtCache`, sink descriptions), `radios.py` (NM `WirelessEnabled`, BlueZ `Powered`, `/dev/rfkill` unblock, no `/proc/net/dev` false-positive), and `audio.py`.
   - Live check against the host Linux session (`wpctl`, `pactl`, `busctl` MPRIS, `nmcli`, `rfkill`) confirming Amethyst API reports exact host volume (`73%`), active sink description, all MPRIS players with working artwork URLs, and real Wi-Fi/Bluetooth states.
   - Frontend `oxlint`, mobile unit/contract tests, `vite build`, and Android APK build (`./gradlew assembleDebug` / `installDebug` if device attached).
