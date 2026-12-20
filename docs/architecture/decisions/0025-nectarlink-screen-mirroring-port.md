# ADR-0025: NectarLink Screen Mirroring Port and Relicensing Basis

## Status

Accepted.

## Context

Amethyst's Phone Hub requires low-latency live phone screen mirroring over the existing paired WebSocket (`/api/phone/ws`) without spawning an external `scrcpy` window over USB/ADB.

The design and protocol semantics are derived from NectarLink (pinned at commit `6f1643517e0c73a621e0b989611f96c1487737ad`, 2026-12-14), whose upstream components are licensed under GPL-3.0-or-later (Android/desktop/CLI), MPL-2.0 (core), and CC BY 4.0 (protocol docs), whereas Amethyst is MIT.

## Decision

1. **Relicensing basis:** On 2026-12-16, the project owner confirmed ownership/contributor permission to directly port and relicense NectarLink screen-mirroring code into Amethyst under Amethyst's MIT license. Original copyright and attribution notices are preserved in ported modules. Protocol reference docs under `docs/reference/screen-mirroring/protocol/` remain CC BY 4.0 with attribution.
2. **Backend relay (`backend/phone/screen.py`):** Port NectarLink's bounded queue (`QUEUE = 8`), drop-to-keyframe, `skip_to_keyframe`, 500 ms keyframe arbitration, byte-count ack pacing (200–250 ms), and 5 s timeout watchdog into `ScreenHub` over WebSocket.
3. **Wire format:** Use message-framed WebSocket binary packets (`0x05 | flags(1) | seq(u32_be) | time_us(u64_be) | Annex B payload`) and JSON control (`screen_*`).
4. **Scope:** v1 supports one viewer per device, video-only (`h264`), session `0`, and keeps the existing `scrcpy` fallback for non-companion devices.

