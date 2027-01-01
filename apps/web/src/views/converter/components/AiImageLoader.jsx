import { useEffect, useRef, useState } from 'react'

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

function easeOutQuart(t) {
  return 1 - Math.pow(1 - t, 4)
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function easeInOutQuint(t) {
  return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

/**
 * Resolves any CSS color variable (oklch, color-mix, hex, rgb) into [r, g, b].
 */
function resolveCssRgb(el, varName, fallback) {
  try {
    const raw = getComputedStyle(el).getPropertyValue(varName).trim()
    if (!raw) return fallback
    const probe = document.createElement('canvas')
    probe.width = 1
    probe.height = 1
    const pctx = probe.getContext('2d')
    if (!pctx) return fallback
    pctx.fillStyle = raw
    pctx.fillRect(0, 0, 1, 1)
    const d = pctx.getImageData(0, 0, 1, 1).data
    return [d[0], d[1], d[2]]
  } catch {
    return fallback
  }
}

function sampleImagePixels(img, sampleW, sampleH) {
  if (!img || !img.naturalWidth) return null
  try {
    const off = document.createElement('canvas')
    off.width = sampleW
    off.height = sampleH
    const octx = off.getContext('2d')
    if (!octx) return null
    octx.drawImage(img, 0, 0, sampleW, sampleH)
    return octx.getImageData(0, 0, sampleW, sampleH).data
  } catch {
    return null
  }
}

/**
 * C1-continuous particle explosion -> drift -> reformation animation:
 * 1. Source image shatters directly into ~3,600 pixel-colored particles.
 * 2. Particles explode outward across the entire dotted stage (full canvas fill, no hollow ring).
 * 3. Smooth curved Bezier trajectories pull every particle back into its target pixel
 *    position, forming the resized/converted image before cross-blur sharpening.
 */
export default function AiImageLoader({
  sourceSrc,
  src,
  sourceWidth,
  sourceHeight,
  targetWidth,
  targetHeight,
  duration = 8,
  minDuration = 2.3,
  isComplete = false,
  onCompleteDone,
  label = 'Optimizing…',
}) {
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const srcLayerRef = useRef(null)
  const imgLayerRef = useRef(null)
  const imgFrameRef = useRef(null)
  const ringCircleRef = useRef(null)
  const pctTextRef = useRef(null)
  const [stageLabel, setStageLabel] = useState('Deforming image…')

  const completeRef = useRef(isComplete)
  const doneCalledRef = useRef(false)
  const onCompleteDoneRef = useRef(onCompleteDone)
  const lastStageRef = useRef('Deforming image…')

  useEffect(() => {
    completeRef.current = isComplete
    onCompleteDoneRef.current = onCompleteDone
  }, [isComplete, onCompleteDone])

  const ringRadius = 11
  const circumference = 2 * Math.PI * ringRadius

  useEffect(() => {
    const stageEl = stageRef.current
    const canvas = canvasRef.current
    if (!stageEl || !canvas) return undefined

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    const accentRgb = resolveCssRgb(canvas, '--fc-accent', [92, 124, 250])
    const liveRgb = resolveCssRgb(canvas, '--fc-live', [20, 158, 97])
    const textRgb = resolveCssRgb(canvas, '--fc-text', [220, 224, 232])
    const surfaceRgb = resolveCssRgb(canvas, '--fc-surface-2', [34, 34, 38])
    const surfaceLum = (0.299 * surfaceRgb[0] + 0.587 * surfaceRgb[1] + 0.114 * surfaceRgb[2]) / 255
    const isLightSurface = surfaceLum > 0.6

    const measureStage = () => {
      const rect = stageEl.getBoundingClientRect()
      return {
        stageW: Math.max(320, Math.round(rect.width || 560)),
        stageH: Math.max(260, Math.round(rect.height || 380)),
      }
    }

    let { stageW, stageH } = measureStage()
    let loadedSrcImg = null
    let loadedDstImg = null

    const resizeCanvas = (w, h) => {
      stageW = w
      stageH = h
      canvas.width = Math.round(stageW * dpr)
      canvas.height = Math.round(stageH * dpr)
      canvas.style.width = `${stageW}px`
      canvas.style.height = `${stageH}px`
    }

    resizeCanvas(stageW, stageH)

    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return undefined

    let rafId = 0
    let destroyed = false
    let particles = []

    const computeBox = (iw, ih) => {
      const padX = Math.max(36, Math.round(stageW * 0.11))
      const padTop = Math.max(20, Math.round(stageH * 0.06))
      const padBottom = Math.max(54, Math.round(stageH * 0.16))
      const availW = Math.max(120, stageW - padX * 2)
      const availH = Math.max(100, stageH - padTop - padBottom)
      const scale = Math.min(availW / iw, availH / ih)
      const w = Math.max(96, Math.round(iw * scale))
      const h = Math.max(72, Math.round(ih * scale))
      return {
        w,
        h,
        x: Math.round((stageW - w) / 2),
        y: Math.round(padTop + (availH - h) / 2),
      }
    }

    const buildParticles = (sImg, dImg) => {
      const sw = sImg?.naturalWidth || sourceWidth || targetWidth || 16
      const sh = sImg?.naturalHeight || sourceHeight || targetHeight || 10
      const dw = dImg?.naturalWidth || targetWidth || sw
      const dh = dImg?.naturalHeight || targetHeight || sh

      const srcBox = computeBox(sw, sh)
      const dstBox = computeBox(dw, dh)

      if (srcLayerRef.current) {
        srcLayerRef.current.style.left = `${srcBox.x}px`
        srcLayerRef.current.style.top = `${srcBox.y}px`
        srcLayerRef.current.style.width = `${srcBox.w}px`
        srcLayerRef.current.style.height = `${srcBox.h}px`
      }
      if (imgLayerRef.current) {
        imgLayerRef.current.style.left = `${dstBox.x}px`
        imgLayerRef.current.style.top = `${dstBox.y}px`
        imgLayerRef.current.style.width = `${dstBox.w}px`
        imgLayerRef.current.style.height = `${dstBox.h}px`
      }
      if (imgFrameRef.current) {
        imgFrameRef.current.style.left = `${dstBox.x - 2}px`
        imgFrameRef.current.style.top = `${dstBox.y - 2}px`
        imgFrameRef.current.style.width = `${dstBox.w + 4}px`
        imgFrameRef.current.style.height = `${dstBox.h + 4}px`
      }

      const sampleW = 144
      const sSampleH = Math.max(48, Math.round((srcBox.h / srcBox.w) * sampleW))
      const dSampleH = Math.max(48, Math.round((dstBox.h / dstBox.w) * sampleW))

      const srcPixels = sampleImagePixels(sImg || dImg, sampleW, sSampleH)
      const dstPixels = sampleImagePixels(dImg || sImg, sampleW, dSampleH)

      const cols = 76
      const rows = Math.max(42, Math.round((dstBox.h / dstBox.w) * cols))
      const list = []
      const centerX = stageW / 2
      const centerY = stageH / 2
      const maxRadius = Math.hypot(srcBox.w, srcBox.h) * 0.5 || 1

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const u = (c + 0.1 + Math.random() * 0.8) / cols
          const v = (r + 0.1 + Math.random() * 0.8) / rows

          const sIdx = (Math.min(sSampleH - 1, Math.floor(v * sSampleH)) * sampleW + Math.min(sampleW - 1, Math.floor(u * sampleW))) * 4
          const dIdx = (Math.min(dSampleH - 1, Math.floor(v * dSampleH)) * sampleW + Math.min(sampleW - 1, Math.floor(u * sampleW))) * 4

          const sr = srcPixels ? srcPixels[sIdx] : textRgb[0]
          const sg = srcPixels ? srcPixels[sIdx + 1] : textRgb[1]
          const sb = srcPixels ? srcPixels[sIdx + 2] : textRgb[2]
          const sa = srcPixels ? srcPixels[sIdx + 3] / 255 : 0.92

          const tr = dstPixels ? dstPixels[dIdx] : sr
          const tg = dstPixels ? dstPixels[dIdx + 1] : sg
          const tb = dstPixels ? dstPixels[dIdx + 2] : sb
          const ta = dstPixels ? dstPixels[dIdx + 3] / 255 : sa

          const sx = srcBox.x + u * srcBox.w
          const sy = srcBox.y + v * srcBox.h
          const tx = dstBox.x + u * dstBox.w
          const ty = dstBox.y + v * dstBox.h

          const dx = sx - centerX
          const dy = sy - centerY
          const distNorm = clamp01(Math.hypot(dx, dy) / maxRadius)

          // Explosion apex: uniform radial blast + scatter across entire canvas (0..1, NO empty hole)
          const radialAngle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.4
          const blastMag = Math.sqrt(Math.random())
          const maxBlastX = stageW * 0.46
          const maxBlastY = stageH * 0.44
          const cx =
            centerX +
            Math.cos(radialAngle) * maxBlastX * blastMag +
            (Math.random() - 0.5) * 44
          const cy =
            centerY +
            Math.sin(radialAngle) * maxBlastY * blastMag +
            (Math.random() - 0.5) * 38

          // Curved Bezier return control point so reforming arcs gracefully rather than moving in stiff lines
          const midX = (cx + tx) * 0.5
          const midY = (cy + ty) * 0.5
          const toTargetX = tx - cx
          const toTargetY = ty - cy
          const swirlFactor = (Math.random() > 0.5 ? 1 : -1) * (0.14 + Math.random() * 0.16)
          const ctrlX = midX - toTargetY * swirlFactor
          const ctrlY = midY + toTargetX * swirlFactor

          const lum = ((0.299 * tr + 0.587 * tg + 0.114 * tb) / 255) * ta

          list.push({
            sx,
            sy,
            cx: Math.max(12, Math.min(stageW - 12, cx)),
            cy: Math.max(12, Math.min(stageH - 16, cy)),
            ctrlX,
            ctrlY,
            tx,
            ty,
            sr,
            sg,
            sb,
            sa,
            tr,
            tg,
            tb,
            ta,
            lum,
            // Inner pixels explode slightly first; outer pixels lead slightly on return
            stagger: distNorm * 0.11 + Math.random() * 0.05,
            phase: Math.random() * Math.PI * 2,
            size: lerp(1.7, 3.3, 0.45 + 0.55 * Math.pow(lum, 0.65)),
          })
        }
      }

      return list
    }

    particles = buildParticles(null, null)

    const loadProbe = (url, cb) => {
      if (!url) return
      const img = new Image()
      if (url.startsWith('http://') || url.startsWith('https://')) {
        img.crossOrigin = 'anonymous'
      }
      img.onload = () => {
        if (!destroyed) cb(img)
      }
      img.src = url
    }

    loadProbe(sourceSrc || src, (img) => {
      loadedSrcImg = img
      particles = buildParticles(loadedSrcImg, loadedDstImg)
    })

    if (src && src !== sourceSrc) {
      loadProbe(src, (img) => {
        loadedDstImg = img
        particles = buildParticles(loadedSrcImg, loadedDstImg)
      })
    }

    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (destroyed) return
        const next = measureStage()
        if (Math.abs(next.stageW - stageW) > 4 || Math.abs(next.stageH - stageH) > 4) {
          resizeCanvas(next.stageW, next.stageH)
          particles = buildParticles(loadedSrcImg, loadedDstImg)
        }
      })
      ro.observe(stageEl)
    }

    let progress = reducedMotion ? 1 : 0
    let currentSpeed = 1 / Math.max(1000, duration * 1000)
    let lastTs = performance.now()
    const startTs = lastTs
    const baseSpeed = 1 / Math.max(1000, duration * 1000)
    const minDurationMs = Math.max(1200, minDuration * 1000)

    const renderFrame = (now) => {
      if (destroyed) return
      const dt = Math.min(34, Math.max(0, now - lastTs))
      lastTs = now

      if (reducedMotion) {
        progress = 1
      } else {
        let targetSpeed = baseSpeed
        if (completeRef.current) {
          const elapsed = now - startTs
          const remainingTime = Math.max(480, minDurationMs - elapsed)
          targetSpeed = Math.max(baseSpeed, (1 - progress) / remainingTime)
        }
        currentSpeed = lerp(currentSpeed, targetSpeed, 1 - Math.exp(-dt * 0.006))
        const cap = completeRef.current ? 1 : 0.91
        progress = Math.min(cap, progress + dt * currentSpeed)
      }

      const pct = Math.round(progress * 100)

      if (ringCircleRef.current) {
        ringCircleRef.current.style.strokeDashoffset = `${circumference * (1 - progress)}`
        if (progress >= 0.99) {
          ringCircleRef.current.style.stroke = `rgb(${liveRgb[0]}, ${liveRgb[1]}, ${liveRgb[2]})`
        }
      }
      if (pctTextRef.current) {
        pctTextRef.current.textContent = `${pct}%`
      }

      // Source image hands off cleanly into the particle blast (0 -> 0.14)
      if (srcLayerRef.current) {
        if (progress < 0.14) {
          const outT = clamp01(progress / 0.14)
          srcLayerRef.current.style.opacity = `${1 - easeOutQuart(outT)}`
          srcLayerRef.current.style.filter = outT > 0.02 ? `blur(${(outT * 3.5).toFixed(2)}px)` : 'none'
          srcLayerRef.current.style.transform = `scale(${lerp(1, 1.04, outT).toFixed(4)})`
        } else {
          srcLayerRef.current.style.opacity = '0'
        }
      }

      // Target frame fades in gently right as particles lock back into shape (0.68 -> 0.92)
      if (imgFrameRef.current) {
        const frameOp = progress > 0.68 ? clamp01((progress - 0.68) / 0.24) : 0
        imgFrameRef.current.style.opacity = `${frameOp}`
      }

      // Target image sharpens smoothly out of the formed particle mosaic (0.78 -> 0.98)
      if (imgLayerRef.current) {
        if (progress > 0.78) {
          const revealT = clamp01((progress - 0.78) / 0.2)
          const easedReveal = easeOutQuart(revealT)
          const blurPx = Math.max(0, (1 - easedReveal) * 3.5)
          imgLayerRef.current.style.opacity = `${easeInOutCubic(revealT)}`
          imgLayerRef.current.style.filter = blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : 'none'
          imgLayerRef.current.style.transform = `scale(${lerp(1.01, 1, easedReveal).toFixed(4)})`
        } else {
          imgLayerRef.current.style.opacity = '0'
        }
      }

      const nextStage =
        pct < 24
          ? 'Exploding into particles…'
          : pct < 52
            ? 'Dispersing across canvas…'
            : pct < 82
              ? 'Reforming image…'
              : pct < 98
                ? 'Sharpening output…'
                : 'Complete!'
      if (nextStage !== lastStageRef.current) {
        lastStageRef.current = nextStage
        setStageLabel(nextStage)
      }

      ctx.save()
      ctx.scale(dpr, dpr)
      ctx.clearRect(0, 0, stageW, stageH)

      // Subtle blast shockwave ring expanding out at t = 0..0.28
      if (!reducedMotion && progress > 0.01 && progress < 0.3) {
        const waveT = clamp01(progress / 0.28)
        const waveR = lerp(24, Math.min(stageW, stageH) * 0.46, easeOutQuart(waveT))
        const waveAlpha = (1 - waveT) * 0.28
        ctx.strokeStyle = `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},${waveAlpha.toFixed(3)})`
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(stageW / 2, stageH / 2, waveR, 0, Math.PI * 2)
        ctx.stroke()
      }

      const fadeInAlpha = clamp01(progress / 0.08)
      const fadeOutAlpha = progress > 0.85 ? clamp01(1 - (progress - 0.85) / 0.14) : 1
      const globalAlpha = reducedMotion ? 0 : fadeInAlpha * fadeOutAlpha

      if (globalAlpha > 0.01) {
        const split = 0.44

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i]
          const localP = clamp01((progress - p.stagger * 0.5) / (1 - p.stagger * 0.5))

          let x
          let y
          let inFlight = 0

          if (localP < split) {
            // Phase 1: Explosive radial burst outward, decelerating smoothly to 0 velocity at apex
            const tBlast = clamp01(localP / split)
            const blastEase = 1 - Math.pow(1 - tBlast, 4.2)
            const drift = Math.sin(tBlast * Math.PI) * 8
            x = lerp(p.sx, p.cx, blastEase) + Math.cos(now * 0.0028 + p.phase) * drift
            y = lerp(p.sy, p.cy, blastEase) + Math.sin(now * 0.0024 + p.phase) * drift
            inFlight = Math.sin(tBlast * Math.PI * 0.5)
          } else {
            // Phase 2: C1-continuous quadratic Bezier pull back into target pixel coordinates
            const tPull = clamp01((localP - split) / (1 - split))
            const pull = easeInOutQuint(tPull)
            const inv = 1 - pull
            x = inv * inv * p.cx + 2 * inv * pull * p.ctrlX + pull * pull * p.tx
            y = inv * inv * p.cy + 2 * inv * pull * p.ctrlY + pull * pull * p.ty
            inFlight = 1 - tPull
          }

          const colorShift = easeInOutCubic(clamp01((localP - 0.35) / 0.45))
          let r = lerp(p.sr, p.tr, colorShift)
          let g = lerp(p.sg, p.tg, colorShift)
          let b = lerp(p.sb, p.tb, colorShift)

          // Gentle theme-accent highlight at peak dispersion velocity, resolving cleanly back to true pixel color
          const accentMix = Math.max(0, inFlight * 0.16)
          r = lerp(r, accentRgb[0], accentMix)
          g = lerp(g, accentRgb[1], accentMix)
          b = lerp(b, accentRgb[2], accentMix)

          // Keep near-white pixels distinguishable on light stage surfaces while dispersed
          if (isLightSurface && inFlight > 0.05) {
            const pxLum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
            if (pxLum > 0.8) {
              const contrastMix = (pxLum - 0.8) * 1.6 * inFlight
              r = lerp(r, accentRgb[0], Math.min(0.42, contrastMix))
              g = lerp(g, accentRgb[1], Math.min(0.42, contrastMix))
              b = lerp(b, accentRgb[2], Math.min(0.42, contrastMix))
            }
          }

          const sz = p.size * lerp(0.95, 1.24, localP >= split ? clamp01((localP - split) / (1 - split)) : 0)
          const dotAlpha = globalAlpha * Math.max(0.42, lerp(p.sa, p.ta, colorShift))

          ctx.fillStyle = `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${dotAlpha.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(x, y, sz * 0.5, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.restore()

      if (progress >= 1 && completeRef.current && !doneCalledRef.current) {
        doneCalledRef.current = true
        window.setTimeout(() => {
          onCompleteDoneRef.current?.()
        }, reducedMotion ? 80 : 260)
        return
      }

      rafId = window.requestAnimationFrame(renderFrame)
    }

    rafId = window.requestAnimationFrame(renderFrame)

    return () => {
      destroyed = true
      if (ro) ro.disconnect()
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [sourceSrc, src, sourceWidth, sourceHeight, targetWidth, targetHeight, duration, minDuration, circumference])

  return (
    <div ref={stageRef} className="relative w-full h-full flex-1 min-h-[300px] overflow-hidden">
      {/* Subtle theme-native frame settling around the formed image */}
      <div
        ref={imgFrameRef}
        style={{ opacity: 0 }}
        className="absolute rounded-lg border border-[var(--fc-border-strong)] bg-[var(--fc-surface)]/65 shadow-lg pointer-events-none"
        aria-hidden="true"
      />

      {/* Source image visible on entry, shattering into particles */}
      {(sourceSrc || src) && (
        <img
          ref={srcLayerRef}
          src={sourceSrc || src}
          alt=""
          style={{ opacity: 1, willChange: 'opacity, filter, transform' }}
          className="absolute rounded-md object-fill pointer-events-none select-none"
        />
      )}

      {/* Target image sharpening in as particles reform */}
      {src && (
        <img
          ref={imgLayerRef}
          src={src}
          alt=""
          style={{ opacity: 0, willChange: 'opacity, filter, transform' }}
          className="absolute rounded-md object-fill pointer-events-none select-none"
        />
      )}

      <canvas ref={canvasRef} className="relative z-10 block w-full h-full" />

      {/* Theme-harmonized compact progress pill (bottom-right) */}
      <div className="fc-particle-hud-corner">
        <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90 shrink-0">
          <circle
            cx="12"
            cy="12"
            r={ringRadius}
            fill="none"
            stroke="var(--fc-border-strong)"
            strokeWidth="2.5"
          />
          <circle
            ref={ringCircleRef}
            cx="12"
            cy="12"
            r={ringRadius}
            fill="none"
            stroke="var(--fc-accent)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference}
          />
        </svg>
        <span
          ref={pctTextRef}
          className="font-mono text-[11px] font-semibold text-[var(--fc-text)] tabular-nums"
        >
          0%
        </span>
        <span className="text-[var(--fc-text-faint)] text-[11px]">·</span>
        <span className="text-[11px] font-medium text-[var(--fc-text-dim)] whitespace-nowrap">
          {stageLabel}
        </span>
        <span className="hidden sm:inline text-[10.5px] font-mono text-[var(--fc-text-faint)] whitespace-nowrap">
          · {label}
        </span>
      </div>
    </div>
  )
}
