import React, { useEffect, useRef, useState } from 'react'
import { Monitor } from 'lucide-react'
import { appendAuthToken, getBase } from '../../api'
import { drawVideoFrame, parseAvcCodecString } from '../../lib/phone/h264'
import { getRemoteScreenStreamUrl, isLiveBackendAvailable } from '../liveBridge'

/**
 * Low-latency WebCodecs H.264 canvas for PC -> Phone screen streaming,
 * with MJPEG <img> fallback when VideoDecoder is unavailable.
 */
export function PcScreenCanvas({
  pcName,
  pcConnected,
  size = '1280x720',
  fps = 30,
  monitor = 0,
  onStats,
  fallbackAction,
}) {
  const canvasRef = useRef(null)
  const [ready, setReady] = useState(false)
  const [useMjpeg, setUseMjpeg] = useState(() => typeof window.VideoDecoder !== 'function')
  const [mjpegFailed, setMjpegFailed] = useState(false)

  useEffect(() => {
    if (!pcConnected || !isLiveBackendAvailable()) {
      setReady(false)
      return undefined
    }
    if (typeof window.VideoDecoder !== 'function') {
      setUseMjpeg(true)
      return undefined
    }

    let closed = false
    let configured = false
    let needsKeyframe = false
    let lastSeq = null
    let framesThisSec = 0
    let gotAnyFrame = false

    const rawBase = getBase()
    const absBase = rawBase.startsWith('http')
      ? rawBase
      : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
    const wsBase = absBase.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const wsUrl = appendAuthToken(
      `${wsBase}/remote/screen/ws?fps=${encodeURIComponent(fps)}&size=${encodeURIComponent(size)}&monitor=${encodeURIComponent(monitor)}`
    )

    const decoder = new window.VideoDecoder({
      output(frame) {
        if (closed) {
          frame.close()
          return
        }
        if (drawVideoFrame(canvasRef.current, frame, 0)) {
          framesThisSec += 1
          if (!gotAnyFrame) {
            gotAnyFrame = true
            setReady(true)
          }
        }
        frame.close()
      },
      error() {
        configured = false
        needsKeyframe = true
      },
    })

    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'

    ws.onmessage = async (event) => {
      if (closed || !(event.data instanceof ArrayBuffer) || event.data.byteLength <= 6) return
      const bytes = new Uint8Array(event.data)
      if (bytes[0] !== 0x06) return
      const isKey = (bytes[1] & 0x01) !== 0
      const seq = ((bytes[2] << 24) | (bytes[3] << 16) | (bytes[4] << 8) | bytes[5]) >>> 0
      const payload = bytes.subarray(6)

      if (!configured) {
        if (!isKey) return
        const codec = parseAvcCodecString(payload)
        try {
          const support = await window.VideoDecoder.isConfigSupported({
            codec,
            optimizeForLatency: true,
            hardwareAcceleration: 'prefer-hardware',
          })
          decoder.configure({
            codec: support.supported ? codec : 'avc1.42E01F',
            optimizeForLatency: true,
          })
          configured = true
        } catch {
          setUseMjpeg(true)
          return
        }
      }

      if (lastSeq !== null && seq !== ((lastSeq + 1) >>> 0)) {
        needsKeyframe = true
      }
      lastSeq = seq
      if (needsKeyframe && !isKey) return
      if (isKey) needsKeyframe = false
      if (decoder.decodeQueueSize > 3 && !isKey) return

      try {
        decoder.decode(
          new window.EncodedVideoChunk({
            type: isKey ? 'key' : 'delta',
            timestamp: performance.now() * 1000,
            data: payload,
          })
        )
      } catch {
        configured = false
        needsKeyframe = true
      }
    }

    ws.onerror = () => {
      if (!closed && !gotAnyFrame) setUseMjpeg(true)
    }

    const statsTimer = setInterval(() => {
      if (closed) return
      onStats?.({ fps: framesThisSec })
      framesThisSec = 0
    }, 1000)

    return () => {
      closed = true
      clearInterval(statsTimer)
      try { ws.close() } catch {}
      try { decoder.close() } catch {}
    }
  }, [pcConnected, size, fps, monitor])

  if (!pcConnected) {
    return (
      <div style={{ textAlign: 'center', padding: 16, color: 'rgba(255,255,255,0.75)' }}>
        <Monitor size={28} strokeWidth={1.7} />
        <p style={{ margin: '8px 0 0', fontSize: 13 }}>{pcName} offline</p>
        {fallbackAction}
      </div>
    )
  }

  if (useMjpeg) {
    const mjpegUrl = getRemoteScreenStreamUrl({ fps: 15, size, quality: 6 })
    if (mjpegUrl && !mjpegFailed) {
      return (
        <img
          src={mjpegUrl}
          alt={`${pcName} screen`}
          onError={() => setMjpegFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none' }}
        />
      )
    }
    return (
      <div style={{ textAlign: 'center', padding: 16, color: 'rgba(255,255,255,0.75)' }}>
        <Monitor size={28} strokeWidth={1.7} />
        <p style={{ margin: '8px 0 0', fontSize: 13 }}>Screen stream unavailable</p>
      </div>
    )
  }

  return (
    <>
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          display: ready ? 'block' : 'none',
          pointerEvents: 'none',
        }}
      />
      {!ready && (
        <div style={{ textAlign: 'center', padding: 16, color: 'rgba(255,255,255,0.75)' }}>
          <Monitor size={28} strokeWidth={1.7} />
          <p style={{ margin: '8px 0 0', fontSize: 13 }}>Connecting to {pcName} screen…</p>
        </div>
      )}
    </>
  )
}

