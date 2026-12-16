import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, Monitor, X } from 'lucide-react'
import { api } from '../../api'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { PcScreenCanvas } from './PcScreenCanvas'
import { RemoteModeTabs } from './RemoteScreen'

/**
 * Portrait PC Screen + Touchpad view (/pc/remote/screen).
 */
export function RemotePcScreen({
  pcName,
  pcConnected,
  remote,
  onSelectMode,
  onSendCommand,
  onSendDelta,
  onSendAbsolute,
  onOpenFullScreen,
  onReconnect,
  onBack,
  onToast,
}) {
  const [qualityMode, setQualityMode] = useState('720p') // '720p' | '1080p'
  const [monitors, setMonitors] = useState([])
  const [monitorIdx, setMonitorIdx] = useState(0)
  const [sheet, setSheet] = useState(null) // 'keyboard' | null
  const [typedText, setTypedText] = useState('')
  const [scrollVal, setScrollVal] = useState(50)

  const padRef = useRef(null)
  const pointersRef = useRef(new Map())
  const downTimeRef = useRef(0)
  const dragDistRef = useRef(0)
  const remRef = useRef({ x: 0, y: 0, scrollY: 0 })
  const sendDeltaRef = useRef(onSendDelta)

  useEffect(() => {
    sendDeltaRef.current = onSendDelta
  }, [onSendDelta])

  useEffect(() => {
    if (!pcConnected) return
    api.get('/remote/monitors').then((res) => {
      if (Array.isArray(res?.monitors) && res.monitors.length > 0) {
        setMonitors(res.monitors)
      }
    }).catch(() => {})
  }, [pcConnected])

  const streamSize = qualityMode === '1080p' ? '1920x1080' : '1280x720'

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      downTimeRef.current = Date.now()
      dragDistRef.current = 0
      remRef.current = { x: 0, y: 0, scrollY: 0 }
    }
  }

  const handlePointerMove = (e) => {
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointersRef.current.size === 2) {
      const sy = remRef.current.scrollY + dy * 0.12
      const ticks = sy > 0 ? Math.floor(sy) : Math.ceil(sy)
      if (ticks !== 0 && pcConnected) {
        remRef.current.scrollY = sy - ticks
        onSendCommand?.('remote.scroll', String(ticks))
      } else {
        remRef.current.scrollY = sy
      }
      return
    }

    if (pointersRef.current.size === 1) {
      dragDistRef.current += Math.hypot(dx, dy)
      const scale = (remote?.touchpadSpeed || 100) / 100
      const rx = remRef.current.x + dx * 1.45 * scale
      const ry = remRef.current.y + dy * 1.45 * scale
      const ix = rx > 0 ? Math.floor(rx) : Math.ceil(rx)
      const iy = ry > 0 ? Math.floor(ry) : Math.ceil(ry)
      remRef.current.x = rx - ix
      remRef.current.y = ry - iy
      if ((ix !== 0 || iy !== 0) && pcConnected) {
        sendDeltaRef.current?.(ix, iy)
      }
    }
  }

  const handlePointerUp = (e) => {
    const count = pointersRef.current.size
    pointersRef.current.delete(e.pointerId)
    const elapsed = Date.now() - downTimeRef.current
    if (elapsed < 240 && dragDistRef.current < 10 && pcConnected) {
      if (count === 2) {
        onSendCommand?.('remote.rightClick', 'Right click')
      } else if (count === 1) {
        onSendCommand?.('remote.tapClick', 'Left click')
      }
    }
  }

  return (
    <>
      <Phase3SkyShell
        screenName="remote-screen"
        title={pcName}
        subtitle={pcConnected ? 'Live PC screen' : `${pcName} offline`}
        onBack={onBack}
        rightAction={
          <AppButton
            variant="plain"
            className="m3-header-action"
            aria-label="Full screen"
            onClick={onOpenFullScreen}
          >
            <Maximize2 size={15} strokeWidth={2} />
            <span>Full</span>
          </AppButton>
        }
      >
        <RemoteModeTabs mode="screen" onSelectMode={onSelectMode} />

        {/* Live PC screen preview — also supports touch/drag mouse control */}
        <div
          onPointerDown={(e) => {
            if (!pcConnected) return
            const rect = e.currentTarget.getBoundingClientRect()
            const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
            const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
            onSendAbsolute?.(nx, ny)
            handlePointerDown(e)
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16 / 9',
            borderRadius: 16,
            overflow: 'hidden',
            background: '#11141c',
            border: '1px solid rgba(255,255,255,0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            touchAction: 'none',
          }}
        >
          <PcScreenCanvas
            pcName={pcName}
            pcConnected={pcConnected}
            size={streamSize}
            fps={30}
            monitor={monitorIdx}
            fallbackAction={
              <AppButton variant="plain" className="m4-row-pill" style={{ marginTop: 10 }} onClick={onReconnect}>
                Reconnect
              </AppButton>
            }
          />

          <AppButton
            variant="plain"
            aria-label="Open landscape full screen"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onOpenFullScreen?.()
            }}
            style={{
              position: 'absolute',
              right: 10,
              bottom: 10,
              width: 36,
              height: 36,
              borderRadius: 18,
              background: 'rgba(15,18,26,0.78)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid rgba(255,255,255,0.2)',
            }}
          >
            <Maximize2 size={16} strokeWidth={2} />
          </AppButton>
        </div>

        {/* Quick controls matching NectarLink Screen view */}
        <div className="m4-pill-strip" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => pcConnected && onSendCommand?.('remote.rightClick', 'Right click')}
          >
            Right click
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => pcConnected && onSendCommand?.('remote.key', 'Super_L+Tab')}
          >
            Task View
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => setSheet('keyboard')}
          >
            Keyboard
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => {
              const next = qualityMode === '720p' ? '1080p' : '720p'
              setQualityMode(next)
              onToast?.(`Screen stream ${next}`)
            }}
          >
            {qualityMode}
          </AppButton>
          {monitors.length > 1 && (
            <AppButton
              variant="plain"
              className="m4-row-pill"
              onClick={() => {
                const next = (monitorIdx + 1) % monitors.length
                setMonitorIdx(next)
                onToast?.(`Monitor: ${monitors[next]?.name || `Display ${next + 1}`}`)
              }}
            >
              <Monitor size={13} style={{ marginRight: 5 }} />
              {monitors[monitorIdx]?.name || `Display ${monitorIdx + 1}`}
            </AppButton>
          )}
        </div>

        {/* Touchpad + right-side scroll rail */}
        <div style={{ display: 'flex', gap: 10, alignItems: 'stretch', flex: 1, minHeight: 210 }}>
          <div
            ref={padRef}
            className="m4-touchpad"
            role="application"
            aria-label="PC Touchpad"
            style={{ flex: 1, minHeight: 210 }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <span className="m4-touchpad-hint" style={{ marginTop: 'auto', fontSize: 12, opacity: 0.72, textAlign: 'center' }}>
              Drag to move · Tap to click · Two fingers to right-click or scroll
            </span>
          </div>

          <div
            style={{
              width: 34,
              borderRadius: 16,
              background: 'rgba(15,18,26,0.06)',
              border: '1px solid rgba(15,18,26,0.1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '10px 0',
            }}
          >
            <input
              type="range"
              min={0}
              max={100}
              value={scrollVal}
              aria-label="Scroll wheel"
              onChange={(e) => {
                const next = Number(e.target.value)
                const delta = next - scrollVal
                setScrollVal(next)
                if (delta !== 0 && pcConnected) {
                  onSendCommand?.('remote.scroll', String(delta > 0 ? 1 : -1))
                }
              }}
              style={{
                writingMode: 'vertical-lr',
                width: 24,
                height: '100%',
                accentColor: 'var(--ui-accent, #3b82f6)',
              }}
            />
          </div>
        </div>
      </Phase3SkyShell>

      {sheet === 'keyboard' && typeof document !== 'undefined' && createPortal(
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="PC keyboard input"
          onClick={() => setSheet(null)}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Keyboard to {pcName}</h2>
              <AppButton variant="plain" className="m3-header-btn" aria-label="Close" onClick={() => setSheet(null)}>
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Input
                autoFocus
                className="m4-sheet-input"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder={`Type to ${pcName}...`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && typedText.trim() && pcConnected) {
                    onSendCommand?.('remote.type', typedText.trim())
                    setTypedText('')
                    setSheet(null)
                  }
                }}
              />
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  if (typedText.trim() && pcConnected) {
                    onSendCommand?.('remote.type', typedText.trim())
                  }
                  setTypedText('')
                  setSheet(null)
                }}
              >
                Send
              </AppButton>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}

