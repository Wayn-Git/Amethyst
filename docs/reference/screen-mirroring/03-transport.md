# Transport for Amethyst

Amethyst should not add QUIC or WebRTC for v1. It already has a low-latency
binary path used by the phone camera:

- Android `AmethystPhoneSocket` (RFC 6455 client, `TCP_NODELAY`)
- host `WS /api/phone/ws`
- host relay `WS /api/remote/phone-camera/ws?mode=h264`
- browser `VideoDecoder`

Screen mirroring reuses that path with a new binary type and stricter
backpressure.

## Message channels

Three logical channels share two WebSockets.

| Direction | Socket | Kind | Purpose |
|---|---|---|---|
| phone → host | `/api/phone/ws` | binary `0x05` | Screen access units |
| phone → host | `/api/phone/ws` | text | Screen state, config, errors |
| host → phone | `/api/phone/ws` | text | Start, stop, keyframe request, ack |
| browser ↔ host | `/api/phone/screen/ws` | text + binary | Viewer session and media fan-out |

The browser never talks to the phone directly. The backend is the hub.

## Binary frame format

One WebSocket binary message = one encoded access unit.

```
offset  size  field
0       1     type     0x05 = screen video
1       1     flags    bit 0 = keyframe, bit 1 = config (unused if config is text)
2       4     seq      uint32 big-endian, wraps
6       8     timeUs   uint64 big-endian, capture time in microseconds
14      n     payload  Annex B access unit
```

Why a sequence number: WebSocket over TCP does not lose messages, but the host
may intentionally drop frames under load. The sequence lets the viewer detect a
gap and wait for a keyframe. It also feeds drop-rate statistics.

Why a timestamp: measure queue age and end-to-end latency without trusting the
phone's wall clock. Only differences matter.

Config is better as a text message so it is easy to log and debug:

```json
{"type":"screen_config","codec":"h264","width":1080,"height":2400,"rotation":0,"session":0}
```

Send it before the first frame and after every resize or rotation. Cache it in
the hub.

## Control messages

Host → phone (text on `/api/phone/ws`):

```json
{"type":"screen_start","maxSize":1920,"fps":60,"bitrate":8000000,"audio":false}
{"type":"screen_stop"}
{"type":"screen_keyframe"}
{"type":"screen_ack","bytes":123456}
```

Phone → host:

```json
{"type":"screen_state","state":"starting"}
{"type":"screen_state","state":"streaming","width":1080,"height":2400}
{"type":"screen_state","state":"denied"}
{"type":"screen_state","state":"ended","reason":"user_stopped"}
{"type":"screen_config","codec":"h264","width":1080,"height":2400,"rotation":0}
{"type":"screen_error","code":"ENCODER_FAILED","message":"..."}
```

Viewer ↔ host (text on `/api/phone/screen/ws`):

```json
{"type":"screen_start","device":"<id>"}
{"type":"screen_stop"}
{"type":"screen_keyframe"}
{"type":"screen_stats","fps":58,"dropped":3,"decodeMs":4.2}
```

## Hub design

Create `backend/phone/screen.py` with one `ScreenHub` object.

State per device:

- `state`: idle, starting, streaming, ended
- `config`: latest config message
- `keyframe`: latest keyframe payload, if any
- `subscribers`: set of viewer sockets
- `seq`, `last_keyframe_request`
- `bytes_sent`, `bytes_acked` (pacing)

Rules:

1. Only one phone capture per device. A second start while streaming returns the
   current state instead of starting a second encoder.
2. Only one active viewer per device for v1. A second viewer receives a clear
   `screen_busy` error. Fan-out is a later feature; if added, a new subscriber
   must receive config plus the cached keyframe.
3. The hub never stores frames after the session ends. No recording, no disk.
4. Unknown message types are ignored. Invalid payloads close the viewer socket
   with a policy code.

## Backpressure

There are three queues, and all of them must be bounded.

### Phone encoder → socket writer

Bounded queue, depth 4 (8 if pacing is active). On overflow:

- drop the frame;
- set `resyncing = true`;
- request a sync frame from `MediaCodec`;
- drop all delta frames until a keyframe is queued.

### Host phone socket → viewer socket

Do not call `await websocket.send_bytes()` directly from the phone socket reader.
A slow viewer would block the phone reader and then the phone writer. Instead:

- one `asyncio.Queue(maxsize=8)` per viewer;
- a sender task drains it;
- when full, drop delta frames and mark the viewer as needing a keyframe;
- never drop config or keyframe packets;
- send at most one keyframe request per 500 ms.

### Browser decode queue

Cap `VideoDecoder.decodeQueueSize`. When it exceeds 3, drop delta frames and
request a keyframe. Never drop keyframes.

## Pacing over TCP

TCP will happily buffer megabytes of video. A naive sender can be seconds ahead
even though every individual `send()` returns quickly.

Use an application-level ack:

1. The phone counts bytes of screen packets written.
2. The host sends `{"type":"screen_ack","bytes":N}` every 200–250 ms, where `N`
   is bytes received since the last ack.
3. The phone computes `inFlight = written - acked`.
4. If `inFlight > bitrate / 8 * 0.25` (250 ms of video), pause sending until the
   next ack.
5. The pause also measures throughput; use it to lower the requested bitrate if
   it stays below target.

This mirrors NectarLink's `Pacer` and its 250 ms `MAX_LAG`, without QUIC
per-packet reports. Acking by byte count is enough at WebSocket rates.

## Keyframe arbitration

Keyframe requests can arrive from the viewer, the hub, and the phone's own
resync logic. Without arbitration, a keyframe storm can consume the whole
bitrate.

Centralize arbitration on the phone:

- keep `lastKeyframeAt`;
- ignore requests within 300 ms of the last keyframe or the last request;
- always honor the first request after a sequence gap or reconnect;
- reset the timer when the encoder restarts.

The host must also ignore requests while it has no viewer.

## Session end reasons

Use stable codes so the UI can explain what happened:

| Code | Meaning |
|---|---|
| `user_stopped` | Phone user pressed Stop or revoked capture |
| `viewer_stopped` | Desktop closed the mirror |
| `link_lost` | WebSocket or network dropped |
| `encoder_failed` | MediaCodec could not start or crashed |
| `capture_failed` | MediaProjection refused or ended |
| `permission_denied` | Phone or device toggle refused |
| `timeout` | No frames for 5 seconds |

On any end: stop the encoder, release the projection, clear the hub, and send a
final `screen_state` to the viewer.

## Security

- Reuse the existing device token and `phone` permission.
- Reject external NectarLink clients exactly as `/api/phone/ws` does.
- Screen data is never written to disk, logs, audit rows, or model context.
- Input is only accepted while a session is streaming, and only from the same
  paired device.
- The viewer socket requires the same local-or-paired authorization as other
  `/api/phone/*` routes.
