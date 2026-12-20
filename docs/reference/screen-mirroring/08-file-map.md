# NectarLink file map

Upstream root: `/home/wayne/Documents/GitHub/nectarlink`
Commit: `6f1643517e0c73a621e0b989611f96c1487737ad`

Use this map to read the original implementation. Do not copy the code; see the
licensing note in [README.md](README.md).

## Documentation

All paths in this section and the tables below are relative to the upstream root.

| Path | Why read it |
|---|---|
| `docs/protocol/mirror.md` | The full protocol: capabilities, control messages, video packets, input, audio, app windows, privacy. Copied to `protocol/` |
| `docs/technical/screen-video.md` | Platform encoder/decoder selection on Windows and Linux. Copied to `protocol/` |
| `docs/technical/performance-budgets.md` | 22–31 ms measured glass-to-glass latency, startup and idle budgets |
| `docs/technical/measuring-smoothness.md` | Frame logging, PresentMon, Qt render timing |
| `docs/architecture/core-api.md` | How the core exposes mirror functions to the desktop |

## Core (MPL-2.0)

| Path | Symbols | What it teaches |
|---|---|---|
| `core/nectarlink-core/src/mirror.rs` | `MirrorStream`, `MirrorSink`, `Pacer`, `MirrorSend`, `MirrorEndReason`, `skip_to_keyframe`, `video_packet_header` | Sender queue, drop-to-keyframe, 250 ms pacing, end reasons, packet framing |
| `core/nectarlink-core/src/pen.rs` | pen datagram handling | Stylus as a remote pen; out of scope for v1 |
| `core/nectarlink-ffi/src/lib.rs` | mirror FFI surface | How a non-Rust desktop consumes the core |

Key constants in `mirror.rs`:

- `QUEUE = 4`, `PACED_QUEUE = 8`, `AUDIO_QUEUE = 24`
- `MAX_LAG = 250 ms`, `TRIP_MEMORY = 10 s`
- `skip_to_keyframe` removes packets before a queued keyframe

## Android (GPL-3.0-or-later)

Directory: `android/app/src/main/kotlin/app/nectarlink/android/mirror/`

| Path | What it teaches |
|---|---|
| `ScreenEncoder.kt` | VirtualDisplay + MediaCodec surface, exact format keys, keyframe requests, resize, SPS/PPS prepending |
| `MirrorService.kt` | Foreground service, consent token, projection callback, lifecycle, audio start, screen power |
| `MirrorRequest.kt` | Start parameters, intent parsing, `MirrorConsentActivity`, consent notification |
| `MirrorAsk.kt` | Per-PC "ask before mirroring" preference |
| `EncoderSize.kt` | Encoder capability check and aspect-preserving size fallback |
| `KeyframeAsks.kt` | Throttling keyframe requests |
| `InputService.kt` | AccessibilityService gesture synthesis, tap/long-press/swipe thresholds, scroll, text, keys |
| `SoundCapture.kt`, `OpusSoundEncoder.kt`, `PcSoundVolume.kt` | Audio capture and playback capture |
| `AppWindows.kt`, `WindowShape.kt`, `AppManage.kt` | Virtual-display app windows; later scope |
| `StreamPower.kt`, `ScreenBack.kt` | Keeping the phone awake or dark while mirroring |
| `InputQueue.kt` / `InputQueueTest.kt` | Input ordering under bursts |

Elevated path:

| Path | What it teaches |
|---|---|
| `android/.../elevated/InputServer.kt` | Shell-uid `injectInputEvent`, live drag, multi-touch, key/text, gamepad |
| `android/.../elevated/MultiTouch.kt` | Pointer bookkeeping and MotionEvent construction |
| `android/.../elevated/PhysicalInput.kt` | Hardware key and touchscreen access |
| `android/.../elevated/InputRefusal.kt` | OEM refusal detection and fallback to Assist |
| `android/.../elevated/GamepadMapping.kt` | Gamepad axis/button mapping |

Manifest anchors: `android/app/src/main/AndroidManifest.xml` — permissions,
`MirrorService`, `InputService` with `BIND_ACCESSIBILITY_SERVICE`.

## Desktop (GPL-3.0-or-later)

| Path | What it teaches |
|---|---|
| `desktop/app/src/mirror.rs` | Viewer state machine, quality ladder, decode loop, `DecodeGate`, newest-frame presentation, stats, adaptive quality |
| `desktop/app/src/bridge/mirror.rs` | Qt/QML bridge: windows as JSON, input entry points |
| `desktop/app/src/pc_mirror.rs` | Reverse direction: PC screen to phone |
| `desktop/app/src/pen_player.rs` | Jitter buffer and replay timing for stylus samples |
| `desktop/app/src/mirror_drag.rs` | Drag-and-drop files from PC to phone |
| `desktop/app/src/win/gpu_video.rs` | D3D11 NV12 → RGBA conversion and shared texture |
| `desktop/app/src/win/screen_capture.rs` | Windows desktop capture for reverse mirroring |
| `desktop/app/src/win/pen.rs` | Windows synthetic pen |
| `desktop/app/src/linux/video_decoder.rs` | FFmpeg decoder with NV12 output |
| `desktop/app/src/linux/video_encoder.rs` | NVENC/VAAPI/QSV/OpenH264 selection |
| `desktop/app/src/linux/screen_portal.rs` | Wayland portal capture |
| `desktop/app/src/linux/pen.rs` | uinput virtual tablet |
| `desktop/app/qml/MirrorWindow.qml` | Window chrome, input mapping, key mapping UI |
| `desktop/app/qml/components/MirrorDragTray.qml` | File-drop affordance |

Important viewer logic in `desktop/app/src/mirror.rs`:

- `decode()` — the decoder thread
- `DecodeGate::packet()` — sequence gap policy
- `should_show_frame()` — show the newest, but at least every 200 ms
- `adaptive` module — 4 s verdict window, 90 s step-up delay

## CLI and reverse path

| Path | What it teaches |
|---|---|
| `core/nectarlink-cli/src/main.rs` | `mirror` command saves a streamed video; `screen` serves a PC screen; `tap`/`input` send input |
| `desktop/app/src/pc_mirror.rs` | Reverse mirroring implementation |

## Amethyst files to study before implementing

| Path | Why |
|---|---|
| `apps/web/android/app/src/main/java/app/amethyst/companion/AmethystPhoneSocket.java` | Binary WebSocket client with `TCP_NODELAY` |
| `apps/web/android/app/src/main/java/app/amethyst/companion/NativeWebcamController.java` | Existing `MediaCodec` H.264 drain loop and 2-byte packet header |
| `apps/web/android/app/src/main/java/app/amethyst/companion/NativePhonePlugin.java` | Plugin methods, WS message handling, relay loop |
| `backend/phone/router.py` | `/api/phone/ws`, allowed ops, device auth |
| `backend/remote/camera.py` | Latest-chunk buffer and waiter pattern |
| `backend/remote/router.py` | Binary WebSocket relay |
| `frontend/src/views/PhoneHub.jsx` | WebCodecs camera decoder and canvas drawing |
| `frontend/src/lib/phone/native.js` | Plugin configuration from the stored pairing |
| `docs/agent-context/sections/phone.md` | Companion bridge architecture and verification limits |
