# Screen Mirroring

Live, interactive phone screen inside Amethyst's Phone Hub, driven by the native
companion over the existing phone WebSocket.

**Status: Phase 1 implemented (backend relay, WebCodecs viewer, Android MediaProjection capture); physical-device verification pending.** See [ADR-0025](../../architecture/decisions/0025-nectarlink-screen-mirroring-port.md).

**Reviewed 2026-12-16 · commit `aedcfed7`.** NectarLink study is pinned to
NectarLink commit `6f1643517e0c73a621e0b989611f96c1487737ad`.

Related: [sections/phone.md](../sections/phone.md),
[systems/sync.md](sync.md), [systems/auth.md](auth.md),
[DATA-FLOW.md](../DATA-FLOW.md), and the full pack at
[docs/reference/screen-mirroring/](../../reference/screen-mirroring/README.md).

## Current state

The existing "Mirror phone" action is `POST /api/phone/mirror`, which launches an
external `scrcpy` window over USB/ADB (`backend/phone/router.py`). It is not
embedded, not LAN-only, and not interactive inside Amethyst.

The native companion has no `MediaProjection` capture and no
`AccessibilityService`. What it does have is a working low-latency H.264 path for
the camera:

```text
NativeWebcamController.java (MediaCodec H.264)
  → WS /api/phone/ws
  → backend/remote/camera.py (latest-chunk buffer)
  → WS /api/remote/phone-camera/ws?mode=h264
  → VideoDecoder + canvas in frontend/src/views/PhoneHub.jsx
```

Screen mirroring is planned as an extension of that path, not a replacement.

## Planned architecture

```text
Browser (PhoneHub screen view)
  │  WS /api/phone/screen/ws   text control + binary 0x05 media
  ▼
FastAPI ScreenHub (backend/phone/screen.py)
  │  WS /api/phone/ws          text control + binary 0x05 media
  ▼
Amethyst Android companion
  MediaProjection → VirtualDisplay → MediaCodec H.264
```

The backend relays and tracks state. It does not decode or transcode.

### Planned phone → host media packet

```text
0  1     type 0x05
1  1     flags: bit 0 keyframe
2  4     seq, uint32 big-endian
6  8     timeUs, uint64 big-endian
14 n     Annex B access unit
```

Config and control are text JSON. Media is never base64 or JSON-wrapped.

### Planned pieces

| Layer | File | Role |
|---|---|---|
| Android | `NativeScreenController.java` | MediaProjection, VirtualDisplay, MediaCodec, bounded send queue |
| Android | `ScreenCaptureService.java` | Foreground service, Stop action, lifecycle |
| Android | `AmethystInputService.java` | AccessibilityService gesture injection |
| Backend | `backend/phone/screen.py` | `ScreenHub`: state, subscribers, cached config/keyframe, acks |
| Backend | `backend/phone/router.py` | Binary branch on `/api/phone/ws`, viewer route, status |
| Frontend | `frontend/src/views/phonehub/PhoneScreenMirror.jsx` | Canvas, WebCodecs decode, toolbar, stats |
| Frontend | `frontend/src/lib/phone/h264.js` | Shared SPS → `avc1.PPCCLL` parser |
| Shared | `frontend/src/views/PhoneHub.jsx` | Entry point; keep scrcpy for NectarLink-only devices |

## Non-negotiable constraints

- Every queue is bounded. Drop frames; never delay them.
- Request a keyframe after any sequence gap; throttle requests to one per
  300–500 ms.
- Show only the newest decoded picture, but at least one every 200 ms.
- Never put frames in React state. Draw imperatively to a canvas.
- Never write frames, input, or text to disk, logs, audit rows, or model context.
- Input is accepted only while the session is `streaming` and only from the
  paired device.
- Reuse the existing device token and `phone` permission; reject external
  NectarLink clients exactly as `/api/phone/ws` does.
- Keep the scrcpy fallback until the native path is verified on real devices.

## Input model

Normalized coordinates only: `x`, `y` in 0..1 of the current display. The phone
clamps and converts at injection time. Touch down/move/up, scroll notches, a
fixed key vocabulary, and bounded text.

v1 uses an AccessibilityService: taps, long press, swipes, scroll, keys, and
text work without root. Live drag and independent multi-touch need a shell-uid
injector (Shizuku, root, or ADB) and are a later opt-in. Do not invent a second
input protocol for it.

## Reading order for an implementer

1. [01-architecture.md](../../reference/screen-mirroring/01-architecture.md)
2. [02-capture-android.md](../../reference/screen-mirroring/02-capture-android.md)
3. [03-transport.md](../../reference/screen-mirroring/03-transport.md)
4. [04-render-web.md](../../reference/screen-mirroring/04-render-web.md)
5. [05-input-and-control.md](../../reference/screen-mirroring/05-input-and-control.md)
6. [06-latency-playbook.md](../../reference/screen-mirroring/06-latency-playbook.md)
7. [07-amethyst-integration-plan.md](../../reference/screen-mirroring/07-amethyst-integration-plan.md)
8. [09-verification.md](../../reference/screen-mirroring/09-verification.md)
9. [10-backend-port.md](../../reference/screen-mirroring/10-backend-port.md)

## Verification state

No Android device was attached, no APK was built, and no latency was measured in
Amethyst. Upstream's 22–31 ms glass-to-glass figure is upstream's measurement,
not Amethyst's. Do not mark the feature complete without a physical-device run
following [09-verification.md](../../reference/screen-mirroring/09-verification.md).

## Licensing

NectarLink's Android, desktop, and CLI code is GPL-3.0-or-later; its core is
MPL-2.0; its documentation is CC BY 4.0. Amethyst is MIT.

The project owner confirmed on 2026-12-16 that they own NectarLink or have
permission from its contributors to reuse the code in Amethyst. Direct porting
and relicensing are permitted for this repository, subject to an ADR that records
the basis and preserves copyright notices. Protocol documents under
`docs/reference/screen-mirroring/protocol/` remain CC BY 4.0 with attribution.

## Files to update when the feature lands

- This document and [INDEX.md](../INDEX.md).
- [sections/phone.md](../sections/phone.md) and
  [sections/phone-features.md](../sections/phone-features.md).
- [BACKEND.md](../BACKEND.md) for new routes.
- [FRONTEND.md](../FRONTEND.md) for the new view.
