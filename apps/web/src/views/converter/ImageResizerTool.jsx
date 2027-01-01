import { Button as HouseButton } from '../../components/ui/bento/index.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from '../../components/Icon.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import { REDUCED_MOTION } from '../../motion.js'
import { consumeHandoff } from './handoff.js'
import { formatBytes } from './catalog.js'
import ToolDropzone from './components/ToolDropzone.jsx'
import AiImageLoader from './components/AiImageLoader.jsx'

const SMOOTH_OUT = [0.22, 1, 0.36, 1]
const RASTER_PREVIEW_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp'])

function fitStageBox(w, h, maxW = 440, maxH = 300) {
  const ratio = w > 0 && h > 0 ? w / h : 16 / 10
  let boxW = maxW
  let boxH = boxW / ratio
  if (boxH > maxH) {
    boxH = maxH
    boxW = boxH * ratio
  }
  return {
    w: Math.max(120, Math.round(boxW)),
    h: Math.max(90, Math.round(boxH)),
  }
}

const PRESETS = [
  { title: 'IG Square', ratio: '1:1', width: 1080, height: 1080 },
  { title: 'IG Story', ratio: '9:16', width: 1080, height: 1920 },
  { title: 'IG Portrait', ratio: '4:5', width: 1080, height: 1350 },
  { title: 'X / Twitter Header', ratio: '3:1', width: 1500, height: 500 },
  { title: 'YouTube Thumb', ratio: '16:9', width: 1280, height: 720 },
  { title: 'HD 1080p', ratio: '16:9', width: 1920, height: 1080 },
  { title: 'Favicon', ratio: '1:1', width: 32, height: 32 },
]

const FORMATS = ['JPG', 'PNG', 'WEBP', 'AVIF', 'ICO', 'PDF']
const ROTATIONS = [0, 90, 180, 270]

export default function ImageResizerTool({ handoffSlug = '', headerActionsTarget = null }) {
  const { toast } = useApp()

  const [file, setFile] = useState(null)
  const [filePreview, setFilePreview] = useState(null)
  const [origDimensions, setOrigDimensions] = useState({ width: 0, height: 0 })

  // Revoke object URL on change or unmount
  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview)
    }
  }, [filePreview])

  // Resize & export controls
  const [mode, setMode] = useState('dimensions') // 'dimensions' | 'percentage' | 'presets'
  const [width, setWidth] = useState(1280)
  const [height, setHeight] = useState(720)
  const [lockAspectRatio, setLockAspectRatio] = useState(true)
  const [percentage, setPercentage] = useState(100)
  const [quality, setQuality] = useState(85)
  const [targetFormat, setTargetFormat] = useState('jpg')
  const [grayscale, setGrayscale] = useState(false)
  const [rotateAngle, setRotateAngle] = useState(0)

  // Status, zoom, pan & particle export animation
  const [processing, setProcessing] = useState(false)
  const [result, setResult] = useState(null)
  const [resultPreviewFailed, setResultPreviewFailed] = useState(false)
  const [animPhase, setAnimPhase] = useState('idle') // 'idle' | 'packing' | 'ready'
  const [livePreviewUrl, setLivePreviewUrl] = useState(null)
  const [liveMeta, setLiveMeta] = useState({ width: 0, height: 0, estimatedBytes: 0 })
  const [liveZoom, setLiveZoom] = useState(1)
  const livePreviewUrlRef = useRef(null)
  const livePreviewBoxRef = useRef(null)
  const animTimersRef = useRef([])

  const clearAnimTimers = () => {
    animTimersRef.current.forEach((id) => window.clearTimeout(id))
    animTimersRef.current = []
  }

  useEffect(() => {
    return () => {
      clearAnimTimers()
      if (livePreviewUrlRef.current) {
        URL.revokeObjectURL(livePreviewUrlRef.current)
      }
    }
  }, [])

  // Return to live preview if any setting changes after packing
  useEffect(() => {
    if (animPhase === 'ready' || animPhase === 'sealed') {
      clearAnimTimers()
      setAnimPhase('idle')
      setResult(null)
    }
  }, [mode, width, height, lockAspectRatio, percentage, quality, targetFormat, rotateAngle, grayscale])

  // Mouse-wheel zoom & left-click drag pan on the Canvas Preview stage
  useEffect(() => {
    const el = livePreviewBoxRef.current
    if (!el) return () => {}

    const onWheel = (e) => {
      if (e.deltaY === 0) return
      e.preventDefault()
      e.stopPropagation()
      const step = e.deltaY < 0 ? 0.15 : -0.15
      setLiveZoom((z) => Math.min(3, Math.max(0.25, Number((z + step).toFixed(2)))))
    }

    let pan = null

    const onMouseDown = (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      pan = {
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
      }
      el.style.cursor = 'grabbing'
    }

    const onMouseMove = (e) => {
      if (!pan) return
      e.preventDefault()
      const dx = e.clientX - pan.startX
      const dy = e.clientY - pan.startY
      el.scrollLeft = pan.scrollLeft - dx
      el.scrollTop = pan.scrollTop - dy
    }

    const endPan = () => {
      if (!pan) return
      pan = null
      el.style.cursor = 'grab'
    }

    el.style.cursor = 'grab'
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', endPan)
    window.addEventListener('blur', endPan)

    return () => {
      el.style.cursor = ''
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', endPan)
      window.removeEventListener('blur', endPan)
    }
  }, [file])

  useEffect(() => {
    if (!handoffSlug) return
    let cancelled = false
    consumeHandoff(handoffSlug).then((stagedFile) => {
      if (cancelled || !stagedFile) return
      handleFileSelect(stagedFile)
      toast(`Loaded staged image: ${stagedFile.name}`, 'good')
    })
    return () => {
      cancelled = true
    }
  }, [handoffSlug])

  const handleFileSelect = (selectedFile) => {
    if (!selectedFile || !selectedFile.type.startsWith('image/')) {
      toast('Please select a valid image file (PNG, JPG, WebP, etc.)', 'bad')
      return
    }

    clearAnimTimers()
    setFile(selectedFile)
    setResult(null)
    setAnimPhase('idle')
    setLiveZoom(1)
    setRotateAngle(0)
    setGrayscale(false)
    setPercentage(100)

    const objectUrl = URL.createObjectURL(selectedFile)
    setFilePreview(objectUrl)

    const img = new Image()
    img.onload = () => {
      setOrigDimensions({ width: img.naturalWidth, height: img.naturalHeight })
      setWidth(img.naturalWidth)
      setHeight(img.naturalHeight)
    }
    img.src = objectUrl

    const ext = selectedFile.name.split('.').pop()?.toLowerCase() || 'jpg'
    if (['jpg', 'jpeg'].includes(ext)) {
      setTargetFormat('jpg')
    } else if (['png', 'webp', 'avif', 'ico', 'pdf'].includes(ext)) {
      setTargetFormat(ext)
    } else {
      setTargetFormat('jpg')
    }
  }

  const handleResetSettings = () => {
    clearAnimTimers()
    setAnimPhase('idle')
    setResult(null)
    setMode('dimensions')
    setWidth(origDimensions.width || 1280)
    setHeight(origDimensions.height || 720)
    setLockAspectRatio(true)
    setPercentage(100)
    setQuality(85)
    setRotateAngle(0)
    setGrayscale(false)
    setLiveZoom(1)
  }

  const handleWidthChange = (val) => {
    const num = Math.max(0, Number(val) || 0)
    setWidth(num)
    if (lockAspectRatio && origDimensions.width > 0 && origDimensions.height > 0 && num > 0) {
      const ratio = origDimensions.height / origDimensions.width
      setHeight(Math.max(1, Math.round(num * ratio)))
    }
  }

  const handleHeightChange = (val) => {
    const num = Math.max(0, Number(val) || 0)
    setHeight(num)
    if (lockAspectRatio && origDimensions.width > 0 && origDimensions.height > 0 && num > 0) {
      const ratio = origDimensions.width / origDimensions.height
      setWidth(Math.max(1, Math.round(num * ratio)))
    }
  }

  const applyScalePercent = (pct) => {
    setPercentage(pct)
    if (origDimensions.width > 0 && origDimensions.height > 0) {
      setWidth(Math.max(1, Math.round((origDimensions.width * pct) / 100)))
      setHeight(Math.max(1, Math.round((origDimensions.height * pct) / 100)))
    }
  }

  const applyPresetOrQuickSize = (w, h, switchToDimensions = false) => {
    setWidth(w)
    setHeight(h)
    if (switchToDimensions && mode === 'percentage') {
      setMode('dimensions')
    }
  }

  // Compute exact target dimensions (matching backend _resize_image)
  const targetDimensions = useMemo(() => {
    const origW = origDimensions.width || 0
    const origH = origDimensions.height || 0
    if (!origW || !origH) return { preRotateW: 0, preRotateH: 0, width: 0, height: 0 }

    let outW = origW
    let outH = origH

    if (mode === 'percentage') {
      const pct = Math.max(1, Number(percentage) || 100) / 100
      outW = Math.max(1, Math.round(origW * pct))
      outH = Math.max(1, Math.round(origH * pct))
    } else {
      const reqW = Number(width) || 0
      const reqH = Number(height) || 0
      const maintain = mode === 'presets' ? false : lockAspectRatio
      if (reqW > 0 && reqH > 0) {
        if (maintain) {
          const scale = Math.min(reqW / origW, reqH / origH, 1)
          outW = Math.max(1, Math.round(origW * scale))
          outH = Math.max(1, Math.round(origH * scale))
        } else {
          outW = reqW
          outH = reqH
        }
      } else if (reqW > 0) {
        outW = reqW
        outH = Math.max(1, Math.round(origH * (reqW / origW)))
      } else if (reqH > 0) {
        outH = reqH
        outW = Math.max(1, Math.round(origW * (reqH / origH)))
      }
    }

    const rotatedSwap = rotateAngle === 90 || rotateAngle === 270
    return {
      preRotateW: outW,
      preRotateH: outH,
      width: rotatedSwap ? outH : outW,
      height: rotatedSwap ? outW : outH,
    }
  }, [origDimensions, mode, percentage, width, height, lockAspectRatio, rotateAngle])

  // Render live canvas preview whenever any setting changes
  useEffect(() => {
    if (!filePreview || !targetDimensions.width || !targetDimensions.height) {
      setLiveMeta({ width: 0, height: 0, estimatedBytes: 0 })
      return
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      const img = new Image()
      img.onload = () => {
        if (cancelled) return

        const maxSide = 1200
        const scaleDown = Math.min(1, maxSide / Math.max(targetDimensions.width, targetDimensions.height))
        const drawPreW = Math.max(1, Math.round(targetDimensions.preRotateW * scaleDown))
        const drawPreH = Math.max(1, Math.round(targetDimensions.preRotateH * scaleDown))
        const canvasW = Math.max(1, Math.round(targetDimensions.width * scaleDown))
        const canvasH = Math.max(1, Math.round(targetDimensions.height * scaleDown))

        const canvas = document.createElement('canvas')
        canvas.width = canvasW
        canvas.height = canvasH
        const ctx = canvas.getContext('2d')
        if (!ctx) return

        if (targetFormat === 'jpg' || targetFormat === 'pdf') {
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, canvasW, canvasH)
        }

        ctx.save()
        ctx.translate(canvasW / 2, canvasH / 2)
        if (rotateAngle) {
          ctx.rotate((rotateAngle * Math.PI) / 180)
        }
        if (grayscale) {
          ctx.filter = 'grayscale(100%)'
        }
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, -drawPreW / 2, -drawPreH / 2, drawPreW, drawPreH)
        ctx.restore()

        const mimeMap = {
          jpg: 'image/jpeg',
          webp: 'image/webp',
          png: 'image/png',
          avif: 'image/webp',
          ico: 'image/png',
          pdf: 'image/jpeg',
        }
        const mime = mimeMap[targetFormat] || 'image/png'
        const q = Math.max(0.1, Math.min(1, (Number(quality) || 85) / 100))

        canvas.toBlob(
          (blob) => {
            if (cancelled || !blob) return
            const url = URL.createObjectURL(blob)
            if (livePreviewUrlRef.current) {
              URL.revokeObjectURL(livePreviewUrlRef.current)
            }
            livePreviewUrlRef.current = url
            setLivePreviewUrl(url)
            const areaRatio = scaleDown < 1 ? 1 / (scaleDown * scaleDown) : 1
            setLiveMeta({
              width: targetDimensions.width,
              height: targetDimensions.height,
              estimatedBytes: Math.round(blob.size * areaRatio),
            })
          },
          mime,
          q
        )
      }
      img.src = filePreview
    }, 80)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [filePreview, targetDimensions, rotateAngle, grayscale, targetFormat, quality])

  const handleProcess = async () => {
    if (!file) {
      toast('Please upload an image first', 'bad')
      return
    }

    clearAnimTimers()
    setProcessing(true)
    setResult(null)
    setResultPreviewFailed(false)
    setAnimPhase('packing')

    try {
      const up = await api.converterUpload([file])
      const fileId = up.uploaded[0]?.file_id
      if (!fileId) throw new Error('Upload failed')

      const options = {
        quality,
        width: mode === 'dimensions' || mode === 'presets' ? width : '',
        height: mode === 'dimensions' || mode === 'presets' ? height : '',
        percentage: mode === 'percentage' ? percentage : '',
        maintain_aspect: mode === 'presets' ? false : lockAspectRatio,
        angle: rotateAngle,
        grayscale,
      }

      const res = await api.converterProcess({
        file_id: fileId,
        operation: 'resize',
        target_format: targetFormat,
        options,
      })

      setResult(res)
    } catch (err) {
      console.error(err)
      clearAnimTimers()
      setAnimPhase('idle')
      toast(`Resize failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  const outW = liveMeta.width || targetDimensions.width || origDimensions.width || 1280
  const outH = liveMeta.height || targetDimensions.height || origDimensions.height || 720
  const origW = origDimensions.width || outW
  const origH = origDimensions.height || outH
  const estBytes = liveMeta.estimatedBytes || 0
  const displayBytes = animPhase === 'ready' && result?.size > 0 ? result.size : estBytes
  const savingsPct =
    file?.size > 0 && displayBytes > 0 ? Math.round((1 - displayBytes / file.size) * 100) : null

  // Proportional target frame dimensions inside the Original Ghost Reference Box
  const baseStageBox = fitStageBox(origW, origH, 480, 340)
  const widthPct = Math.min(100, Math.max(22, (outW / Math.max(1, origW)) * 100))
  const heightPct = Math.min(100, Math.max(22, (outH / Math.max(1, origH)) * 100))
  const useHeightAxis = outH / Math.max(1, outW) > origH / Math.max(1, origW)

  const canBackendImagePreview =
    result?.job_id &&
    !resultPreviewFailed &&
    RASTER_PREVIEW_EXTS.has((result.ext || targetFormat || '').toLowerCase())
  const readyImageSrc = canBackendImagePreview
    ? api.converterPreviewUrl(result.job_id)
    : livePreviewUrl || filePreview

  const headerActions = file ? (
    <>
      <HouseButton
        type="button"
        onClick={() => {
          clearAnimTimers()
          setFile(null)
          setFilePreview(null)
          setResult(null)
          setAnimPhase('idle')
        }}
        className="fc-resizer-action-btn"
      >
        <Icon name="image" size={14} />
        <span>Change Image</span>
      </HouseButton>
      <HouseButton
        type="button"
        onClick={handleResetSettings}
        className="fc-resizer-action-btn"
      >
        <Icon name="refresh" size={14} />
        <span>Reset</span>
      </HouseButton>
    </>
  ) : null

  return (
    <div className="fc-tool-workspace flex-1 flex flex-col min-h-0">
      {headerActions && headerActionsTarget && createPortal(headerActions, headerActionsTarget)}
      {!file ? (
        <ToolDropzone
          icon="image"
          heading="Drop your image here, or click to browse"
          subtext="Resize, rotate, grayscale, compress, and convert locally · up to 500 MB"
          formats={['JPG', 'PNG', 'WEBP', 'AVIF', 'GIF', 'TIFF', 'BMP']}
          accept="image/*"
          buttonLabel="Select Image"
          deferOnFiles
          onFiles={(files) => {
            if (files?.[0]) handleFileSelect(files[0])
          }}
        />
      ) : (
        <div className="flex-1 flex flex-col gap-3 min-h-0">
          {!headerActionsTarget && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {headerActions}
            </div>
          )}

          {/* Studio Split: Controls (356px) + Canvas Preview (1fr) */}
          <div className="grid grid-cols-1 lg:grid-cols-[356px_minmax(0,1fr)] gap-4 items-stretch lg:flex-1 lg:min-h-[540px]">
            {/* Left Panel: Controls */}
            <section
              aria-label="Resize and export controls"
              className="fc-resizer-panel justify-between overflow-y-auto"
            >
              <div className="flex flex-col gap-5">
                {/* Mode Tabs with sliding indicator */}
                <div
                  className="fc-resizer-tabs"
                  role="tablist"
                  aria-label="Resize mode"
                >
                  {[
                    { id: 'dimensions', label: 'Pixels' },
                    { id: 'percentage', label: 'Percent' },
                    { id: 'presets', label: 'Presets' },
                  ].map((m) => {
                    const active = mode === m.id
                    return (
                      <HouseButton
                        key={m.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setMode(m.id)}
                        className={`fc-resizer-tab${active ? ' is-active' : ''}`}
                      >
                        {active && (
                          <motion.span
                            layoutId="fc-resizer-mode-pill"
                            className="fc-resizer-tab-pill"
                            transition={
                              REDUCED_MOTION
                                ? { duration: 0.01 }
                                : { duration: 0.25, ease: SMOOTH_OUT }
                            }
                          />
                        )}
                        <span className="relative z-10">{m.label}</span>
                      </HouseButton>
                    )
                  })}
                </div>

                {/* Percentage & Social Presets Panels */}
                <AnimatePresence mode="wait" initial={false}>
                  {mode === 'percentage' && (
                    <motion.div
                      key="mode-percentage"
                      initial={REDUCED_MOTION ? { opacity: 1 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.18, ease: SMOOTH_OUT }}
                      className="flex flex-col gap-2"
                    >
                      <div className="grid grid-cols-6 gap-1">
                        {[25, 50, 75, 100, 150, 200].map((pct) => (
                          <HouseButton
                            key={pct}
                            type="button"
                            onClick={() => applyScalePercent(pct)}
                            className={`fc-resizer-chip-sm font-mono${percentage === pct ? ' is-active' : ''}`}
                          >
                            {pct}%
                          </HouseButton>
                        ))}
                      </div>
                      <input
                        type="range"
                        min="10"
                        max="200"
                        step="5"
                        value={percentage}
                        onChange={(e) => applyScalePercent(Number(e.target.value))}
                        className="fc-range-slider w-full"
                      />
                    </motion.div>
                  )}

                  {mode === 'presets' && (
                    <motion.div
                      key="mode-presets"
                      initial={REDUCED_MOTION ? { opacity: 1 } : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.18, ease: SMOOTH_OUT }}
                      className="grid grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-0.5"
                    >
                      {PRESETS.map((p) => {
                        const active = width === p.width && height === p.height
                        return (
                          <HouseButton
                            key={p.title}
                            type="button"
                            onClick={() => applyPresetOrQuickSize(p.width, p.height)}
                            className={`fc-resizer-preset${active ? ' is-active' : ''}`}
                          >
                            <span className="text-xs font-semibold text-[var(--fc-text)]">{p.title}</span>
                            <span className="font-mono text-[11px] text-[var(--fc-text-dim)]">
                              {p.width}×{p.height} · {p.ratio}
                            </span>
                          </HouseButton>
                        )
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Chunk 1: Dimensions + Compact Quick Size */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Dimensions</span>
                    <span className="font-mono text-[11px] text-[var(--fc-text-faint)]">
                      Original: {origW}×{origH}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex-1 relative">
                      <span className="sr-only">Width in pixels</span>
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--fc-text-faint)] pointer-events-none">
                        W
                      </span>
                      <input
                        type="number"
                        value={width}
                        min="1"
                        max="7680"
                        onChange={(e) => handleWidthChange(e.target.value)}
                        className="fc-resizer-dim-input"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--fc-text-faint)] pointer-events-none">
                        px
                      </span>
                    </label>

                    <HouseButton
                      type="button"
                      aria-pressed={lockAspectRatio}
                      aria-label="Lock aspect ratio"
                      title={lockAspectRatio ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}
                      onClick={() => setLockAspectRatio((v) => !v)}
                      className={`fc-resizer-lock-btn${lockAspectRatio ? ' is-locked' : ''}`}
                    >
                      <Icon name="link" size={15} />
                    </HouseButton>

                    <label className="flex-1 relative">
                      <span className="sr-only">Height in pixels</span>
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[var(--fc-text-faint)] pointer-events-none">
                        H
                      </span>
                      <input
                        type="number"
                        value={height}
                        min="1"
                        max="4320"
                        onChange={(e) => handleHeightChange(e.target.value)}
                        className="fc-resizer-dim-input"
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--fc-text-faint)] pointer-events-none">
                        px
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {[
                      { label: '100%', w: origW, h: origH },
                      { label: '720p', w: 1280, h: 720 },
                      { label: '1:1', w: 1080, h: 1080 },
                      { label: '33%', w: Math.max(1, Math.round(origW / 3)), h: Math.max(1, Math.round(origH / 3)) },
                    ].map((q) => {
                      const active = width === q.w && height === q.h
                      return (
                        <HouseButton
                          key={q.label}
                          type="button"
                          onClick={() => applyPresetOrQuickSize(q.w, q.h, true)}
                          className={`fc-resizer-chip-sm font-mono${active ? ' is-active' : ''}`}
                        >
                          {q.label}
                        </HouseButton>
                      )
                    })}
                  </div>
                </div>

                {/* Chunk 2: Output Format (1 clean row) + Quality */}
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Format</span>
                    <div className="grid grid-cols-6 gap-1" role="group" aria-label="Output format">
                      {FORMATS.map((fmt) => {
                        const active = targetFormat === fmt.toLowerCase()
                        return (
                          <HouseButton
                            key={fmt}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setTargetFormat(fmt.toLowerCase())}
                            className={`fc-resizer-pill font-mono text-[11px] px-1${active ? ' is-active' : ''}`}
                          >
                            {fmt}
                          </HouseButton>
                        )
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Quality</span>
                      <span className="fc-resizer-badge is-accent">
                        {quality}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="10"
                      max="100"
                      value={quality}
                      aria-label="Compression quality"
                      onChange={(e) => setQuality(Number(e.target.value))}
                      className="fc-range-slider w-full"
                    />
                  </div>
                </div>

                {/* Chunk 3: Rotate & Color with balanced proportions */}
                <div className="grid grid-cols-[1.5fr_1fr] gap-2.5">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Rotate</span>
                    <div className="grid grid-cols-4 gap-1">
                      {ROTATIONS.map((deg) => {
                        const active = rotateAngle === deg
                        return (
                          <HouseButton
                            key={deg}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setRotateAngle(deg)}
                            className={`fc-resizer-pill font-mono text-[11px] px-1${active ? ' is-active' : ''}`}
                          >
                            {deg}°
                          </HouseButton>
                        )
                      })}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Color</span>
                    <div className="grid grid-cols-2 gap-1">
                      {[
                        { label: 'Color', val: false },
                        { label: 'B&W', val: true },
                      ].map((c) => {
                        const active = grayscale === c.val
                        return (
                          <HouseButton
                            key={c.label}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setGrayscale(c.val)}
                            className={`fc-resizer-pill text-[11px] px-1.5${active ? ' is-active' : ''}`}
                          >
                            {c.label}
                          </HouseButton>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Primary CTA */}
              <HouseButton
                type="button"
                disabled={processing}
                onClick={handleProcess}
                className="fc-btn fc-btn-primary w-full h-11 text-sm font-semibold"
              >
                <Icon name="download" size={16} />
                <span>
                  {processing
                    ? 'Packing Image…'
                    : `Export ${targetFormat.toUpperCase()}${estBytes > 0 ? ` · ~${formatBytes(estBytes)}` : ''}`}
                </span>
              </HouseButton>
            </section>

            {/* Right Panel: Visual Size-Comparison Canvas & Pack-to-Letter Animation */}
            <section
              aria-label="Live output preview"
              className="fc-resizer-panel"
            >
              {/* Canvas Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="fc-panel-title">Canvas Preview</h2>
                  <span className="fc-resizer-badge">
                    {outW} × {outH} px
                  </span>
                  <span className="fc-resizer-badge is-accent uppercase">
                    {targetFormat} · {quality}%{rotateAngle ? ` · ${rotateAngle}°` : ''}{grayscale ? ' · B&W' : ''}
                  </span>
                </div>

                {animPhase === 'idle' && (
                  <div className="flex items-center gap-1.5">
                    <HouseButton
                      type="button"
                      aria-label="Zoom out"
                      onClick={() => setLiveZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                      className="fc-resizer-zoom-btn"
                    >
                      −
                    </HouseButton>
                    <HouseButton
                      type="button"
                      onClick={() => setLiveZoom(1)}
                      title="Reset zoom"
                      className="fc-resizer-pill min-w-[52px] h-8 font-mono text-xs"
                    >
                      {Math.round(liveZoom * 100)}%
                    </HouseButton>
                    <HouseButton
                      type="button"
                      aria-label="Zoom in"
                      onClick={() => setLiveZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                      className="fc-resizer-zoom-btn"
                    >
                      +
                    </HouseButton>
                  </div>
                )}
              </div>

              {/* Studio Stage: Unified Preview → Full-Canvas Particle Morph → Ready Output */}
              <div
                ref={livePreviewBoxRef}
                className={`fc-resizer-stage ${
                  animPhase === 'idle' ? 'overflow-auto' : 'overflow-hidden'
                }${animPhase === 'packing' ? ' is-converting' : ''}${animPhase === 'ready' ? ' is-ready' : ''}`}
              >
                <AnimatePresence mode="wait" initial={false}>
                  {animPhase === 'idle' && (livePreviewUrl || filePreview) && (
                    <motion.div
                      key="ghost-canvas-stage"
                      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.985 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: SMOOTH_OUT }}
                      className="relative border border-dashed border-[var(--fc-text-faint)]/50 rounded-lg flex items-center justify-center bg-[var(--fc-surface)]/40 shrink-0 m-auto"
                      style={{
                        width: `${Math.max(120, Math.round(baseStageBox.w * liveZoom))}px`,
                        aspectRatio: `${origW} / ${origH}`,
                      }}
                    >
                      <span className="absolute -top-6 left-0 font-mono text-[11px] text-[var(--fc-text-dim)]">
                        Original bounds · {origW}×{origH}
                      </span>

                      <div
                        className="fc-resizer-preview-frame"
                        style={{
                          aspectRatio: `${outW} / ${outH}`,
                          width: useHeightAxis ? 'auto' : `${widthPct}%`,
                          height: useHeightAxis ? `${heightPct}%` : 'auto',
                        }}
                      >
                        <img
                          src={livePreviewUrl || filePreview}
                          alt="Live output preview"
                          draggable={false}
                          onDoubleClick={() => setLiveZoom((z) => (z === 1 ? 1.5 : 1))}
                          className="w-full h-full object-fill select-none"
                        />
                        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-[var(--fc-surface-2)]/90 border border-[var(--fc-border)] font-mono text-[11px] text-[var(--fc-text)] tabular-nums">
                          {outW}×{outH}
                        </span>
                      </div>
                    </motion.div>
                  )}

                  {animPhase === 'packing' && (
                    <motion.div
                      key="ai-image-loader-stage"
                      className="w-full h-full flex-1 flex flex-col items-stretch justify-stretch"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, filter: 'blur(2px)' }}
                      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.18, ease: SMOOTH_OUT }}
                    >
                      <AiImageLoader
                        sourceSrc={filePreview}
                        src={livePreviewUrl || filePreview}
                        sourceWidth={origW}
                        sourceHeight={origH}
                        targetWidth={outW}
                        targetHeight={outH}
                        duration={8}
                        minDuration={2.4}
                        isComplete={Boolean(result)}
                        onCompleteDone={() => {
                          setAnimPhase('ready')
                          toast('Image optimized & ready to download!', 'good')
                        }}
                        label={`${targetFormat.toUpperCase()} · ${outW}×${outH}`}
                      />
                    </motion.div>
                  )}

                  {animPhase === 'ready' && result && (
                    <motion.div
                      key="letter-download-ready"
                      className="fc-resizer-ready-card"
                      initial={
                        REDUCED_MOTION
                          ? { opacity: 0 }
                          : { opacity: 0, scale: 0.985, filter: 'blur(2px)' }
                      }
                      animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
                      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.24, ease: SMOOTH_OUT }}
                    >
                      {/* Keep the converted image framed on the stage */}
                      {readyImageSrc && (
                        <div className="fc-resizer-ready-media-wrap">
                          <img
                            src={readyImageSrc}
                            alt={`Converted ${result.filename}`}
                            onError={() => setResultPreviewFailed(true)}
                            className="fc-resizer-ready-img"
                          />
                          <span className="fc-resizer-ready-tag">
                            {outW}×{outH} · {(result.ext || targetFormat).toUpperCase()}
                          </span>
                        </div>
                      )}

                      {/* Unified Export Complete Dock */}
                      <div className="fc-resizer-ready-dock">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="fc-resizer-ready-check">
                            <span className="t-success-check" data-state="in" aria-hidden="true">
                              <svg viewBox="0 0 24 24" width="16" height="16" fill="none">
                                <path
                                  d="M5 12.5l4.2 4.2L19 7"
                                  stroke="currentColor"
                                  strokeWidth="2.5"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </span>
                          </span>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-semibold text-[var(--fc-text)] truncate" title={result.filename}>
                              {result.filename}
                            </span>
                            <div className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--fc-text-dim)] tabular-nums">
                              {file?.size > 0 && (
                                <>
                                  <span>{formatBytes(file.size)}</span>
                                  <span>→</span>
                                </>
                              )}
                              <span className="font-semibold text-[var(--fc-text)]">
                                {formatBytes(result.size)}
                              </span>
                              {file?.size > 0 && result.size !== file.size && (
                                <span
                                  className={
                                    result.size < file.size
                                      ? 'text-[var(--fc-live)] font-semibold'
                                      : 'text-[var(--fc-warn)] font-semibold'
                                  }
                                >
                                  ({result.size < file.size ? '' : '+'}
                                  {Math.round(((result.size - file.size) / file.size) * 100)}%)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <HouseButton
                            type="button"
                            className="fc-btn fc-btn-secondary h-9 text-xs"
                            onClick={() => setAnimPhase('idle')}
                          >
                            <Icon name="sliders" size={13} />
                            <span>Adjust</span>
                          </HouseButton>
                          <a
                            href={api.converterDownloadUrl(result.job_id)}
                            download={result.filename}
                            className="fc-btn fc-btn-success h-9 px-4 text-xs font-semibold"
                          >
                            <Icon name="download" size={14} />
                            <span>Download {(result.ext || targetFormat).toUpperCase()}</span>
                          </a>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Bottom Size & Savings Comparison Bar */}
              <div className="fc-resizer-footer">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="font-mono text-xs text-[var(--fc-text-dim)] tabular-nums truncate max-w-[165px]" title={file.name}>
                    {file.name}
                  </span>
                  <span className="font-mono text-xs text-[var(--fc-text-faint)] tabular-nums whitespace-nowrap">
                    {origW}×{origH} · {formatBytes(file.size)}
                  </span>
                  <Icon name="arrow-right" size={12} className="text-[var(--fc-text-faint)] shrink-0" />
                  <span className="font-mono text-xs font-semibold text-[var(--fc-text)] tabular-nums whitespace-nowrap">
                    {outW}×{outH}{displayBytes > 0 ? ` · ${animPhase === 'ready' ? '' : '~'}${formatBytes(displayBytes)}` : ''}
                  </span>
                </div>
                {savingsPct !== null && (
                  <span className="fc-resizer-savings shrink-0">
                    {savingsPct >= 0 ? `-${savingsPct}% smaller` : `+${Math.abs(savingsPct)}% larger`}
                  </span>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
