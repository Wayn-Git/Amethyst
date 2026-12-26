import { Input as HouseInput, Button as HouseButton, Select as HouseSelect } from '../../components/ui/bento/index.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from '../../components/Icon.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import { consumeHandoff } from './handoff.js'
import { formatBytes } from './catalog.js'
import ToolDropzone from './components/ToolDropzone.jsx'

const PRESETS = [
  { title: 'Instagram Square', ratio: '1:1', width: 1080, height: 1080, boxW: 16, boxH: 16 },
  { title: 'Instagram Story', ratio: '9:16', width: 1080, height: 1920, boxW: 11, boxH: 18 },
  { title: 'X / Twitter Header', ratio: '3:1', width: 1500, height: 500, boxW: 20, boxH: 8 },
  { title: 'YouTube Thumbnail', ratio: '16:9', width: 1280, height: 720, boxW: 18, boxH: 11 },
  { title: 'Favicon', ratio: '1:1', width: 32, height: 32, boxW: 12, boxH: 12 },
  { title: 'HD 1080p', ratio: '16:9', width: 1920, height: 1080, boxW: 18, boxH: 11 },
]

function PreviewZoomBar({ zoom, onZoomChange }) {
  const clamp = (z) => Math.min(3, Math.max(0.25, Number(z.toFixed(2))))
  return (
    <div className="flex items-center gap-1">
      <HouseButton
        type="button"
        className="px-2 py-0.5 text-xs rounded border border-[var(--fc-border)] bg-[var(--fc-surface-2)] text-[var(--fc-text)] hover:bg-[var(--fc-surface-3)] font-mono"
        onClick={() => onZoomChange(clamp(zoom - 0.25))}
        aria-label="Zoom out"
        title="Zoom out"
      >
        −
      </HouseButton>
      <HouseButton
        type="button"
        className="px-2 py-0.5 text-[11px] rounded border border-[var(--fc-border)] bg-[var(--fc-surface-2)] text-[var(--fc-text-dim)] hover:bg-[var(--fc-surface-3)] font-mono min-w-[46px]"
        onClick={() => onZoomChange(1)}
        title="Reset zoom to 100%"
      >
        {Math.round(zoom * 100)}%
      </HouseButton>
      <HouseButton
        type="button"
        className="px-2 py-0.5 text-xs rounded border border-[var(--fc-border)] bg-[var(--fc-surface-2)] text-[var(--fc-text)] hover:bg-[var(--fc-surface-3)] font-mono"
        onClick={() => onZoomChange(clamp(zoom + 0.25))}
        aria-label="Zoom in"
        title="Zoom in"
      >
        +
      </HouseButton>
    </div>
  )
}

function getZoomedImageStyle(imgWidth, imgHeight, zoom, maxFitHeight = 360) {
  if (!imgWidth || !imgHeight) {
    return {
      maxWidth: zoom === 1 ? '100%' : 'none',
      maxHeight: zoom === 1 ? `${maxFitHeight}px` : 'none',
      flexShrink: 0,
      margin: 'auto',
    }
  }
  const fitScale = Math.min(1, maxFitHeight / imgHeight, 560 / imgWidth)
  const w = Math.max(1, Math.round(imgWidth * fitScale * zoom))
  const h = Math.max(1, Math.round(imgHeight * fitScale * zoom))
  return {
    width: `${w}px`,
    height: `${h}px`,
    maxWidth: 'none',
    maxHeight: 'none',
    flexShrink: 0,
    margin: 'auto',
  }
}

export default function ImageResizerTool({ handoffSlug = '' }) {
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

  // Resize controls
  const [mode, setMode] = useState('dimensions') // 'dimensions' | 'percentage' | 'preset'
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [lockAspectRatio, setLockAspectRatio] = useState(true)
  const [percentage, setPercentage] = useState(50)
  const [quality, setQuality] = useState(85)
  const [targetFormat, setTargetFormat] = useState('png')
  const [grayscale, setGrayscale] = useState(false)
  const [rotateAngle, setRotateAngle] = useState(0)

  // Status & live preview
  const [processing, setProcessing] = useState(false)
  const [result, setResult] = useState(null)
  const [animPhase, setAnimPhase] = useState('idle') // 'idle' | 'packing' | 'sealed' | 'ready'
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

  // Return to live preview if the user tweaks any setting after packing
  useEffect(() => {
    if (animPhase === 'ready' || animPhase === 'sealed') {
      clearAnimTimers()
      setAnimPhase('idle')
      setResult(null)
    }
  }, [mode, width, height, lockAspectRatio, percentage, quality, targetFormat, rotateAngle, grayscale])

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
    return () => {
      if (livePreviewUrlRef.current) {
        URL.revokeObjectURL(livePreviewUrlRef.current)
      }
    }
  }, [])

  // Compute exact target dimensions before rotation (matching backend _resize_image)
  const targetDimensions = useMemo(() => {
    const origW = origDimensions.width || 0
    const origH = origDimensions.height || 0
    if (!origW || !origH) return { width: 0, height: 0 }

    let outW = origW
    let outH = origH

    if (mode === 'percentage') {
      const pct = Math.max(1, Number(percentage) || 100) / 100
      outW = Math.max(1, Math.round(origW * pct))
      outH = Math.max(1, Math.round(origH * pct))
    } else {
      const reqW = Number(width) || 0
      const reqH = Number(height) || 0
      const maintain = mode === 'preset' ? false : lockAspectRatio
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

        // Cap preview canvas size to keep UI snappy while preserving exact aspect ratio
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

        // White background for JPEG/PDF parity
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
            // Estimate full-resolution bytes when preview was scaled down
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

    const objectUrl = URL.createObjectURL(selectedFile)
    setFilePreview(objectUrl)

    const img = new Image()
    img.onload = () => {
      setOrigDimensions({ width: img.naturalWidth, height: img.naturalHeight })
      setWidth(img.naturalWidth)
      setHeight(img.naturalHeight)
    }
    img.src = objectUrl

    // Set default target format to original ext if supported
    const ext = selectedFile.name.split('.').pop()?.toLowerCase() || 'png'
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'ico', 'pdf'].includes(ext)) {
      setTargetFormat(ext === 'jpeg' ? 'jpg' : ext)
    } else {
      setTargetFormat('png')
    }
  }

  const handleWidthChange = (val) => {
    setWidth(val)
    if (lockAspectRatio && origDimensions.width > 0 && origDimensions.height > 0 && val) {
      const ratio = origDimensions.height / origDimensions.width
      setHeight(Math.round(val * ratio))
    }
  }

  const handleHeightChange = (val) => {
    setHeight(val)
    if (lockAspectRatio && origDimensions.width > 0 && origDimensions.height > 0 && val) {
      const ratio = origDimensions.width / origDimensions.height
      setWidth(Math.round(val * ratio))
    }
  }

  const applyPreset = (preset) => {
    setWidth(preset.width)
    setHeight(preset.height)
  }

  const handleProcess = async () => {
    if (!file) {
      toast('Please upload an image first', 'bad')
      return
    }

    clearAnimTimers()
    setProcessing(true)
    setResult(null)
    setAnimPhase('packing')

    const minPackDelay = new Promise((resolve) => {
      const t = window.setTimeout(resolve, 1350)
      animTimersRef.current.push(t)
    })

    try {
      // 1. Upload image
      const up = await api.converterUpload([file])
      const fileId = up.uploaded[0]?.file_id
      if (!fileId) throw new Error('Upload failed')

      // 2. Perform resize, format conversion, quality compression, rotation, and grayscale in one pass
      const options = {
        quality,
        width: mode === 'dimensions' || mode === 'preset' ? width : '',
        height: mode === 'dimensions' || mode === 'preset' ? height : '',
        percentage: mode === 'percentage' ? percentage : '',
        maintain_aspect: mode === 'preset' ? false : lockAspectRatio,
        angle: rotateAngle,
        grayscale,
      }

      const [res] = await Promise.all([
        api.converterProcess({
          file_id: fileId,
          operation: 'resize',
          target_format: targetFormat,
          options,
        }),
        minPackDelay,
      ])

      setResult(res)
      setAnimPhase('sealed')
      const sealTimer = window.setTimeout(() => {
        setAnimPhase('ready')
      }, 800)
      animTimersRef.current.push(sealTimer)
      toast('Image packed & ready to download!', 'good')
    } catch (err) {
      console.error(err)
      clearAnimTimers()
      setAnimPhase('idle')
      toast(`Resize failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  return (
    <div className="fc-tool-workspace">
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
        <div className="grid grid-cols-1 lg:grid-cols-[330px_1fr] gap-4 items-start">
          {/* Left Panel: Compact Resizing and Quality Controls */}
          <div className="fc-tool-panel p-4 gap-3">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--fc-border)]">
              <div className="fc-panel-title">Resizer & Compressor Settings</div>
              <HouseButton
                type="button"
                className="fc-btn fc-btn-danger-ghost text-xs"
                onClick={() => {
                  setFile(null)
                  setFilePreview(null)
                  setResult(null)
                }}
              >
                <Icon name="trash" size={14} />
                <span>Change Image</span>
              </HouseButton>
            </div>

            {/* Resize Mode Selector */}
            <div className="flex flex-col gap-2 mt-4">
              <label className="text-xs font-semibold text-[var(--fc-text)]">Resize By</label>
              <div className="fc-mode-tabs">
                {[
                  { id: 'dimensions', label: 'Dimensions (px)' },
                  { id: 'percentage', label: 'Percentage (%)' },
                  { id: 'preset', label: 'Social Presets' },
                ].map((m) => (
                  <HouseButton
                    key={m.id}
                    type="button"
                    className={`fc-mode-tab${mode === m.id ? ' is-active' : ''}`}
                    onClick={() => setMode(m.id)}
                  >
                    {m.label}
                  </HouseButton>
                ))}
              </div>
            </div>

            {/* Mode: Dimensions */}
            {mode === 'dimensions' && (
              <div className="flex flex-col gap-3 mt-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--fc-text-dim)]">Width (px)</label>
                    <HouseInput
                      type="number"
                      min="1"
                      className="fc-input font-mono"
                      value={width}
                      onChange={(e) => handleWidthChange(Number(e.target.value))}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[var(--fc-text-dim)]">Height (px)</label>
                    <HouseInput
                      type="number"
                      min="1"
                      className="fc-input font-mono"
                      value={height}
                      onChange={(e) => handleHeightChange(Number(e.target.value))}
                    />
                  </div>
                </div>

                <HouseButton
                  type="button"
                  aria-pressed={lockAspectRatio}
                  onClick={() => setLockAspectRatio((v) => !v)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs border transition ${
                    lockAspectRatio
                      ? 'bg-[var(--fc-accent-wash)] border-[var(--fc-accent-soft)] text-[var(--fc-text)]'
                      : 'bg-[var(--fc-surface-2)] border-[var(--fc-border)] text-[var(--fc-text-dim)] hover:bg-[var(--fc-surface-3)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon name="link" size={13} />
                    <span>Lock Aspect Ratio ({origDimensions.width}×{origDimensions.height})</span>
                  </span>
                  <span
                    className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded ${
                      lockAspectRatio
                        ? 'bg-[var(--fc-accent)] text-white'
                        : 'bg-[var(--fc-surface-3)] text-[var(--fc-text-faint)]'
                    }`}
                  >
                    {lockAspectRatio ? 'On' : 'Off'}
                  </span>
                </HouseButton>
              </div>
            )}

            {/* Mode: Percentage */}
            {mode === 'percentage' && (
              <div className="flex flex-col gap-3 mt-4">
                <div className="flex items-center justify-between text-xs text-[var(--fc-text)]">
                  <span>Scale Percentage</span>
                  <span className="font-mono font-semibold text-[var(--fc-accent)]">{percentage}%</span>
                </div>
                <HouseInput
                  type="range"
                  min="10"
                  max="200"
                  step="5"
                  value={percentage}
                  onChange={(e) => setPercentage(Number(e.target.value))}
                  className="fc-range-slider w-full"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  {[25, 50, 75, 100, 150, 200].map((pct) => (
                    <HouseButton
                      key={pct}
                      type="button"
                      className={`px-2.5 py-1 text-xs rounded-md border font-mono transition ${
                        percentage === pct
                          ? 'bg-[var(--fc-accent)] border-[var(--fc-accent-line)] text-white'
                          : 'bg-[var(--fc-surface-2)] border-[var(--fc-border)] text-[var(--fc-text)] hover:bg-[var(--fc-surface-3)]'
                      }`}
                      onClick={() => setPercentage(pct)}
                    >
                      {pct}%
                    </HouseButton>
                  ))}
                </div>
              </div>
            )}

            {/* Mode: Presets */}
            {mode === 'preset' && (
              <div className="flex flex-col gap-2 mt-4">
                <label className="text-xs font-medium text-[var(--fc-text-dim)]">Standard Sizes</label>
                <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
                  {PRESETS.map((p) => {
                    const isActive = width === p.width && height === p.height
                    return (
                      <HouseButton
                        key={p.title}
                        type="button"
                        onClick={() => applyPreset(p)}
                        className={`flex flex-col justify-between gap-2 p-2.5 rounded-lg text-left border transition ${
                          isActive
                            ? 'bg-[var(--fc-accent-wash)] border-[var(--fc-accent)] text-[var(--fc-text)] shadow-sm'
                            : 'bg-[var(--fc-surface-2)] border-[var(--fc-border)] text-[var(--fc-text)] hover:bg-[var(--fc-surface-3)]'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <div className="w-6 h-5 flex items-center justify-center">
                            <span
                              className={`rounded-[3px] border ${
                                isActive
                                  ? 'border-[var(--fc-accent)] bg-[var(--fc-accent)]/25'
                                  : 'border-[var(--fc-text-faint)] bg-[var(--fc-surface-3)]'
                              }`}
                              style={{ width: `${p.boxW}px`, height: `${p.boxH}px` }}
                            />
                          </div>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                              isActive
                                ? 'bg-[var(--fc-accent)] text-white'
                                : 'bg-[var(--fc-surface-3)] text-[var(--fc-text-faint)]'
                            }`}
                          >
                            {p.ratio}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[11px] font-semibold leading-tight truncate">
                            {p.title}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--fc-text-faint)]">
                            {p.width} × {p.height}
                          </span>
                        </div>
                      </HouseButton>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Quality & Output Format */}
            <div className="flex flex-col gap-3 mt-5 pt-4 border-t border-[var(--fc-border)]">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--fc-text-dim)]">Output Format</label>
                  <HouseSelect
                    className="fc-select font-mono uppercase"
                    value={targetFormat}
                    onChange={(e) => setTargetFormat(e.target.value)}
                  >
                    <option value="png">PNG</option>
                    <option value="jpg">JPG</option>
                    <option value="webp">WebP</option>
                    <option value="avif">AVIF</option>
                    <option value="ico">ICO</option>
                    <option value="pdf">PDF</option>
                  </HouseSelect>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs font-medium text-[var(--fc-text)]">
                    <span>Quality</span>
                    <span className="font-mono text-[var(--fc-accent)]">{quality}%</span>
                  </div>
                  <HouseInput
                    type="range"
                    min="10"
                    max="100"
                    value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="fc-range-slider w-full mt-2"
                  />
                </div>
              </div>

              {/* Rotation & Grayscale */}
              <div className="grid grid-cols-2 gap-3 mt-1">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--fc-text-dim)]">Rotation</label>
                  <HouseSelect
                    className="fc-select"
                    value={rotateAngle}
                    onChange={(e) => setRotateAngle(Number(e.target.value))}
                  >
                    <option value="0">None (0°)</option>
                    <option value="90">90° Clockwise</option>
                    <option value="180">180° Half turn</option>
                    <option value="270">270° Counter-clockwise</option>
                  </HouseSelect>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--fc-text-dim)]">Color Mode</label>
                  <HouseButton
                    type="button"
                    aria-pressed={grayscale}
                    onClick={() => setGrayscale((v) => !v)}
                    className={`h-[38px] w-full flex items-center justify-between px-3 rounded-lg text-xs border transition ${
                      grayscale
                        ? 'bg-[var(--fc-accent-wash)] border-[var(--fc-accent-soft)] text-[var(--fc-text)]'
                        : 'bg-[var(--fc-surface-2)] border-[var(--fc-border)] text-[var(--fc-text-dim)] hover:bg-[var(--fc-surface-3)]'
                    }`}
                  >
                    <span>Grayscale</span>
                    <span
                      className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded ${
                        grayscale
                          ? 'bg-[var(--fc-accent)] text-white'
                          : 'bg-[var(--fc-surface-3)] text-[var(--fc-text-faint)]'
                      }`}
                    >
                      {grayscale ? 'B&W' : 'Color'}
                    </span>
                  </HouseButton>
                </div>
              </div>
            </div>

            {/* Execute Button */}
            <HouseButton
              type="button"
              className="fc-btn fc-btn-primary w-full mt-6 py-2.5 h-auto text-sm"
              disabled={processing}
              onClick={handleProcess}
            >
              <Icon name="convert" size={16} />
              <span>{processing ? 'Processing Image…' : 'Resize & Optimize Image'}</span>
            </HouseButton>
          </div>

          {/* Right Column: Live Output Preview & Pack-to-Letter Download Animation */}
          <div className="fc-tool-panel flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="fc-panel-title">Live Output Preview</div>
                  <span className="text-[11px] font-mono uppercase text-[var(--fc-accent)]">
                    {targetFormat} · {quality}%{rotateAngle ? ` · ${rotateAngle}°` : ''}{grayscale ? ' · B&W' : ''}
                  </span>
                </div>
                {animPhase === 'idle' && <PreviewZoomBar zoom={liveZoom} onZoomChange={setLiveZoom} />}
              </div>

              <div
                ref={livePreviewBoxRef}
                className={`relative p-4 rounded-xl bg-[var(--fc-surface-2)] border border-[var(--fc-border)] flex min-h-[420px] max-h-[560px] ${
                  animPhase === 'idle' ? 'overflow-auto' : 'items-center justify-center overflow-hidden'
                }`}
              >
                <AnimatePresence mode="wait">
                  {animPhase === 'idle' && (livePreviewUrl || filePreview) && (
                    <motion.img
                      key="live-preview-img"
                      src={livePreviewUrl || filePreview}
                      alt="Live Output Preview"
                      draggable={false}
                      onDoubleClick={() => setLiveZoom((z) => (z === 1 ? 1.5 : 1))}
                      initial={{ opacity: 0.7, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.28, y: 70 }}
                      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                      className="rounded-lg shadow-md select-none"
                      style={getZoomedImageStyle(
                        liveMeta.width || targetDimensions.width,
                        liveMeta.height || targetDimensions.height,
                        liveZoom,
                        480
                      )}
                    />
                  )}

                  {(animPhase === 'packing' || animPhase === 'sealed') && (
                    <motion.div
                      key="letter-stage"
                      className="w-full flex flex-col items-center justify-center gap-4"
                      initial={{ opacity: 0, scale: 0.88 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.92, y: -8 }}
                      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="relative w-52 h-44 flex items-center justify-center">
                        {/* 1. Envelope Back Pocket (behind the sliding image) */}
                        <svg
                          viewBox="0 0 180 140"
                          className="absolute inset-0 w-full h-full drop-shadow-lg overflow-visible"
                        >
                          <rect
                            x="6"
                            y="34"
                            width="168"
                            height="96"
                            rx="12"
                            fill="var(--fc-surface-3)"
                            stroke="var(--fc-border)"
                            strokeWidth="2"
                          />
                        </svg>

                        {/* 2. Preview Image clearly visible sliding down into the open pocket */}
                        {(livePreviewUrl || filePreview) && (
                          <motion.img
                            src={livePreviewUrl || filePreview}
                            alt=""
                            initial={{ y: -74, scale: 0.92, opacity: 1 }}
                            animate={
                              animPhase === 'packing'
                                ? { y: 4, scale: 0.72, opacity: 1 }
                                : { y: 12, scale: 0.62, opacity: 0 }
                            }
                            transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
                            className="relative z-10 w-32 h-24 object-contain rounded-md bg-[var(--fc-surface)] shadow-md pointer-events-none"
                          />
                        )}

                        {/* 3. Envelope Front V-Pocket + Top Flap + Wax Seal (in front of the tucked image) */}
                        <motion.svg
                          viewBox="0 0 180 140"
                          className="absolute inset-0 z-20 w-full h-full overflow-visible pointer-events-none"
                          animate={animPhase === 'sealed' ? { scale: [1, 1.05, 1] } : {}}
                          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                        >
                          {/* Front pocket (covers bottom of image as it slides in) */}
                          <path
                            d="M6 38 L90 86 L174 38 L174 118 A12 12 0 0 1 162 130 L18 130 A12 12 0 0 1 6 118 Z"
                            fill="var(--fc-surface)"
                            stroke="var(--fc-border)"
                            strokeWidth="2"
                          />
                          <path
                            d="M10 124 L68 74 M170 124 L112 74"
                            fill="none"
                            stroke="var(--fc-border)"
                            strokeWidth="1.5"
                          />
                          {/* Top flap starts open (-0.85), then folds down after image is inside */}
                          <motion.path
                            d="M6 36 L90 88 L174 36 Z"
                            fill="var(--fc-surface-3)"
                            stroke="var(--fc-accent)"
                            strokeWidth="2"
                            style={{ transformOrigin: '90px 36px' }}
                            initial={{ scaleY: -0.85 }}
                            animate={{ scaleY: 1 }}
                            transition={{ delay: 0.65, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                          />
                          {/* Wax seal */}
                          <motion.circle
                            cx="90"
                            cy="86"
                            r="13"
                            fill="var(--fc-accent)"
                            initial={{ scale: 0 }}
                            animate={{ scale: animPhase === 'sealed' ? 1 : 0 }}
                            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                          />
                          <motion.path
                            d="M84 86 L88 90 L97 81"
                            fill="none"
                            stroke="#fff"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: 0, opacity: 0 }}
                            animate={
                              animPhase === 'sealed'
                                ? { pathLength: 1, opacity: 1 }
                                : { pathLength: 0, opacity: 0 }
                            }
                            transition={{ duration: 0.35, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
                          />
                        </motion.svg>
                      </div>
                      <span className="text-xs font-mono text-[var(--fc-text-dim)]">
                        {animPhase === 'packing' ? 'Packing optimized image…' : 'Sealed & ready!'}
                      </span>
                    </motion.div>
                  )}

                  {animPhase === 'ready' && result && (
                    <motion.div
                      key="letter-download-ready"
                      className="w-full flex flex-col items-center justify-center gap-4 text-center max-w-sm"
                      initial={{ opacity: 0, scale: 0.82, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className="text-xs font-mono text-[var(--fc-text-dim)]">
                        <span className="font-semibold text-[var(--fc-text)]">{result.filename}</span>
                        <span> · {formatBytes(result.size)}</span>
                        {file?.size > 0 && result.size !== file.size && (
                          <span className={result.size < file.size ? ' text-emerald-400' : ' text-amber-400'}>
                            {' '}({result.size < file.size ? '' : '+'}{Math.round(((result.size - file.size) / file.size) * 100)}%)
                          </span>
                        )}
                      </div>

                      <motion.a
                        href={api.converterDownloadUrl(result.job_id)}
                        download={result.filename}
                        whileHover={{ scale: 1.04 }}
                        whileTap={{ scale: 0.97 }}
                        className="fc-btn fc-btn-success px-6 py-3 h-auto text-sm font-semibold shadow-lg"
                      >
                        <Icon name="download" size={16} />
                        <span>Download Resized Image</span>
                      </motion.a>

                      <HouseButton
                        type="button"
                        className="fc-btn fc-btn-ghost text-xs"
                        onClick={() => setAnimPhase('idle')}
                      >
                        <Icon name="eye" size={13} />
                        <span>Back to Live Preview</span>
                      </HouseButton>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="flex items-center justify-between text-xs text-[var(--fc-text-faint)] mt-3 px-1">
                <span className="font-semibold text-[var(--fc-text)] truncate max-w-[260px]">
                  {file.name} ({origDimensions.width}×{origDimensions.height} px · {formatBytes(file.size)})
                </span>
                <span className="font-mono">
                  Output: {liveMeta.width || targetDimensions.width}×{liveMeta.height || targetDimensions.height} px
                  {liveMeta.estimatedBytes > 0 ? ` · ~${formatBytes(liveMeta.estimatedBytes)}` : ''}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
