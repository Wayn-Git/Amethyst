import React, { useEffect } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Maximize2,
  MonitorOff,
  Square,
  Timer,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { RemoteModeTabs } from './RemoteScreen'
import { formatDurationClock } from './phase4Data'

/**
 * Presentation remote (/pc/remote/present).
 */
export function PresentScreen({
  pcName,
  pcConnected,
  remote,
  onSelectMode,
  onUpdateRemote,
  onEndPresentation,
  onOpenFullScreen,
  onBack,
  onToast,
}) {
  useEffect(() => {
    if (!remote.presentRunning) return undefined
    const id = setInterval(() => {
      onUpdateRemote({ presentTimerSec: (remote.presentTimerSec || 0) + 1 })
    }, 1000)
    return () => clearInterval(id)
  }, [remote.presentRunning, remote.presentTimerSec, onUpdateRemote])

  const slideIndex = remote.slideIndex || 1
  const slideCount = remote.slideCount || 18

  return (
    <Phase3SkyShell
      screenName="present"
      gradient="files"
      title="Present"
      subtitle={`Slides on ${pcName}, ${formatDurationClock(remote.presentTimerSec)}`}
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
      <RemoteModeTabs mode="present" onSelectMode={onSelectMode} />

      <div>
        <div className="m4-hero-counter" aria-label={`Slide ${slideIndex} of ${slideCount}`}>
          {slideIndex} / {slideCount}
        </div>
        <p className="m4-hero-sub">
          {remote.blackScreen ? 'Screen blanked on PC' : 'Slide'}
        </p>
      </div>

      <div className="m4-notes-card" aria-label="Speaker notes">
        <p className="m2-list-title" style={{ marginBottom: 6 }}>
          Speaker notes
        </p>
        {(remote.notes || []).map((line, idx) => (
          <p key={idx} style={{ margin: '0 0 6px' }}>
            {line}
          </p>
        ))}
      </div>

      <div className="m4-slide-nav-row">
        <AppButton
          variant="plain"
          className="m4-slide-nav-btn"
          disabled={!pcConnected || slideIndex <= 1}
          onClick={() => onUpdateRemote({ slideIndex: Math.max(1, slideIndex - 1) })}
        >
          <ChevronLeft size={20} strokeWidth={2.2} />
          <span>Previous slide</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-slide-nav-btn m4-slide-nav-btn--primary"
          disabled={!pcConnected || slideIndex >= slideCount}
          onClick={() =>
            onUpdateRemote({ slideIndex: Math.min(slideCount, slideIndex + 1) })
          }
        >
          <span>Next slide</span>
          <ChevronRight size={20} strokeWidth={2.2} />
        </AppButton>
      </div>

      <div className="m4-tile-grid-4">
        <AppButton
          variant="plain"
          className={`m4-deck-tile ${remote.laserOn ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.laserOn}
          onClick={() => {
            const next = !remote.laserOn
            onUpdateRemote({ laserOn: next })
            onToast?.(next ? 'Laser pointer on' : 'Laser pointer off')
          }}
        >
          <CircleDot size={18} strokeWidth={2} />
          <span className="m4-deck-tile-label">Laser</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-deck-tile ${remote.blackScreen ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.blackScreen}
          onClick={() => {
            const next = !remote.blackScreen
            onUpdateRemote({ blackScreen: next })
            onToast?.(next ? 'PC screen blacked out' : 'Slide restored')
          }}
        >
          <MonitorOff size={18} strokeWidth={2} />
          <span className="m4-deck-tile-label">Black screen</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-deck-tile ${remote.presentRunning ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.presentRunning}
          onClick={() => {
            onUpdateRemote({ presentRunning: !remote.presentRunning })
          }}
        >
          <Timer size={18} strokeWidth={2} />
          <span className="m4-deck-tile-label">
            {remote.presentRunning ? formatDurationClock(remote.presentTimerSec) : 'Timer'}
          </span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-deck-tile"
          onClick={onEndPresentation}
        >
          <Square size={18} strokeWidth={2} />
          <span className="m4-deck-tile-label">End</span>
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}
