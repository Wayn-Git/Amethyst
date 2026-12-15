/**
 * Shared Annex B H.264 SPS parser and canvas frame drawer for WebCodecs.
 */

export function parseAvcCodecString(bytes) {
  if (!bytes || bytes.length < 7) return 'avc1.42E01F'
  for (let i = 0; i < bytes.length - 6; i++) {
    let nalStart = -1
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      nalStart = i + 4
    } else if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      nalStart = i + 3
    }
    if (nalStart >= 0 && nalStart + 3 < bytes.length && (bytes[nalStart] & 0x1f) === 7) {
      const p = bytes[nalStart + 1].toString(16).padStart(2, '0')
      const c = bytes[nalStart + 2].toString(16).padStart(2, '0')
      const l = bytes[nalStart + 3].toString(16).padStart(2, '0')
      return `avc1.${p}${c}${l}`
    }
  }
  return 'avc1.42E01F'
}

export function drawVideoFrame(canvas, frame, rotation = 0) {
  if (!canvas || !frame) return false
  const rot = ((rotation % 360) + 360) % 360
  const fw = frame.displayWidth || frame.codedWidth
  const fh = frame.displayHeight || frame.codedHeight
  if (!fw || !fh) return false
  const swap = rot === 90 || rot === 270
  const cw = swap ? fh : fw
  const ch = swap ? fw : fh
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw
    canvas.height = ch
  }
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (!ctx) return false
  if (rot === 0) {
    ctx.drawImage(frame, 0, 0, fw, fh)
  } else {
    ctx.save()
    ctx.translate(cw / 2, ch / 2)
    ctx.rotate((rot * Math.PI) / 180)
    ctx.drawImage(frame, -fw / 2, -fh / 2, fw, fh)
    ctx.restore()
  }
  return true
}

