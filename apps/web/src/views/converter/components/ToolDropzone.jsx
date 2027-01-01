import { useEffect, useRef, useState } from 'react'
import {
  RiCheckLine,
  RiFileExcel2Line,
  RiFileImageLine,
  RiFileTextLine,
  RiMusic2Line,
  RiUploadCloud2Line,
  RiVideoLine,
} from '@remixicon/react'
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from '../catalog.js'
import { Input as HouseInput } from '../../../components/ui/bento/index.jsx'

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff', 'tif', 'bmp', 'ico', 'svg', 'heic'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', 'avi', 'wmv', 'flv', 'm4v'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'wma'])

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024)
    return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function extensionFor(fileName = '') {
  return fileName.split('.').pop()?.toLowerCase() ?? ''
}

function DefaultFileIcon({ file, complete }) {
  if (complete) {
    return <RiCheckLine className="size-5 shrink-0" aria-hidden />
  }
  const ext = extensionFor(file?.name)
  if (['xlsx', 'xls', 'csv'].includes(ext)) {
    return <RiFileExcel2Line className="size-5 shrink-0" aria-hidden />
  }
  if (IMAGE_EXTS.has(ext) || file?.type?.startsWith('image/')) {
    return <RiFileImageLine className="size-5 shrink-0" aria-hidden />
  }
  if (VIDEO_EXTS.has(ext) || file?.type?.startsWith('video/')) {
    return <RiVideoLine className="size-5 shrink-0" aria-hidden />
  }
  if (AUDIO_EXTS.has(ext) || file?.type?.startsWith('audio/')) {
    return <RiMusic2Line className="size-5 shrink-0" aria-hidden />
  }
  return <RiFileTextLine className="size-5 shrink-0" aria-hidden />
}

/** Drives Transitions.dev t-stagger state cleanly across mount/unmount cycles. */
function useStaggerState(active) {
  const [state, setState] = useState(active ? 'shown' : 'hidden')

  useEffect(() => {
    if (active) {
      const raf = window.requestAnimationFrame(() => setState('shown'))
      return () => window.cancelAnimationFrame(raf)
    }
    const hideRaf = window.requestAnimationFrame(() => {
      setState((prev) => (prev === 'hidden' ? 'hidden' : 'hiding'))
    })
    const timer = window.setTimeout(() => setState('hidden'), 200)
    return () => {
      window.cancelAnimationFrame(hideRaf)
      window.clearTimeout(timer)
    }
  }, [active])

  return state
}

/** Rounded-rect progress path beginning at top-center and running clockwise. */
function ringPath(width, height, inset, radius) {
  const x0 = inset
  const y0 = inset
  const x1 = width - inset
  const y1 = height - inset
  const arc = (endX, endY) => `A ${radius} ${radius} 0 0 1 ${endX} ${endY}`

  return [
    `M ${width / 2} ${y0}`,
    `H ${x1 - radius}`,
    arc(x1, y0 + radius),
    `V ${y1 - radius}`,
    arc(x1 - radius, y1),
    `H ${x0 + radius}`,
    arc(x0, y1 - radius),
    `V ${y0 + radius}`,
    arc(x0 + radius, y0),
    'Z',
  ].join(' ')
}

function isFileAccepted(file, accept, allowedExtensions) {
  const ext = extensionFor(file?.name)
  if (allowedExtensions?.length) {
    return allowedExtensions.some((e) => e.toLowerCase() === ext)
  }
  if (!accept) return true
  const tokens = accept.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)
  if (tokens.length === 0) return true
  const mime = (file?.type || '').toLowerCase()
  return tokens.some((tok) => {
    if (tok === '*/*') return true
    if (tok.startsWith('.')) return ext === tok.slice(1)
    if (tok.endsWith('/*')) {
      const prefix = tok.slice(0, -1)
      if (mime.startsWith(prefix)) return true
      if (prefix === 'image/') return IMAGE_EXTS.has(ext)
      if (prefix === 'video/') return VIDEO_EXTS.has(ext)
      if (prefix === 'audio/') return AUDIO_EXTS.has(ext)
      return false
    }
    return mime === tok
  })
}

/**
 * Keyboard-accessible drag-and-drop FileUpload surface modeled after Board UI:
 * - Validation for accepted extensions/types and max size
 * - Animated SVG perimeter progress indicator + top-center % pill
 * - Transitions.dev staggered content transitions between idle, uploading, and complete
 */
export default function ToolDropzone({
  heading = 'Drag and drop to upload or',
  subtext,
  formats = [],
  accept,
  allowedExtensions,
  maxBytes = MAX_UPLOAD_BYTES,
  multiple = false,
  compact = false,
  deferOnFiles = false,
  onFiles,
  dataDropAttr,
  className = '',
}) {
  const [phase, setPhase] = useState('idle') // 'idle' | 'uploading' | 'complete'
  const [progress, setProgress] = useState(0)
  const [selectedFiles, setSelectedFiles] = useState([])
  const [rejection, setRejection] = useState(null)
  const [dragOver, setDragOver] = useState(false)

  const inputRef = useRef(null)
  const boxRef = useRef(null)
  const [box, setBox] = useState({ width: 533, height: compact ? 152 : 184 })
  const timersRef = useRef([])

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }

  useEffect(() => {
    const element = boxRef.current
    if (!element || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) setBox({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    return () => clearTimers()
  }, [])

  const startUpload = (fileList) => {
    if (!fileList || fileList.length === 0) return
    const filesArr = Array.from(fileList)
    const batch = multiple ? filesArr : [filesArr[0]]

    const invalidType = batch.find((f) => !isFileAccepted(f, accept, allowedExtensions))
    if (invalidType) {
      const allowedText = (allowedExtensions?.length ? allowedExtensions : formats)
        .map((v) => v.toUpperCase())
        .join(', ')
      setRejection(
        allowedText
          ? `Only ${allowedText} files are supported`
          : `Unsupported file type: ${invalidType.name}`
      )
      clearTimers()
      timersRef.current.push(window.setTimeout(() => setRejection(null), 2600))
      return
    }

    const oversized = batch.find((f) => f.size > maxBytes)
    if (oversized) {
      setRejection(`That file is larger than ${formatFileSize(maxBytes)}`)
      clearTimers()
      timersRef.current.push(window.setTimeout(() => setRejection(null), 2600))
      return
    }

    clearTimers()
    setRejection(null)
    setSelectedFiles(batch)
    setProgress(0)
    setPhase('uploading')

    // For multi-file / non-unmounting tools (Universal Converter, PDF, OCR), queue immediately
    if (!deferOnFiles) {
      onFiles?.(batch)
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (reducedMotion) {
      setProgress(100)
      setPhase('complete')
      timersRef.current.push(
        window.setTimeout(() => {
          if (deferOnFiles) onFiles?.(batch)
          setPhase('idle')
          setSelectedFiles([])
        }, 350)
      )
      return
    }

    let value = 0
    const tick = () => {
      value = Math.min(100, value + 7 + Math.random() * 11)
      setProgress(Math.round(value))
      if (value < 100) {
        timersRef.current.push(window.setTimeout(tick, 65))
        return
      }

      setPhase('complete')
      timersRef.current.push(
        window.setTimeout(() => {
          if (deferOnFiles) {
            onFiles?.(batch)
          }
          setPhase('idle')
          setSelectedFiles([])
        }, deferOnFiles ? 780 : 1200)
      )
    }

    timersRef.current.push(window.setTimeout(tick, 140))
  }

  const busy = phase !== 'idle'
  const progressPath = ringPath(box.width, box.height, 1, 15)
  const idleReveal = useStaggerState(!busy)
  const busyReveal = useStaggerState(busy)
  const uploadingLine = useStaggerState(phase === 'uploading')
  const completeLine = useStaggerState(phase === 'complete')

  const primaryFile = selectedFiles[0] || null
  const totalBytes = selectedFiles.reduce((acc, f) => acc + (f?.size || 0), 0)
  const fileLabel =
    selectedFiles.length > 1
      ? `${selectedFiles.length} files (${primaryFile?.name || 'selected'})`
      : primaryFile?.name || ''

  const allowedLabel = formats.length
    ? `${formats
        .filter((ext) => ext.toLowerCase() !== 'jpeg')
        .map((ext) => ext.toUpperCase())
        .join(', ')} (max ${MAX_UPLOAD_MB} MB)`
    : subtext || `Up to ${formatFileSize(maxBytes)} · Processed locally`

  return (
    <div
      ref={boxRef}
      role="button"
      tabIndex={busy ? -1 : 0}
      aria-label={heading}
      {...(dataDropAttr ? { 'data-jk-universal-drop': '' } : {})}
      onClick={() => {
        if (!busy) inputRef.current?.click()
      }}
      onKeyDown={(event) => {
        if (!busy && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragEnter={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) setDragOver(true)
      }}
      onDragOver={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!busy) setDragOver(true)
      }}
      onDragLeave={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setDragOver(false)
        }
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setDragOver(false)
        if (!busy && event.dataTransfer?.files?.length) {
          startUpload(event.dataTransfer.files)
        }
      }}
      className={`fc-fupload${compact ? ' is-compact' : ''}${busy ? ' is-busy' : ''}${
        phase === 'complete' ? ' is-complete' : ''
      }${dragOver ? ' is-dragover' : ''}${className ? ` ${className}` : ''}`}
    >
      <HouseInput
        ref={inputRef}
        type="file"
        aria-label="Choose a file to upload"
        accept={accept}
        multiple={multiple}
        className="fc-sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const picked = event.target.files ? Array.from(event.target.files) : []
          event.target.value = ''
          if (picked.length > 0) startUpload(picked)
        }}
      />

      {/* Idle dashed border */}
      <div aria-hidden="true" className="fc-fupload-dashed" />

      {/* Animated perimeter progress ring */}
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${box.width} ${box.height}`}
        preserveAspectRatio="none"
        className="fc-fupload-svg"
      >
        <rect
          x={1}
          y={1}
          width={Math.max(2, box.width - 2)}
          height={Math.max(2, box.height - 2)}
          rx={15}
          fill="none"
          stroke="var(--fc-border-strong)"
          strokeWidth={2}
        />
        <path
          d={progressPath}
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${busy ? (progress >= 100 ? 102 : progress) : 0} 200`}
          className="fc-fupload-progress-path"
        />
      </svg>

      {/* Top-center floating percentage badge */}
      <div aria-hidden="true" className="fc-fupload-pct">
        {progress}%
      </div>

      {/* Idle / Validation Layer */}
      <div
        className={`fc-fupload-layer gap-3 t-stagger${
          idleReveal === 'shown' ? ' is-shown' : idleReveal === 'hiding' ? ' is-hiding' : ''
        }${busy ? ' is-inert' : ''}`}
      >
        <span className="t-stagger-line t-stagger-line--1 fc-fupload-icon-disc">
          <RiUploadCloud2Line className="size-5 shrink-0" aria-hidden />
        </span>

        <div className="flex flex-col items-center gap-1.5 text-center">
          <p
            className={`t-stagger-line t-stagger-line--2 m-0 text-[13.5px] font-medium ${
              rejection ? 'text-[var(--fc-stop)]' : 'text-[var(--fc-text-dim)]'
            }`}
          >
            {rejection ?? (
              <>
                {dragOver ? 'Release to upload' : heading.replace(/,?\s*or click to browse$/i, '')}{' '}
                {!dragOver && (
                  <>
                    or <span className="text-[var(--fc-accent)] font-semibold">select</span>
                  </>
                )}
              </>
            )}
          </p>
          <p className="t-stagger-line t-stagger-line--3 m-0 text-xs text-[var(--fc-text-faint)]">
            {allowedLabel}
          </p>
        </div>
      </div>

      {/* Uploading / Complete Layer */}
      <div
        className={`fc-fupload-layer t-stagger${
          busyReveal === 'shown' ? ' is-shown' : busyReveal === 'hiding' ? ' is-hiding' : ''
        }${!busy ? ' is-inert' : ''}`}
      >
        <span className="t-stagger-line t-stagger-line--1 fc-fupload-icon-disc is-file">
          {primaryFile && <DefaultFileIcon file={primaryFile} complete={phase === 'complete'} />}
        </span>

        <p className="t-stagger-line t-stagger-line--2 mt-3 mb-0 max-w-[90%] truncate text-[13.5px] font-medium text-[var(--fc-text)]">
          {fileLabel}
        </p>

        <div className="t-stagger-line t-stagger-line--3 fc-fupload-status-wrap">
          <p className={`fc-fupload-status-line is-${uploadingLine}`}>
            Uploading {totalBytes > 0 ? formatFileSize(totalBytes) : ''}…
          </p>
          <p className={`fc-fupload-status-line is-${completeLine}`}>
            Uploaded successfully!
          </p>
        </div>
      </div>
    </div>
  )
}
