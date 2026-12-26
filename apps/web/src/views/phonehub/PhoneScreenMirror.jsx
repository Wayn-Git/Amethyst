import { useCallback, useEffect, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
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

export default function PhoneMirrorPanel() {
  const ctx = usePhoneHub()
  const {
    activeDevice, uiPrefs, updateUiPrefs, mirrorStartNonce, sendTextToPhone, sendPhoneKey,
    uploadFiles, setNotice, setError, navigate,
  } = ctx
  const deviceId = activeDevice?.nativeDevice?.id || ''
  const canMirror = Boolean(deviceId)

  const quality = uiPrefs.mirrorQuality || 'Auto'
  const fps = Number(uiPrefs.mirrorFps) || 60
  const [running, setRunning] = useState(false)
  const [mirrorState, setMirrorState] = useState('idle')
  const [errorMsg, setErrorMsg] = useState('')
  const [stats, setStats] = useState({ fps: 0, dropped: 0, res: '' })
  const [typeText, setTypeText] = useState('')
  const [recording, setRecording] = useState(false)
  const [snapshotBusy, setSnapshotBusy] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [tapRipple, setTapRipple] = useState(null)
  const [navBusy, setNavBusy] = useState('')
  const canvasRef = useRef(null)
  const stageRef = useRef(null)
  const wsRef = useRef(null)
  const recorderRef = useRef(null)
  const dragRef = useRef(null)
  const lastWheelRef = useRef(0)
  const touchWarnedRef = useRef(false)
  const [recordMs, setRecordMs] = useState(0)

  const start = useCallback(() => {
    if (!canMirror) {
      setError('Screen mirroring needs the Amethyst Android app paired with phone access.')
      return
    }
    setErrorMsg('')
    setRunning(true)
  }, [canMirror, setError])

  useEffect(() => {
    if (mirrorStartNonce > 0) start()
  }, [mirrorStartNonce, start])

  useEffect(() => {
    if (!running || !deviceId) return undefined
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

    const maxSize = quality === 'High' ? 1920 : quality === 'Low' ? 960 : 1280
    const bitrate = quality === 'High' ? 8_000_000 : quality === 'Low' ? 2_000_000 : 4_000_000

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
    const absBase = rawBase.startsWith('http') ? rawBase : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
    const wsBase = absBase.replace(/^http/i, 'ws').replace(/\/+$/, '')
    const wsUrl = appendAuthToken(`${wsBase}/phone/screen/ws?device=${encodeURIComponent(deviceId)}`)
    let ws
    try {
      ws = new WebSocket(wsUrl)
    } catch {
      setMirrorState('ended')
      setErrorMsg('Could not open the screen mirroring connection.')
      decoder.close()
      return undefined
    }
    ws.binaryType = 'arraybuffer'
    wsRef.current = ws
    setMirrorState('connecting')
    setStats({ fps: 0, dropped: 0, res: '' })

    ws.onopen = () => {
      if (closed) return
      ws.send(JSON.stringify({
        type: 'screen_start',
        maxSize,
        fps: Math.max(1, Math.min(120, fps)),
        bitrate,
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
      if (!closed) setErrorMsg('Screen mirroring connection failed. Check the phone connection.')
    }
    ws.onclose = () => {
      if (!closed) {
        setMirrorState((prev) => (prev === 'ended' ? prev : 'ended'))
      }
    }

    const statsTimer = window.setInterval(() => {
      if (closed) return
      const next = { fps: framesThisSec, dropped: droppedCount, res: resLabel }
      framesThisSec = 0
      setStats(next)
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'screen_stats', ...next }))
    }, 1000)

    return () => {
      closed = true
      window.clearInterval(statsTimer)
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'screen_stop' }))
        ws.close()
      } catch {}
      try { decoder.close() } catch {}
      if (wsRef.current === ws) wsRef.current = null
    }
  }, [running, deviceId, quality, fps])

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  useEffect(() => {
    if (!recording) { setRecordMs(0); return undefined }
    const startedAt = Date.now()
    const timer = window.setInterval(() => setRecordMs(Date.now() - startedAt), 500)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => () => {
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      try { rec.stop() } catch {}
    }
  }, [])

  const stop = () => {
    setRunning(false)
    setMirrorState('idle')
    setErrorMsg('')
    try {
      if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ type: 'screen_stop' }))
      wsRef.current?.close()
    } catch {}
  }

  const canvasToFile = async (canvas, name) => {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Could not encode snapshot')
    return new File([blob], name, { type: 'image/png' })
  }

  const handleSnapshot = async () => {
    const canvas = canvasRef.current
    if (!canvas || mirrorState !== 'streaming' || snapshotBusy) {
      setNotice?.('Start mirroring first, then take a snapshot.')
      return
    }
    setSnapshotBusy(true)
    try {
      const file = await canvasToFile(canvas, `phone-screen-${Date.now()}.png`)
      await uploadFiles?.([file])
      setNotice?.('Saved mirror snapshot to Transfers')
    } catch (err) {
      setError(err.message || 'Snapshot failed')
    } finally {
      setSnapshotBusy(false)
    }
  }

  const handleRecordToggle = async () => {
    if (recording) {
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') rec.stop()
      return
    }
    const canvas = canvasRef.current
    if (!canvas || mirrorState !== 'streaming') {
      setNotice?.('Start mirroring before recording.')
      return
    }
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      setError('Recording is not supported by this browser.')
      return
    }
    try {
      const stream = canvas.captureStream(30)
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm'
      const chunks = []
      const rec = new MediaRecorder(stream, { mimeType: mime })
      recorderRef.current = rec
      rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data) }
      rec.onstop = async () => {
        setRecording(false)
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunks, { type: 'video/webm' })
        if (blob.size === 0) return
        try {
          const file = new File([blob], `phone-mirror-${Date.now()}.webm`, { type: 'video/webm' })
          await uploadFiles?.([file])
          setNotice?.('Saved mirror recording to Transfers')
        } catch (err) {
          setError(err.message || 'Could not save recording')
        }
      }
      rec.start(1000)
      setRecording(true)
    } catch (err) {
      setError(err.message || 'Could not start recording')
    }
  }

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await stageRef.current?.requestFullscreen?.()
      else await document.exitFullscreen?.()
    } catch {}
  }

  const submitType = async (e) => {
    e.preventDefault()
    const clean = typeText.trim()
    if (!clean) return
    await sendTextToPhone(clean)
    setTypeText('')
  }

  const tryUsbMirror = async () => {
    try {
      const res = await api.post('/phone/mirror', { ...(deviceId ? { device_id: deviceId } : {}) })
      setNotice?.(res?.already_running ? 'Phone mirror window already open.' : 'Opened isolated phone mirror window.')
    } catch (err) {
      setError(err.message || 'Mirroring requires USB/Wireless ADB + scrcpy.')
    }
  }

  const sendTouchInput = useCallback(async (payload) => {
    try {
      await api.post('/phone/input', payload)
    } catch (err) {
      if (!touchWarnedRef.current) {
        touchWarnedRef.current = true
        setNotice?.(err?.message || 'Connect USB ADB to control taps and swipes directly.')
      }
    }
  }, [setNotice])

  const clamp01 = (v) => Math.max(0, Math.min(1, v))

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
      sendTouchInput({ action: 'tap', x: d.x, y: d.y, landscape, device_id: deviceId || undefined })
    } else {
      const durationMs = Math.max(80, Math.min(900, Math.round(performance.now() - d.downAt)))
      sendTouchInput({ action: 'swipe', x: d.x, y: d.y, x2: nx2, y2: ny2, duration_ms: durationMs, landscape, device_id: deviceId || undefined })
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
    sendTouchInput({
      action: 'swipe',
      x: nx,
      y: up ? 0.35 : 0.65,
      x2: nx,
      y2: up ? 0.68 : 0.32,
      duration_ms: 200,
      landscape: canvas.width > canvas.height,
      device_id: deviceId || undefined,
    })
  }

  const handleNavKey = async (key) => {
    setNavBusy(key)
    try {
      await sendPhoneKey(key)
    } finally {
      setNavBusy('')
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="screen"
        title="No phone paired"
        text="Pair an Amethyst Android phone to mirror its screen on this PC."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  return (
    <div className="phx-lay phx-lay--340">
      <section className="phx-bcard" aria-label="Phone screen">
        <div className="phx-bcard-head">
          <h2>Phone screen</h2>
          <span className="phx-bcard-meta">
            {mirrorState === 'streaming'
              ? [stats.res, stats.fps ? `${stats.fps} fps` : '', stats.dropped ? `${stats.dropped} dropped` : ''].filter(Boolean).join(' · ') || 'Live'
              : mirrorState === 'starting' || mirrorState === 'connecting'
                ? 'Connecting…'
                : 'Ready'}
          </span>
        </div>

        <div className={`phx-screen-stage${fullscreen ? ' is-fullscreen' : ''}`} ref={stageRef}>
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={() => { dragRef.current = null }}
            onWheel={handleCanvasWheel}
            style={{
              display: mirrorState === 'streaming' ? 'block' : 'none',
            }}
          />
          {tapRipple && mirrorState === 'streaming' && (
            <span key={tapRipple.id} className="phx-tap-ripple" style={{ left: tapRipple.x, top: tapRipple.y }} aria-hidden="true" />
          )}
          {mirrorState !== 'streaming' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <div className="phx-phone-mock" aria-hidden="true">
                <div className="phx-clock">{new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
                <div className="phx-date">{new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</div>
                <div className="phx-notch" />
              </div>
              <p className="phx-mut" style={{ textAlign: 'center', maxWidth: 340 }}>
                {!canMirror
                  ? 'Screen mirroring needs the paired Amethyst Android app.'
                  : mirrorState === 'starting' || mirrorState === 'connecting'
                    ? 'Waiting for permission approval on your phone…'
                    : mirrorState === 'unsupported'
                      ? errorMsg
                      : mirrorState === 'ended' && errorMsg
                        ? errorMsg
                        : 'Click Start mirroring and allow screen capture once on your phone.'}
              </p>
              <div className="phx-row-actions">
                {canMirror && !running && (
                  <button type="button" className="phx-p phx-btn-sm" onClick={start}>
                    Start mirroring
                  </button>
                )}
                <button type="button" className="phx-b phx-btn-sm" onClick={tryUsbMirror}>
                  Open isolated window
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="phx-mirror-bar">
          <div className="phx-mirror-nav" role="group" aria-label="Phone navigation keys">
            {[
              { key: 'back', label: 'Back', icon: 'back' },
              { key: 'home', label: 'Home', icon: 'home' },
              { key: 'recents', label: 'Recents', icon: 'apps' },
              { key: 'power', label: 'Power', icon: 'lock' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className="phx-b phx-btn-sm"
                disabled={navBusy === item.key}
                onClick={() => handleNavKey(item.key)}
                title={item.label}
              >
                <Icon name={item.icon} size={13} /> {item.label}
              </button>
            ))}
          </div>

          {mirrorState === 'streaming' && (
            <div className="phx-row-actions">
              <button type="button" className="phx-b phx-btn-sm" onClick={handleSnapshot} disabled={snapshotBusy}>
                <Icon name="camera" size={14} /> {snapshotBusy ? 'Saving…' : 'Snapshot'}
              </button>
              <button
                type="button"
                className={`phx-b phx-btn-sm${recording ? ' is-on' : ''}`}
                onClick={handleRecordToggle}
              >
                <Icon name={recording ? 'stop' : 'record'} size={14} />
                {recording ? `Stop ${Math.floor(recordMs / 1000)}s` : 'Record'}
              </button>
              <button type="button" className="phx-b phx-btn-sm" onClick={toggleFullscreen}>
                <Icon name="fullscreen" size={14} /> {fullscreen ? 'Exit' : 'Full screen'}
              </button>
              <button
                type="button"
                className="phx-icon-btn"
                aria-label="Request keyframe"
                title="Refresh stream"
                onClick={() => {
                  try { if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ type: 'screen_keyframe' })) } catch {}
                }}
              >
                <Icon name="refresh" size={15} />
              </button>
            </div>
          )}
        </div>
        {mirrorState !== 'streaming' && running && errorMsg && (
          <p className="phx-mut phx-bad" style={{ marginTop: 8 }}>{errorMsg}</p>
        )}
      </section>

      <aside className="phx-col" aria-label="Mirror settings">
        <section className="phx-bcard">
          <div className="phx-bcard-head">
            <h2>Mirroring</h2>
            <button
              type="button"
              className={running ? 'phx-b phx-btn-sm' : 'phx-p phx-btn-sm'}
              disabled={!canMirror}
              onClick={running ? stop : start}
            >
              {running ? 'Stop mirroring' : 'Start mirroring'}
            </button>
          </div>
          <div className="phx-row">
            <div className="phx-t">
              <b>Quality</b>
              <span className="phx-mut">Resolution cap on the relay</span>
            </div>
            <div className="phx-sg" role="group" aria-label="Mirror quality">
              {['Auto', 'High', 'Low'].map((q) => (
                <button
                  key={q}
                  type="button"
                  className={quality === q ? 'is-sel' : ''}
                  aria-pressed={quality === q}
                  onClick={() => updateUiPrefs({ mirrorQuality: q })}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
          <div className="phx-row">
            <div className="phx-t">
              <b>Frame rate</b>
              <span className="phx-mut">Frames per second</span>
            </div>
            <div className="phx-sg" role="group" aria-label="Mirror frame rate">
              {[30, 60, 120].map((value) => (
                <button
                  key={value}
                  type="button"
                  className={Number(fps) === value ? 'is-sel' : ''}
                  aria-pressed={Number(fps) === value}
                  onClick={() => updateUiPrefs({ mirrorFps: value })}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div className="phx-row">
            <div className="phx-t">
              <b>Video only</b>
              <span className="phx-mut">The mirror relay streams H.264 video</span>
            </div>
            <span className="phx-chip-tag">H.264</span>
          </div>
        </section>

        <section className="phx-bcard">
          <div className="phx-bcard-head">
            <h2>While mirroring</h2>
            <span className="phx-bcard-meta">Click or swipe screen</span>
          </div>
          <form onSubmit={submitType} style={{ marginBottom: 8 }}>
            <label className="phx-field">
              <span className="phx-field-label">Type on the phone</span>
              <span className="phx-cmp" style={{ marginTop: 0 }}>
                <input
                  aria-label="Text to type on the phone"
                  placeholder="Send text to the phone"
                  value={typeText}
                  onChange={(e) => setTypeText(e.target.value)}
                />
                <button type="submit" className="phx-snd" aria-label="Send text" disabled={!typeText.trim()}>
                  <Icon name="send" size={17} strokeWidth={1.7} />
                </button>
              </span>
            </label>
          </form>
          <div className="phx-row" style={{ borderTop: 0, paddingTop: 4 }}>
            <div className="phx-t">
              <b>Snapshot</b>
              <span className="phx-mut">Saves a PNG frame to Transfers</span>
            </div>
            <button type="button" className="phx-b phx-btn-sm" disabled={mirrorState !== 'streaming' || snapshotBusy} onClick={handleSnapshot}>
              Snap
            </button>
          </div>
          <div className="phx-row">
            <div className="phx-t">
              <b>Record</b>
              <span className="phx-mut">Saves a WebM clip to Transfers</span>
            </div>
            <button type="button" className="phx-b phx-btn-sm" disabled={mirrorState !== 'streaming'} onClick={handleRecordToggle}>
              {recording ? 'Stop' : 'Record'}
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}
