# Architecture

This document describes the NectarLink screen pipeline as it exists upstream, then
maps each part to an equivalent Amethyst design. The upstream protocol is the
authority for packet formats; see
[protocol/nectarlink-mirror.md](protocol/nectarlink-mirror.md).

## Roles

| Role | Runs on | Responsibilities |
|---|---|---|
| Phone / source | Android app | Ask the user, capture the display, encode H.264/H.265, send video, receive input, inject it |
| PC / viewer | Desktop app | Request a stream, decode, present, capture mouse and keyboard, request keyframes |
| Control channel | Both | Session start/stop, resize, rotation, keyframe requests, notices |
| Video channel | Phone → PC (usually) | Config packets and access units |
| Audio channel | Phone → PC (optional) | PCM or Opus packets |
| Input channel | PC → phone | Touch, scroll, key, text, gamepad messages |

NectarLink can also run the pipeline in reverse (PC screen to phone). Amethyst's
first target is phone-to-PC only. Keep the same packet format so reverse
mirroring remains possible later.

## End-to-end pipeline

```mermaid
flowchart LR
  subgraph Phone
    D[Display / VirtualDisplay] --> S[Encoder input Surface]
    S --> E[MediaCodec H.264]
    E --> Q[Bounded send queue]
    Q --> W[Video stream writer]
    I[Input injector] --> D
  end
  W -->|QUIC stream or WebSocket| R[Receiver]
  subgraph PC
    R --> G[DecodeGate: drop to keyframe after a gap]
    G --> V[Video decoder]
    V --> P[Newest-frame presentation]
    P --> UI[Window / canvas]
    UI --> C[Input capture]
  end
  C -->|normalized input| I
  Q -. queue full .-> K[Request keyframe]
  P -. decode gap .-> K
  K --> E
```

## Session lifecycle

1. The viewer asks for the phone's screen with start parameters: maximum size,
   frame rate, target bitrate, optional audio.
2. The phone asks its user for consent. On Android this is the system
   `MediaProjection` dialog, and Android requires a foreground service while
   capture runs.
3. The phone opens the video stream, sends a config packet, then frames.
4. The viewer decodes and shows. It sends input events on the control channel.
5. Either side can stop. The phone also stops when the user revokes capture from
   the system UI, when the link drops, or when the encoder fails.
6. The phone releases the encoder, the virtual display, and the projection, and
   restores anything it changed (screen power, stay-awake).

The upstream protocol calls each mirroring a **session**, numbered by the viewer.
Session `0` is the phone's own screen. Other numbers are app windows on virtual
displays. Amethyst can start with session `0` only; the session number stays in
the message schema so app windows can be added without a protocol break.

## Capture and encode (phone)

- `MediaProjectionManager.createScreenCaptureIntent()` returns a consent token.
- A foreground service with `foregroundServiceType="mediaProjection"` starts
  before `getMediaProjection()`.
- A `VirtualDisplay` mirrors the default display into the encoder's input
  `Surface` (`VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR`).
- `MediaCodec` is configured for `video/avc` (or `video/hevc`) with a surface
  color format, so frames never touch the CPU.
- The encoder output loop copies each access unit and forwards it. Codec config
  bytes (SPS/PPS) are cached and prepended to every keyframe so the viewer can
  start from any keyframe.
- A config packet precedes the first frame and is sent again after a size or
  codec change.

Details and exact parameters: [02-capture-android.md](02-capture-android.md).

## Transport

NectarLink uses QUIC streams inside its own session protocol. The video stream
carries length-prefixed packets:

```
u32 length (big-endian; counts everything after it)
u8  kind      0 = config, 1 = frame, 2 = keyframe
u64 time_us   capture time, big-endian
    data
```

- Config data is CBOR: codec, width, height, optional session and display.
- Frame data is one Annex B access unit.
- Keyframe data is an access unit with parameter sets in front.
- Packets are at most 8 MiB.
- A separate feature (`mirror.pace`) sends one byte back per packet read. The
  sender uses those reports to keep video no more than 250 ms ahead of what the
  viewer has received, beyond a round trip.

Amethyst does not need QUIC. Its existing phone WebSocket already runs with
`TCP_NODELAY`, and the camera path proves binary media works. The replacement
framing and its backpressure rules are in [03-transport.md](03-transport.md).

## Decode and present (PC)

- A decoder thread reads packets in order.
- A sequence gap means lost state. The decoder drops non-keyframes until the next
  keyframe, and asks the phone for one.
- All contiguous packets are decoded because later pictures reference earlier
  ones.
- Only the newest decoded picture is converted and shown. If no picture has been
  shown for 200 ms, one is shown anyway so a static screen does not freeze.
- A slow viewer asks for a smaller picture. Upstream uses an adaptive quality
  ladder: 4096 px / 20 Mbit/s (sharper), 1920 px / 8 Mbit/s (balanced),
  1280 px / 4 Mbit/s (smoother), 960 px / 2 Mbit/s (lowest).

On Windows the decoded NV12 frame is converted and scaled on the GPU into a
shared D3D11 texture for Qt. On Linux, FFmpeg's hardware decoders produce NV12
that is downloaded for the Qt renderer. A browser implementation does the
equivalent with WebCodecs and a canvas; see [04-render-web.md](04-render-web.md).

## Input

Input messages carry normalized coordinates, not pixels:

- `x`, `y` are fractions of the display as it is now, 0 at the left/top and 1 at
  the right/bottom. This survives resolution changes and rotation.
- `touch` has `down`, `move`, `up`, and an optional pointer id 0–9.
- `scroll` carries notches at a point.
- `key` carries a named action such as `back`, `home`, `enter`, `copy`.
- `text` carries up to 4 KiB.
- `gamepad` carries a 16-bit button mask and axes.

NectarLink has two injection paths:

| Path | Capability | Behavior |
|---|---|---|
| Assist | AccessibilityService | Plays each gesture as a whole: tap, long press, or swipe on finger up. Cannot drag live or hold several independent fingers |
| Elevated | Shell user / Shizuku-like helper | Injects `MotionEvent` and `KeyEvent` as they arrive. Live drag, multi-touch, gamepad |

Amethyst should implement Assist first and treat Elevated as an optional upgrade.
Details, constants, and a service skeleton: [05-input-and-control.md](05-input-and-control.md).

## Latency model

NectarLink's measured glass-to-glass latency is 22–31 ms at 1080p60 H.264 on a
LAN or USB. The budget is roughly:

| Stage | Typical cost |
|---|---|
| Capture and read the display | 2–5 ms |
| Hardware encode | 5–10 ms |
| LAN transport | 1–3 ms |
| Hardware decode | 3–8 ms |
| Convert and present | 5–16 ms (one vsync) |

The design is built around one rule: **never let a queue turn network trouble
into input lag**. When the path is slow, drop pictures and ask for a keyframe;
do not deliver old pictures late. The full list of techniques is in
[06-latency-playbook.md](06-latency-playbook.md).

## Where Amethyst differs

| Concern | NectarLink | Amethyst |
|---|---|---|
| Transport | QUIC with its own streams | Existing phone WebSocket + host relay |
| Viewer | Qt desktop window | React/Electron canvas with WebCodecs |
| Source app | Native Kotlin app | Capacitor Android companion (Java) |
| Decode | Native D3D11 / FFmpeg | Chromium WebCodecs |
| Input | Assist (Accessibility) or Elevated helper | Assist first; optional shell/Shizuku helper |
| Audio | PCM / Opus, own jitter buffer | Deferred; use existing audio bridge patterns |
| App windows | Virtual displays | Out of scope for v1 |

These differences do not change the core protocol ideas: surface capture, a tiny
send queue, drop-to-keyframe, newest-frame presentation, and normalized input.
