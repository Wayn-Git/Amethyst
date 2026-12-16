# Latency playbook

NectarLink measures 22–31 ms glass-to-glass at 1080p60 H.264 on a LAN or USB.
Amethyst, going through a browser and a WebSocket relay, should target under
60 ms on a good LAN. Treat 80 ms as the point where pointer lag becomes obvious.

## Budget

| Stage | Target | Knobs |
|---|---|---|
| Display capture | 2–5 ms | VirtualDisplay surface, no CPU copy |
| Encode | 5–10 ms | Hardware H.264, no B-frames, low-latency mode |
| Phone → host network | 1–5 ms | Wi-Fi 5/6, `TCP_NODELAY`, binary frames |
| Host relay | <1 ms | Direct forward, no decode, no JSON wrapping |
| Browser decode | 3–8 ms | Hardware decode, `optimizeForLatency` |
| Paint | 5–16 ms | One vsync; avoid React re-render per frame |

## The ten rules

1. **Drop frames, never delay them.** Every queue is bounded. When a queue is
   full, the newest frame wins and the gap is repaired by a keyframe.
2. **Only the newest picture is shown.** Decode contiguous packets for reference
   correctness, but convert and present only the last one. Upstream shows at
   least one picture every 200 ms so a still screen does not freeze.
3. **Request a keyframe after any gap.** A missing packet makes every later delta
   undecodable. Do not keep feeding the decoder garbage.
4. **Throttle keyframe requests.** One request per 300–500 ms. A storm of
   keyframes consumes the bitrate and makes latency worse.
5. **Use the hardware encoder.** Reject software encoders for screen capture.
   Software H.264 will miss frames and heat the phone.
6. **Disable B-frames and reordering.** `KEY_MAX_B_FRAMES = 0`,
   `KEY_LATENCY = 1`, `KEY_LOW_LATENCY = 1` where supported.
7. **Never base64 or JSON-encode media.** Binary WebSocket messages only. JSON is
   for config and control.
8. **Never put frames in React state.** Draw imperatively to a canvas. State
   updates per frame cause re-renders and GC pressure.
9. **Bound TCP with application acks.** TCP buffering hides seconds of video. Keep
   in-flight bytes under 250 ms of the target bitrate.
10. **Measure end to end.** Add a timestamp to each packet and a stats overlay.
    Do not tune by feel.

## Encoder settings that affect latency

See [02-capture-android.md](02-capture-android.md) for the full table. The four
that matter most:

- surface input, not byte-buffer input;
- no B-frames;
- low-latency mode;
- repeat the previous frame after 100 ms so static screens still update.

## Quality ladder

Upstream starts at 1920 px / 60 fps / 8 Mbit/s and moves down when the viewer
cannot keep up:

| Level | Long side | Bitrate | Use |
|---|---|---|---|
| Sharper | 4096 | 20 Mbit/s | Fast LAN, large monitor |
| Balanced | 1920 | 8 Mbit/s | Default |
| Smoother | 1280 | 4 Mbit/s | Weak Wi-Fi |
| Lowest | 960 | 2 Mbit/s | Congested link |

Move down after roughly 4 seconds where more than half of received frames were
dropped. Move back up only after 90 seconds of keeping up, and only one step at a
time. Every change restarts the encoder, so it costs a second or two.

## WebSocket-specific traps

- `send()` returning does not mean the peer received the data. It means the
  kernel accepted it. Use acks.
- A slow viewer must not block the phone reader. Use a per-viewer queue and a
  sender task.
- The browser tab can be hidden. Stop decoding or reduce fps; a hidden tab that
  keeps a decoder busy still consumes power and can stall on return.
- Reconnecting viewers need config plus a keyframe. Cache both in the hub.
- Do not enable per-message deflate. Video is already compressed; deflate adds
  CPU and latency.

## Measurement

- Add `timeUs` to every media packet. The viewer can compute
  `receiveTime - captureTime` if the clocks are close enough on a LAN; otherwise
  use it only for relative queue age.
- Log a 1-second summary: fps, dropped frames, decode queue, bytes in flight.
- For true glass-to-glass, film the phone and the desktop together with a
  high-speed camera and count frames between the same visual change.
- Use Chrome tracing or Electron's performance tools for decode and paint spikes.
- Use `adb shell dumpsys gfxinfo <package>` for Android-side jank.
- Test on a real phone and real Wi-Fi. Emulators and loopback hide every
  transport problem.

## Anti-patterns

| Anti-pattern | Result |
|---|---|
| MJPEG at 10–20 fps | 100–300 ms, high CPU, no interaction |
| `adb exec-out screencap` loop | 300 ms+, PNG encode per frame |
| Base64 frames in JSON | +33% bandwidth, parser copies, GC stalls |
| Unbounded `asyncio.Queue` | Lag grows forever on a slow link |
| `await send()` from the capture loop | Encoder blocks, latency explodes |
| Decoding every frame and rendering every frame | Decoder falls behind on a busy CPU |
| 4K by default | Thermal throttling within minutes |
| Periodic keyframe every 10 s only | Long recovery after any loss |
| Requesting a keyframe on every dropped frame | Keyframe storm, bitrate collapse |
