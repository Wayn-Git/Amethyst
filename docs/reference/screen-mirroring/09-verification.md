# Verification

Nothing in this pack is verified in Amethyst. No Android device was attached, no
APK was built, and no latency was measured. Treat every checklist item below as
pending until someone runs it on real hardware.

## Environment to record

Record these before the first run. A result without them is not reproducible.

- Amethyst commit.
- Phone model, Android version, and OEM build.
- Encoder and decoder names (`MediaCodecList`, `chrome://media-internals`).
- Wi-Fi band and channel, or USB tethering.
- Desktop OS and Electron version, if the viewer runs in the desktop app.
- Display resolution and refresh rate on both ends.

## Build and install

From `apps/web`:

```bash
npm run mobile:sync
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

If `mobile:sync` fails, the web build failed; fix that first. The Android project
needs `compileSdk 36`; the environment used while writing this pack lacked that
platform, so the build was never executed.

Package is `app.amethyst.companion`. Grant nothing manually; the app must ask
for every runtime permission.

## Logs

Add stable tags so verification and bug reports match:

| Tag | Source |
|---|---|
| `AmethystScreen` | `NativeScreenController`, `ScreenCaptureService` |
| `AmethystInput` | `AmethystInputService`, input routing |
| `AmethystPhone` | socket and plugin message dispatch |

```bash
adb logcat -c
adb logcat -s AmethystScreen AmethystInput AmethystPhone AndroidRuntime
```

Rules for logs:

- Never log frame payloads, text input, or bitmap data.
- Log state transitions, config, seq gaps, drop counts, and keyframe requests.
- One line per event, not per frame. A per-frame log changes the latency you are
  trying to measure.

## Phase 1 checklist — view only

### Consent and lifecycle

- [ ] First start shows Android's MediaProjection consent dialog.
- [ ] Denying consent leaves the UI in `denied`; no encoder starts, no
      notification remains.
- [ ] Approving starts a foreground notification with a working Stop action.
- [ ] Stopping from the desktop ends capture and removes the notification.
- [ ] Stopping from the phone notification ends the session in the viewer with
      `user_stopped`.
- [ ] Revoking capture from the Android status bar ends the session with
      `capture_failed`.
- [ ] Backgrounding Amethyst does not kill an active capture; the foreground
      service keeps it alive.
- [ ] Killing the app releases the projection and the encoder; no orphan
      notification.
- [ ] A second start while streaming returns the current state and does not
      start a second encoder.

### Picture

- [ ] First frame appears within 1 second of consent on a LAN.
- [ ] Picture is upright and correctly scaled in portrait and landscape.
- [ ] Rotating the phone updates the picture without restarting the session.
- [ ] A static screen still delivers a frame at least every 200 ms; the viewer
      does not freeze.
- [ ] Text and fine UI edges are legible at the balanced preset.
- [ ] Colors match the phone; no green or pink cast (check BT.709 limited range).
- [ ] Locking and unlocking the phone does not leave a stale frame on screen.

### Framing and recovery

- [ ] Every binary message begins with `0x05`; non-`0x05` binary is ignored.
- [ ] `seq` increases by one per access unit, and wraps without breaking.
- [ ] Killing the viewer mid-stream does not stall the phone socket.
- [ ] Reconnecting the viewer shows a picture again within 1 second, using the
      cached config and a fresh keyframe.
- [ ] A forced packet drop (pause the host process briefly) recovers through one
      keyframe, not a permanent freeze.
- [ ] Keyframe requests are throttled; logs show at most one per 300–500 ms.

### Resource use

- [ ] No frames are written to disk; check the app's cache and files dirs and the
      host's temp and log locations.
- [ ] `adb shell dumpsys meminfo app.amethyst.companion` is stable over 10
      minutes; no bitmap or byte-buffer leak.
- [ ] Phone temperature and fps are stable over 10 minutes at 1080p60.
- [ ] Host CPU stays below roughly one core for relay plus decode at 1080p60.

## Phase 2 checklist — input

- [ ] Tap lands on the intended target in portrait and landscape.
- [ ] Long press triggers the long-press action, not a tap.
- [ ] Swipe distance and duration feel natural; a fast flick scrolls.
- [ ] Wheel scrolling moves content in the expected direction.
- [ ] Typing works with ASCII, accented characters, and an emoji.
- [ ] Back, home, and recents work.
- [ ] Disabling the accessibility service shows `INPUT_UNAVAILABLE` in the UI.
- [ ] Ending the session lifts every synthetic finger; a subsequent manual touch
      works normally.
- [ ] Input is rejected when the session is not `streaming`.
- [ ] No input or text appears in logs.

## Glass-to-glass latency

Do not tune by feel. Measure the same visual change on both screens.

### High-speed camera method

1. Put a millisecond clock or a frame counter on the phone.
2. Film the phone and the desktop together at 240 fps or higher.
3. Trigger a change, such as tapping a button that flips the background.
4. Count frames between the change on the phone and the change on the desktop.
5. Divide by the capture frame rate.

Run at least 20 trials. Report median, p95, and worst case, not the best run.

### Instrumented method

- `timeUs` on every packet gives queue age on the host.
- `performance.now()` at receive minus `timeUs` gives end-to-end time only if
  the clocks are synchronized; otherwise use it for relative jitter.
- Add a 1-second stats line: fps, dropped deltas, decode queue depth, in-flight
  bytes, keyframe count.

Targets:

| Metric | Target | Fail |
|---|---|---|
| Glass-to-glass, LAN | under 60 ms | over 80 ms |
| Glass-to-glass, USB tether | under 40 ms | over 60 ms |
| Pointer-to-picture | under 80 ms | over 120 ms |
| Startup to first frame | under 1 s | over 2 s |
| Recovery after a gap | under 500 ms | over 1 s |

## Quality ladder checks

- [ ] Balanced is the default: 1920 px long side, 60 fps, 8 Mbit/s.
- [ ] Sharper, Smoother, and Lowest presets apply and survive a reconnect.
- [ ] Step-down happens after about 4 seconds of heavy drops.
- [ ] Step-up waits about 90 seconds and moves one step at a time.
- [ ] Switching presets restarts the encoder without leaking a surface or codec.
- [ ] 4K is never the default and does not thermally throttle within 10 minutes.

## Regression checks

Run these after any change to the screen path:

- [ ] Phone camera H.264 still streams and decodes in `PhoneHub.jsx`.
- [ ] `/api/phone/ws` still handles the existing text operations, REST fallback,
      and device auth.
- [ ] The scrcpy `/phone/mirror` action still works for NectarLink-only devices.
- [ ] Non-companion clients are still rejected on `/api/phone/*`.
- [ ] Backend tests pass:

```bash
pytest tests/test_phone_bridge.py tests/test_phone_screen_hub.py
```

- [ ] Frontend build passes:

```bash
cd apps/web && npm run build
```

- [ ] Android build passes with the new service entries in the manifest.

## Known unverified areas

Record a result only after a physical-device run. Until then these stay open:

- OEM encoder behavior and supported sizes.
- MediaProjection consent on Android 14+ and on Samsung/Xiaomi skins.
- AccessibilityService gesture timing and OEM restrictions.
- WebCodecs H.264 support and hardware decode in Electron.
- Real Wi-Fi latency, jitter, and roaming.
- Thermal behavior at 1080p60 and above.
- Audio, app windows, multi-touch, and elevated input are out of scope for v1
  and are not covered by this checklist.
