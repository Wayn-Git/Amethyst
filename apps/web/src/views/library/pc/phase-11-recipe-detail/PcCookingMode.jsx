import { useEffect, useRef, useState } from 'react'
import { formatClock } from './recipeHelpers.js'
import '../pc-shared.css'
import './phase-11.css'

const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

export default function PcCookingMode({
  title = 'Recipe',
  steps = [],
  onClose,
}) {
  const [stepIdx, setStepIdx] = useState(0)
  const [keepScreenOn, setKeepScreenOn] = useState(true)
  const safeSteps = Array.isArray(steps) ? steps : []
  const totalSteps = safeSteps.length
  const currentStep = safeSteps[stepIdx] || safeSteps[0] || null

  const stepDuration = currentStep?.seconds || (currentStep?.minutes ? currentStep.minutes * 60 : 0)
  const [timerSeconds, setTimerSeconds] = useState(stepDuration)
  const [timerRunning, setTimerRunning] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    setTimerSeconds(stepDuration)
    setTimerRunning(false)
  }, [stepIdx, stepDuration])

  useEffect(() => {
    if (!timerRunning) {
      clearInterval(timerRef.current)
      return undefined
    }
    timerRef.current = setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current)
          setTimerRunning(false)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timerRef.current)
  }, [timerRunning])

  useEffect(() => {
    let wakeLock = null
    const requestWakeLock = async () => {
      try {
        if (typeof navigator !== 'undefined' && 'wakeLock' in navigator && keepScreenOn) {
          wakeLock = await navigator.wakeLock.request('screen')
        }
      } catch {
        // Ignored when wakeLock is unavailable or denied
      }
    }
    requestWakeLock()
    return () => {
      if (wakeLock) {
        wakeLock.release().catch(() => {})
      }
    }
  }, [keepScreenOn])

  const nextStep = safeSteps[stepIdx + 1] || null
  const progressPct = totalSteps > 0 ? Math.round(((stepIdx + 1) / totalSteps) * 100) : 0

  return (
    <div
      className="pc-lib-root pc11-cook-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Cooking mode: ${title}`}
    >
      <div className="pc11-cook-body">
        <div>
          <div className="pc11-cook-hdr">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                aria-label="Back"
                className="pc-lib-btn pc-lib-btn--icon"
                onClick={onClose}
              >
                <svg width="16" height="16" {...svgProps}>
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
              <div>
                <div style={{ fontSize: 15, fontWeight: 800 }}>{title}</div>
                {totalSteps > 0 && (
                  <div className="pc-lib-mono" style={{ fontSize: 11, color: 'var(--mute)' }}>
                    Step {stepIdx + 1} of {totalSteps}
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'center',
                color: 'var(--mute)',
                fontSize: 12.5,
                fontWeight: 500,
              }}
            >
              <span>Keep screen on</span>
              <button
                type="button"
                role="switch"
                aria-label="Keep screen on"
                aria-checked={keepScreenOn}
                className={`pc11-cook-switch${keepScreenOn ? ' is-on' : ''}`}
                onClick={() => setKeepScreenOn((v) => !v)}
              >
                <span className="pc11-cook-switch-knob" />
              </button>
            </div>
          </div>

          {currentStep ? (
            <>
              <div className="pc11-cook-step-hero">
                <span className="pc11-cook-badge">{stepIdx + 1}</span>
                <div>
                  <h1 className="pc11-cook-h1">{currentStep.title}</h1>
                  {currentStep.desc && <p className="pc11-cook-desc">{currentStep.desc}</p>}
                </div>
              </div>

              {Array.isArray(currentStep.ingredients) && currentStep.ingredients.length > 0 && (
                <div style={{ marginTop: 40 }}>
                  <div className="pc-lib-mono pc11-cook-label">You need</div>
                  <div className="pc11-cook-need-grid">
                    {currentStep.ingredients.map((ing) => (
                      <div key={ing.name} className="pc11-cook-need-card">
                        <div style={{ fontSize: 12.5, color: 'var(--mute)' }}>{ing.name}</div>
                        {ing.qty && (
                          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 3 }}>{ing.qty}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {stepDuration > 0 && (
                <div className="pc11-cook-timer-row">
                  <div className="pc11-cook-timer-box">
                    <div className="pc-lib-mono pc11-cook-label">Timer</div>
                    <div
                      className="pc-lib-mono"
                      style={{
                        fontSize: 52,
                        fontWeight: 600,
                        letterSpacing: '-0.03em',
                        lineHeight: '60px',
                        marginTop: 4,
                      }}
                    >
                      {formatClock(timerSeconds)}
                    </div>
                  </div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    <button
                      type="button"
                      className="pc-lib-btn pc-lib-btn--primary"
                      style={{ height: 44, width: 140, fontSize: 14 }}
                      onClick={() => setTimerRunning((r) => !r)}
                    >
                      <svg width="15" height="15" {...svgProps}>
                        {timerRunning ? <path d="M9 5v14M15 5v14" /> : <path d="M8 5l11 7-11 7z" />}
                      </svg>
                      {timerRunning ? 'Pause' : 'Start'}
                    </button>
                    <button
                      type="button"
                      className="pc-lib-btn"
                      style={{ height: 40, width: 140 }}
                      onClick={() => {
                        setTimerRunning(false)
                        setTimerSeconds(stepDuration)
                      }}
                    >
                      <svg width="15" height="15" {...svgProps}>
                        <path d="M20 11a8 8 0 00-14-4L4 9M4 4v5h5" />
                      </svg>
                      Reset
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div style={{ marginTop: 44, color: 'var(--mute)', fontSize: 15 }}>
              No steps parsed for this recipe yet.
            </div>
          )}
        </div>

        <div>
          <div className="pc-lib-mono pc11-cook-label">All steps</div>
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
            {safeSteps.map((st, idx) => {
              const isDone = idx < stepIdx
              const isCurrent = idx === stepIdx
              return (
                <button
                  key={`${idx}-${st.title}`}
                  type="button"
                  className={`pc11-cook-all-item${isDone ? ' is-done' : isCurrent ? ' is-current' : ''}`}
                  onClick={() => setStepIdx(idx)}
                >
                  <span className="pc11-cook-all-dot">
                    {isDone ? (
                      <svg width="13" height="13" {...svgProps} strokeWidth={3}>
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pc-lib-clamp1" style={{ fontSize: 14, fontWeight: 700 }}>
                      {st.title}
                    </div>
                    {st.desc && (
                      <div className="pc-lib-clamp1" style={{ fontSize: 12, color: 'var(--mute)' }}>
                        {st.desc}
                      </div>
                    )}
                  </div>
                  {st.minutes > 0 && (
                    <span className="pc-lib-mono" style={{ fontSize: 11, color: 'var(--mute)' }}>
                      {st.minutes} min
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {totalSteps > 0 && (
            <div style={{ marginTop: 18 }}>
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--primary"
                style={{ width: '100%', height: 46, fontSize: 14 }}
                onClick={() => {
                  if (stepIdx < totalSteps - 1) {
                    setStepIdx((i) => i + 1)
                  } else {
                    onClose?.()
                  }
                }}
              >
                <svg width="15" height="15" {...svgProps}>
                  <path d="M9 5l7 7-7 7" />
                </svg>
                {nextStep ? `Next: ${nextStep.title}` : 'Finish cooking'}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="pc11-cook-progress-track">
        <div className="pc11-cook-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  )
}
