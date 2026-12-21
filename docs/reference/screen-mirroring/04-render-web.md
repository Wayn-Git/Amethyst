# Browser decode and presentation

Amethyst already decodes H.264 from the phone camera with WebCodecs in
`frontend/src/views/PhoneHub.jsx` (the `phoneCamMeta.codec === 'h264'` branch).
Reuse that shape for screen mirroring. Do not introduce a video element, MSE, or
a React state update per frame.

## Decoder setup

```js
const decoder = new VideoDecoder({
  output(frame) {
    draw(frame);          // draw immediately; no setState per frame
    frame.close();
  },
  error() { configured = false; },
});

// First keyframe carries SPS/PPS. Derive the codec string from the SPS NAL.
const codec = parseAvcCodecString(annexB);   // e.g. "avc1.640028"
const support = await VideoDecoder.isConfigSupported({
  codec,
  optimizeForLatency: true,
  hardwareAcceleration: 'prefer-hardware',
});
if (!support.supported) throw new Error('H.264 decode unsupported');
decoder.configure({ codec, optimizeForLatency: true });
```

`parseAvcCodecString` scans Annex B start codes for NAL type 7 (SPS) and formats
`avc1.PPCCLL` from bytes 1–3 of the SPS payload. The existing camera branch has a
working implementation; keep one shared helper rather than a second copy.

## Decode gating

```js
onmessage = (event) => {
  const bytes = new Uint8Array(event.data);
  if (bytes[0] !== 0x05) return;          // not screen video
  const flags = bytes[1];
  const key = (flags & 0x01) !== 0;
  const seq = readU32(bytes, 2);
  const payload = bytes.subarray(14);

  if (!configured) {
    if (!key) return;                     // wait for a decodable start
    configureFromKeyframe(payload);
  }
  if (lastSeq !== null && seq !== lastSeq + 1) {
    needsKeyframe = true;
  }
  lastSeq = seq;
  if (needsKeyframe && !key) return;
  if (key) needsKeyframe = false;
  if (decoder.decodeQueueSize > 3 && !key) return;

  decoder.decode(new EncodedVideoChunk({
    type: key ? 'key' : 'delta',
    timestamp: performance.now() * 1000,
    data: payload,
  }));
};
```

The `decodeQueueSize > 3` guard is not cosmetic. Without it, a slow tab builds
seconds of queued frames and the picture lags the pointer.

## Drawing

```js
function draw(frame) {
  const canvas = canvasRef.current;
  const w = frame.displayWidth || frame.codedWidth;
  const h = frame.displayHeight || frame.codedHeight;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  ctx.drawImage(frame, 0, 0, w, h);
  frames++;
}
```

- Keep the canvas backing size equal to the video size. Let CSS do
  `object-fit: contain` and the device-pixel-ratio scaling.
- Do not call `canvas.toDataURL()`, `getImageData()`, or any readback per frame.
- Do not put the frame into React state. Use refs and imperative drawing.
- On resize/config change, update canvas size once; the decoder handles the new
  coded size.
- For rotation, the decoder's output is already in the encoded orientation.
  Apply rotation only if the phone sends an explicit rotation field that differs
  from the encoded dimensions. Prefer sending rotated dimensions and no canvas
  transform.

## Stats

Keep a small HUD driven by a 1-second timer, not by every frame:

- received fps;
- dropped deltas;
- decode queue size;
- average decode time (measure around `decode()` is not reliable for async
  output; instead count frames and use `requestVideoFrameCallback` on a hidden
  video element, or just report fps and queue size);
- round-trip time from the `screen_ack` cadence.

Expose the same numbers through `{"type":"screen_stats",...}` so the desktop can
show them without opening devtools.

## Fallbacks

| Situation | Fallback |
|---|---|
| `VideoDecoder` missing | Show a static snapshot refreshed at 1–2 fps, or keep the scrcpy action |
| H.264 config unsupported | Try baseline `avc1.42E01F`; if that fails, report clearly |
| Hardware decode unavailable | Software decode is acceptable for 720p; lower resolution |
| Browser tab hidden | Send stop or lower fps; do not decode in the background |

Electron 35 ships Chromium with WebCodecs. The desktop app is the primary target.
The mobile web app may not have a hardware decoder; do not promise latency there.

## Existing code to imitate

- `frontend/src/views/PhoneHub.jsx`: `useEffect` that opens
  `/remote/phone-camera/ws?mode=h264`, parses the 2-byte camera header, configures
  `VideoDecoder`, caps the queue, draws to canvas.
- `backend/remote/router.py`: `remote_phone_camera_ws`, a minimal binary relay.
- `backend/remote/camera.py`: latest-chunk buffer with waiter events.

Copy the pattern, not the camera-specific metadata. Screen mirroring needs
config, sequence, and keyframe arbitration on top.
