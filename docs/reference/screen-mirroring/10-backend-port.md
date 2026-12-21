# Backend port specification

How to build Amethyst's screen-mirroring backend from NectarLink's implementation.
This is a specification, not code. No backend module or test was added with this
document.

## Permission and provenance

The project owner confirmed on 2026-12-16 that they own NectarLink or have
permission from its contributors to reuse the code in Amethyst. Direct porting
and relicensing are permitted for this repository. Record the basis in an ADR
before the first copied file lands, and preserve the original copyright and
license notices.

Upstream pin: NectarLink commit `6f1643517e0c73a621e0b989611f96c1487737ad`
(2026-12-14).

## What "backend" means here

NectarLink has no backend directory. Its mirroring backend is split across:

- `core/nectarlink-core/src/mirror.rs` — sender/receiver stream state, queues,
  pacing, end reasons.
- `core/nectarlink-protocol/src/video.rs` — packet framing and validation.
- `android/.../mirror/ScreenEncoder.kt` — capture and encode.
- `android/.../mirror/MirrorService.kt` — session lifecycle and consent.
- `android/.../mirror/KeyframeAsks.kt` — 500 ms keyframe throttle.
- `desktop/app/src/mirror.rs` — viewer decode gate and newest-frame display.

Amethyst's backend is a Python FastAPI relay. The correct port is therefore the
**sender queue, packet validation, pacing, and session state** into a
`ScreenHub`, not a copy of the Rust desktop app. The phone still captures and
encodes; the browser still decodes.

## Port map

| NectarLink source | Amethyst target | What to port |
|---|---|---|
| `mirror.rs` `MirrorStream::send` | `backend/phone/screen.py` | Bounded queue, drop-to-keyframe, resync flag |
| `mirror.rs` `Pacer` | `ScreenHub` ack accounting | 250 ms in-flight bound, round-trip estimate |
| `mirror.rs` `skip_to_keyframe` | viewer queue drain | Drop packets before a queued keyframe |
| `mirror.rs` `MirrorEndReason` | `ScreenHub.end_reason` | Stable end codes |
| `video.rs` `video_packet_header` | binary parser | Header validation and 8 MiB cap |
| `video.rs` `read_video_packet` | binary parser | Reject short, bad-kind, oversized packets |
| `KeyframeAsks.kt` | `ScreenHub.request_keyframe` | One request per 500 ms |
| `MirrorService.kt` | phone text messages | start, stop, state, config, error |
| `desktop/app/src/mirror.rs` `DecodeGate` | viewer/browser | Sequence-gap policy; browser owns decode |
| `desktop/app/src/mirror.rs` presentation | `PhoneScreenMirror.jsx` | Show newest frame, at least every 200 ms |

Do not port the Qt window, the Rust decoder, or the Android UI. Those are
desktop and phone concerns, not the Python relay.

## Wire format decision

NectarLink uses a length-prefixed stream packet:

```text
u32 length | u8 kind (0 config, 1 frame, 2 keyframe) | u64 time_us | data
```

Amethyst uses one WebSocket binary message per access unit:

```text
u8  type = 0x05 | u8 flags | u32 seq | u64 time_us | Annex B access unit
```

Keep the Amethyst header for v1. WebSocket already delimits messages, and the
sequence number is required to detect intentional host-side drops. Map the
NectarLink kinds to flags:

| NectarLink kind | Amethyst flags |
|---|---|
| `Config` | text `screen_config`, not binary |
| `Frame` | `flags = 0` |
| `Keyframe` | `flags = 1` |

If the phone code is copied rather than reimplemented, change only the framing
function. The queue, validation, and pacing logic do not depend on the header.

## State model

One `ScreenSession` per paired device:

```text
idle -> starting -> streaming -> ended
         |              |
         +---- denied --+
         +---- timeout --+
```

| Field | Type | Meaning |
|---|---|---|
| `device_id` | str | Paired phone |
| `state` | enum | `idle`, `starting`, `streaming`, `ended` |
| `config` | dict or None | Latest `screen_config` |
| `keyframe` | bytes or None | Latest complete keyframe payload |
| `last_seq` | int or None | Last accepted sequence number |
| `needs_keyframe` | bool | Drop deltas until the next keyframe |
| `phone_sender` | callable or None | `websocket.send_text` for the phone |
| `viewer` | WebSocket or None | One viewer for v1 |
| `outbox` | bounded deque | Frames and control messages for the viewer |
| `last_frame_at` | monotonic float | Timeout watchdog |
| `last_keyframe_request` | monotonic float | 500 ms throttle |
| `unacked_bytes` | int | Bytes forwarded since the last ack |
| `last_ack_at` | monotonic float | 200–250 ms ack cadence |
| `dropped` | int | Delta frames dropped |
| `seq_gaps` | int | Detected sequence gaps |

Invariants:

1. At most one phone capture and one viewer per device.
2. A second viewer gets `screen_error` code `screen_busy` and is closed.
3. A second start while streaming does not start a second encoder.
4. No frame is stored after the session ends.
5. Every queue is bounded.
6. Config and keyframes are never dropped to make room for deltas.

## Phone socket handling

Modify `/api/phone/ws` to branch on frame type. Today the loop only calls
`receive_text()`, so binary screen packets would be rejected or ignored.

```text
message = await websocket.receive()
if message is disconnect: break
if message.bytes:
    await hub.handle_phone_binary(device.id, message.bytes)
    continue
raw = message.text
if raw is None: continue
msg = json.loads(raw)
if msg.type startswith "screen_":
    await hub.handle_phone_text(device.id, msg)
    continue
... existing ping, command_result, events handling ...
```

On accept, register the sender:

```text
hub.phone_connected(device.id, websocket.send_text)
```

On close, clear only if this socket is still the current one:

```text
if _phone_sockets.get(device.id) is websocket:
    _phone_sockets.pop(device.id, None)
    hub.phone_disconnected(device.id)
```

Do not route screen media through the durable command queue. Commands expire
after 60 seconds and are polled; media needs a live socket.

## Phone text messages

Whitelist and validate every field. Reject unknown states and out-of-range
sizes. Never log text payloads beyond codes and counters.

| Type | Fields | Action |
|---|---|---|
| `screen_state` | `state` | Update state; broadcast to viewer |
| `screen_config` | `codec`, `width`, `height`, `rotation`, `session` | Cache, reset sequence, broadcast |
| `screen_error` | `code`, `message` | Broadcast, then end if fatal |

State rules:

- `starting`: keep waiting; no frames forwarded until streaming or a keyframe.
- `streaming`: set `last_frame_at`; broadcast.
- `denied`: end with `permission_denied`.
- `ended`: use the supplied `reason` if it is in the whitelist; else `user_stopped`.
- Unknown state: ignore the message and count a protocol error.

Config rules:

- `codec` must be `h264` or `h265`; Amethyst v1 accepts `h264`.
- `width` and `height` must be 1..8192.
- `rotation` must be 0, 90, 180, or 270.
- `session` must be 0 for v1.
- On a config change, clear `last_seq`, set `needs_keyframe = True`, and ask for
  a keyframe. The encoder restarted.

## Binary frame handling

```text
if len(data) < 14: reject
if data[0] != 0x05: ignore (other binary types belong to other features)
if len(data) > 14 + 8 MiB: reject
flags = data[1]
key = flags & 0x01
seq = u32_be(data[2:6])
time_us = u64_be(data[6:14])
payload = data[14:]
if payload is empty: reject
if state not in (starting, streaming): ignore
if last_seq is not None and seq != (last_seq + 1) & 0xffffffff:
    seq_gaps += 1
    needs_keyframe = True
last_seq = seq
if needs_keyframe and not key:
    dropped += 1
    request_keyframe()
    return
if key:
    needs_keyframe = False
    keyframe = payload
last_frame_at = now
forward(data)
```

Important details:

- Update `last_seq` even for a dropped delta. Otherwise every later frame looks
  like a new gap.
- Validate the size **before** copying or forwarding.
- Keep `keyframe` as the full access unit, including SPS/PPS.
- Never parse the H.264 payload in the relay. Flags come from the phone.
- An unknown binary type must be ignored, not treated as a protocol error; the
  same socket also carries camera and audio types.

## Viewer socket handling

Add `WS /api/phone/screen/ws`.

Authorization:

- Call `socket_allowed(scope, "phone")`.
- Local sockets may pass `?device=<id>`.
- A paired control device may only open its own device id.
- Re-read the device row and reject revoked or missing devices.
- Close with 1008 on failure, before accepting.

Lifecycle:

```text
if viewer exists: send screen_busy; close; return
attach viewer
send current screen_state
if config: send screen_config
if keyframe: send binary keyframe
start reader task and writer task
wait for either to finish
cancel the other
detach viewer
send screen_stop to phone with reason viewer_stopped
```

Viewer text messages:

| Type | Action |
|---|---|
| `screen_start` | Validate parameters; if idle, send `screen_start` to phone |
| `screen_stop` | Send `screen_stop` to phone; end with `viewer_stopped` |
| `screen_keyframe` | Request a keyframe, throttled |
| `screen_stats` | Ignore; viewer-side telemetry only |

Start parameters:

```json
{"type":"screen_start","maxSize":1920,"fps":60,"bitrate":8000000,"audio":false}
```

Bounds: `maxSize` 240..4096, `fps` 1..120, `bitrate` 100_000..50_000_000,
`audio` must be `false` for v1.

## Viewer queue and drop policy

NectarLink uses a depth-4 queue (depth 8 when paced) and drops to a keyframe
when it overflows. The relay needs the same behavior for the viewer direction:

- Queue depth: 8 media items.
- On delta overflow: drop the delta, set `needs_keyframe`, request one keyframe.
- On keyframe: make room by removing the oldest delta, then enqueue.
- On control: enqueue; remove a delta if the queue is full.
- Never block the phone reader on a slow viewer.
- Never call `await viewer.send_bytes()` from the phone reader. A separate
  writer task drains the queue.

NectarLink's `skip_to_keyframe` rule also applies: when a keyframe is queued,
everything before it is useless. Drop queued deltas so the keyframe is sent
first.

## Pacing over WebSocket

NectarLink reports one byte per received packet on a QUIC stream and holds video
when the oldest unreported packet is more than 250 ms older than a round trip.
WebSocket over TCP has no per-packet reports, so use a byte-count ack:

1. Count bytes received from the phone for the screen stream.
2. Every 200–250 ms, send `{"type":"screen_ack","bytes":N}` to the phone.
3. The phone computes `inFlight = written - acked`.
4. If `inFlight > bitrate / 8 * 0.25`, pause sending until the next ack.
5. Use the pause to estimate throughput and lower the requested bitrate if it
   stays below target.

Do not ack on `send()` return alone; it only means the kernel accepted the bytes.
For v1, acking received bytes bounds the phone-to-host leg. The host-to-viewer
leg is bounded separately by the depth-8 viewer queue and its drop policy. Record
the remaining gap between those two legs as a known limitation.

## Keyframe arbitration

Three sources can request a keyframe: viewer, relay resync, and phone encoder.
Centralize throttling:

- At most one request per 500 ms.
- Always allow the first request after a start, reconnect, or config change.
- Reset the timer when the encoder restarts.
- Ignore requests when no viewer is attached.
- Never request a keyframe for every dropped delta; that creates a keyframe
  storm and makes latency worse.

This matches NectarLink's `KeyframeAsks` 500 ms interval.

## Session end

Use stable codes:

| Code | Meaning |
|---|---|
| `user_stopped` | Phone user pressed Stop or revoked capture |
| `viewer_stopped` | Desktop closed the mirror |
| `link_lost` | Phone WebSocket dropped |
| `encoder_failed` | MediaCodec failed |
| `capture_failed` | MediaProjection refused or ended |
| `permission_denied` | Consent or device toggle refused |
| `timeout` | No frames for 5 seconds |
| `replaced` | A new session took the slot |
| `bad_packet` | Unparseable or impossible packet |

On end:

1. Set state `ended`.
2. Clear `keyframe`, `last_seq`, and resync flags.
3. Stop the timeout watchdog.
4. Send a final `screen_state` to the viewer.
5. Send `screen_stop` to the phone unless the phone ended it.
6. Leave the viewer attached until its writer flushes, then detach.

## Timeout watchdog

Start one task per active session:

```text
every 1 s:
    if state == streaming and now - last_frame_at > 5 s:
        end(timeout)
```

Cancel it on stop. Do not run a watchdog per viewer or per frame.

## Authorization and privacy

- Reuse the `phone` permission and the existing device token.
- Add capability rules:
  - `WS /api/phone/screen/ws` → `phone`
  - `GET /api/phone/screen/status` → `phone`
- Reject external NectarLink clients exactly as `/api/phone/ws` does.
- No recording, no disk writes, no frame or input logging.
- Input is accepted only while `streaming` and only from the same viewer.
- A second viewer is refused; do not silently fan out in v1.

## API surface to add

| Method | Path | Purpose |
|---|---|---|
| `WS` | `/api/phone/screen/ws?device=<id>` | Viewer control and media |
| `GET` | `/api/phone/screen/status?device=<id>` | State, config, stats |
| `POST` | `/api/phone/screen/stop?device=<id>` | Local force stop (optional) |

The existing `GET /api/phone/screen/snapshot` and `/screen/stream` are the ADB
JPEG fallback. Do not remove them; keep them for non-companion devices.

## Tests to write

Backend unit and integration tests:

1. Start/stop lifecycle through both WebSockets.
2. Second viewer is refused with `screen_busy`.
3. A second start while streaming does not send a second start to the phone.
4. Config is cached and replayed to a reconnecting viewer.
5. Keyframe is cached and replayed.
6. Delta frames are dropped when the viewer queue is full.
7. A gap triggers one keyframe request, then deltas are dropped until a keyframe.
8. Keyframe requests are throttled to 500 ms.
9. Ack accounting resets after `screen_ack`.
10. Non-`0x05` binary is ignored.
11. Oversized and short packets are rejected.
12. Unauthorized viewer is closed with 1008.
13. Revoked device loses access on the next message.
14. Phone disconnect ends the session with `link_lost`.
15. Final `screen_state` reaches the viewer before close.

Use `tests/test_phone_bridge.py` for socket fixtures and add
`tests/test_phone_screen_hub.py` for the hub.

## Port order

1. Add the ADR recording the relicensing permission.
2. Copy or port `video.rs` validation into a small parser module.
3. Port `MirrorStream` queue semantics into `ScreenHub`.
4. Add the phone binary branch and text messages.
5. Add the viewer route and writer task.
6. Add ack pacing and the timeout watchdog.
7. Add tests before wiring the frontend.
8. Only then add the browser decoder and Android encoder.

## Differences that must stay deliberate

| NectarLink | Amethyst | Reason |
|---|---|---|
| QUIC per-packet reports | Byte-count WebSocket acks | No QUIC in Amethyst |
| Length-prefixed stream | Message-framed WebSocket | One access unit per message |
| CBOR config | JSON text | Easier to log and debug |
| `mirror.*` control names | `screen_*` names | Existing companion conventions |
| Qt viewer | Browser canvas | Electron and web share one path |
| Audio stream | Deferred | v1 is video only |
| App windows | Deferred | Session 0 only |

If a future change adopts NectarLink's exact wire format, update this table and
the binary parser together. Do not run two incompatible framings on one socket.
