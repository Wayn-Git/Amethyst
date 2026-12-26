import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from '../../../components/Icon.jsx'
import { MAX_UPLOAD_MB } from '../catalog.js'

const SPRING_PILL = { type: 'spring', stiffness: 360, damping: 28, mass: 0.9 }

// SVG coordinate space matches pill geometry with generous vertical bleed for curves
const SVG_PAD_Y = 26
const SVG_H = 58 + SVG_PAD_Y * 2 // 110px total SVG height

function getShortFileBadge(name = '') {
  const ext = name.split('.').pop()?.toUpperCase() || 'FILE'
  return ext.slice(0, 4)
}

/**
 * Generates ONE continuous closed capsule SVG path whose top OR bottom edge
 * smoothly curves into a seamless bell-shaped elastic bulge centered at `bulgeX`
 * (in SVG px coordinates). Zero seams, zero detached divs.
 */
function buildElasticPillPath(width, pillHeight, padY, bx, topAmp, botAmp) {
  const w = Math.max(pillHeight + 16, width)
  const r = pillHeight / 2
  const yTop = padY
  const yBot = padY + pillHeight

  // Keep bulge safely inside the flat horizontal segment
  const spread = Math.min(72, Math.max(38, (w - r * 2) * 0.28))
  const minCx = r + spread * 0.45
  const maxCx = w - r - spread * 0.45
  const cx = Math.max(minCx, Math.min(maxCx, bx))

  const parts = [`M ${r.toFixed(1)} ${yTop.toFixed(1)}`]

  // Top edge (left -> right) with smooth elastic peak when topAmp > 0.2
  if (topAmp > 0.25) {
    const x1 = Math.max(r, cx - spread)
    const x2 = Math.min(w - r, cx + spread)
    const peakY = yTop - topAmp
    const leftC1 = x1 + (cx - x1) * 0.48
    const leftC2 = cx - (cx - x1) * 0.42
    const rightC1 = cx + (x2 - cx) * 0.42
    const rightC2 = x2 - (x2 - cx) * 0.48
    parts.push(
      `L ${x1.toFixed(1)} ${yTop.toFixed(1)}`,
      `C ${leftC1.toFixed(1)} ${yTop.toFixed(1)}, ${leftC2.toFixed(1)} ${peakY.toFixed(1)}, ${cx.toFixed(1)} ${peakY.toFixed(1)}`,
      `C ${rightC1.toFixed(1)} ${peakY.toFixed(1)}, ${rightC2.toFixed(1)} ${yTop.toFixed(1)}, ${x2.toFixed(1)} ${yTop.toFixed(1)}`,
      `L ${(w - r).toFixed(1)} ${yTop.toFixed(1)}`
    )
  } else {
    parts.push(`L ${(w - r).toFixed(1)} ${yTop.toFixed(1)}`)
  }

  // Right semicircle cap
  parts.push(`A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${(w - r).toFixed(1)} ${yBot.toFixed(1)}`)

  // Bottom edge (right -> left) with smooth elastic dip when botAmp > 0.2
  if (botAmp > 0.25) {
    const x1 = Math.max(r, cx - spread)
    const x2 = Math.min(w - r, cx + spread)
    const dipY = yBot + botAmp
    const rightC1 = x2 - (x2 - cx) * 0.48
    const rightC2 = cx + (x2 - cx) * 0.42
    const leftC1 = cx - (cx - x1) * 0.42
    const leftC2 = x1 + (cx - x1) * 0.48
    parts.push(
      `L ${x2.toFixed(1)} ${yBot.toFixed(1)}`,
      `C ${rightC1.toFixed(1)} ${yBot.toFixed(1)}, ${rightC2.toFixed(1)} ${dipY.toFixed(1)}, ${cx.toFixed(1)} ${dipY.toFixed(1)}`,
      `C ${leftC1.toFixed(1)} ${dipY.toFixed(1)}, ${leftC2.toFixed(1)} ${yBot.toFixed(1)}, ${x1.toFixed(1)} ${yBot.toFixed(1)}`,
      `L ${r.toFixed(1)} ${yBot.toFixed(1)}`
    )
  } else {
    parts.push(`L ${r.toFixed(1)} ${yBot.toFixed(1)}`)
  }

  // Left semicircle cap + close
  parts.push(`A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${r.toFixed(1)} ${yTop.toFixed(1)}`, 'Z')
  return parts.join(' ')
}

/**
 * Stretchy liquid-pill drag-and-drop file picker with a continuous 60/120fps
 * spring-simulated SVG elastic membrane border:
 *  - Drag near/over: continuous border smoothly curves toward the cursor X/Y
 *  - Progress: travelling file card glides left→right with a soft bottom curve
 *    and live percentage readout riding above it
 *  - Complete: green liquid wave fill + animated checkmark + compact pill
 *    with rising celebratory bubbles, then smoothly drains back to idle
 */
export default function ToolDropzone({
  icon = 'upload',
  heading = 'Drop file to upload',
  subtext = `Up to ${MAX_UPLOAD_MB} MB per file · Processed locally on this device`,
  formats = [],
  accept,
  multiple = false,
  buttonLabel = 'Select Files',
  compact = false,
  deferOnFiles = false,
  onFiles,
  dataDropAttr,
}) {
  const inputRef = useRef(null)
  const pillRef = useRef(null)
  const svgRef = useRef(null)
  const pathRef = useRef(null)
  const timersRef = useRef([])
  const uploadRafRef = useRef(null)
  const springRafRef = useRef(null)

  const pillHeight = compact ? 50 : 58
  const svgHeight = pillHeight + SVG_PAD_Y * 2

  // Spring physics state (mutated in rAF for zero-jank 60/120fps curves)
  const physRef = useRef({
    w: compact ? 248 : 300,
    x: 150,
    vx: 0,
    tx: 150,
    topAmp: 0,
    vTop: 0,
    tTop: 0,
    botAmp: 0,
    vBot: 0,
    tBot: 0,
  })

  // phase: 'idle' | 'dragover' | 'progress' | 'liquid' | 'done' | 'drain'
  const [phase, setPhase] = useState('idle')
  const phaseRef = useRef('idle')
  phaseRef.current = phase

  const [progress, setProgress] = useState(0)
  const [activeFileName, setActiveFileName] = useState('')
  const [activeFileBadge, setActiveFileBadge] = useState('FILE')
  const [fileCount, setFileCount] = useState(1)

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
    if (uploadRafRef.current) {
      window.cancelAnimationFrame(uploadRafRef.current)
      uploadRafRef.current = null
    }
  }, [])

  // Keep SVG viewBox + path synchronized with live spring physics
  const paintPath = useCallback(() => {
    const p = physRef.current
    const el = pathRef.current
    const svg = svgRef.current
    if (!el || !svg) return
    svg.setAttribute('viewBox', `0 0 ${p.w.toFixed(1)} ${svgHeight}`)
    el.setAttribute('d', buildElasticPillPath(p.w, pillHeight, SVG_PAD_Y, p.x, p.topAmp, p.botAmp))
  }, [pillHeight, svgHeight])

  const startSpringLoop = useCallback(() => {
    if (springRafRef.current) return
    let last = performance.now()
    const step = (now) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000))
      last = now
      const p = physRef.current

      // Measure actual rendered pill width so layout transitions stay seamless
      if (pillRef.current) {
        const measured = pillRef.current.getBoundingClientRect().width
        if (measured > 0) p.w = measured
      }

      // Smooth critically-damped elastic spring
      const stiffness = 210
      const damping = 18

      const ax = (p.tx - p.x) * stiffness - p.vx * damping
      p.vx += ax * dt
      p.x += p.vx * dt

      const aTop = (p.tTop - p.topAmp) * stiffness - p.vTop * damping
      p.vTop += aTop * dt
      p.topAmp = Math.max(0, p.topAmp + p.vTop * dt)

      const aBot = (p.tBot - p.botAmp) * stiffness - p.vBot * damping
      p.vBot += aBot * dt
      p.botAmp = Math.max(0, p.botAmp + p.vBot * dt)

      paintPath()

      const settled =
        Math.abs(p.tx - p.x) < 0.15 &&
        Math.abs(p.vx) < 0.15 &&
        Math.abs(p.tTop - p.topAmp) < 0.1 &&
        Math.abs(p.vTop) < 0.1 &&
        Math.abs(p.tBot - p.botAmp) < 0.1 &&
        Math.abs(p.vBot) < 0.1

      if (!settled || phaseRef.current === 'dragover' || phaseRef.current === 'progress') {
        springRafRef.current = window.requestAnimationFrame(step)
      } else {
        p.x = p.tx
        p.topAmp = p.tTop
        p.botAmp = p.tBot
        paintPath()
        springRafRef.current = null
      }
    }
    springRafRef.current = window.requestAnimationFrame(step)
  }, [paintPath])

  // Sync size on mount and resize
  useEffect(() => {
    const sync = () => {
      if (!pillRef.current) return
      const rect = pillRef.current.getBoundingClientRect()
      if (rect.width > 0) {
        physRef.current.w = rect.width
        if (phaseRef.current === 'idle') {
          physRef.current.x = rect.width * 0.35
          physRef.current.tx = rect.width * 0.35
        }
        paintPath()
      }
    }
    sync()
    window.addEventListener('resize', sync)
    return () => {
      window.removeEventListener('resize', sync)
      clearTimers()
      if (springRafRef.current) window.cancelAnimationFrame(springRafRef.current)
    }
  }, [clearTimers, paintPath])

  // Re-sync SVG shape whenever phase changes
  useEffect(() => {
    const p = physRef.current
    if (phase === 'idle' || phase === 'liquid' || phase === 'done' || phase === 'drain') {
      p.tTop = 0
      p.tBot = 0
    }
    startSpringLoop()
  }, [phase, startSpringLoop])

  // Update spring target from cursor position anywhere inside the dropzone wrapper
  const updateElasticTarget = useCallback((clientX, clientY) => {
    const pill = pillRef.current
    if (!pill) return
    const rect = pill.getBoundingClientRect()
    if (!rect.width) return

    const p = physRef.current
    p.w = rect.width
    const localX = clientX - rect.left
    p.tx = Math.max(rect.height / 2 + 12, Math.min(rect.width - rect.height / 2 - 12, localX))

    // Pull smoothly toward cursor Y: stronger when close, bends top or bottom edge
    const pillCenterY = rect.top + rect.height / 2
    const dy = clientY - pillCenterY
    const absDist = Math.abs(dy)
    const maxPull = 20
    const proximity = Math.max(0.35, 1 - Math.max(0, absDist - rect.height * 0.45) / 140)
    const pull = Math.round(maxPull * proximity * 10) / 10

    if (dy <= 6) {
      p.tTop = pull
      p.tBot = 0
    } else {
      p.tTop = 0
      p.tBot = pull
    }
    startSpringLoop()
  }, [startSpringLoop])

  const runUploadAnimation = useCallback((fileList) => {
    if (!fileList || fileList.length === 0) return
    const arr = Array.from(fileList)
    const first = arr[0]
    clearTimers()

    setActiveFileName(arr.length === 1 ? first.name : `${arr.length} files selected`)
    setActiveFileBadge(arr.length === 1 ? getShortFileBadge(first.name) : `${arr.length}`)
    setFileCount(arr.length)
    setProgress(0)
    setPhase('progress')

    // Notify parent immediately (default), or after the checkmark animation
    // finishes for single-file tools that unmount the dropzone once `file` is set.
    if (!deferOnFiles) {
      onFiles?.(fileList)
    }

    // Smoothly animate 0 -> 100% with travelling elastic bottom curve
    const duration = compact ? 750 : 1050
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const pct = Math.round(eased * 100)
      setProgress(pct)

      const p = physRef.current
      const normX = 0.14 + eased * 0.72
      p.tx = p.w * normX
      p.tTop = 0
      // Subtle travelling wave height peaking through the middle of the pill
      p.tBot = 14 * Math.sin(eased * Math.PI)
      startSpringLoop()

      if (t < 1) {
        uploadRafRef.current = window.requestAnimationFrame(tick)
      } else {
        p.tTop = 0
        p.tBot = 0
        setPhase('liquid')
        timersRef.current.push(
          window.setTimeout(() => setPhase('done'), 400),
          ...(deferOnFiles
            ? [window.setTimeout(() => onFiles?.(fileList), 950)]
            : []),
          window.setTimeout(() => setPhase('drain'), 1850),
          window.setTimeout(() => {
            setPhase('idle')
            setProgress(0)
          }, 2300)
        )
      }
    }
    uploadRafRef.current = window.requestAnimationFrame(tick)
  }, [clearTimers, compact, deferOnFiles, onFiles, startSpringLoop])

  const activeX = 0.14 + (progress / 100) * 0.72
  const pctColor =
    progress >= 95 ? 'var(--fc-live)' : progress >= 65 ? 'var(--fc-warn)' : 'var(--fc-text-dim)'

  return (
    <div
      className={`fc-sdrop-wrap${compact ? ' is-compact' : ''}${phase === 'dragover' ? ' is-dragover' : ''}`}
      {...(dataDropAttr ? { 'data-jk-universal-drop': '' } : {})}
      onDragEnter={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (phase === 'idle' || phase === 'dragover') {
          setPhase('dragover')
          updateElasticTarget(e.clientX, e.clientY)
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (phase === 'idle' || phase === 'dragover') {
          if (phase !== 'dragover') setPhase('dragover')
          updateElasticTarget(e.clientX, e.clientY)
        }
      }}
      onDragLeave={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!e.currentTarget.contains(e.relatedTarget) && phase === 'dragover') {
          setPhase('idle')
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (e.dataTransfer?.files?.length) {
          runUploadAnimation(e.dataTransfer.files)
        } else {
          setPhase('idle')
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="fc-sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            runUploadAnimation(e.target.files)
            e.target.value = ''
          }
        }}
      />

      {/* Interactive Stretchy Capsule */}
      <div className="fc-sdrop-stage">
        {/* Travelling Percentage Readout (above the pill) */}
        <AnimatePresence>
          {phase === 'progress' && (
            <motion.div
              className="fc-sdrop-pct"
              style={{ left: `${activeX * 100}%`, color: pctColor }}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              {progress}%
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Bubbles on Success */}
        <AnimatePresence>
          {phase === 'done' && (
            <div className="fc-sdrop-bubbles" aria-hidden="true">
              <motion.span
                className="fc-sdrop-bubble is-lg"
                initial={{ opacity: 0, y: 8, scale: 0.4 }}
                animate={{ opacity: [0, 1, 0], y: -22, scale: [0.4, 1, 0.8] }}
                transition={{ duration: 0.85, ease: 'easeOut' }}
              />
              <motion.span
                className="fc-sdrop-bubble is-sm"
                initial={{ opacity: 0, y: 6, scale: 0.4 }}
                animate={{ opacity: [0, 1, 0], y: -14, x: 8, scale: [0.4, 1.1, 0.7] }}
                transition={{ duration: 0.7, delay: 0.1, ease: 'easeOut' }}
              />
            </div>
          )}
        </AnimatePresence>

        {/* The Continuous Elastic Pill Button */}
        <motion.button
          ref={pillRef}
          type="button"
          layout
          transition={SPRING_PILL}
          className={`fc-sdrop-pill is-${phase}${compact ? ' is-compact' : ''}`}
          onClick={() => {
            if (phase === 'idle' || phase === 'dragover') {
              inputRef.current?.click()
            }
          }}
          aria-label={heading}
        >
          {/* Single Continuous SVG Elastic Membrane Border & Fill */}
          <svg
            ref={svgRef}
            className="fc-sdrop-svg"
            style={{ height: `${svgHeight}px`, top: `${-SVG_PAD_Y}px` }}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path
              ref={pathRef}
              className="fc-sdrop-svg-path"
              d={buildElasticPillPath(compact ? 248 : 300, pillHeight, SVG_PAD_Y, 100, 0, 0)}
            />
          </svg>

          {/* Liquid Green Fill Layer (clipped cleanly inside pill border) */}
          <span className="fc-sdrop-liquid-clip" aria-hidden="true">
            <AnimatePresence>
              {(phase === 'liquid' || phase === 'done' || phase === 'drain') && (
                <motion.span
                  className={`fc-sdrop-liquid is-${phase}`}
                  initial={{ x: '-102%' }}
                  animate={
                    phase === 'drain'
                      ? { x: '0%', y: '100%' }
                      : { x: '0%', y: '0%' }
                  }
                  exit={{ opacity: 0 }}
                  transition={
                    phase === 'drain'
                      ? { duration: 0.42, ease: [0.4, 0, 0.2, 1] }
                      : { duration: 0.38, ease: [0.16, 1, 0.3, 1] }
                  }
                />
              )}
            </AnimatePresence>
          </span>

          {/* Travelling Mini File Card inside pill during progress */}
          {phase === 'progress' && (
            <span
              className="fc-sdrop-ghost-file"
              style={{ left: `${activeX * 100}%` }}
              aria-hidden="true"
            >
              <span className="fc-sdrop-ghost-lines" />
              <span className="fc-sdrop-ghost-badge">{activeFileBadge}</span>
            </span>
          )}

          {/* Foreground Content Layer */}
          <span className="fc-sdrop-content">
            {phase === 'done' ? (
              <span className="fc-sdrop-done-inner">
                <svg className="fc-sdrop-check" viewBox="0 0 24 24" width="16" height="16" fill="none">
                  <motion.path
                    d="M5 13l4.2 4.2L19 7"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.32, ease: 'easeOut' }}
                  />
                </svg>
                <span>{fileCount > 1 ? `Added ${fileCount}` : 'Added'}</span>
              </span>
            ) : phase === 'liquid' ? (
              <span className="fc-sdrop-done-inner">
                <svg className="fc-sdrop-check" viewBox="0 0 24 24" width="18" height="18" fill="none">
                  <motion.path
                    d="M5 13l4.2 4.2L19 7"
                    stroke="currentColor"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.28, ease: 'easeOut' }}
                  />
                </svg>
              </span>
            ) : phase === 'progress' ? (
              <>
                <span className="fc-sdrop-icon-bubble">
                  <Icon name={icon} size={16} />
                </span>
                <span className="fc-sdrop-filename" title={activeFileName}>
                  {activeFileName}
                </span>
              </>
            ) : (
              <>
                <span className="fc-sdrop-icon-bubble">
                  <Icon name={icon} size={compact ? 16 : 18} />
                </span>
                <span className="fc-sdrop-label">
                  {phase === 'dragover' ? 'Release to upload' : heading}
                </span>
              </>
            )}
          </span>
        </motion.button>
      </div>

      {/* Supporting Hint + Format Tags */}
      <div className="fc-sdrop-meta">
        <span className="fc-sdrop-subtext">{subtext}</span>
        {formats.length > 0 && (
          <div className="fc-dropzone-formats">
            {formats.map((fmt) => (
              <span key={fmt} className="fc-format-tag">.{fmt.toLowerCase()}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
