import React, { useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, RefreshCw, Square } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { appendAuthToken, getBase } from '../../api'
import { drawVideoFrame, parseAvcCodecString } from '../../lib/phone/h264'

function readU32(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

export default function PhoneScreenMirror({ deviceId, deviceName, onClose }) {
  const canvasRef = useRef(null)
  const containerRef = useRef(null)
  const wsRef = useRef(null)
  const [mirrorState, setMirrorState] = useState('connecting')
  const [errorMsg, setErrorMsg] = useState('')
  const [fitMode, setFitMode] = useState('contain')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [stats, setStats] = useState({ fps: 0, dropped: 0, queue: 0, res: '' })

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    if (!deviceId) {
      setMirrorState('ended')
      setErrorMsg('No paired phone selected.')
      return undefined
    }
    if (typeof window.VideoDecoder !== 'function') {
      setMirrorState('unsupported')
      setErrorMsg('WebCodecs VideoDecoder is unavailable in this browser.')
      return undefined
    }

    let closed = false
    let configured = false
    let needsKeyframe = false
    let lastSeq = null
    let framesThisSec = 0
    let droppedCount = 0
    let resLabel = ''

    const rawBase = getBase()
    const absBase = rawBase.startsWith('http')
      ? rawBase
      : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
    const wsBase = absBase.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const wsUrl = appendAuthToken(`${wsBase}/phone/screen/ws?device=${encodeURIComponent(deviceId)}`)

    const decoder = new window.VideoDecoder({
      output(frame) {
        if (closed) {
          frame.close()
          return
        }
        if (drawVideoFrame(canvasRef.current, frame, 0)) {
          framesThisSec += 1
          const w = frame.displayWidth || frame.codedWidth
          const h = frame.displayHeight || frame.codedHeight
          if (w && h) resLabel = `${w}×${h}`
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
    wsRef.current = ws

    ws.onopen = () => {
      if (closed) return
      ws.send(
        JSON.stringify({
          type: 'screen_start',
          maxSize: 1920,
          fps: 60,
          bitrate: 8000000,
          audio: false,
        })
      )
    }

    ws.onmessage = async (event) => {
      if (closed) return
      if (typeof event.data === 'string') {
        let msg
        try {
          msg = JSON.parse(event.data)
        } catch {
          return
        }
        if (msg.type === 'screen_state') {
          setMirrorState(msg.state || 'idle')
          if (msg.state === 'ended' && msg.reason) {
            setErrorMsg(
              msg.reason === 'permission_denied'
                ? 'Screen capture permission denied on phone.'
                : `Session ended (${msg.reason}).`
            )
          } else if (msg.state === 'streaming' || msg.state === 'starting') {
            setErrorMsg('')
          }
        } else if (msg.type === 'screen_config') {
          if (msg.width && msg.height) resLabel = `${msg.width}×${msg.height}`
          configured = false
          needsKeyframe = true
        } else if (msg.type === 'screen_error') {
          setErrorMsg(msg.message || msg.code || 'Screen mirror error')
        }
        return
      }

      if (!(event.data instanceof ArrayBuffer) || event.data.byteLength <= 14) return
      const bytes = new Uint8Array(event.data)
      if (bytes[0] !== 0x05) return
      const isKey = (bytes[1] & 0x01) !== 0
      const seq = readU32(bytes, 2)
      const payload = bytes.subarray(14)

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
          return
        }
      }

      if (lastSeq !== null && seq !== ((lastSeq + 1) >>> 0)) {
        needsKeyframe = true
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'screen_keyframe' }))
        }
      }
      lastSeq = seq
      if (needsKeyframe && !isKey) {
        droppedCount += 1
        return
      }
      if (isKey) needsKeyframe = false
      if (decoder.decodeQueueSize > 3 && !isKey) {
        droppedCount += 1
        return
      }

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

    ws.onclose = () => {
      if (!closed) setMirrorState((prev) => (prev === 'ended' ? prev : 'ended'))
    }

    const statsTimer = setInterval(() => {
      if (closed) return
      const nextStats = {
        fps: framesThisSec,
        dropped: droppedCount,
        queue: decoder.decodeQueueSize || 0,
        res: resLabel,
      }
      framesThisSec = 0
      setStats(nextStats)
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'screen_stats', ...nextStats }))
      }
    }, 1000)

    return () => {
      closed = true
      clearInterval(statsTimer)
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'screen_stop' }))
        }
        ws.close()
      } catch {}
      try {
        decoder.close()
      } catch {}
    }
  }, [deviceId])

  const handleStop = () => {
    try {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'screen_stop' }))
      }
    } catch {}
    onClose?.()
  }

  const handleKeyframe = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'screen_keyframe' }))
    }
  }

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen?.()
      } else {
        await document.exitFullscreen?.()
      }
    } catch {}
  }

  return (
    <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Phone screen mirror">
      <div className="nl-modal" ref={containerRef} style={{ width: 'min(100%, 920px)' }}>
        <div className="nl-head">
          <div>
            <h2>{deviceName ? `${deviceName} Screen` : 'Phone Screen'}</h2>
            <p className="nl-muted" style={{ margin: 0 }}>
              {mirrorState}
              {stats.res ? ` · ${stats.res}` : ''}
              {stats.fps > 0 ? ` · ${stats.fps} fps` : ''}
              {stats.dropped > 0 ? ` · ${stats.dropped} dropped` : ''}
            </p>
          </div>
          <div className="nl-inline">
            <AppButton
              variant="plain"
              className="nl-soft"
              onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
            >
              {fitMode === 'contain' ? 'Fill' : 'Fit'}
            </AppButton>
            <AppButton variant="plain" className="nl-soft" onClick={handleKeyframe} title="Request keyframe">
              <RefreshCw size={15} />
            </AppButton>
            <AppButton variant="plain" className="nl-soft" onClick={toggleFullscreen} title="Toggle fullscreen">
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </AppButton>
            <AppButton variant="plain" className="nl-dark" onClick={handleStop}>
              <Square size={14} style={{ marginRight: 6 }} />
              Stop
            </AppButton>
          </div>
        </div>

        {errorMsg && <p className="nl-muted" style={{ color: 'var(--danger, #e5484d)' }}>{errorMsg}</p>}

        <div
          style={{
            background: '#0d0f14',
            borderRadius: 16,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 360,
            maxHeight: '76vh',
          }}
        >
          <canvas
            ref={canvasRef}
            style={{
              width: '100%',
              height: '100%',
              maxHeight: '76vh',
              objectFit: fitMode,
              display: mirrorState === 'streaming' ? 'block' : 'none',
            }}
          />
          {mirrorState !== 'streaming' && (
            <p className="nl-muted" style={{ padding: 24 }}>
              {mirrorState === 'starting' || mirrorState === 'connecting'
                ? 'Approve screen capture on your phone to start mirroring…'
                : 'Waiting for phone stream…'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

