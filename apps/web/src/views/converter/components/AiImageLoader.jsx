import { useEffect, useRef, useState } from 'react'

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

function easeOutQuart(t) {
  return 1 - Math.pow(1 - t, 4)
}

function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

/**
 * Silky 60/120fps Wensity-inspired 2D Canvas AI Image Loading Animation:
 * - Zero per-frame React re-renders (progress ring & GPU-blurred image layer updated via refs)
 * - Staggered per-particle quintic/quartic easing for organic fluid motion
 * - Smooth velocity-ramped completion when backend finishes
 */
export default function AiImageLoader({
  src,
  targetWidth,
  targetHeight,
  maxWidth = 580,
  maxHeight = 440,
  duration = 10,
  minDuration = 4.2,
  isComplete = false,
  onCompleteDone,
  label = 'Rendering optimized image…',
}) {
  const canvasRef = useRef(null)
  const imgLayerRef = useRef(null)
  const ringCircleRef = useRef(null)
  const pctTextRef = useRef(null)
  const [stageLabel, setStageLabel] = useState('Initializing canvas…')

  const completeRef = useRef(isComplete)
  const doneCalledRef = useRef(false)
  const onCompleteDoneRef = useRef(onCompleteDone)
  const lastStageRef = useRef('Initializing canvas…')

  completeRef.current = isComplete
  onCompleteDoneRef.current = onCompleteDone

  const ringRadius = 15
  const circumference = 2 * Math.PI * ringRadius

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    const computeStageSize = (iw, ih) => {
      const ratio = iw > 0 && ih > 0 ? iw / ih : 16 / 10
      let w = maxWidth
      let h = w / ratio
      if (h > maxHeight) {
        h = maxHeight
        w = h * ratio
      }
      if (w < 240) {
        w = 240
        h = Math.min(maxHeight, w / ratio)
      }
      return {
        stageW: Math.round(w),
        stageH: Math.max(200, Math.round(h)),
      }
    }

    let { stageW, stageH } = computeStageSize(targetWidth || 16, targetHeight || 10)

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

    const padX = 28
    const padTop = 18
    const padBottom = 34
    const maxImgW = stageW - padX * 2
    const maxImgH = stageH - padTop - padBottom

    const buildParticles = (img) => {
      const iw = img?.naturalWidth || 16
      const ih = img?.naturalHeight || 9
      const scale = Math.min(stageW / iw, stageH / ih)
      const drawW = Math.max(80, Math.round(iw * scale))
      const drawH = Math.max(60, Math.round(ih * scale))
      const offsetX = Math.round((stageW - drawW) / 2)
      const offsetY = Math.round((stageH - drawH) / 2)

      if (imgLayerRef.current) {
        imgLayerRef.current.style.left = `${offsetX}px`
        imgLayerRef.current.style.top = `${offsetY}px`
        imgLayerRef.current.style.width = `${drawW}px`
        imgLayerRef.current.style.height = `${drawH}px`
      }

      const sampleW = 128
      const sampleH = Math.max(48, Math.round((drawH / drawW) * sampleW))
      let pixelData = null

      if (img) {
        try {
          const off = document.createElement('canvas')
          off.width = sampleW
          off.height = sampleH
          const octx = off.getContext('2d')
          if (octx) {
            octx.drawImage(img, 0, 0, sampleW, sampleH)
            pixelData = octx.getImageData(0, 0, sampleW, sampleH).data
          }
        } catch {
          pixelData = null
        }
      }

      // Floor grid dimensions (for the 3D perspective starting trapezoid)
      const cols = 62
      const rows = Math.max(26, Math.round((drawH / drawW) * cols))
      const list = []
      const horizonY = stageH * 0.54
      const nearY = stageH - 8
      const farHalfW = stageW * 0.23
      const nearHalfW = stageW * 0.52

      for (let r = 0; r < rows; r++) {
        const rowNorm = rows > 1 ? r / (rows - 1) : 0.5
        const depth = Math.pow(rowNorm, 1.55)
        const rowHalfW = lerp(farHalfW, nearHalfW, depth)
        const rowY = lerp(horizonY, nearY, depth)

        for (let c = 0; c < cols; c++) {
          // Randomized (u, v) target inside the image so particles NEVER align in rigid rows/columns
          const u = Math.random()
          const v = Math.random()
          const sx = Math.min(sampleW - 1, Math.floor(u * sampleW))
          const sy = Math.min(sampleH - 1, Math.floor(v * sampleH))
          const idx = (sy * sampleW + sx) * 4

          const tr = pixelData ? pixelData[idx] : 220
          const tg = pixelData ? pixelData[idx + 1] : 220
          const tb = pixelData ? pixelData[idx + 2] : 220
          const ta = pixelData ? pixelData[idx + 3] / 255 : 1
          const lum = ((0.299 * tr + 0.587 * tg + 0.114 * tb) / 255) * ta

          const tx = offsetX + u * drawW
          const ty = offsetY + v * drawH

          // 3D perspective quadrilateral floor coordinates
          const colNorm = cols > 1 ? c / (cols - 1) : 0.5
          const jitterX = (Math.random() - 0.5) * 1.4
          const jitterY = (Math.random() - 0.5) * 1.2
          const fx = stageW / 2 + (colNorm - 0.5) * 2 * rowHalfW + jitterX
          const fy = rowY + jitterY

          // Front dots are bigger & brighter; back dots are smaller & dimmer
          const fSize = lerp(0.95, 2.55, depth)
          const fAlpha = lerp(0.22, 0.92, depth)

          // Dispersed cloud position with radial expansion so particles pull inward to form object shapes
          const dx = tx - stageW / 2
          const dy = ty - (offsetY + drawH / 2)
          const cx = stageW / 2 + dx * 1.25 + (Math.random() - 0.5) * 64
          const cy = offsetY + drawH / 2 + dy * 1.22 + (Math.random() - 0.5) * 56

          list.push({
            tx,
            ty,
            fx,
            fy,
            fSize,
            fAlpha,
            cx,
            cy,
            tr,
            tg,
            tb,
            lum,
            phase: Math.random() * Math.PI * 2,
            stagger: Math.random() * 0.22,
            size: lerp(1.2, 3.1, Math.pow(lum, 0.75)) + Math.random() * 0.8,
          })
        }
      }

      return { list }
    }

    particles = buildParticles(null).list

    const imgEl = imgLayerRef.current
    const handleImageReady = (img) => {
      if (destroyed || !img || !img.naturalWidth) return
      if (!targetWidth || !targetHeight) {
        const next = computeStageSize(img.naturalWidth, img.naturalHeight)
        resizeCanvas(next.stageW, next.stageH)
      }
      particles = buildParticles(img).list
    }

    if (imgEl && src) {
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        handleImageReady(imgEl)
      } else {
        const onLoad = () => handleImageReady(imgEl)
        imgEl.addEventListener('load', onLoad, { once: true })
        // Fallback loader for cases where DOM img hasn't triggered yet
        const probe = new Image()
        if (src.startsWith('http://') || src.startsWith('https://')) {
          probe.crossOrigin = 'anonymous'
        }
        probe.onload = () => handleImageReady(probe)
        probe.src = src
      }
    }

    let progress = reducedMotion ? 1 : 0
    let currentSpeed = 1 / Math.max(1000, duration * 1000)
    let lastTs = performance.now()
    const startTs = lastTs
    const baseSpeed = 1 / Math.max(1000, duration * 1000)
    const minDurationMs = Math.max(1500, minDuration * 1000)

    const renderFrame = (now) => {
      if (destroyed) return
      const dt = Math.min(34, Math.max(0, now - lastTs))
      lastTs = now

      if (reducedMotion) {
        progress = 1
      } else {
        let targetSpeed = baseSpeed
        if (completeRef.current) {
          // Pace remaining progress so the full 5-stage morph never finishes faster than minDurationMs
          const elapsed = now - startTs
          const remainingTime = Math.max(650, minDurationMs - elapsed)
          targetSpeed = Math.max(baseSpeed, (1 - progress) / remainingTime)
        }
        currentSpeed = lerp(currentSpeed, targetSpeed, 1 - Math.exp(-dt * 0.005))
        const cap = completeRef.current ? 1 : 0.92
        progress = Math.min(cap, progress + dt * currentSpeed)
      }

      const pct = Math.round(progress * 100)

      // Direct DOM updates for 60/120fps ring & percentage (no React re-render per frame)
      if (ringCircleRef.current) {
        ringCircleRef.current.style.strokeDashoffset = `${circumference * (1 - progress)}`
      }
      if (pctTextRef.current) {
        pctTextRef.current.textContent = `${pct}%`
      }

      // Delay underlying <img> reveal until particles have already formed the colored mosaic (0.78 -> 0.98)
      if (imgLayerRef.current) {
        if (progress > 0.78) {
          const revealT = clamp01((progress - 0.78) / 0.2)
          const easedReveal = easeOutQuart(revealT)
          const blurPx = Math.max(0, (1 - easedReveal) * 5)
          imgLayerRef.current.style.opacity = `${easeInOutQuart(revealT)}`
          imgLayerRef.current.style.filter = blurPx > 0.15 ? `blur(${blurPx.toFixed(2)}px)` : 'none'
        } else {
          imgLayerRef.current.style.opacity = '0'
        }
      }

      // Only trigger React state update when stage label changes
      const nextStage =
        pct < 15
          ? 'Initializing canvas…'
          : pct < 35
            ? 'Dispersing particles…'
            : pct < 70
              ? 'Sampling pixels…'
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

      // Subtle floor glow
      const floorGrad = ctx.createRadialGradient(
        stageW / 2,
        stageH - 12,
        10,
        stageW / 2,
        stageH - 12,
        stageW * 0.45,
      )
      floorGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)')
      floorGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = floorGrad
      ctx.fillRect(0, stageH - 40, stageW, 40)

      const particleAlpha = progress > 0.88 ? clamp01(1 - (progress - 0.88) / 0.12) : 0.96

      if (particleAlpha > 0.01) {
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i]
          const localP = clamp01((progress - p.stagger * 0.45) / (1 - p.stagger * 0.45))
          const liftT = easeInOutQuart(clamp01(localP / 0.25))
          const convergeT = easeOutQuart(clamp01((localP - 0.24) / 0.7))
          const colorT = easeInOutQuart(clamp01((localP - 0.16) / 0.3))
          const driftAmp = (1 - convergeT) * 9.5

          const cloudX = lerp(p.fx, p.cx, liftT) + Math.sin(now * 0.0024 + p.phase) * driftAmp
          const cloudY = lerp(p.fy, p.cy, liftT) + Math.cos(now * 0.0021 + p.phase) * driftAmp

          const x = lerp(cloudX, p.tx, convergeT)
          const y = lerp(cloudY, p.ty, convergeT)

          const r = Math.round(lerp(240, p.tr, colorT))
          const g = Math.round(lerp(240, p.tg, colorT))
          const b = Math.round(lerp(240, p.tb, colorT))
          const lumAlpha = lerp(1, 0.22 + 0.78 * Math.pow(p.lum, 0.7), colorT)
          const sz = lerp(p.fSize, p.size, liftT)
          const dotAlpha = particleAlpha * lerp(p.fAlpha, lumAlpha, liftT)

          ctx.fillStyle = `rgba(${r},${g},${b},${dotAlpha})`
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
        }, 450)
        return
      }

      rafId = window.requestAnimationFrame(renderFrame)
    }

    rafId = window.requestAnimationFrame(renderFrame)

    return () => {
      destroyed = true
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [src, targetWidth, targetHeight, maxWidth, maxHeight, duration, minDuration, circumference])

  return (
    <div className="w-full flex flex-col items-center justify-center gap-4">
      <div className="relative rounded-xl bg-[#050608] border border-[var(--fc-border)] shadow-2xl overflow-hidden">
        <div className="relative">
          {src && (
            <img
              ref={imgLayerRef}
              src={src}
              alt=""
              style={{ opacity: 0, willChange: 'opacity, filter' }}
              className="absolute rounded-lg object-contain pointer-events-none select-none"
            />
          )}
          <canvas ref={canvasRef} className="relative z-10 block" />
        </div>

        {/* Built-in Progress Ring & Counter (bottom-right) */}
        <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-xs border border-white/10">
          <svg width="36" height="36" viewBox="0 0 36 36" className="-rotate-90 w-5 h-5">
            <circle
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="3"
            />
            <circle
              ref={ringCircleRef}
              cx="18"
              cy="18"
              r={ringRadius}
              fill="none"
              stroke="#ffffff"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference}
            />
          </svg>
          <span
            ref={pctTextRef}
            className="font-mono text-[11px] font-semibold text-white tabular-nums"
          >
            0%
          </span>
        </div>
      </div>

      <div className="flex flex-col items-center gap-0.5 text-center">
        <span className="text-xs font-mono text-[var(--fc-text)]">{label}</span>
        <span className="text-[11px] font-mono text-[var(--fc-text-dim)]">{stageLabel}</span>
      </div>
    </div>
  )
}
