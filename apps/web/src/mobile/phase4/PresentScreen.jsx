import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Crosshair,
  Maximize2,
  Monitor,
  MonitorOff,
  Play,
  RotateCcw,
  Square,
  Timer,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Textarea } from '../../components/ui/bento'
import { dispatchRemoteCommand, startNativeGyro } from '../liveBridge'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { RemoteModeTabs } from './RemoteScreen'
import { createAirMouseFilter, formatDurationClock } from './phase4Data'

/**
 * Presentation remote (/pc/remote/present) with prominent speaker cues,
 * slide jump, actual PC blackout, and native-gyro red laser pointer.
 */
export function PresentScreen({
  pcName,
  pcConnected,
  session,
  remote,
  onSelectMode,
  onUpdateRemote,
  onSendDelta,
  onEndPresentation,
  onOpenFullScreen,
  onBack,
}) {
  const [editingNotes, setEditingNotes] = useState(false)
  const [notesDraft, setNotesDraft] = useState(() => (remote.notes || []).join('\n'))

  const timerValRef = useRef(remote.presentTimerSec || 0)
  const deltaRef = useRef(onSendDelta)
  const nativeGyroRef = useRef(null)
  const laserFilter = useMemo(() => createAirMouseFilter(), [])

  useEffect(() => {
    timerValRef.current = remote.presentTimerSec || 0
  }, [remote.presentTimerSec])

  useEffect(() => {
    deltaRef.current = onSendDelta
  }, [onSendDelta])

  // Non-drifting 1s presenter timer
  useEffect(() => {
    if (!remote.presentRunning) return undefined
    const id = setInterval(() => {
      timerValRef.current += 1
      onUpdateRemote({ presentTimerSec: timerValRef.current })
    }, 1000)
    return () => clearInterval(id)
  }, [remote.presentRunning, onUpdateRemote])

  // Native 200Hz gyro (or web fallback) when Laser is active
  useEffect(() => {
    if (!pcConnected || !remote.laserOn || typeof window === 'undefined') {
      laserFilter.reset()
      return undefined
    }
    laserFilter.reset()
    let cancelled = false
    let webBound = false

    const onMotion = (evt) => {
      const rate = evt?.rotationRate
      if (!rate || (rate.alpha == null && rate.beta == null && rate.gamma == null)) return
      const { dx, dy } = laserFilter.step(rate, performance.now(), 1.0)
      if (dx !== 0 || dy !== 0) deltaRef.current?.(dx, dy)
    }

    startNativeGyro(1.0, (dx, dy) => {
      deltaRef.current?.(dx, dy)
    }).then((handle) => {
      if (cancelled) {
        handle?.stop?.()
        return
      }
      if (handle) {
        nativeGyroRef.current = handle
      } else {
        webBound = true
        window.addEventListener('devicemotion', onMotion)
      }
    })

    return () => {
      cancelled = true
      if (nativeGyroRef.current) {
        nativeGyroRef.current.stop()
        nativeGyroRef.current = null
      }
      if (webBound) window.removeEventListener('devicemotion', onMotion)
      laserFilter.reset()
    }
  }, [laserFilter, pcConnected, remote.laserOn])

  const slideIndex = remote.slideIndex || 1
  const slideCount = remote.slideCount

  const goPrev = () => {
    if (!pcConnected) return
    onUpdateRemote({ slideIndex: Math.max(1, slideIndex - 1) })
    dispatchRemoteCommand('remote.key', 'Left')
  }

  const goNext = () => {
    if (!pcConnected) return
    const nextIdx = slideCount ? Math.min(slideCount, slideIndex + 1) : slideIndex + 1
    onUpdateRemote({ slideIndex: nextIdx })
    dispatchRemoteCommand('remote.key', 'Right')
  }

  const toggleLaser = () => {
    const next = !remote.laserOn
    onUpdateRemote({ laserOn: next })
    if (pcConnected) {
      dispatchRemoteCommand('remote.presentLaser', next)
      if (next) dispatchRemoteCommand('remote.recenter')
    }
  }

  const recenterLaser = () => {
    laserFilter.reset()
    if (pcConnected) dispatchRemoteCommand('remote.recenter')
  }

  const toggleBlack = () => {
    const next = !remote.blackScreen
    onUpdateRemote({ blackScreen: next, whiteScreen: false })
    if (pcConnected) dispatchRemoteCommand('remote.presentBlack', next)
  }

  const toggleWhite = () => {
    const next = !remote.whiteScreen
    onUpdateRemote({ whiteScreen: next, blackScreen: false })
    if (pcConnected) dispatchRemoteCommand('remote.presentWhite', next)
  }

  const startSlideshow = () => {
    if (!pcConnected) return
    dispatchRemoteCommand('remote.key', 'F5')
    onUpdateRemote({ presentRunning: true })
  }

  const resetTimer = () => {
    timerValRef.current = 0
    onUpdateRemote({ presentRunning: false, presentTimerSec: 0 })
  }

  const commitNotes = () => {
    const lines = notesDraft.split('\n').map((s) => s.trim()).filter(Boolean)
    onUpdateRemote({ notes: lines })
  }

  return (
    <Phase3SkyShell
      screenName="present"
      gradient="files"
      title="Present"
      subtitle={`${pcConnected ? `${pcName} · ${typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : 'Connected'}` : `${pcName} offline`}`}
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

      {/* Slide Counter & Timer HUD */}
      <div className="m4-present-hud">
        <div className="m4-present-hud-box">
          <span className="m4-present-hud-lbl">Slide</span>
          <div
            className="m4-hero-counter"
            aria-label={slideCount ? `Slide ${slideIndex} of ${slideCount}` : `Slide ${slideIndex}`}
          >
            {slideCount ? `${slideIndex} / ${slideCount}` : `#${slideIndex}`}
          </div>
          <span className="m4-present-hud-sub">
            {remote.blackScreen ? 'Black screen active' : remote.whiteScreen ? 'Whiteout (W)' : remote.laserOn ? 'Red laser active' : 'Live deck'}
          </span>
        </div>

        <div className="m4-present-hud-box" style={{ alignItems: 'flex-end' }}>
          <span className="m4-present-hud-lbl">Elapsed</span>
          <div className="m4-hero-counter">{formatDurationClock(remote.presentTimerSec)}</div>
          <div style={{ display: 'inline-flex', gap: 6, marginTop: 4 }}>
            <AppButton
              variant="plain"
              className="m4-mini-reset-btn"
              onClick={() => onUpdateRemote({ presentRunning: !remote.presentRunning })}
            >
              <Timer size={12} />
              <span>{remote.presentRunning ? 'Pause' : 'Start'}</span>
            </AppButton>
            <AppButton
              variant="plain"
              className="m4-mini-reset-btn"
              onClick={resetTimer}
            >
              <RotateCcw size={12} />
              <span>Reset</span>
            </AppButton>
          </div>
        </div>
      </div>

      {/* Active Red Laser Banner */}
      {remote.laserOn && (
        <div className="m4-laser-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="m4-laser-pulse" />
            <span>Red laser active — tilt phone to point</span>
          </div>
          <AppButton
            variant="plain"
            className="m4-mini-reset-btn"
            onClick={recenterLaser}
          >
            <Crosshair size={12} strokeWidth={2.2} />
            <span>Center</span>
          </AppButton>
        </div>
      )}

      {/* Prominent Speaker Cues */}
      <div className="m4-notes-card" aria-label="Speaker notes">
        <div className="m4-notes-head">
          <span className="m4-notes-title">Speaker cues</span>
          <AppButton
            variant="plain"
            className="m4-mini-reset-btn"
            onClick={() => {
              if (editingNotes) commitNotes()
              setEditingNotes((v) => !v)
            }}
          >
            <span>{editingNotes ? 'Done' : 'Edit'}</span>
          </AppButton>
        </div>
        {editingNotes ? (
          <Textarea
            className="m4-notes-edit"
            value={notesDraft}
            rows={6}
            placeholder="Write talking points (one per line)..."
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={commitNotes}
          />
        ) : (remote.notes || []).length > 0 ? (
          (remote.notes || []).map((line, idx) => (
            <p key={idx} className="m4-notes-line">{line}</p>
          ))
        ) : (
          <p className="m4-notes-empty">No speaker cues yet — tap Edit to add talking points.</p>
        )}
      </div>

      {/* Large Primary Prev / Next Controls */}
      <div className="m4-slide-nav-row">
        <AppButton
          variant="plain"
          className="m4-slide-nav-btn m4-slide-nav-btn--lg"
          disabled={!pcConnected || slideIndex <= 1}
          onClick={goPrev}
        >
          <ChevronLeft size={22} strokeWidth={2.4} />
          <span>Previous</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-slide-nav-btn m4-slide-nav-btn--lg m4-slide-nav-btn--primary"
          disabled={!pcConnected || (slideCount != null && slideIndex >= slideCount)}
          onClick={goNext}
        >
          <span>Next slide</span>
          <ChevronRight size={22} strokeWidth={2.4} />
        </AppButton>
      </div>

      {/* 3x2 Large Presenter Action Grid */}
      <div className="m4-tile-grid-3">
        <AppButton
          variant="plain"
          className={`m4-deck-tile m4-deck-tile--lg ${remote.laserOn ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.laserOn}
          onClick={toggleLaser}
        >
          <CircleDot size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">Laser</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-deck-tile m4-deck-tile--lg ${remote.blackScreen ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.blackScreen}
          disabled={!pcConnected}
          onClick={toggleBlack}
        >
          <MonitorOff size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">Black</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-deck-tile m4-deck-tile--lg ${remote.whiteScreen ? 'm4-deck-tile--active' : ''}`}
          aria-pressed={remote.whiteScreen}
          disabled={!pcConnected}
          onClick={toggleWhite}
        >
          <Monitor size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">White</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-deck-tile m4-deck-tile--lg"
          disabled={!pcConnected}
          onClick={startSlideshow}
        >
          <Play size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">Start (F5)</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-deck-tile m4-deck-tile--lg"
          disabled={!pcConnected}
          onClick={() => {
            onUpdateRemote({ slideIndex: 1 })
            dispatchRemoteCommand('remote.key', 'Home')
          }}
        >
          <RotateCcw size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">Slide 1</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m4-deck-tile m4-deck-tile--lg"
          onClick={() => {
            if (pcConnected) {
              if (remote.blackScreen) dispatchRemoteCommand('remote.presentBlack', false)
              if (remote.whiteScreen) dispatchRemoteCommand('remote.presentWhite', false)
              if (remote.laserOn) dispatchRemoteCommand('remote.presentLaser', false)
              dispatchRemoteCommand('remote.key', 'Escape')
            }
            onEndPresentation()
          }}
        >
          <Square size={20} strokeWidth={2} />
          <span className="m4-deck-tile-label">End (Esc)</span>
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}
