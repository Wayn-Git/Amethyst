import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Crosshair, Lock, Maximize2, Move, RotateCcw, Unlock } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { RemoteModeTabs } from './RemoteScreen'
import { startNativeGyro } from '../liveBridge'
import { createAirMouseFilter } from './phase4Data'

const DEFAULT_AIR_MOUSE_SPEED = 60

/**
 * NectarLink-matched gyroscope + touch-fallback pointer screen (/pc/remote/air-mouse).
 */
export function AirMouseScreen({
  pcName,
  pcConnected,
  remote,
  onSelectMode,
  onUpdateRemote,
  onSendCommand,
  onSendDelta,
  onOpenFullScreen,
  onBack,
}) {
  const [padHeld, setPadHeld] = useState(false)
  const [hasGyro, setHasGyro] = useState(false)

  const lastPtrRef = useRef(null)
  const deltaRef = useRef(onSendDelta)
  const speedRef = useRef(remote.airMouseSpeed || DEFAULT_AIR_MOUSE_SPEED)
  const nativeGyroRef = useRef(null)
  const filter = useMemo(() => createAirMouseFilter(), [])

  const aiming = pcConnected && (padHeld || Boolean(remote.airMouseHolding))

  useEffect(() => {
    deltaRef.current = onSendDelta
    const spd = remote.airMouseSpeed || DEFAULT_AIR_MOUSE_SPEED
    speedRef.current = spd
    nativeGyroRef.current?.setSensitivity?.(spd / DEFAULT_AIR_MOUSE_SPEED)
  }, [onSendDelta, remote.airMouseSpeed])

  useEffect(() => {
    if (!aiming || typeof window === 'undefined') {
      filter.reset()
      return undefined
    }
    filter.reset()
    let cancelled = false
    let webBound = false

    const onMotion = (evt) => {
      const rate = evt?.rotationRate
      if (!rate || (rate.alpha == null && rate.beta == null && rate.gamma == null)) return
      setHasGyro(true)
      const sens = (speedRef.current || DEFAULT_AIR_MOUSE_SPEED) / DEFAULT_AIR_MOUSE_SPEED
      const { dx, dy } = filter.step(rate, performance.now(), sens)
      if (dx !== 0 || dy !== 0) {
        deltaRef.current?.(dx, dy)
      }
    }

    const onHide = () => {
      if (document.hidden) {
        setPadHeld(false)
        onUpdateRemote({ airMouseHolding: false })
      }
    }

    startNativeGyro((speedRef.current || DEFAULT_AIR_MOUSE_SPEED) / DEFAULT_AIR_MOUSE_SPEED, (dx, dy) => {
      deltaRef.current?.(dx, dy)
    }).then((handle) => {
      if (cancelled) {
        handle?.stop?.()
        return
      }
      if (handle) {
        nativeGyroRef.current = handle
        setHasGyro(true)
      } else {
        webBound = true
        window.addEventListener('devicemotion', onMotion)
      }
    })

    document.addEventListener('visibilitychange', onHide)
    return () => {
      cancelled = true
      if (nativeGyroRef.current) {
        nativeGyroRef.current.stop()
        nativeGyroRef.current = null
      }
      if (webBound) window.removeEventListener('devicemotion', onMotion)
      document.removeEventListener('visibilitychange', onHide)
      filter.reset()
    }
  }, [aiming, filter, onUpdateRemote])

  const startHold = (e) => {
    if (!pcConnected) return
    e?.currentTarget?.setPointerCapture?.(e.pointerId)
    lastPtrRef.current = e ? { x: e.clientX, y: e.clientY } : null
    setPadHeld(true)
    if (!remote.airMouseConsent) onUpdateRemote({ airMouseConsent: true })
  }

  const moveHold = (e) => {
    if (!pcConnected || !padHeld || !lastPtrRef.current || hasGyro) return
    const dx = Math.round((e.clientX - lastPtrRef.current.x) * ((speedRef.current || DEFAULT_AIR_MOUSE_SPEED) / 38))
    const dy = Math.round((e.clientY - lastPtrRef.current.y) * ((speedRef.current || DEFAULT_AIR_MOUSE_SPEED) / 38))
    lastPtrRef.current = { x: e.clientX, y: e.clientY }
    if (dx || dy) deltaRef.current?.(dx, dy)
  }

  const endHold = () => {
    lastPtrRef.current = null
    setPadHeld(false)
  }

  const speed = remote.airMouseSpeed || DEFAULT_AIR_MOUSE_SPEED
  const locked = Boolean(remote.airMouseHolding)

  return (
    <Phase3SkyShell
      screenName="air-mouse"
      title="Air mouse"
      subtitle={pcConnected ? `Pointing on ${pcName}` : `${pcName} offline`}
      onBack={onBack}
      rightAction={
        <AppButton
          variant="plain"
          className="m3-header-action"
          aria-label="Full screen"
          onClick={onOpenFullScreen}
        >
          <Maximize2 size={15} strokeWidth={2} />
          <span>Screen</span>
        </AppButton>
      }
    >
      <RemoteModeTabs mode="air-mouse" onSelectMode={onSelectMode} />

      <div
        className={`m4-air-hold ${aiming ? 'm4-air-hold--active' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Hold to move pointer"
        onPointerDown={startHold}
        onPointerMove={moveHold}
        onPointerUp={endHold}
        onPointerCancel={endHold}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') startHold()
        }}
        onKeyUp={endHold}
      >
        <Move size={30} strokeWidth={2} />
        <p className="m4-placeholder-title">
          {aiming ? 'Aiming PC pointer...' : 'Hold to aim'}
        </p>
        <p className="m4-placeholder-sub">
          {hasGyro
            ? 'Gyro active · tilt wrist to steer.'
            : 'Hold & tilt wrist, or drag to steer.'}
        </p>
      </div>

      <div className="m4-click-row">
        <AppButton
          variant="plain"
          className={`m3-btn ${locked ? 'm3-btn--primary' : 'm3-btn--ghost'}`}
          disabled={!pcConnected}
          onClick={() => {
            const next = !locked
            onUpdateRemote({ airMouseHolding: next, airMouseConsent: true })
          }}
        >
          {locked ? <Lock size={15} strokeWidth={2} /> : <Unlock size={15} strokeWidth={2} />}
          <span>{locked ? 'Keep aiming: On' : 'Keep aiming'}</span>
        </AppButton>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--ghost"
          disabled={!pcConnected}
          onClick={() => {
            filter.reset()
            onUpdateRemote({ cursorX: 50, cursorY: 50 })
            onSendCommand?.('remote.recenter', 'Recentered')
          }}
        >
          <Crosshair size={15} strokeWidth={2} />
          <span>Recenter</span>
        </AppButton>
      </div>

      <div className="m4-range-card">
        <div className="m4-range-head">
          <span>Speed</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span>{speed}%</span>
            <AppButton
              variant="plain"
              className="m4-mini-reset-btn"
              aria-label="Reset pointer speed"
              disabled={speed === DEFAULT_AIR_MOUSE_SPEED}
              onClick={() => {
                onUpdateRemote({ airMouseSpeed: DEFAULT_AIR_MOUSE_SPEED })
              }}
            >
              <RotateCcw size={12} strokeWidth={2.2} />
              <span>Reset</span>
            </AppButton>
          </div>
        </div>
        <Input
          type="range"
          min={20}
          max={100}
          value={speed}
          aria-label="Pointer speed"
          className="m4-range-input"
          onChange={(e) =>
            onUpdateRemote({ airMouseSpeed: Number(e.target.value) })
          }
        />
      </div>

      <div className="m4-click-row">
        <AppButton
          variant="plain"
          className="m4-click-btn"
          disabled={!pcConnected}
          onClick={() => onSendCommand?.('remote.leftClick', 'Left click')}
        >
          Left click
        </AppButton>
        <AppButton
          variant="plain"
          className="m4-click-btn"
          disabled={!pcConnected}
          onClick={() => onSendCommand?.('remote.rightClick', 'Right click')}
        >
          Right click
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}
