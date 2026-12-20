# Screen mirroring reference pack

Study of NectarLink's live screen feature, turned into an implementation guide for
Amethyst. Use this pack when an agent needs to build, extend, debug, or review
Amethyst's phone screen mirroring.

## What was studied

- Upstream repository: `/home/wayne/Documents/GitHub/nectarlink`
- Commit: `6f1643517e0c73a621e0b989611f96c1487737ad` (2026-12-14)
- Scope: Android screen capture and encoding, the mirror protocol, PC-side
  decoding and presentation, and input injection.

## Licensing and permission

Amethyst is MIT. NectarLink's desktop, Android, and CLI code is
GPL-3.0-or-later; its core libraries are MPL-2.0; only its documentation is
CC BY 4.0.

The project owner confirmed in this session (2026-12-16) that they own
NectarLink or have permission from its contributors to reuse its code in
Amethyst. Copying and relicensing the relevant parts is therefore permitted for
this repository, subject to recording the basis in an ADR and preserving
copyright notices.

Until that ADR lands, the reference documents still describe a reimplementation
rather than a source copy. The protocol documents under `protocol/` remain
verbatim CC BY 4.0 with attribution.

## Read in this order

| Document | Use it for |
|---|---|
| [01-architecture.md](01-architecture.md) | End-to-end pipeline, roles, lifecycle, where latency comes from |
| [02-capture-android.md](02-capture-android.md) | MediaProjection, VirtualDisplay, MediaCodec, resize, keyframes |
| [03-transport.md](03-transport.md) | WebSocket framing, backpressure, pacing, keyframe arbitration |
| [04-render-web.md](04-render-web.md) | WebCodecs decode, canvas presentation, stats, fallbacks |
| [05-input-and-control.md](05-input-and-control.md) | Touch, scroll, keys, text, multi-touch, AccessibilityService, elevated path |
| [06-latency-playbook.md](06-latency-playbook.md) | The concrete rules that keep glass-to-glass latency low |
| [07-amethyst-integration-plan.md](07-amethyst-integration-plan.md) | Exact files, endpoints, message schemas, milestones, tests |
| [08-file-map.md](08-file-map.md) | Every relevant NectarLink file, what it teaches, symbol anchors |
| [09-verification.md](09-verification.md) | Build, device, latency and regression checks |
| [10-backend-port.md](10-backend-port.md) | Full NectarLink-to-Amethyst backend port spec: state, queues, pacing, routes, tests |
| [protocol/nectarlink-mirror.md](protocol/nectarlink-mirror.md) | Verbatim upstream protocol specification (CC BY 4.0) |
| [protocol/nectarlink-screen-video.md](protocol/nectarlink-screen-video.md) | Upstream decoder/encoder platform notes (CC BY 4.0) |

## Short version

NectarLink's design in one paragraph:

> The phone draws its display into a hardware H.264 encoder's input surface
> through a `VirtualDisplay`. Each access unit goes to the PC as a packet on a
> dedicated stream. The sender keeps a tiny queue; when it overflows it drops
> everything until the next keyframe and asks the encoder for one. The PC decodes
> every contiguous packet, but converts and shows only the newest picture. A
> byte-per-packet report lets the sender stop when it is more than 250 ms ahead.
> Input comes back as normalized coordinates and is injected by the phone.
> Measured glass-to-glass latency on a LAN is 22–31 ms at 1080p60.

Amethyst already has most of the transport and decode scaffolding for a very
similar feature: the native phone camera pipeline. It runs
`MediaCodec` H.264 on Android, pushes binary packets over the existing phone
WebSocket, relays them from FastAPI, and decodes them with WebCodecs in the
browser. Screen mirroring should extend that proven path rather than introduce
WebRTC, scrcpy, or a new native desktop window.

## Current Amethyst state

- `POST /api/phone/mirror` launches an external `scrcpy` window over USB/ADB.
  That is the existing "Mirror phone" action.
- The native companion has no live screen capture and no AccessibilityService.
- The native companion camera already proves the pattern:
  `NativeWebcamController.java` → `/api/phone/ws` → `backend/remote/camera.py`
  → `/api/remote/phone-camera/ws?mode=h264` → `VideoDecoder` in
  `PhoneHub.jsx`.

The plan in [07-amethyst-integration-plan.md](07-amethyst-integration-plan.md)
reuses those seams. It does not require replacing the scrcpy fallback.

## Non-goals and honesty

- These documents were produced by reading source and protocol documentation.
  No Android device was attached, no APK was built, and no latency measurement
  was taken in Amethyst.
- Anything described as "working" upstream is upstream's claim or upstream's
  measured number, not Amethyst verification.
- Do not mark Amethyst screen mirroring complete without a physical-device run
  following [09-verification.md](09-verification.md).

## Licensing rules for agents

1. Do not copy NectarLink Kotlin, Java, Rust, C++, or QML source into Amethyst.
2. You may reimplement the protocol and the techniques described here. Protocol
   facts are not copyrightable; the copied documents are CC BY 4.0.
3. Keep the attribution header on files under `protocol/`.
4. If a future decision changes Amethyst's license or adds a GPL/MPL component,
   record it as an ADR before copying any upstream code.
5. Never use NectarLink's name or logo to describe Amethyst's feature.
