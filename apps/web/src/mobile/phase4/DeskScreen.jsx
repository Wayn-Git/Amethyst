import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Pause, Play, Sun, Wifi } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { formatLiveClock, formatLiveDate } from './phase4Data'
import { M_EASE_OUT } from '../motionTokens'

/**
 * StandBy / Desk clock view (/desk).
 * Renders real wall-clock time and hides exit chrome until tapped.
 */
export function DeskScreen({
  pcName,
  pcConnected,
  session,
  metrics,
  deskDimmed,
  onWakePc,
  onToggleMedia,
  onToggleDim,
  onExit,
}) {
  const [now, setNow] = useState(() => new Date())
  const [showExit, setShowExit] = useState(true)
  const hideTimerRef = useRef(null)

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 15000)
    return () => clearInterval(tick)
  }, [])

  const revealExit = () => {
    setShowExit(true)
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => setShowExit(false), 4000)
  }

  useEffect(() => {
    hideTimerRef.current = setTimeout(() => setShowExit(false), 4000)
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    }
  }, [])

  const pcStatusLabel =
    session?.state === 'waking'
      ? `Waking ${pcName}...`
      : pcConnected
        ? `${pcName} connected`
        : `${pcName} asleep or offline`

  return (
    <div
      className={`m4-desk-screen ${deskDimmed ? 'm4-desk-screen--dimmed' : ''}`}
      data-screen="desk"
      onClick={revealExit}
    >
      <div className="m4-desk-top">
        <h1 className="m4-desk-title">Desk mode</h1>
        <AnimatePresence>
          {showExit ? (
            <motion.div
              key="desk-exit"
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1, transition: { duration: 0.18, ease: M_EASE_OUT } }}
              exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.16, ease: M_EASE_OUT } }}
            >
              <AppButton
                variant="plain"
                className="m4-mini-pill-btn"
                onClick={(e) => {
                  e.stopPropagation()
                  onExit()
                }}
              >
                Exit
              </AppButton>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="m4-desk-center">
        <div className="m4-desk-clock" aria-label={`Time ${formatLiveClock(now)}`}>
          {formatLiveClock(now)}
        </div>
        <div className="m4-desk-date">{formatLiveDate(now)}</div>
        <div className="m4-desk-status">{pcStatusLabel}</div>
      </div>

      <div
        className="m4-desk-actions"
        onClick={(e) => e.stopPropagation()}
      >
        <AppButton
          variant="plain"
          className={`m4-desk-tile ${session?.state === 'waking' ? 'm4-desk-tile--active' : ''}`}
          onClick={onWakePc}
        >
          <Wifi size={20} strokeWidth={2} />
          <span>Wake PC</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-desk-tile ${metrics.pcPlaying ? 'm4-desk-tile--active' : ''}`}
          onClick={onToggleMedia}
        >
          {metrics.pcPlaying ? <Pause size={20} strokeWidth={2} /> : <Play size={20} strokeWidth={2} />}
          <span>{metrics.pcPlaying ? 'Pause' : 'Play'}</span>
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-desk-tile ${deskDimmed ? 'm4-desk-tile--active' : ''}`}
          aria-pressed={deskDimmed}
          onClick={onToggleDim}
        >
          <Sun size={20} strokeWidth={2} />
          <span>Dim</span>
        </AppButton>
      </div>
    </div>
  )
}
