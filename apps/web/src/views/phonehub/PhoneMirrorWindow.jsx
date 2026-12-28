import { useCallback, useEffect, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { Icon } from './PhoneHubIcons.jsx'
import { drawVideoFrame, parseAvcCodecString } from '../../lib/phone/h264'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import '../phone-hub.css'

function readU32(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

const QUALITY_PRESETS = {
  Low: { maxSize: 960, bitrate: 2_000_000 },
  Auto: { maxSize: 1280, bitrate: 4_000_000 },
  High: { maxSize: 1920, bitrate: 8_000_000 },
}

export default function PhoneMirrorWindow({ deviceId: propDeviceId, appPkg: propAppPkg, appName: propAppName } = {}) {
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
  const deviceId = propDeviceId || params?.get('device') || ''
  const appPkg = propAppPkg || params?.get('app') || ''
  const appName = propAppName || params?.get('name') || appPkg || 'Phone Window'

  const [quality, setQuality] = useState('Auto')
  const [sessionNonce, setSessionNonce] = useState(0)
  const [mirrorState, setMirrorState] = useState(deviceId ? 'connecting' : 'ended')
  const [errorMsg, setErrorMsg] = useState('')
  const [notice, setNotice] = useState('')
  const [stats, setStats] = useState({ fps: 0, dropped: 0, res: '' })
  const [tapRipple, setTapRipple] = useState(null)
  const [typeText, setTypeText] = useState('')
  const [navBusy, setNavBusy] = useState('')
  const [relaunchBusy, setRelaunchBusy] = useState(false)

  const canvasRef = useRef(null)
  const stageRef = useRef(null)
  const dragRef = useRef(null)
  const lastWheelRef = useRef(0)
  const touchWarnedRef = useRef(false)

  useEffect(() => {
    document.title = appName ? `${appName} — Phone Window` : 'Amethyst Phone Window'
  }, [appName])

  useEffect(() => {
    if (!deviceId) {
      setMirrorState('ended')
      setErrorMsg('No paired phone ID specified for wireless mirror window.')
      return undefined
    }
    if (typeof window.VideoDecoder !== 'function') {
      setMirrorState('unsupported')
      setErrorMsg('This browser does not support WebCodecs H.264 decoding.')
      return undefined
    }

    let closed = false
    let configured = false
    let needsKeyframe = false
    let lastSeq = null
    let framesThisSec = 0
    let droppedCount = 0
    let resLabel = ''

    const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.Auto

    const decoder = new window.VideoDecoder({
      output(frame) {
        if (closed) { frame.close(); return }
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

    const rawBase = getBase()
    const absBase = rawBase.startsWith('http')
      ? rawBase
      : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
    const wsBase = absBase.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const wsUrl = appendAuthToken(`${wsBase}/phone/screen/ws?device=${encodeURIComponent(deviceId)}`)
    let ws
    try {
      ws = new WebSocket(wsUrl)
    } catch {
      setMirrorState('ended')
      setErrorMsg('Could not open wireless mirror connection.')
      try { decoder.close() } catch {}
      return undefined
    }
    ws.binaryType = 'arraybuffer'
    setMirrorState('connecting')
    setErrorMsg('')
    setStats({ fps: 0, dropped: 0, res: '' })

    ws.onopen = () => {
      if (closed) return
      ws.send(JSON.stringify({
        type: 'screen_start',
        maxSize: preset.maxSize,
        fps: 60,
        bitrate: preset.bitrate,
        audio: false,
      }))
    }

    ws.onmessage = async (event) => {
      if (closed) return
      if (typeof event.data === 'string') {
        let msg
        try { msg = JSON.parse(event.data) } catch { return }
        if (msg.type === 'screen_state') {
          setMirrorState(msg.state || 'idle')
          if (msg.state === 'ended' && msg.reason) {
            setErrorMsg(
              msg.reason === 'permission_denied'
                ? 'Screen capture permission was denied on the phone.'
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
          setMirrorState('ended')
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
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'screen_keyframe' }))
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
        decoder.decode(new window.EncodedVideoChunk({
          type: isKey ? 'key' : 'delta',
          timestamp: performance.now() * 1000,
          data: payload,
        }))
      } catch {
        configured = false
        needsKeyframe = true
      }
    }

    ws.onerror = () => {
      if (!closed) setErrorMsg('Screen mirroring connection failed. Check phone Wi-Fi / pairing.')
    }
    ws.onclose = () => {
      if (!closed) setMirrorState((prev) => (prev === 'ended' ? prev : 'ended'))
    }

    const statTimer = window.setInterval(() => {
      if (closed) return
      setStats({ fps: framesThisSec, dropped: droppedCount, res: resLabel })
      framesThisSec = 0
    }, 1000)

    return () => {
      closed = true
      window.clearInterval(statTimer)
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'screen_stop' }))
        ws.close()
      } catch {}
      try { decoder.close() } catch {}
    }
  }, [deviceId, quality, sessionNonce])

  const sendInput = useCallback(async (payload) => {
    try {
      await api.post('/phone/input', { ...payload, device_id: deviceId || undefined })
    } catch (err) {
      if (!touchWarnedRef.current) {
        touchWarnedRef.current = true
        setNotice(err?.message || 'Enable Amethyst Accessibility on phone for wireless touch control.')
      }
    }
  }, [deviceId])

  const handleCanvasPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!canvas || !stage) return
    const rect = canvas.getBoundingClientRect()
    const stageRect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
      px: e.clientX,
      py: e.clientY,
      stageX: e.clientX - stageRect.left,
      stageY: e.clientY - stageRect.top,
      downAt: performance.now(),
    }
  }

  const handleCanvasPointerUp = (e) => {
    const d = dragRef.current
    dragRef.current = null
    if (!d) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx2 = clamp01((e.clientX - rect.left) / rect.width)
    const ny2 = clamp01((e.clientY - rect.top) / rect.height)
    const dist = Math.hypot(e.clientX - d.px, e.clientY - d.py)
    const landscape = canvas.width > canvas.height
    setTapRipple({ x: d.stageX, y: d.stageY, id: Date.now() })
    if (dist < 10) {
      sendInput({ action: 'tap', x: d.x, y: d.y, landscape })
    } else {
      const durationMs = Math.max(80, Math.min(900, Math.round(performance.now() - d.downAt)))
      sendInput({ action: 'swipe', x: d.x, y: d.y, x2: nx2, y2: ny2, duration_ms: durationMs, landscape })
    }
  }

  const handleCanvasWheel = (e) => {
    const canvas = canvasRef.current
    if (!canvas || mirrorState !== 'streaming') return
    const now = performance.now()
    if (now - lastWheelRef.current < 220) return
    lastWheelRef.current = now
    const rect = canvas.getBoundingClientRect()
    const nx = rect.width ? clamp01((e.clientX - rect.left) / rect.width) : 0.5
    const up = e.deltaY < 0
    sendInput({
      action: 'swipe',
      x: nx,
      y: up ? 0.35 : 0.65,
      x2: nx,
      y2: up ? 0.68 : 0.32,
      duration_ms: 200,
      landscape: canvas.width > canvas.height,
    })
  }

  const handleNavKey = async (key) => {
    setNavBusy(key)
    try {
      await sendInput({ key })
    } finally {
      setNavBusy('')
    }
  }

  const submitText = async (e) => {
    e.preventDefault()
    const clean = typeText.trim()
    if (!clean) return
    try {
      await api.post('/phone/input', { text: clean })
      setNotice('Typed text on phone')
      setTypeText('')
      return
    } catch {
      // Fallback to clipboard copy on phone when ADB text entry is unavailable
    }
    if (deviceId) {
      try {
        await runNativePhoneCommand(deviceId, 'clipboard.set', { text: clean }, 8000)
        setNotice('Copied text to phone clipboard (paste on phone)')
        setTypeText('')
      } catch (err) {
        setNotice(err?.message || 'Could not send text to phone')
      }
    }
  }

  const relaunchApp = async () => {
    if (!appPkg || !deviceId || relaunchBusy) return
    setRelaunchBusy(true)
    try {
      await runNativePhoneCommand(deviceId, 'apps.launch', { package: appPkg }, 8000)
      setNotice(`Launched ${appName}`)
    } catch (err) {
      setNotice(err?.message || `Could not relaunch ${appName}`)
    } finally {
      setRelaunchBusy(false)
    }
  }

  return (
    <div
      className="phx-app"
      style={{
        minHeight: '100dvh',
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--canvas-deep)',
        color: 'var(--text)',
        overflow: 'hidden',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 14px',
          borderBottom: '1px solid var(--hairline)',
          background: 'var(--canvas)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
          <Icon name="apps" size={16} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 'var(--text-sm, 13px)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {appName}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', fontVariantNumeric: 'tabular-nums' }}>
              {mirrorState === 'streaming'
                ? [stats.res, stats.fps ? `${stats.fps} fps` : ''].filter(Boolean).join(' · ') || 'Wireless Live'
                : mirrorState === 'starting' || mirrorState === 'connecting'
                  ? 'Accept Screen Capture on phone…'
                  : 'Disconnected'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <select
            aria-label="Stream quality"
            value={quality}
            onChange={(e) => setQuality(e.target.value)}
            className="phx-b phx-btn-sm"
            style={{ padding: '4px 8px' }}
          >
            <option value="Auto">Auto</option>
            <option value="High">High</option>
            <option value="Low">Low</option>
          </select>
          {appPkg && (
            <button type="button" className="phx-b phx-btn-sm" disabled={relaunchBusy} onClick={relaunchApp} title="Relaunch app on phone">
              <Icon name="refresh" size={13} />
            </button>
          )}
          <button
            type="button"
            className="phx-b phx-btn-sm"
            onClick={() => setSessionNonce((n) => n + 1)}
            title="Reconnect wireless stream"
          >
            Reconnect
          </button>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            onClick={() => window.close()}
            aria-label="Close window"
            title="Close window"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>

      {(errorMsg || notice) && (
        <div
          style={{
            padding: '7px 14px',
            fontSize: 12,
            borderBottom: '1px solid var(--hairline)',
            background: errorMsg ? 'color-mix(in oklch, var(--danger, #dc2626) 12%, var(--canvas))' : 'var(--surface-2)',
            color: errorMsg ? 'var(--danger, #ef4444)' : 'var(--text-dim)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexShrink: 0,
          }}
          role="status"
        >
          <span>{errorMsg || notice}</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => { setErrorMsg(''); setNotice('') }}>
            Dismiss
          </button>
        </div>
      )}

      <main
        ref={stageRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 12,
          overflow: 'hidden',
          background: '#08090c',
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={() => { dragRef.current = null }}
          onWheel={handleCanvasWheel}
          style={{
            display: mirrorState === 'streaming' ? 'block' : 'none',
            maxWidth: '100%',
            maxHeight: '100%',
            width: 'auto',
            height: 'auto',
            borderRadius: 14,
            cursor: 'pointer',
            touchAction: 'none',
            boxShadow: '0 10px 36px rgba(0,0,0,0.45)',
          }}
        />
        {tapRipple && mirrorState === 'streaming' && (
          <span key={tapRipple.id} className="phx-tap-ripple" style={{ left: tapRipple.x, top: tapRipple.y }} aria-hidden="true" />
        )}
        {mirrorState !== 'streaming' && (
          <div style={{ textAlign: 'center', color: '#cbd5e1', maxWidth: 290, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            <Icon name="screen" size={32} />
            <div style={{ fontSize: 14, fontWeight: 600, color: '#f8fafc' }}>
              {mirrorState === 'connecting' || mirrorState === 'starting'
                ? `Opening ${appName} wirelessly…`
                : 'Stream paused'}
            </div>
            <p style={{ margin: 0, fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
              {errorMsg || 'If prompted on your phone, tap Start now to stream into this isolated window.'}
            </p>
            <button type="button" className="phx-p phx-btn-sm" onClick={() => setSessionNonce((n) => n + 1)}>
              Retry stream
            </button>
          </div>
        )}
      </main>

      <footer
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          padding: '10px 14px',
          borderTop: '1px solid var(--hairline)',
          background: 'var(--canvas)',
          flexShrink: 0,
        }}
      >
        <div className="phx-mirror-nav" role="group" aria-label="Phone navigation keys" style={{ justifyContent: 'center' }}>
          {[
            { key: 'back', label: 'Back', icon: 'back' },
            { key: 'home', label: 'Home', icon: 'home' },
            { key: 'recents', label: 'Recents', icon: 'apps' },
          ].map((b) => (
            <button
              key={b.key}
              type="button"
              className="phx-b phx-btn-sm"
              disabled={navBusy === b.key}
              onClick={() => handleNavKey(b.key)}
            >
              <Icon name={b.icon} size={13} /> {b.label}
            </button>
          ))}
        </div>

        <form onSubmit={submitText} style={{ display: 'flex', gap: 8 }}>
          <input
            aria-label="Send text to phone"
            placeholder="Type or copy text to phone…"
            value={typeText}
            onChange={(e) => setTypeText(e.target.value)}
            maxLength={500}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid var(--hairline-strong)',
              background: 'var(--inset)',
              color: 'var(--text)',
              fontSize: 12,
            }}
          />
          <button type="submit" className="phx-b phx-btn-sm" disabled={!typeText.trim()}>
            Send
          </button>
        </form>
      </footer>
    </div>
  )
}
