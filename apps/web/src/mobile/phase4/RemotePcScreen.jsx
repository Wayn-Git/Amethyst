import React, { useEffect, useRef, useState } from 'react'
import { Keyboard, Maximize2, Monitor, Tablet } from 'lucide-react'
import { api } from '../../api'
import AppButton from '../../components/ui/AppButton'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { PcScreenCanvas } from './PcScreenCanvas'
import { RemoteModeTabs } from './RemoteScreen'
import { PcKeyboardSheet } from './PcKeyboardSheet'

/**
 * Portrait PC Screen + Touchpad view (/pc/remote/screen).
 */
export function RemotePcScreen({
  pcName,
  pcConnected,
  remote,
  onUpdateRemote,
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
  const [scrollVal, setScrollVal] = useState(50)
  const [draggingLock, setDraggingLock] = useState(false)

  const padRef = useRef(null)
  const pointersRef = useRef(new Map())
  const downTimeRef = useRef(0)
  const dragDistRef = useRef(0)
  const maxPointersRef = useRef(0)
  const lastTapRef = useRef(0)
  const dragHoldRef = useRef(false)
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

  const directTouch = Boolean(remote?.touchDirect)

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
      if (directTouch) {
        const { nx, ny } = getNorm(e)
        onSendCommand?.('remote.touch', { action: 'down', x: nx, y: ny, monitor: monitorIdx })
      }
    }
  }

  const handleScreenPointerMove = (e) => {
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (!pcConnected) return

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
      if (directTouch) {
        const { nx, ny } = getNorm(e)
        onSendCommand?.('remote.touch', { action: 'move', x: nx, y: ny, monitor: monitorIdx })
      } else {
        const scale = (remote?.touchpadSpeed || 100) / 100
        const rx = remRef.current.x + dx * 1.35 * scale
        const ry = remRef.current.y + dy * 1.35 * scale
        const ix = Math.trunc(rx)
        const iy = Math.trunc(ry)
        remRef.current.x = rx - ix
        remRef.current.y = ry - iy
        if (ix !== 0 || iy !== 0) sendDeltaRef.current?.(ix, iy)
      }
    }
  }

  const handleScreenPointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size === 0 && directTouch && pcConnected) {
      const { nx, ny } = getNorm(e)
      onSendCommand?.('remote.touch', { action: 'up', x: nx, y: ny, monitor: monitorIdx })
    }
  }

  const handlePointerDown = (e) => {
    if (!pcConnected) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    maxPointersRef.current = Math.max(maxPointersRef.current, pointersRef.current.size)
    if (pointersRef.current.size === 1) {
      const now = Date.now()
      downTimeRef.current = now
      dragDistRef.current = 0
      maxPointersRef.current = 1
      remRef.current = { x: 0, y: 0, scrollY: 0 }
      if (now - lastTapRef.current < 280) {
        dragHoldRef.current = true
        setDraggingLock(true)
        onSendCommand?.('remote.mouseDown', 'left')
      }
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
      const ticks = Math.trunc(sy)
      if (ticks !== 0 && pcConnected) {
        remRef.current.scrollY = sy - ticks
        onSendCommand?.('remote.scroll', { dx: 0, dy: ticks })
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
      const ix = Math.trunc(rx)
      const iy = Math.trunc(ry)
      remRef.current.x = rx - ix
      remRef.current.y = ry - iy
      if ((ix !== 0 || iy !== 0) && pcConnected) {
        sendDeltaRef.current?.(ix, iy)
      }
    }
  }

  const handlePointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size === 0) {
      const elapsed = Date.now() - downTimeRef.current
      if (dragHoldRef.current) {
        dragHoldRef.current = false
        setDraggingLock(false)
        onSendCommand?.('remote.mouseUp', 'left')
        if (pcConnected && dragDistRef.current < 8 && elapsed < 260) {
          lastTapRef.current = 0
          onSendCommand?.('remote.tapClick', 'Left click')
        }
        return
      }
      if (elapsed < 260 && dragDistRef.current < 10 && pcConnected) {
        if (maxPointersRef.current >= 2) {
          lastTapRef.current = 0
          onSendCommand?.('remote.rightClick', 'Right click')
        } else {
          lastTapRef.current = Date.now()
          onSendCommand?.('remote.tapClick', 'Left click')
        }
      }
      maxPointersRef.current = 0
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

        {/* Live PC screen preview — OS touch when Direct Touch ON, relative cursor move (no accidental clicks) when OFF */}
        <div
          onPointerDown={handleScreenPointerDown}
          onPointerMove={handleScreenPointerMove}
          onPointerUp={handleScreenPointerUp}
          onPointerCancel={handleScreenPointerUp}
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

        {/* Quick controls */}
        <div className="m4-pill-strip" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            aria-pressed={directTouch}
            onClick={() => {
              const next = !directTouch
              onUpdateRemote?.({ touchDirect: next })
              onToast?.(next ? 'OS Touchscreen mode on' : 'Trackpad mode on')
            }}
            style={directTouch ? { background: '#0A5FE0', color: '#fff', borderColor: '#0A5FE0' } : undefined}
          >
            <Tablet size={13} style={{ marginRight: 5 }} />
            {directTouch ? 'Direct touch: ON' : 'Direct touch'}
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => pcConnected && onSendCommand?.('remote.leftClick', 'Left click')}
          >
            Left click
          </AppButton>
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
            onClick={() => setSheet('keyboard')}
          >
            <Keyboard size={13} style={{ marginRight: 5 }} />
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
                onToast?.(`Monitor: ${monitors[next]?.label || monitors[next]?.name || `Display ${next + 1}`}`)
              }}
            >
              <Monitor size={13} style={{ marginRight: 5 }} />
              {monitors[monitorIdx]?.label || monitors[monitorIdx]?.name || `Display ${monitorIdx + 1}`}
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
              {draggingLock ? 'Dragging (left button held) · lift to drop' : 'Drag to move · 2× tap & hold to drag · 2-finger right-click'}
            </span>
          </div>

          <div className="m4-remote-scroll-rail">
            <div className="m-nslider-vtrack">
              <div
                className="m-nslider-vfill"
                style={{ transform: `scaleY(${scrollVal / 100})` }}
                aria-hidden="true"
              />
              <div className="m-nslider-vticks" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              {scrollVal > 4 && (
                <div
                  className="m-nslider-vthumb"
                  style={{ transform: `translateY(${100 - scrollVal}%)` }}
                  aria-hidden="true"
                />
              )}
              <input
                type="range"
                min={0}
                max={100}
                value={scrollVal}
                aria-label="Scroll wheel"
                className="m-nslider-vinput"
                onChange={(e) => {
                  const next = Number(e.target.value)
                  const delta = next - scrollVal
                  setScrollVal(next)
                  if (delta !== 0 && pcConnected) {
                    onSendCommand?.('remote.scroll', String(delta > 0 ? 1 : -1))
                  }
                }}
              />
            </div>
          </div>
        </div>
      </Phase3SkyShell>

      <PcKeyboardSheet
        open={sheet === 'keyboard'}
        pcName={pcName}
        pcConnected={pcConnected}
        onSendCommand={onSendCommand}
        onClose={() => setSheet(null)}
      />
    </>
  )
}

