import React, { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  Eye,
  EyeOff,
  Keyboard,
  Monitor,
  Power,
  Tablet,
  Volume2,
  X,
} from 'lucide-react'
import { api } from '../../api'
import AppButton from '../../components/ui/AppButton'
import NotchSlider from '../components/NotchSlider'
import { executeNativePhoneOp } from '../liveBridge'
import { PcScreenCanvas } from './PcScreenCanvas'
import { PcKeyboardSheet } from './PcKeyboardSheet'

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
  const [qualityMode, setQualityMode] = useState('720p')
  const [monitors, setMonitors] = useState([])
  const [monitorIdx, setMonitorIdx] = useState(0)
  const [liveFps, setLiveFps] = useState(0)
  const [hudVisible, setHudVisible] = useState(true)
  const streamSize = qualityMode === '1080p' ? '1920x1080' : '1280x720'

  const pointersRef = useRef(new Map())
  const downTimeRef = useRef(0)
  const dragDistRef = useRef(0)
  const remRef = useRef({ x: 0, y: 0, scrollY: 0 })
  const sendDeltaRef = useRef(onSendDelta)

  useEffect(() => {
    executeNativePhoneOp('screen.orientation', { mode: 'landscape' }).catch(() => {})
    return () => {
      executeNativePhoneOp('screen.orientation', { mode: 'auto' }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    sendDeltaRef.current = onSendDelta
  }, [onSendDelta])

  const getNorm = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      nx: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      ny: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    }
  }

  const handleScreenPointerDown = (e) => {
    if (!pcConnected) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      downTimeRef.current = Date.now()
      dragDistRef.current = 0
      remRef.current = { x: 0, y: 0, scrollY: 0 }
      if (remote.touchDirect) {
        const { nx, ny } = getNorm(e)
        onSendCommand?.('remote.touch', { action: 'down', x: nx, y: ny, monitor: monitorIdx })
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
      const ticks = Math.trunc(sy)
      if (ticks !== 0) {
        remRef.current.scrollY = sy - ticks
        onSendCommand?.('remote.scroll', { dx: 0, dy: ticks })
      } else {
        remRef.current.scrollY = sy
      }
      return
    }

    if (pointersRef.current.size === 1) {
      dragDistRef.current += Math.hypot(dx, dy)
      if (remote.touchDirect) {
        const { nx, ny } = getNorm(e)
        onSendCommand?.('remote.touch', { action: 'move', x: nx, y: ny, monitor: monitorIdx })
      } else {
        const scale = (remote?.touchpadSpeed || 100) / 100
        const rx = remRef.current.x + dx * 1.45 * scale
        const ry = remRef.current.y + dy * 1.45 * scale
        const ix = Math.trunc(rx)
        const iy = Math.trunc(ry)
        remRef.current.x = rx - ix
        remRef.current.y = ry - iy
        if (ix !== 0 || iy !== 0) {
          sendDeltaRef.current?.(ix, iy)
        }
      }
    }
  }

  const handleScreenPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    if (!pcConnected) return
    if (remote.touchDirect && pointersRef.current.size === 0) {
      const { nx, ny } = getNorm(e)
      onSendCommand?.('remote.touch', { action: 'up', x: nx, y: ny, monitor: monitorIdx })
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

      <div
        className="m4-pc-stream-frame m4-pc-stream-frame--full"
        style={{ padding: 0, touchAction: 'none' }}
        onPointerDown={handleScreenPointerDown}
        onPointerMove={handleScreenPointerMove}
        onPointerUp={handleScreenPointerUp}
        onPointerCancel={handleScreenPointerUp}
      >
        <PcScreenCanvas
          pcName={pcName}
          pcConnected={pcConnected}
          size={streamSize}
          fps={30}
          monitor={monitorIdx}
          onStats={(s) => setLiveFps(s.fps || 0)}
        />

        {hudVisible && (
          <>
            <nav className="m4-pc-rail m4-pc-rail--compact" aria-label="Full screen controls" onPointerDown={(e) => e.stopPropagation()}>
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
                  onToast?.(next ? 'OS Touchscreen mode on' : 'Trackpad mode on')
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
                    onToast?.(`Monitor: ${monitors[next]?.label || monitors[next]?.name || `Display ${next + 1}`}`)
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

            <div className="m4-pc-latency">
              {pcConnected
                ? `${monitors[monitorIdx]?.label ? `${monitors[monitorIdx].label} · ` : ''}${liveFps > 0 ? `${liveFps} fps · ` : ''}${typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : 'Live'}`
                : 'Connection lost'}
            </div>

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
          </>
        )}

        <AppButton
          variant="plain"
          aria-label={hudVisible ? 'Hide controls' : 'Show controls'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setHudVisible((v) => !v)}
          className="m4-dark-pill-btn"
          style={{ position: 'absolute', top: 10, right: 12, zIndex: 5, padding: '6px 10px' }}
        >
          {hudVisible ? <EyeOff size={15} /> : <Eye size={15} />}
        </AppButton>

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

      <PcKeyboardSheet
        open={sheet === 'keyboard'}
        pcName={pcName}
        pcConnected={pcConnected}
        onSendCommand={onSendCommand}
        onClose={() => setSheet(null)}
      />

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
            <NotchSlider
              title="PC sound"
              min={0}
              max={100}
              ticks
              value={metrics.volume}
              label="PC sound volume"
              onChange={(v) => onUpdateMetrics({ volume: v })}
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
