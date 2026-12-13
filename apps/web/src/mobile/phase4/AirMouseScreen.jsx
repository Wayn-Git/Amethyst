import React from 'react'
import { ChevronDown, ChevronUp, Crosshair, Maximize2, Move } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { RemoteModeTabs } from './RemoteScreen'

/**
 * Gyro / touch-fallback pointer screen (/pc/remote/air-mouse).
 */
export function AirMouseScreen({
  pcName,
  pcConnected,
  remote,
  onSelectMode,
  onUpdateRemote,
  onSendCommand,
  onOpenFullScreen,
  onBack,
  onToast,
}) {
  const startHold = () => {
    if (!pcConnected) {
      onToast?.(`${pcName} is offline`)
      return
    }
    if (!remote.airMouseConsent) {
      onUpdateRemote({ airMouseConsent: true, airMouseHolding: true })
      onToast?.('Motion sensor enabled for air mouse')
      return
    }
    onUpdateRemote({ airMouseHolding: true })
  }

  const endHold = () => {
    if (remote.airMouseHolding) {
      onUpdateRemote({ airMouseHolding: false })
    }
  }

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
        className={`m4-air-hold ${remote.airMouseHolding ? 'm4-air-hold--active' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Hold to move pointer"
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerCancel={endHold}
        onPointerLeave={endHold}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') startHold()
        }}
        onKeyUp={endHold}
      >
        <Move size={28} strokeWidth={2} />
        <p className="m4-placeholder-title">
          {remote.airMouseHolding ? 'Moving PC pointer...' : 'Hold to move'}
        </p>
        <p className="m4-placeholder-sub">
          Tilt phone or drag inside this pad.{' '}
          {remote.airMouseConsent ? 'Motion active.' : 'Touch fallback ready.'}
        </p>
      </div>

      <div className="m4-range-card">
        <div className="m4-range-head">
          <span>Speed</span>
          <span>{remote.airMouseSpeed}%</span>
        </div>
        <Input
          type="range"
          min={20}
          max={100}
          value={remote.airMouseSpeed}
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

      <div className="m4-tool-row-3">
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--ghost"
          onClick={() => {
            onUpdateRemote({ cursorX: 50, cursorY: 50 })
            onSendCommand?.('remote.recenter', 'Recentered')
          }}
        >
          <Crosshair size={16} strokeWidth={2} />
          <span>Recenter</span>
        </AppButton>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--ghost"
          disabled={!pcConnected}
          onClick={() => onSendCommand?.('remote.scrollUp', 'Scroll up')}
        >
          <ChevronUp size={16} strokeWidth={2} />
          <span>Scroll up</span>
        </AppButton>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--ghost"
          disabled={!pcConnected}
          onClick={() => onSendCommand?.('remote.scrollDown', 'Scroll down')}
        >
          <ChevronDown size={16} strokeWidth={2} />
          <span>Scroll down</span>
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}
