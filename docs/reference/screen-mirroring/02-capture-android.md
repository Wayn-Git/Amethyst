# Android capture and encode

This is the source half of the pipeline: turn the phone's display into an H.264
Annex B stream with the least possible latency. The upstream implementation is
`android/app/src/main/kotlin/app/nectarlink/android/mirror/ScreenEncoder.kt` and
`MirrorService.kt` in `/home/wayne/Documents/GitHub/nectarlink`.

## 1. Consent and foreground service

Android will not share the screen without both a user consent token and a
foreground service.

```xml
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

<service
    android:name=".ScreenCaptureService"
    android:exported="false"
    android:foregroundServiceType="mediaProjection" />
```

Flow:

1. Activity calls `MediaProjectionManager.createScreenCaptureIntent()` and
   receives `resultCode` + `data`.
2. Start the foreground service with those extras **before** calling
   `getMediaProjection()`.
3. In the service, call `startForeground()` with
   `FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION` and a notification that has a Stop
   action.
4. `manager.getMediaProjection(resultCode, data)`.
5. Register a `MediaProjection.Callback`. Android 14 and later require it, and
   it fires when the user stops sharing from the system UI.
6. Start capture only after the projection is live.

Rules learned upstream:

- A consent token is single-use. Reusing it after a stop fails.
- The service must enter the foreground quickly or Android throws
  `ForegroundServiceDidNotStartInTimeException`.
- If the projection cannot start, post a visible failure and stop the service;
  do not leave an empty foreground notification.
- Stop everything when the user revokes capture: encoder, virtual display,
  stream, and any screen-power changes.

## 2. Virtual display

The display is mirrored into the encoder's input surface. No CPU copy is needed.

```java
MediaCodec codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
Surface input = codec.createInputSurface();
codec.start();

VirtualDisplay display = projection.createVirtualDisplay(
    "AmethystScreen",
    width, height, densityDpi,
    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
    input, null, null);
```

`width` and `height` are the encoder's size, not necessarily the panel's size.
Scale the panel's longer side down to the requested `maxSize`, then round each
side down to a multiple of 16. Upstream defaults: `maxSize = 1920`,
`fps = 60`, `bitrate = 8_000_000`.

Hardware encoders have their own limits. Check
`codec.getCodecInfo().getCapabilitiesForType(mime).getVideoCapabilities()` and:

- call `isSizeSupported(width, height)`;
- respect `getWidthAlignment()` and `getHeightAlignment()`;
- if unsupported, scale down while preserving aspect ratio until it fits.

Upstream's `EncoderSize.kt` walks the long side down in 16 px steps and returns
the first supported size. A real example: a tablet whose H.264 encoder accepts at
most 1920×1088 cannot take a 1920×1200 screen; scale to 1728×1088 rather than
failing the session.

## 3. Encoder format

These values matter; they are the difference between a mirror and a video call.

| Key | Value | Why |
|---|---|---|
| `KEY_COLOR_FORMAT` | `COLOR_FormatSurface` | Zero-copy input from the virtual display |
| `KEY_BIT_RATE` | 8 Mbit/s balanced; 20 Mbit/s sharper; 4 Mbit/s smoother | Quality ladder |
| `KEY_FRAME_RATE` | 60 | Match the display; lower only for slow links |
| `KEY_I_FRAME_INTERVAL` | 10 seconds | Periodic recovery; explicit requests cover the rest |
| `KEY_REPEAT_PREVIOUS_FRAME_AFTER` | 100_000 µs | A still screen still produces a picture, so the viewer is not stale |
| `KEY_PRIORITY` | 0 | Real time |
| `KEY_MAX_B_FRAMES` | 0 (API 29+) | B-frames add reorder delay |
| `KEY_LATENCY` | 1 (API 30+) | Low-latency encoder mode |
| `KEY_LOW_LATENCY` | 1 (API 30+) | Same idea on newer platform versions |
| `KEY_OPERATING_RATE` | `fps` | Tell the encoder the real rate |
| `KEY_COLOR_STANDARD` | `COLOR_STANDARD_BT709` | What the viewer assumes |
| `KEY_COLOR_RANGE` | `COLOR_RANGE_LIMITED` | Video range, not full range |
| `KEY_COLOR_TRANSFER` | `COLOR_TRANSFER_SDR_VIDEO` | SDR |

Do not enable B-frames. Do not choose a software encoder when a hardware one is
available. Upstream explicitly rejects `OMX.google.*` and `c2.android.*` names
when deciding whether HEVC or AV1 is usable; a software encoder drains the
battery and misses frames.

## 4. Output loop

```java
MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
byte[] parameterSets = new byte[0];

while (running) {
    int index = codec.dequeueOutputBuffer(info, 10_000);
    if (index == MediaCodec.INFO_TRY_AGAIN_LATER) continue;
    if (index < 0) continue;

    byte[] data = copyOutput(codec, index, info);
    codec.releaseOutputBuffer(index, false);

    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
        parameterSets = data;          // SPS/PPS, sent with every keyframe
        continue;
    }
    if (data.length == 0) continue;

    boolean key = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0;
    byte[] accessUnit = key ? concat(parameterSets, data) : data;
    stream.send(key ? KEYFRAME : FRAME, info.presentationTimeUs, accessUnit);
}
```

Why parameter sets are repeated: the viewer may join late, may reconnect, or may
have flushed its decoder. A keyframe that carries SPS/PPS can always be decoded
from scratch.

`presentationTimeUs` is the capture timestamp. It is not wall-clock time; only
differences are meaningful. Send it with every packet so the viewer can measure
queueing and end-to-end delay.

## 5. Config packet

Before the first frame, and after any size, rotation, or codec change, send a
config packet:

```json
{"codec":"h264","width":1080,"height":2400,"session":0}
```

Upstream encodes this as CBOR and sends it as packet kind 0 on the video stream.
The viewer must not decode frames until it has a config packet, and must reset
its decoder when the config's width or height changes.

Order matters:

1. New encoder starts.
2. Config packet.
3. Keyframe.
4. Delta frames.

Never send a frame in the old size after the new config.

## 6. Rotation and resize

Two approaches exist:

- Upstream listens to `DisplayManager.DisplayListener` for
  `onDisplayChanged(DEFAULT_DISPLAY)`, compares the current panel size with the
  encoded size, and restarts the encoder.
- Android 14+ exposes `MediaProjection.Callback.onCapturedContentResize(width,
  height)`, which is the cleaner signal, including for partial-screen capture.

Restart procedure:

1. Stop dequeuing and stop the old encoder.
2. Release its input surface.
3. Create a new encoder at the new size.
4. Resize the virtual display and set its new surface.
5. Send config, then a keyframe.

Upstream resizes the existing `VirtualDisplay` and swaps its surface rather than
recreating the display, which avoids a visible black gap. Either way, the first
frame of the new encoder must be a keyframe.

Rotation also changes the reported `width`/`height`. The input coordinate system
is resolved by the phone at injection time, so the viewer does not have to
transform old touch coordinates; it only needs the new config for rendering.

## 7. Keyframe requests

The viewer requests a keyframe when:

- it joins and has no keyframe;
- a sequence gap breaks the reference chain;
- its decode queue overflows;
- it was hidden and becomes visible again;
- it switches decoder devices.

On Android, request one from the encoder:

```java
Bundle params = new Bundle();
params.putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0);
codec.setParameters(params);
```

Throttle requests. Upstream's `KeyframeAsks.kt` prevents a viewer that keeps
asking from making the encoder produce nothing but keyframes. A reasonable
minimum interval is 300–500 ms.

## 8. Sender-side backpressure

This is the most important non-obvious part.

A `MediaCodec` output loop that writes straight to a socket will block when the
network is slow. The encoder's output queue then fills, and latency grows without
bound: the user moves a finger and sees the result seconds later.

Upstream's rule:

- Keep at most 4 packets queued (8 when pacing is active).
- If the queue is full, drop the frame.
- After a drop, enter `resyncing`: drop every subsequent delta frame.
- Ask the encoder for a keyframe.
- Leave `resyncing` only when a keyframe is queued.

The sender never waits for the network. It drops pictures, never delays them.

Amethyst's phone WebSocket writer must implement the same rule. The socket's
`OutputStream.write` can block; therefore the encoder thread must only enqueue to
a bounded queue, and a separate writer thread performs the blocking write. On
overflow, the producer drops and requests a keyframe.

## 9. Lifecycle and failure handling

Stop and clean up on all of these:

- user presses Stop in the notification;
- user stops sharing in the system UI (`MediaProjection.Callback.onStop`);
- viewer sends stop;
- viewer disconnects;
- encoder throws;
- service is destroyed;
- app process dies.

Cleanup order:

1. Mark the session ended.
2. Stop the encoder loop.
3. Release the encoder and input surface.
4. Release the virtual display.
5. Stop the projection.
6. Restore screen power and stay-awake changes.
7. Remove the foreground notification.

Never let a dead projection keep a foreground service alive.

## 10. What not to do

- Do not capture with `screencap` in a loop. It is a full-resolution PNG encode
  per frame over ADB; latency is hundreds of milliseconds and CPU cost is high.
- Do not use MJPEG for live full-screen mirroring. It is fine for a thumbnail
  preview, not for interaction.
- Do not base64-encode frames into JSON. It adds 33% size and copies.
- Do not encode at 4K by default. Start at 1920 and scale down on trouble.
- Do not use the software H.264 encoder when hardware exists.
- Do not hold `MediaProjection` across sessions. Obtain a new consent token each
  time, unless the user has explicitly configured a trusted automation path.
- Do not log frames, pixels, or text typed into the phone.
