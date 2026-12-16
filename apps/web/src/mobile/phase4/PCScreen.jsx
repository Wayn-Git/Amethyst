import React, { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  Keyboard,
  Monitor,
  Power,
  Tablet,
  Volume2,
  X,
} from 'lucide-react'
import { api } from '../../api'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { PcScreenCanvas } from './PcScreenCanvas'

/**
 * Landscape full-screen PC remote view (/pc/screen, 844x390).
 */
export function PCScreen({
  pcName,
  pcConnected,
  session,
  remote,
  metrics,
  onUpdateRemote,
  onUpdateMetrics,
  onSendCommand,
  onSendDelta,
  onSendAbsolute,
  onRequestPowerAction,
  onReconnect,
  onBack,
  onToast,
}) {
  const [sheet, setSheet] = useState(null) // 'keyboard' | 'sound' | 'power' | null
  const [textInput, setTextInput] = useState('')
  const [qualityMode, setQualityMode] = useState('720p')
  const [monitors, setMonitors] = useState([])
  const [monitorIdx, setMonitorIdx] = useState(0)
  const [liveFps, setLiveFps] = useState(0)
  const streamSize = qualityMode === '1080p' ? '1920x1080' : '1280x720'

  const pointersRef = useRef(new Map())
  const downTimeRef = useRef(0)
  const dragDistRef = useRef(0)
  const remRef = useRef({ x: 0, y: 0, scrollY: 0 })
  const sendDeltaRef = useRef(onSendDelta)

  useEffect(() => {
    sendDeltaRef.current = onSendDelta
  }, [onSendDelta])

  const handleScreenPointerDown = (e) => {
    if (!pcConnected) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      downTimeRef.current = Date.now()
      dragDistRef.current = 0
      remRef.current = { x: 0, y: 0, scrollY: 0 }
      if (remote.touchDirect) {
        const rect = e.currentTarget.getBoundingClientRect()
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
        onSendAbsolute?.(nx, ny)
      }
    }
  }

  const handleScreenPointerMove = (e) => {
    if (!pcConnected) return
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointersRef.current.size === 2) {
      const sy = remRef.current.scrollY + dy * 0.12
      const ticks = sy > 0 ? Math.floor(sy) : Math.ceil(sy)
      if (ticks !== 0) {
        remRef.current.scrollY = sy - ticks
        onSendCommand?.('remote.scroll', String(ticks))
      } else {
        remRef.current.scrollY = sy
      }
      return
    }

    if (pointersRef.current.size === 1) {
      dragDistRef.current += Math.hypot(dx, dy)
      if (remote.touchDirect) {
        const rect = e.currentTarget.getBoundingClientRect()
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
        onSendAbsolute?.(nx, ny)
      } else {
        const scale = (remote?.touchpadSpeed || 100) / 100
        const rx = remRef.current.x + dx * 1.45 * scale
        const ry = remRef.current.y + dy * 1.45 * scale
        const ix = rx > 0 ? Math.floor(rx) : Math.ceil(rx)
        const iy = ry > 0 ? Math.floor(ry) : Math.ceil(ry)
        remRef.current.x = rx - ix
        remRef.current.y = ry - iy
        if (ix !== 0 || iy !== 0) {
          sendDeltaRef.current?.(ix, iy)
        }
      }
    }
  }

  const handleScreenPointerUp = (e) => {
    const count = pointersRef.current.size
    pointersRef.current.delete(e.pointerId)
    if (!pcConnected) return
    const elapsed = Date.now() - downTimeRef.current
    if (elapsed < 260 && dragDistRef.current < 10) {
      if (count === 2) {
        onSendCommand?.('remote.rightClick', 'Right click')
      } else if (count === 1) {
        const rect = e.currentTarget.getBoundingClientRect()
        const x = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100)
        const y = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)
        onUpdateRemote({ cursorX: x, cursorY: y })
        onSendCommand?.('remote.tapClick', 'Left click')
      }
    }
  }

  React.useEffect(() => {
    if (!pcConnected) return
    api.get('/remote/monitors').then((res) => {
      if (Array.isArray(res?.monitors) && res.monitors.length > 0) {
        setMonitors(res.monitors)
      }
    }).catch(() => {})
  }, [pcConnected])

  return (
    <div className="m4-landscape-screen" data-screen="pc-screen">
      <h1 className="m4-sr-only">PC full screen view on {pcName}</h1>

      <nav className="m4-pc-rail" aria-label="Full screen controls">
        <AppButton
          variant="plain"
          className="m4-pc-rail-btn"
          aria-label="Exit full screen"
          onClick={onBack}
        >
          <ChevronLeft size={20} strokeWidth={2.2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'keyboard' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Keyboard"
          onClick={() => setSheet((s) => (s === 'keyboard' ? null : 'keyboard'))}
        >
          <Keyboard size={19} strokeWidth={2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${remote.touchDirect ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Touch input"
          aria-pressed={remote.touchDirect}
          onClick={() => {
            const next = !remote.touchDirect
            onUpdateRemote({ touchDirect: next })
            onToast?.(next ? 'Direct touch input on' : 'Trackpad mode on')
          }}
        >
          <Tablet size={19} strokeWidth={2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'sound' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Sound"
          onClick={() => setSheet((s) => (s === 'sound' ? null : 'sound'))}
        >
          <Volume2 size={19} strokeWidth={2} />
        </AppButton>

        {monitors.length > 1 && (
          <AppButton
            variant="plain"
            className="m4-pc-rail-btn"
            aria-label="Switch monitor"
            onClick={() => {
              const next = (monitorIdx + 1) % monitors.length
              setMonitorIdx(next)
              onToast?.(`Monitor: ${monitors[next]?.name || `Display ${next + 1}`}`)
            }}
          >
            <Monitor size={19} strokeWidth={2} />
          </AppButton>
        )}

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'power' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Power"
          onClick={() => setSheet((s) => (s === 'power' ? null : 'power'))}
        >
          <Power size={19} strokeWidth={2} />
        </AppButton>
      </nav>

      <div
        className="m4-pc-stream-frame"
        style={{ padding: 0, touchAction: 'none' }}
        onPointerDown={handleScreenPointerDown}
        onPointerMove={handleScreenPointerMove}
        onPointerUp={handleScreenPointerUp}
        onPointerCancel={handleScreenPointerUp}
      >
        <div className="m4-pc-latency">
          {pcConnected
            ? `${liveFps > 0 ? `${liveFps} fps · ` : session?.fps ? `${session.fps} fps · ` : ''}${typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : 'Live'}`
            : 'Connection lost'}
        </div>

        <PcScreenCanvas
          pcName={pcName}
          pcConnected={pcConnected}
          size={streamSize}
          fps={30}
          monitor={monitorIdx}
          onStats={(s) => setLiveFps(s.fps || 0)}
        />

        {/* Quick mouse/key pills on bottom-right of landscape stream */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            right: 12,
            bottom: 12,
            display: 'flex',
            gap: 6,
            zIndex: 4,
          }}
        >
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={() => pcConnected && onSendCommand?.('remote.tapClick', 'Left click')}
          >
            Click
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={() => pcConnected && onSendCommand?.('remote.rightClick', 'Right click')}
          >
            Right
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={() => pcConnected && onSendCommand?.('remote.key', 'Escape')}
          >
            Esc
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={() => {
              const next = qualityMode === '720p' ? '1080p' : '720p'
              setQualityMode(next)
              onToast?.(`Screen stream ${next}`)
            }}
          >
            {qualityMode}
          </AppButton>
        </div>

        {!pcConnected && (
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <AppButton
              variant="plain"
              className="m4-dark-pill-btn m4-dark-pill-btn--primary"
              onClick={onReconnect}
            >
              Reconnect
            </AppButton>
            <AppButton
              variant="plain"
              className="m4-dark-pill-btn"
              onClick={onBack}
            >
              Exit
            </AppButton>
          </div>
        )}
      </div>

      {sheet === 'keyboard' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">PC Keyboard</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Type text to send"
              aria-label="PC text input"
            />
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              onClick={() => {
                if (textInput.trim()) onSendCommand?.('remote.type', textInput.trim())
                setTextInput('')
                setSheet(null)
              }}
            >
              Send
            </AppButton>
          </div>
        </div>
      )}

      {sheet === 'sound' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">PC Sound · {metrics.volume}%</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              type="range"
              min={0}
              max={100}
              value={metrics.volume}
              aria-label="PC sound volume"
              className="m4-range-input"
              onChange={(e) => onUpdateMetrics({ volume: Number(e.target.value) })}
            />
          </div>
        </div>
      )}

      {sheet === 'power' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Power actions for {pcName}</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <div className="m4-tool-row-3">
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  onSendCommand?.('sys.lock', 'Lock')
                  setSheet(null)
                }}
              >
                Lock
              </AppButton>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  setSheet(null)
                  onRequestPowerAction?.('sleep-pc')
                }}
              >
                Sleep
              </AppButton>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  setSheet(null)
                  onRequestPowerAction?.('shutdown-pc')
                }}
              >
                Shut down
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
