# Amethyst integration plan

Target: a live phone screen inside Amethyst's Phone Hub, driven by the native
companion over LAN, with touch, swipe, scroll, keys, and text. No USB, no
external scrcpy window, no second app.

## What already exists

| Piece | Path | Reuse |
|---|---|---|
| Paired WebSocket with `TCP_NODELAY` | `apps/web/android/app/src/main/java/app/amethyst/companion/AmethystPhoneSocket.java` | As-is |
| Phone command/event socket | `backend/phone/router.py` (`/api/phone/ws`) | Add screen text messages |
| H.264 camera encoder | `apps/web/android/app/src/main/java/app/amethyst/companion/NativeWebcamController.java` | Pattern for MediaCodec loop and binary packets |
| H.264 relay | `backend/remote/router.py` (`/remote/phone-camera/ws`) | Pattern for binary WebSocket |
| WebCodecs decoder | `frontend/src/views/PhoneHub.jsx` | Extract shared helper |
| Mirror button | `frontend/src/views/PhoneHub.jsx` → `POST /phone/mirror` | Keep scrcpy as fallback |
| Plugin registration | `NativePhonePlugin.java`, `MainActivity.java` | Add screen methods |

Note: `frontend/` is a symlink to `apps/web/`. Edit `apps/web/...` and the change
appears in both paths.

## Architecture

```
Browser (PhoneHub mirror view)
  │  WS /api/phone/screen/ws   text control + binary 0x05 media
  ▼
FastAPI hub (backend/phone/screen.py)
  │  WS /api/phone/ws          text control + binary 0x05 media
  ▼
Amethyst Android companion
  │  MediaProjection → VirtualDisplay → MediaCodec H.264
  ▼
Phone display
```

The backend is a relay and state machine. It does not decode or transcode.

## Phase 1 — view only

Ship a live, smooth picture first. Input comes after the picture is stable.

### Android

New files under
`apps/web/android/app/src/main/java/app/amethyst/companion/`:

- `NativeScreenController.java` — owns `MediaProjection`, `VirtualDisplay`,
  `MediaCodec`, the drain thread, and the bounded send queue.
- `ScreenCaptureService.java` — foreground service,
  `foregroundServiceType="mediaProjection"`, Stop action, calls the controller.
- `ScreenEncoderConfig.java` (optional) — size fitting and encoder capability
  checks.

Changes:

- `AndroidManifest.xml`: permissions
  `FOREGROUND_SERVICE_MEDIA_PROJECTION`, service entry, notification channel.
- `NativePhonePlugin.java`:
  - `@PluginMethod startScreen(PluginCall)` — validates host/pairing, starts the
    service with the consent Intent, returns `{state:"starting"}`.
  - `@PluginMethod stopScreen(PluginCall)`.
  - In `handleWsMessage`: handle `screen_start`, `screen_stop`,
    `screen_keyframe`, `screen_ack`.
  - Send `screen_state`, `screen_config`, `screen_error` as text.
  - Send media as binary `0x05` messages using the header in
    [03-transport.md](03-transport.md).
- `MainActivity.java`: launch the consent activity result and forward the token
  to the service. Do not request capture from a background context.

The phone must be in the foreground to show the system consent dialog. If the
user is not looking at the phone, show a notification asking them to approve
instead of failing silently.

### Backend

New file `backend/phone/screen.py`:

- `ScreenHub` with per-device state, subscriber set, cached config/keyframe,
  sequence counter, ack accounting.
- `handle_phone_message(device_id, message)` for text messages.
- `handle_phone_binary(device_id, payload)` for `0x05`.
- `subscribe(websocket, device_id)` / `unsubscribe`.
- `stop(device_id, reason)`.

Changes:

- `backend/phone/router.py`:
  - In `/api/phone/ws`, intercept `websocket.receive()` and branch on
    `"text"` vs `"bytes"`. Today the loop only calls `receive_text()`.
  - Add `WS /api/phone/screen/ws` that authorizes with the same
    `socket_allowed(scope, "phone")` and `current_device` checks, then subscribes
    the viewer.
  - Add `GET /api/phone/screen/status`.
- Do not add screen streaming to the durable command queue. Commands expire after
  60 seconds and are polled; media cannot use that path.

### Frontend

New file `frontend/src/views/phonehub/PhoneScreenMirror.jsx`:

- Canvas, toolbar (fit, fullscreen, stop), stats HUD.
- Opens `WS /api/phone/screen/ws?device=<id>` with the existing auth token helper.
- Sends `screen_start` on open and `screen_stop` on close.
- Implements the decoder and canvas from [04-render-web.md](04-render-web.md).
- Does not update React state per frame.

Changes:

- `frontend/src/views/PhoneHub.jsx`:
  - Replace the `handleMirrorScreen` scrcpy call with opening the new view when
    the active device is a native companion; keep the scrcpy call for
    NectarLink-only devices.
  - Add a `screen` card/section in the Phone Hub home and Deck tile.
- Extract the SPS → `avc1.PPCCLL` parser and `VideoDecoder` setup from the
  camera branch into a shared module, e.g.
  `frontend/src/lib/phone/h264.js`, and use it in both places.

### Phase 1 acceptance

- Phone shows the system consent dialog; denying leaves the UI in a clear
  "denied" state.
- Picture appears within 1 second of approval on a LAN.
- Rotating the phone updates the picture without a restart.
- Static screen keeps updating at least once per 200 ms (repeat-frame setting).
- Closing the viewer stops capture and removes the foreground notification.
- Revoking capture from Android's status bar ends the session in the UI.
- No frames are written to disk or logs.

## Phase 2 — touch, swipe, scroll

### Android

New files:

- `AmethystInputService.java` — AccessibilityService with the gesture logic from
  [05-input-and-control.md](05-input-and-control.md).
- `res/xml/amethyst_input_service.xml` — `canPerformGestures="true"`.

Manifest: service entry with `BIND_ACCESSIBILITY_SERVICE`.

`NativePhonePlugin.java`:
- Handle `screen_input` text messages.
- Route touch down/move/up, scroll, key, and text to the service.
- Reply `screen_error` with `INPUT_UNAVAILABLE` when the service is disabled.
- Lift all fingers on `screen_stop` and on socket close.

### Frontend

- Pointer events on the canvas with `setPointerCapture`.
- Normalize against `getBoundingClientRect()`.
- Right click → back, middle click → home, wheel → scroll.
- Keyboard focus on the canvas for Backspace/Delete/Escape.
- Show a setup card when the accessibility service is off, with a button that
  opens Android's accessibility settings.

### Phase 2 acceptance

- Tap, long press, swipe, and scroll land at the correct place in portrait and
  landscape.
- Typing into a text field works with ASCII and Unicode.
- Back/home/recents work.
- Disabling the accessibility service produces a visible error, not silent
  input loss.
- Stopping the mirror never leaves a finger pressed.

## Phase 3 — quality, multi-touch, optional elevated input

- Quality selector: Balanced, Sharper, Smoother. Send new start parameters; the
  phone restarts the encoder.
- Adaptive step-down after 4 seconds of heavy drops; step-up after 90 seconds of
  health.
- Multi-touch for pinch: send pointer ids and build one `GestureDescription`
  with several strokes only when all fingers start together.
- Optional shell/Shizuku injector for live drag and independent multi-touch.
  Gate it behind an explicit setup screen; never require it.
- Optional audio: playback capture, PCM first, Opus later. Reuse the existing
  audio bridge patterns; do not block video on audio.

## Phase 4 — polish

- Reconnect: viewer reconnect gets cached config + keyframe; if no keyframe,
  request one.
- Stats overlay: fps, dropped, queue, in-flight bytes.
- Remember quality and last device.
- Localization and accessibility labels for the mirror UI.
- Keep the scrcpy path as a fallback for NectarLink-only devices and for
  debugging.

## Tests

Backend (`tests/`):

- `test_phone_screen_hub.py`:
  - start/stop lifecycle;
  - one viewer limit;
  - config cached and replayed to a second viewer after the first leaves;
  - delta frames dropped when a viewer queue is full;
  - keyframe request throttled;
  - ack accounting bounds in-flight bytes;
  - non-`0x05` binary ignored;
  - unauthorized viewer rejected.
- Extend `tests/test_phone_bridge.py` for the new WS message types.

Frontend:

- Unit test the SPS parser with known SPS bytes.
- Unit test coordinate normalization with letterboxed canvas rectangles.
- Manual matrix: portrait/landscape, 720p/1080p, Chrome/Electron, wired/Wi-Fi.

Android:

- Unit test size fitting and gesture classification (stationary vs swipe,
  long-press timer).
- Instrumented test for service start/stop is optional; real-device manual test
  is mandatory.

## Risks and open questions

| Risk | Mitigation |
|---|---|
| MediaProjection consent UX is intrusive | Explain before opening; show a phone notification when the app is backgrounded |
| OEM encoders reject the requested size | Use `isSizeSupported` and the 16 px fallback walk |
| Accessibility gestures feel delayed | Accept for v1; document that live drag needs Elevated |
| WebCodecs H.264 unavailable | Fallback snapshot or scrcpy; check `isConfigSupported` |
| Wi-Fi latency spikes | Adaptive quality, bounded queues, acks |
| Thermal throttling | Default 1080p, not 4K; monitor fps |
| Play Store policy on AccessibilityService | Declare the use clearly; the service is user-enabled and only injects input |
| Security review | Same device token, `phone` permission, no recording, input only while streaming |
| License | Owner confirmed permission to reuse NectarLink code (2026-12-16); record the basis in an ADR and preserve notices |

Open decisions to record as ADRs before coding:

1. Relicensing basis for copied NectarLink code.
2. AccessibilityService vs no input in v1.
3. One viewer per phone vs fan-out.
4. Audio in scope or deferred.
5. Whether to keep the scrcpy fallback permanently.

## Files to update when the feature lands

- `docs/agent-context/systems/screen-mirroring.md` (created with this pack)
- `docs/reference/screen-mirroring/10-backend-port.md` for the backend port
- `docs/agent-context/INDEX.md`
- `docs/agent-context/sections/phone.md`
- `docs/agent-context/sections/phone-features.md`
- `docs/agent-context/BACKEND.md` if new routes are added
- `docs/agent-context/FRONTEND.md` if a new view is added
