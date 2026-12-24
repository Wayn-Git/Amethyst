import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from '../../../components/Icon.jsx'
import ResultCard from './ResultCard.jsx'

const POP_RAYS = [0, 45, 90, 135, 180, 225, 270, 315]

/**
 * Full-card Parachute Arrow Processing → Pop → Complete animation:
 *   1. idle      – centered circular arrow button filling the Result card
 *   2. launch    – elastic bowstring flings the arrow high into the sky
 *   3. descend   – large parachute canopy opens; arrow sways gently downward
 *                  across the full card height while progress fills 0% -> 100%
 *   4. land      – touchdown pops the parachute with a radial burst + ring
 *   5. complete  – morphs into an animated green checkmark ("Complete · 100%")
 *   6. result    – smoothly reveals the downloadable ResultCard
 */
export default function ParachuteResult({
  processing = false,
  result = null,
  originalSize = 0,
  downloadLabel = 'Download Result',
  onPreview,
}) {
  // stage: 'idle' | 'launch' | 'descend' | 'land' | 'complete' | 'result'
  const [stage, setStage] = useState(result ? 'result' : 'idle')
  const [pct, setPct] = useState(0)
  const timersRef = useRef([])
  const rafRef = useRef(null)
  const descentStartRef = useRef(0)
  const lastResultIdRef = useRef(result?.job_id || null)

  const clearAll = () => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }

  useEffect(() => {
    if (!processing) return
    clearAll()
    setPct(0)
    setStage('launch')

    timersRef.current.push(
      window.setTimeout(() => {
        setStage('descend')
        descentStartRef.current = performance.now()
        const tick = (now) => {
          const elapsed = (now - descentStartRef.current) / 1000
          const next = Math.min(92, Math.round(92 * (1 - Math.exp(-elapsed / 1.15))))
          setPct(next)
          if (next < 92) {
            rafRef.current = window.requestAnimationFrame(tick)
          }
        }
        rafRef.current = window.requestAnimationFrame(tick)
      }, 420)
    )

    return () => clearAll()
  }, [processing])

  useEffect(() => {
    if (processing) return

    if (!result) {
      clearAll()
      lastResultIdRef.current = null
      setPct(0)
      setStage('idle')
      return
    }

    if (lastResultIdRef.current === result.job_id && stage === 'result') {
      return
    }
    lastResultIdRef.current = result.job_id

    clearAll()
    // Ensure a crisp full descent from near the top line even on instant local jobs
    const currentPct = pct
    const startPct = currentPct < 15 ? 0 : Math.min(currentPct, 65)
    setStage('descend')
    const start = performance.now()
    const finishDuration = 1650

    const tick = (now) => {
      const t = Math.min(1, (now - start) / finishDuration)
      // Gentle ease-out so the final touchdown feels floaty like a real parachute
      const eased = 1 - Math.pow(1 - t, 2.2)
      setPct(Math.round(startPct + (100 - startPct) * eased))
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(tick)
      } else {
        setStage('land')
        timersRef.current.push(
          window.setTimeout(() => setStage('complete'), 480),
          window.setTimeout(() => setStage('result'), 1320)
        )
      }
    }
    rafRef.current = window.requestAnimationFrame(tick)

    return () => clearAll()
  }, [processing, result])

  // Start right below "Processing..." (top green line) and float down to bar level
  const dropProgress = Math.max(0, Math.min(1, pct / 100))
  const chuteY = -175 + dropProgress * 175

  return (
    <div className="fc-pr-root">
      <AnimatePresence mode="wait">
        {stage === 'idle' && (
          <motion.div
            key="idle"
            className="fc-pr-stage"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.94 }}
            transition={{ duration: 0.22 }}
          >
            <div className="fc-pr-circle">
              <Icon name="arrow-down" size={24} />
            </div>
            <span className="fc-pr-hint">Ready to process</span>
          </motion.div>
        )}

        {(stage === 'launch' || stage === 'descend' || stage === 'land' || stage === 'complete') && (
          <motion.div
            key="anim"
            className="fc-pr-stage is-active"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.24 }}
          >
            <div className={`fc-pr-status${stage === 'complete' ? ' is-done' : ''}`}>
              {stage === 'complete'
                ? 'Complete'
                : stage === 'launch'
                  ? 'Launching…'
                  : stage === 'land'
                    ? 'Done!'
                    : 'Processing…'}
            </div>

            {/* Full-Height Sky Arena */}
            <div className="fc-pr-arena" aria-hidden="true">
              {stage === 'launch' && (
                <motion.div
                  className="fc-pr-launch-arrow"
                  initial={{ y: 18, scale: 0.85, opacity: 1 }}
                  animate={{ y: -175, scale: 1.08, opacity: 1 }}
                  transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
                >
                  <svg viewBox="0 0 36 28" width="38" height="30" fill="none">
                    <rect x="6" y="7" width="24" height="4" rx="2" fill="currentColor" />
                    <path
                      d="M8.5 11L11 23a2.5 2.5 0 0 0 2.45 2h9.1A2.5 2.5 0 0 0 25 23l2.5-12Z"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      fill="color-mix(in oklch, currentColor 22%, transparent)"
                      strokeLinejoin="round"
                    />
                    <line x1="14" y1="11" x2="15" y2="24" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                    <line x1="22" y1="11" x2="21" y2="24" stroke="currentColor" strokeWidth="1.5" opacity="0.65" />
                    <line x1="10" y1="17.5" x2="26" y2="17.5" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
                  </svg>
                </motion.div>
              )}

              {(stage === 'descend' || stage === 'land') && (
                <motion.div
                  className="fc-pr-chute-rig"
                  animate={{
                    y: stage === 'land' ? 0 : chuteY,
                    x: stage === 'land' ? 0 : [0, -14, 13, -10, 9, -5, 0],
                    rotate: stage === 'land' ? 0 : [0, -14, 13, -10, 9, -5, 0],
                  }}
                  transition={{
                    y: { duration: 0.14, ease: 'linear' },
                    x:
                      stage === 'land'
                        ? { duration: 0.18 }
                        : { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
                    rotate:
                      stage === 'land'
                        ? { duration: 0.18 }
                        : { duration: 2.0, repeat: Infinity, ease: 'easeInOut' },
                  }}
                >
                  {/* Tall Rounded Parachute Balloon Canopy — inflates on open, pops on landing */}
                  <motion.svg
                    viewBox="0 0 68 58"
                    width="68"
                    height="58"
                    className="fc-pr-canopy"
                    initial={{ scale: 0.2, opacity: 0 }}
                    animate={
                      stage === 'land'
                        ? { scale: [1, 1.38, 1.72], y: [0, -8, -18], opacity: [1, 0.85, 0] }
                        : { scale: 1, y: 0, opacity: 1 }
                    }
                    transition={{
                      duration: stage === 'land' ? 0.36 : 0.3,
                      ease: 'easeOut',
                    }}
                  >
                    <path
                      d="M12 36 C2 20, 12 4, 34 4 C56 4, 66 20, 56 36 Z"
                      fill="currentColor"
                    />
                    <path
                      d="M23 36 C17 21, 22 6, 34 6 C46 6, 51 21, 45 36 Z"
                      fill="rgba(255,255,255,0.22)"
                    />
                    <line x1="16" y1="36" x2="25" y2="56" stroke="currentColor" strokeWidth="1.8" />
                    <line x1="34" y1="36" x2="34" y2="56" stroke="currentColor" strokeWidth="1.8" />
                    <line x1="52" y1="36" x2="43" y2="56" stroke="currentColor" strokeWidth="1.8" />
                  </motion.svg>

                  {/* Hanging Basket Body */}
                  <motion.svg
                    viewBox="0 0 36 28"
                    width="34"
                    height="26"
                    fill="none"
                    className="fc-pr-arrow-body"
                    animate={stage === 'land' ? { scale: [1, 1.22, 0.9], opacity: [1, 1, 0] } : { scale: 1, opacity: 1 }}
                    transition={{ duration: 0.34, ease: 'easeOut' }}
                  >
                    <rect x="5" y="4" width="26" height="4.5" rx="2" fill="currentColor" />
                    <path
                      d="M8 8.5L10.6 22a2.6 2.6 0 0 0 2.55 2.1h9.7A2.6 2.6 0 0 0 25.4 22L28 8.5Z"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      fill="color-mix(in oklch, currentColor 20%, transparent)"
                      strokeLinejoin="round"
                    />
                    <line x1="14" y1="8.5" x2="15" y2="23.5" stroke="currentColor" strokeWidth="1.5" opacity="0.6" />
                    <line x1="22" y1="8.5" x2="21" y2="23.5" stroke="currentColor" strokeWidth="1.5" opacity="0.6" />
                    <line x1="9.5" y1="16" x2="26.5" y2="16" stroke="currentColor" strokeWidth="1.5" opacity="0.5" />
                  </motion.svg>
                </motion.div>
              )}

              {/* Parachute Pop Burst Ring & Radial Rays on Touchdown */}
              {stage === 'land' && (
                <div className="fc-pr-pop-burst">
                  <motion.span
                    className="fc-pr-pop-ring"
                    initial={{ scale: 0.25, opacity: 0.95 }}
                    animate={{ scale: 2.35, opacity: 0 }}
                    transition={{ duration: 0.44, ease: [0.16, 1, 0.3, 1] }}
                  />
                  {POP_RAYS.map((deg) => (
                    <motion.span
                      key={deg}
                      className="fc-pr-pop-ray"
                      style={{ transform: `rotate(${deg}deg)` }}
                      initial={{ opacity: 0, scaleY: 0.2, y: -10 }}
                      animate={{ opacity: [0, 1, 0], scaleY: [0.3, 1.2, 0.2], y: -38 }}
                      transition={{ duration: 0.42, ease: 'easeOut' }}
                    />
                  ))}
                </div>
              )}

              {/* Animated Checkmark */}
              {stage === 'complete' && (
                <motion.div
                  className="fc-pr-complete-check"
                  initial={{ scale: 0.45, opacity: 0 }}
                  animate={{ scale: [0.45, 1.14, 1], opacity: 1 }}
                  transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
                >
                  <svg viewBox="0 0 24 24" width="34" height="34" fill="none">
                    <motion.path
                      d="M5 13l4.2 4.2L19 7"
                      stroke="currentColor"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.34, ease: 'easeOut' }}
                    />
                  </svg>
                </motion.div>
              )}
            </div>

            {/* Wide Elastic Bowstring / Progress Track */}
            <div className="fc-pr-track-wrap">
              {stage === 'launch' ? (
                <svg viewBox="0 0 320 26" className="fc-pr-bow-svg" aria-hidden="true">
                  <motion.path
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    initial={{ d: 'M 6 14 Q 160 1 314 14' }}
                    animate={{ d: 'M 6 14 Q 160 23 314 14' }}
                    transition={{ duration: 0.36, ease: [0.34, 1.56, 0.64, 1] }}
                  />
                </svg>
              ) : (
                <div className="fc-pr-track">
                  <div
                    className={`fc-pr-track-fill${stage === 'complete' ? ' is-done' : ''}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>

            <div className={`fc-pr-pct${stage === 'complete' ? ' is-done' : ''}`}>
              {stage === 'launch' ? '0%' : `${pct}%`}
            </div>
          </motion.div>
        )}

        {stage === 'result' && result && (
          <motion.div
            key="result"
            className="fc-pr-result-reveal"
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
          >
            <ResultCard
              result={result}
              originalSize={originalSize}
              downloadLabel={downloadLabel}
              onPreview={onPreview}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
