import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { FileIcon } from '@untitledui/file-icons'
import { Button as HouseButton } from '../../components/ui/bento/index.jsx'
import Icon from '../../components/Icon.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import { formatBytes } from './catalog.js'
import ToolDropzone from './components/ToolDropzone.jsx'

function getFileExt(name = '') {
  return name.split('.').pop()?.toLowerCase() || ''
}

const MEDIA_TABS = [
  { id: 'convert-video', label: 'Convert', icon: 'video' },
  { id: 'to-gif', label: 'GIF', icon: 'image' },
  { id: 'extract-audio', label: 'Extract', icon: 'music' },
  { id: 'compress-video', label: 'Compress', icon: 'arrow-down' },
  { id: 'audio-converter', label: 'Audio', icon: 'speaker' },
]

const VIDEO_FORMATS = ['MP4', 'WEBM', 'MKV', 'MOV', 'AVI']
const AUDIO_FORMATS = ['MP3', 'WAV', 'AAC', 'OGG', 'FLAC']
const ASPECT_RATIOS = ['Original', '16:9', '9:16', '1:1', '4:5']
const RESOLUTIONS = ['Source', '1080p', '720p', '480p']
const GIF_FPS = [10, 15, 24]
const GIF_WIDTHS = [320, 480, 720]
const GIF_SPEEDS = [0.5, 1, 1.5, 2]
const BITRATES = ['128k', '192k', '320k']
const COMPRESS_PRESETS = [
  { id: 'light', label: 'Light (CRF 23)' },
  { id: 'balanced', label: 'Balanced (CRF 28)' },
  { id: 'high', label: 'Compact (CRF 32)' },
]

const RATIO_DIMS = {
  '16:9': { w: 16, h: 9 },
  '9:16': { w: 9, h: 16 },
  '1:1': { w: 1, h: 1 },
  '4:5': { w: 4, h: 5 },
}

export default function VideoToolsTool({ initialTab = '', headerActionsTarget = null }) {
  const { toast } = useApp()

  const [activeTab, setActiveTab] = useState(initialTab || 'convert-video')
  const [file, setFile] = useState(null)
  const [filePreview, setFilePreview] = useState(null)
  const [previewKind, setPreviewKind] = useState(null) // 'video' | 'audio' | null
  const [thumbnailUrl, setThumbnailUrl] = useState(null)
  const [frameSnapshots, setFrameSnapshots] = useState([])
  const [uploadedFileId, setUploadedFileId] = useState(null)
  const [hasAudio, setHasAudio] = useState(true)
  const [mediaMeta, setMediaMeta] = useState({ width: 1920, height: 1080, duration: 0 })

  // Studio controls
  const [targetVideoFmt, setTargetVideoFmt] = useState('mp4')
  const [aspectRatio, setAspectRatio] = useState('original')
  const [resolution, setResolution] = useState('source')
  const [muteAudio, setMuteAudio] = useState(false)
  const [gifFps, setGifFps] = useState(15)
  const [gifWidth, setGifWidth] = useState(480)
  const [gifSpeed, setGifSpeed] = useState(1)
  const [gifLoop, setGifLoop] = useState(0) // 0 = infinite, -1 = once
  const [gifStart, setGifStart] = useState('0')
  const [gifEnd, setGifEnd] = useState('')
  const [audioFmt, setAudioFmt] = useState('mp3')
  const [targetAudioFmt, setTargetAudioFmt] = useState('wav')
  const [audioBitrate, setAudioBitrate] = useState('192k')
  const [compressLevel, setCompressLevel] = useState('balanced')

  // Status, zoom, pan & 3D filmstrip loading animation
  const [processing, setProcessing] = useState(false)
  const [result, setResult] = useState(null)
  const [animPhase, setAnimPhase] = useState('idle') // 'idle' | 'packing' | 'ready'
  const [liveZoom, setLiveZoom] = useState(1)
  const previewBoxRef = useRef(null)
  const animTimersRef = useRef([])

  const clearAnimTimers = () => {
    animTimersRef.current.forEach((id) => window.clearTimeout(id))
    animTimersRef.current = []
  }

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab)
      setResult(null)
      setAnimPhase('idle')
    }
  }, [initialTab])

  useEffect(() => {
    return () => {
      clearAnimTimers()
      if (filePreview) URL.revokeObjectURL(filePreview)
    }
  }, [filePreview])

  // Extract 6 evenly-spaced video frames client-side for the 3D filmstrip carousel
  useEffect(() => {
    if (previewKind !== 'video' || !filePreview) {
      setFrameSnapshots([])
      return undefined
    }

    let cancelled = false
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.src = filePreview

    const captureFrames = async () => {
      const duration = Number(video.duration)
      if (!duration || !Number.isFinite(duration) || duration <= 0) return

      setMediaMeta((prev) => ({
        width: video.videoWidth || prev.width,
        height: video.videoHeight || prev.height,
        duration: prev.duration || duration,
      }))

      const fractions = [0.08, 0.24, 0.4, 0.56, 0.72, 0.88]
      const canvas = document.createElement('canvas')
      const vw = video.videoWidth || 320
      const vh = video.videoHeight || 180
      const targetW = 320
      const targetH = Math.max(1, Math.round((vh / vw) * targetW))
      canvas.width = targetW
      canvas.height = targetH
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      const frames = []
      for (const frac of fractions) {
        if (cancelled) return
        const targetTime = Math.min(duration - 0.05, Math.max(0, duration * frac))
        await new Promise((resolve) => {
          const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked)
            resolve()
          }
          video.addEventListener('seeked', onSeeked, { once: true })
          video.currentTime = targetTime
        })
        if (cancelled) return
        ctx.drawImage(video, 0, 0, targetW, targetH)
        try {
          frames.push(canvas.toDataURL('image/jpeg', 0.75))
        } catch {
          // Ignore canvas taint/encode error
        }
      }
      if (!cancelled && frames.length > 0) {
        setFrameSnapshots(frames)
      }
    }

    video.addEventListener('loadeddata', captureFrames, { once: true })

    return () => {
      cancelled = true
      video.removeEventListener('loadeddata', captureFrames)
      video.removeAttribute('src')
      video.load()
    }
  }, [previewKind, filePreview])

  // Return to live preview if any setting changes after processing
  useEffect(() => {
    if (animPhase === 'ready') {
      clearAnimTimers()
      setAnimPhase('idle')
      setResult(null)
    }
  }, [
    activeTab,
    targetVideoFmt,
    aspectRatio,
    resolution,
    muteAudio,
    gifFps,
    gifWidth,
    gifSpeed,
    gifLoop,
    gifStart,
    gifEnd,
    audioFmt,
    targetAudioFmt,
    audioBitrate,
    compressLevel,
  ])

  // Mouse-wheel zoom & left-click drag pan on Canvas Preview stage
  useEffect(() => {
    const el = previewBoxRef.current
    if (!el) return () => {}

    const onWheel = (e) => {
      if (e.deltaY === 0) return
      e.preventDefault()
      e.stopPropagation()
      const step = e.deltaY < 0 ? 0.15 : -0.15
      setLiveZoom((z) => Math.min(2.5, Math.max(0.4, Number((z + step).toFixed(2)))))
    }

    let pan = null

    const onMouseDown = (e) => {
      if (e.button !== 0) return
      if (e.target.closest('video, audio, button, a, input, select')) return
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

  const handleFileSelect = async (selectedFile) => {
    if (!selectedFile) return
    const ext = getFileExt(selectedFile.name)
    const isVideo =
      selectedFile.type.startsWith('video/') ||
      ['mp4', 'webm', 'mkv', 'mov', 'avi', 'wmv', 'flv'].includes(ext)
    const isAudio =
      selectedFile.type.startsWith('audio/') ||
      ['mp3', 'wav', 'aac', 'flac', 'ogg', 'm4a'].includes(ext)

    if (!isVideo && !isAudio) {
      toast('Please select a valid video or audio file', 'bad')
      return
    }

    clearAnimTimers()
    setFile(selectedFile)
    setResult(null)
    setAnimPhase('idle')
    setUploadedFileId(null)
    setThumbnailUrl(null)
    setHasAudio(true)
    setLiveZoom(1)
    setGifStart('0')
    setGifEnd('')
    setMediaMeta({ width: 1920, height: 1080, duration: 0 })

    const isVideoPlayable = isVideo && ['mp4', 'webm', 'ogg'].includes(ext)
    const isAudioPlayable = isAudio && ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)
    if (isVideoPlayable) {
      setFilePreview(URL.createObjectURL(selectedFile))
      setPreviewKind('video')
    } else if (isAudioPlayable) {
      setFilePreview(URL.createObjectURL(selectedFile))
      setPreviewKind('audio')
    } else {
      setFilePreview(null)
      setPreviewKind(null)
    }

    try {
      const up = await api.converterUpload([selectedFile])
      const meta = up.uploaded?.[0]
      if (meta?.file_id) {
        setUploadedFileId(meta.file_id)
        if (meta.has_audio !== undefined) setHasAudio(meta.has_audio)
        if (meta.has_thumbnail) setThumbnailUrl(api.converterThumbnailUrl(meta.file_id))
        if (meta.width || meta.height || meta.duration) {
          setMediaMeta({
            width: meta.width || 1920,
            height: meta.height || 1080,
            duration: meta.duration || 0,
          })
        }
      }
    } catch (e) {
      console.warn('Media inspection upload failed', e)
    }
  }

  const clearFile = () => {
    clearAnimTimers()
    if (uploadedFileId) {
      api.converterDelete(uploadedFileId).catch(() => {})
    }
    setFile(null)
    setFilePreview(null)
    setPreviewKind(null)
    setThumbnailUrl(null)
    setUploadedFileId(null)
    setHasAudio(true)
    setResult(null)
    setAnimPhase('idle')
  }

  const handleResetSettings = () => {
    clearAnimTimers()
    setAnimPhase('idle')
    setResult(null)
    setTargetVideoFmt('mp4')
    setAspectRatio('original')
    setResolution('source')
    setMuteAudio(false)
    setGifFps(15)
    setGifWidth(480)
    setGifSpeed(1)
    setGifLoop(0)
    setGifStart('0')
    setGifEnd('')
    setAudioFmt('mp3')
    setTargetAudioFmt('wav')
    setAudioBitrate('192k')
    setCompressLevel('balanced')
    setLiveZoom(1)
  }

  const handleProcess = async () => {
    if (!file) {
      toast('Please upload a file first', 'bad')
      return
    }

    const extLocal = getFileExt(file.name)
    const fileIsAudio =
      file.type.startsWith('audio/') ||
      ['mp3', 'wav', 'aac', 'flac', 'ogg', 'm4a'].includes(extLocal)

    if (activeTab === 'extract-audio' && !hasAudio) {
      toast(`Video "${file.name}" has no audio track to extract`, 'bad')
      return
    }
    if (activeTab === 'to-gif' && fileIsAudio) {
      toast('Please select a video file to generate an animated GIF', 'bad')
      return
    }

    const startNum = gifStart !== '' ? Math.max(0, Number(gifStart) || 0) : null
    const endNum = gifEnd !== '' ? Math.max(0, Number(gifEnd) || 0) : null
    if (activeTab === 'to-gif' && endNum !== null && startNum !== null && endNum <= startNum) {
      toast('GIF end time must be greater than start time', 'bad')
      return
    }

    clearAnimTimers()
    setProcessing(true)
    setResult(null)
    setAnimPhase('packing')

    const minPackDelay = new Promise((resolve) => {
      const t = window.setTimeout(resolve, 1800)
      animTimersRef.current.push(t)
    })

    try {
      let fileId = uploadedFileId
      if (!fileId) {
        const up = await api.converterUpload([file])
        fileId = up.uploaded[0]?.file_id
        if (!fileId) throw new Error('Upload failed')
        setUploadedFileId(fileId)
      }

      let op = 'convert'
      let targetFmt = targetVideoFmt
      let options = {}

      if (activeTab === 'convert-video') {
        op = 'convert'
        targetFmt = targetVideoFmt
        options = { aspect_ratio: aspectRatio, resolution, mute: muteAudio }
      } else if (activeTab === 'to-gif') {
        op = 'video_to_gif'
        targetFmt = 'gif'
        options = {
          fps: gifFps,
          width: gifWidth,
          aspect_ratio: aspectRatio,
          speed: gifSpeed,
          loop: gifLoop,
          ...(startNum !== null && startNum > 0 ? { start_time: startNum } : {}),
          ...(endNum !== null && endNum > 0 ? { end_time: endNum } : {}),
        }
      } else if (activeTab === 'extract-audio') {
        op = 'video_to_audio'
        targetFmt = audioFmt
        options = { format: audioFmt, bitrate: audioBitrate }
      } else if (activeTab === 'compress-video') {
        op = 'video_compress'
        targetFmt = 'mp4'
        const crfMap = { light: 23, balanced: 28, high: 32 }
        options = {
          crf: crfMap[compressLevel] || 28,
          aspect_ratio: aspectRatio,
          resolution,
          mute: muteAudio,
        }
      } else if (activeTab === 'audio-converter') {
        op = 'convert'
        targetFmt = targetAudioFmt
        options = { bitrate: audioBitrate }
      }

      const [res] = await Promise.all([
        api.converterProcess({
          file_id: fileId,
          operation: op,
          target_format: targetFmt,
          options,
        }),
        minPackDelay,
      ])

      setResult(res)
      setAnimPhase('ready')
      toast('Media processed & ready to download!', 'good')
    } catch (err) {
      console.error(err)
      clearAnimTimers()
      setAnimPhase('idle')
      toast(`Processing failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  const ext = file ? getFileExt(file.name) : ''
  const isAudioFile = file
    ? file.type.startsWith('audio/') || ['mp3', 'wav', 'aac', 'flac', 'ogg', 'm4a'].includes(ext)
    : false
  const isVideoMode = ['convert-video', 'to-gif', 'compress-video'].includes(activeTab)
  const isAudioOutputMode = activeTab === 'extract-audio' || activeTab === 'audio-converter'
  const selectedFmt =
    activeTab === 'convert-video'
      ? targetVideoFmt
      : activeTab === 'to-gif'
        ? 'gif'
        : activeTab === 'extract-audio'
          ? audioFmt
          : activeTab === 'compress-video'
            ? 'mp4'
            : targetAudioFmt

  const origW = Math.max(1, mediaMeta.width || 1920)
  const origH = Math.max(1, mediaMeta.height || 1080)

  const frameRatio = useMemo(() => {
    if (isVideoMode && aspectRatio !== 'original' && RATIO_DIMS[aspectRatio]) {
      return RATIO_DIMS[aspectRatio]
    }
    return { w: origW, h: origH }
  }, [isVideoMode, aspectRatio, origW, origH])

  const targetDims = useMemo(() => {
    if (!isVideoMode) return { w: origW, h: origH }
    const heightMap = { '1080p': 1080, '720p': 720, '480p': 480 }
    if (activeTab === 'to-gif') {
      const w = Math.max(2, Math.round(gifWidth / 2) * 2)
      const h = Math.max(2, Math.round((w * frameRatio.h) / frameRatio.w / 2) * 2)
      return { w, h }
    }
    const targetH = heightMap[resolution]
    if (targetH) {
      const h = Math.max(2, Math.round(targetH / 2) * 2)
      const w = Math.max(2, Math.round((h * frameRatio.w) / frameRatio.h / 2) * 2)
      return { w, h }
    }
    if (aspectRatio !== 'original') {
      const baseH = 720
      const w = Math.max(2, Math.round((baseH * frameRatio.w) / frameRatio.h / 2) * 2)
      return { w, h: baseH }
    }
    return { w: origW, h: origH }
  }, [isVideoMode, activeTab, gifWidth, resolution, aspectRatio, frameRatio, origW, origH])

  const outW = targetDims.w
  const outH = targetDims.h
  const useHeightAxis = (outW / outH) < (origW / origH)
  const resBlurPx =
    activeTab === 'to-gif'
      ? gifWidth === 320
        ? 0.7
        : gifWidth === 480
          ? 0.3
          : 0
      : isVideoMode
        ? resolution === '480p'
          ? 0.75
          : resolution === '720p'
            ? 0.35
            : 0
        : 0

  const activeBadge =
    activeTab === 'to-gif'
      ? `GIF · ${gifFps} FPS · ${gifWidth}px${gifSpeed !== 1 ? ` · ${gifSpeed}×` : ''}${aspectRatio !== 'original' ? ` · ${aspectRatio}` : ''}`
      : activeTab === 'compress-video'
        ? `MP4 · ${compressLevel.toUpperCase()}${aspectRatio !== 'original' ? ` · ${aspectRatio}` : ''}${resolution !== 'source' ? ` · ${resolution}` : ''}`
        : isAudioOutputMode
          ? `${selectedFmt.toUpperCase()}${['mp3', 'aac', 'ogg'].includes(selectedFmt) ? ` · ${audioBitrate}` : ' · Lossless'}`
          : `${selectedFmt.toUpperCase()}${aspectRatio !== 'original' ? ` · ${aspectRatio}` : ''}${resolution !== 'source' ? ` · ${resolution}` : ''}${muteAudio ? ' · Muted' : ''}`

  const savingsPct =
    file?.size > 0 && result?.size
      ? Math.round((1 - result.size / file.size) * 100)
      : null

  const headerActions = file ? (
    <>
      <HouseButton type="button" onClick={clearFile} className="fc-resizer-action-btn">
        <Icon name="video" size={14} />
        <span>Change Media</span>
      </HouseButton>
      <HouseButton type="button" onClick={handleResetSettings} className="fc-resizer-action-btn">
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
          icon={activeTab === 'audio-converter' ? 'speaker' : 'video'}
          heading={activeTab === 'audio-converter' ? 'Drop your audio file here, or click to browse' : 'Drop your video or audio here, or click to browse'}
          subtext="Transcode, resize ratios, compress, extract audio, and create GIFs locally with FFmpeg · up to 500 MB"
          formats={['MP4', 'WEBM', 'MKV', 'MOV', 'AVI', 'MP3', 'WAV', 'FLAC']}
          accept={activeTab === 'audio-converter' ? 'audio/*' : 'video/*,audio/*'}
          buttonLabel="Select Media"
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
          <div className="grid grid-cols-1 lg:grid-cols-[356px_minmax(0,1fr)] gap-3.5 items-stretch lg:flex-1 lg:min-h-[480px] lg:max-h-[calc(100dvh-160px)]">
            {/* Left Panel: Controls */}
            <section aria-label="Media and audio controls" className="fc-resizer-panel justify-between overflow-y-auto">
              <div className="flex flex-col gap-5">
                {/* 5-Mode Tabs */}
                <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[var(--fc-bg)] border border-[var(--fc-border)]" role="tablist">
                  {MEDIA_TABS.map((tab) => (
                    <HouseButton
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === tab.id}
                      onClick={() => {
                        setActiveTab(tab.id)
                        setResult(null)
                        setAnimPhase('idle')
                      }}
                      className={`fc-resizer-tab px-1 text-[11px]${activeTab === tab.id ? ' is-active' : ''}`}
                    >
                      {tab.label}
                    </HouseButton>
                  ))}
                </div>

                {/* Video Format Pills */}
                {activeTab === 'convert-video' && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Output Format</span>
                    <div className="grid grid-cols-5 gap-1.5">
                      {VIDEO_FORMATS.map((fmt) => {
                        const active = targetVideoFmt === fmt.toLowerCase()
                        return (
                          <HouseButton
                            key={fmt}
                            type="button"
                            onClick={() => setTargetVideoFmt(fmt.toLowerCase())}
                            className={`fc-resizer-pill font-mono text-[11px] px-1${active ? ' is-active' : ''}`}
                          >
                            {fmt}
                          </HouseButton>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Compress Preset Pills */}
                {activeTab === 'compress-video' && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Compression Preset</span>
                    <div className="grid grid-cols-1 gap-1.5">
                      {COMPRESS_PRESETS.map((p) => (
                        <HouseButton
                          key={p.id}
                          type="button"
                          onClick={() => setCompressLevel(p.id)}
                          className={`fc-resizer-pill justify-start px-3 font-mono text-xs${compressLevel === p.id ? ' is-active' : ''}`}
                        >
                          {p.label}
                        </HouseButton>
                      ))}
                    </div>
                  </div>
                )}

                {/* GIF FPS, Width, Speed, Loop & Trim */}
                {activeTab === 'to-gif' && (
                  <>
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Frame Rate (FPS)</span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {GIF_FPS.map((fps) => (
                          <HouseButton
                            key={fps}
                            type="button"
                            onClick={() => setGifFps(fps)}
                            className={`fc-resizer-pill font-mono${gifFps === fps ? ' is-active' : ''}`}
                          >
                            {fps} FPS
                          </HouseButton>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-semibold text-[var(--fc-text-dim)]">GIF Width</span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {GIF_WIDTHS.map((w) => (
                          <HouseButton
                            key={w}
                            type="button"
                            onClick={() => setGifWidth(w)}
                            className={`fc-resizer-pill font-mono${gifWidth === w ? ' is-active' : ''}`}
                          >
                            {w}px
                          </HouseButton>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Speed</span>
                        <div className="grid grid-cols-4 gap-1">
                          {GIF_SPEEDS.map((spd) => (
                            <HouseButton
                              key={spd}
                              type="button"
                              onClick={() => setGifSpeed(spd)}
                              className={`fc-resizer-pill font-mono text-[11px] px-1${gifSpeed === spd ? ' is-active' : ''}`}
                            >
                              {spd}×
                            </HouseButton>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Loop</span>
                        <div className="grid grid-cols-2 gap-1">
                          {[
                            { label: 'Infinite', val: 0 },
                            { label: 'Once', val: -1 },
                          ].map((opt) => (
                            <HouseButton
                              key={opt.label}
                              type="button"
                              onClick={() => setGifLoop(opt.val)}
                              className={`fc-resizer-pill text-[11px] px-1${gifLoop === opt.val ? ' is-active' : ''}`}
                            >
                              {opt.label}
                            </HouseButton>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Clip Range (sec)</span>
                        {mediaMeta.duration > 0 && (
                          <span className="font-mono text-[10px] text-[var(--fc-text-faint)]">
                            Total {mediaMeta.duration.toFixed(1)}s
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-1.5 px-2.5 h-8 rounded-md bg-[var(--fc-bg)] border border-[var(--fc-border)] text-xs font-mono text-[var(--fc-text-dim)]">
                          <span>Start</span>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={gifStart}
                            onChange={(e) => setGifStart(e.target.value)}
                            className="w-full bg-transparent text-right text-[var(--fc-text)] outline-none"
                          />
                        </label>
                        <label className="flex items-center gap-1.5 px-2.5 h-8 rounded-md bg-[var(--fc-bg)] border border-[var(--fc-border)] text-xs font-mono text-[var(--fc-text-dim)]">
                          <span>End</span>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            placeholder={mediaMeta.duration > 0 ? mediaMeta.duration.toFixed(1) : 'Full'}
                            value={gifEnd}
                            onChange={(e) => setGifEnd(e.target.value)}
                            className="w-full bg-transparent text-right text-[var(--fc-text)] outline-none"
                          />
                        </label>
                      </div>
                    </div>
                  </>
                )}

                {/* Video Ratio & Resolution & Audio Settings */}
                {isVideoMode && (
                  <>
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Aspect Ratio</span>
                      <div className="grid grid-cols-5 gap-1.5">
                        {ASPECT_RATIOS.map((r) => {
                          const key = r.toLowerCase()
                          const active = aspectRatio === key
                          return (
                            <HouseButton
                              key={r}
                              type="button"
                              onClick={() => setAspectRatio(key)}
                              className={`fc-resizer-pill font-mono text-[11px] px-1${active ? ' is-active' : ''}`}
                            >
                              {r}
                            </HouseButton>
                          )
                        })}
                      </div>
                    </div>

                    {activeTab !== 'to-gif' && (
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Resolution</span>
                          <div className="grid grid-cols-2 gap-1">
                            {RESOLUTIONS.map((resOpt) => {
                              const key = resOpt.toLowerCase()
                              return (
                                <HouseButton
                                  key={resOpt}
                                  type="button"
                                  onClick={() => setResolution(key)}
                                  className={`fc-resizer-pill font-mono text-[11px] px-1${resolution === key ? ' is-active' : ''}`}
                                >
                                  {resOpt}
                                </HouseButton>
                              )
                            })}
                          </div>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Audio Track</span>
                          <div className="grid grid-cols-2 gap-1">
                            {[
                              { label: 'Keep', mute: false },
                              { label: 'Mute', mute: true },
                            ].map((opt) => (
                              <HouseButton
                                key={opt.label}
                                type="button"
                                onClick={() => setMuteAudio(opt.mute)}
                                className={`fc-resizer-pill text-xs${muteAudio === opt.mute ? ' is-active' : ''}`}
                              >
                                {opt.label}
                              </HouseButton>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Audio Output Format & Bitrate */}
                {isAudioOutputMode && (
                  <>
                    <div className="flex flex-col gap-2">
                      <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Audio Format</span>
                      <div className="grid grid-cols-5 gap-1.5">
                        {AUDIO_FORMATS.map((fmt) => {
                          const key = fmt.toLowerCase()
                          const active = (activeTab === 'extract-audio' ? audioFmt : targetAudioFmt) === key
                          return (
                            <HouseButton
                              key={fmt}
                              type="button"
                              onClick={() =>
                                activeTab === 'extract-audio' ? setAudioFmt(key) : setTargetAudioFmt(key)
                              }
                              className={`fc-resizer-pill font-mono text-[11px] px-1${active ? ' is-active' : ''}`}
                            >
                              {fmt}
                            </HouseButton>
                          )
                        })}
                      </div>
                    </div>

                    {['mp3', 'aac', 'ogg'].includes(selectedFmt) && (
                      <div className="flex flex-col gap-2">
                        <span className="text-xs font-semibold text-[var(--fc-text-dim)]">Audio Bitrate</span>
                        <div className="grid grid-cols-3 gap-1.5">
                          {BITRATES.map((br) => (
                            <HouseButton
                              key={br}
                              type="button"
                              onClick={() => setAudioBitrate(br)}
                              className={`fc-resizer-pill font-mono${audioBitrate === br ? ' is-active' : ''}`}
                            >
                              {br}
                            </HouseButton>
                          ))}
                        </div>
                      </div>
                    )}

                    {activeTab === 'extract-audio' && !hasAudio && (
                      <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
                        <Icon name="alert-triangle" size={14} className="shrink-0" />
                        <span>This video has no audio track to extract.</span>
                      </div>
                    )}
                  </>
                )}

                {activeTab === 'to-gif' && isAudioFile && (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs flex items-center gap-2">
                    <Icon name="alert-triangle" size={14} className="shrink-0" />
                    <span>Animated GIFs require a video file with visual frames.</span>
                  </div>
                )}
              </div>

              {/* Primary Export Button */}
              <HouseButton
                type="button"
                className="fc-btn fc-btn-primary w-full h-11 text-sm font-semibold"
                disabled={
                  processing ||
                  (activeTab === 'extract-audio' && !hasAudio) ||
                  (activeTab === 'to-gif' && isAudioFile)
                }
                onClick={handleProcess}
              >
                <Icon name="download" size={16} />
                <span>
                  {processing
                    ? 'Processing with FFmpeg…'
                    : `Export ${selectedFmt.toUpperCase()}`}
                </span>
              </HouseButton>
            </section>

            {/* Right Panel: Canvas Preview & 3D Filmstrip Export Animation */}
            <section aria-label="Live media preview" className="fc-resizer-panel">
              {/* Canvas Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="fc-panel-title">Canvas Preview</h2>
                  {!isAudioFile && (
                    <span className="fc-resizer-badge">
                      {outW} × {outH} px
                    </span>
                  )}
                  <span className="fc-resizer-badge is-accent uppercase">{activeBadge}</span>
                </div>

                {animPhase === 'idle' && !isAudioFile && (
                  <div className="flex items-center gap-1.5">
                    <HouseButton
                      type="button"
                      aria-label="Zoom out"
                      onClick={() => setLiveZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))}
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
                      onClick={() => setLiveZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(2))))}
                      className="fc-resizer-zoom-btn"
                    >
                      +
                    </HouseButton>
                  </div>
                )}
              </div>

              {/* Studio Stage */}
              <div
                ref={previewBoxRef}
                className={`fc-resizer-stage ${
                  animPhase === 'idle' ? 'overflow-auto' : 'overflow-hidden'
                }`}
              >
                <AnimatePresence mode="wait">
                  {animPhase === 'idle' && (
                    <motion.div
                      key="media-stage-idle"
                      initial={{ opacity: 0.7, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.4, y: 50 }}
                      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                      className="m-auto flex items-center justify-center shrink-0"
                    >
                      {isAudioFile ? (
                        <div className="w-full max-w-md p-6 rounded-xl bg-[var(--fc-surface)] border border-[var(--fc-border)] flex flex-col items-center gap-4 shadow-xl">
                          <div className="w-14 h-14 rounded-xl bg-[var(--fc-accent-wash)] flex items-center justify-center text-[var(--fc-accent)]">
                            <Icon name="speaker" size={28} />
                          </div>
                          <div className="text-center">
                            <div className="text-sm font-semibold text-[var(--fc-text)]">{file.name}</div>
                            <div className="text-xs font-mono text-[var(--fc-text-dim)] mt-1">
                              {formatBytes(file.size)} · .{ext.toUpperCase()}
                            </div>
                          </div>
                          {filePreview && (
                            <audio controls src={filePreview} className="w-full" />
                          )}
                        </div>
                      ) : (
                        <div
                          className="relative border border-dashed border-[var(--fc-text-faint)]/50 rounded-lg flex items-center justify-center bg-[var(--fc-surface)]/40 shrink-0"
                          style={{
                            width: `${Math.max(180, Math.round(500 * liveZoom))}px`,
                            aspectRatio: `${origW} / ${origH}`,
                          }}
                        >
                          <span className="absolute -top-6 left-0 font-mono text-[11px] text-[var(--fc-text-dim)]">
                            Original bounds · {origW}×{origH}
                          </span>

                          <div
                            className="relative rounded-md overflow-hidden border-2 border-[var(--fc-accent)] shadow-2xl transition-all duration-200 flex items-center justify-center bg-black"
                            style={{
                              aspectRatio: `${outW} / ${outH}`,
                              width: useHeightAxis ? 'auto' : '100%',
                              height: useHeightAxis ? '100%' : 'auto',
                            }}
                          >
                            {previewKind === 'video' && filePreview ? (
                              <video
                                controls
                                muted={muteAudio}
                                src={filePreview}
                                style={resBlurPx > 0 ? { filter: `blur(${resBlurPx}px)` } : undefined}
                                className="w-full h-full object-contain transition-[filter] duration-200"
                              />
                            ) : thumbnailUrl ? (
                              <img
                                src={thumbnailUrl}
                                alt="Video frame preview"
                                draggable={false}
                                style={resBlurPx > 0 ? { filter: `blur(${resBlurPx}px)` } : undefined}
                                className="w-full h-full object-contain select-none transition-[filter] duration-200"
                              />
                            ) : (
                              <div className="flex flex-col items-center gap-2 text-[var(--fc-text-dim)] p-6">
                                <FileIcon type="video" size={32} />
                                <span className="text-xs font-mono">{file.name}</span>
                              </div>
                            )}

                            <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-[var(--fc-surface-2)]/90 border border-[var(--fc-border)] font-mono text-[11px] text-[var(--fc-text)] pointer-events-none">
                              {aspectRatio === 'original' ? `${outW}×${outH}` : `${aspectRatio} · ${outW}×${outH}`}
                            </span>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}

                  {(animPhase === 'packing' || (animPhase === 'ready' && result)) && (
                    <motion.div
                      key="filmstrip-stage"
                      className="w-full flex flex-col items-center justify-center gap-5 py-4"
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div
                        className="relative w-full max-w-[560px] h-72 flex items-center justify-center overflow-visible"
                        style={{ perspective: '1050px', transformStyle: 'preserve-3d' }}
                      >
                        {/* Spinning 12-panel 3D circular filmstrip carousel (stays visible & recedes when ready) */}
                        <motion.div
                          animate={
                            animPhase === 'ready'
                              ? { scale: 0.82, opacity: 0.42, z: -90 }
                              : { scale: 1, opacity: 1, z: 0 }
                          }
                          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                          style={{
                            transformStyle: 'preserve-3d',
                            position: 'absolute',
                            inset: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <div
                            className="relative w-0 h-0 flex items-center justify-center"
                            style={{
                              transform: 'rotateX(-16deg)',
                              transformStyle: 'preserve-3d',
                            }}
                          >
                            <motion.div
                              animate={{ rotateY: [0, 360] }}
                              transition={{
                                duration: animPhase === 'ready' ? 18 : 7.5,
                                repeat: Infinity,
                                ease: 'linear',
                              }}
                              style={{ transformStyle: 'preserve-3d' }}
                              className="relative w-0 h-0"
                            >
                              {Array.from({ length: 12 }).map((_, i) => {
                                const angle = i * 30
                                const frameSrc =
                                  frameSnapshots.length > 0
                                    ? frameSnapshots[i % frameSnapshots.length]
                                    : thumbnailUrl

                                return (
                                  <div
                                    key={i}
                                    style={{
                                      position: 'absolute',
                                      top: '-52px',
                                      left: '0px',
                                      transformOrigin: 'left center',
                                      transform: `rotateY(${angle}deg) translateX(22px)`,
                                      transformStyle: 'preserve-3d',
                                    }}
                                    className="w-36 h-[104px]"
                                  >
                                    <div className="w-36 h-[104px] rounded-[4px] bg-[#050507] border border-white/15 flex flex-col justify-between p-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.85)]">
                                      <div className="flex items-center justify-between px-1 h-2">
                                        {Array.from({ length: 7 }).map((__, hole) => (
                                          <span key={hole} className="w-2 h-1.5 rounded-[1px] bg-white/95" />
                                        ))}
                                      </div>

                                      <div className="flex-1 my-1 rounded-[3px] overflow-hidden bg-[var(--fc-surface-2)] border border-white/10 flex items-center justify-center">
                                        {frameSrc ? (
                                          <img src={frameSrc} alt="" className="w-full h-full object-cover" />
                                        ) : (
                                          <div className="flex flex-col items-center gap-1 text-[var(--fc-accent)]">
                                            <Icon name={isAudioFile ? 'speaker' : 'video'} size={18} />
                                            <span className="font-mono text-[9px] uppercase tracking-wider text-white/75">
                                              {selectedFmt}
                                            </span>
                                          </div>
                                        )}
                                      </div>

                                      <div className="flex items-center justify-between px-1 h-2">
                                        {Array.from({ length: 7 }).map((__, hole) => (
                                          <span key={hole} className="w-2 h-1.5 rounded-[1px] bg-white/95" />
                                        ))}
                                      </div>
                                    </div>

                                    <div
                                      className="w-36 h-12 mt-1 rounded-[4px] bg-[#050507] border border-white/10 p-1.5 opacity-25 pointer-events-none overflow-hidden"
                                      style={{
                                        transform: 'scaleY(-1)',
                                        maskImage: 'linear-gradient(to top, rgba(0,0,0,0.65), transparent 85%)',
                                        WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.65), transparent 85%)',
                                      }}
                                    >
                                      <div className="flex items-center justify-between px-1 h-1.5">
                                        {Array.from({ length: 7 }).map((__, hole) => (
                                          <span key={hole} className="w-2 h-1 rounded-[1px] bg-white/80" />
                                        ))}
                                      </div>
                                      <div className="w-full h-7 mt-1 rounded-[2px] overflow-hidden bg-[var(--fc-surface-2)]">
                                        {frameSrc && (
                                          <img src={frameSrc} alt="" className="w-full h-full object-cover" />
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )
                              })}
                            </motion.div>
                          </div>
                        </motion.div>

                        {/* Emerged Hero Frame: pulls out of the spinning carousel, then turns green with Download CTA */}
                        {animPhase === 'ready' && result && (
                          <motion.div
                            key="emerged-hero-strip"
                            initial={{ opacity: 0.92, scale: 0.45, x: 54, rotateY: -52, z: -20 }}
                            animate={{ opacity: 1, scale: 1, x: 0, rotateY: 0, z: 115 }}
                            transition={{ duration: 0.68, ease: [0.22, 1, 0.36, 1] }}
                            style={{ transformStyle: 'preserve-3d', zIndex: 30 }}
                            className="relative w-80 sm:w-[348px] flex flex-col items-center"
                          >
                            {/* Subtle emerald halo behind emerged strip */}
                            <motion.div
                              initial={{ opacity: 0, scale: 0.7 }}
                              animate={{ opacity: 0.65, scale: 1.08 }}
                              transition={{ delay: 0.45, duration: 0.6, ease: 'easeOut' }}
                              className="absolute -inset-4 rounded-2xl bg-emerald-500/20 blur-2xl pointer-events-none"
                            />

                            {/* Layered side green filmstrip edges peeking behind the hero strip */}
                            {[-1, 1].map((dir) => (
                              <motion.div
                                key={dir}
                                initial={{ opacity: 0, x: 0, scale: 0.7 }}
                                animate={{ opacity: 0.72, x: dir * 116, scale: 0.84 }}
                                transition={{ delay: 0.35, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                                className="absolute top-3 w-40 h-44 rounded-[5px] bg-[#060709] border border-emerald-400/25 p-1.5 shadow-[0_14px_34px_rgba(0,0,0,0.85)] pointer-events-none -z-10 flex flex-col justify-between"
                              >
                                <div className="flex items-center justify-between px-1 h-2">
                                  {Array.from({ length: 7 }).map((__, hole) => (
                                    <span key={hole} className="w-2 h-1.5 rounded-[1px] bg-white/80" />
                                  ))}
                                </div>
                                <div className="flex-1 my-1 rounded-[3px] bg-gradient-to-br from-emerald-500/65 to-emerald-800/70 border border-emerald-300/25" />
                                <div className="flex items-center justify-between px-1 h-2">
                                  {Array.from({ length: 7 }).map((__, hole) => (
                                    <span key={hole} className="w-2 h-1.5 rounded-[1px] bg-white/80" />
                                  ))}
                                </div>
                              </motion.div>
                            ))}

                            <motion.div
                              initial={{ borderColor: 'rgba(255, 255, 255, 0.25)' }}
                              animate={{ borderColor: 'rgba(52, 211, 153, 0.7)' }}
                              transition={{ delay: 0.45, duration: 0.45 }}
                              className="relative w-full rounded-[7px] bg-gradient-to-b from-[#0b0d10] via-[#060709] to-[#040506] border flex flex-col justify-between px-2.5 py-2 shadow-[0_28px_70px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.08)]"
                            >
                              {/* Top Film Edge Markings + Recessed Sprocket Holes */}
                              <div className="flex items-center justify-between px-1 mb-1">
                                <span className="font-mono text-[8px] tracking-[0.18em] text-amber-300/70 uppercase">
                                  35MM · EXPORT
                                </span>
                                <span className="font-mono text-[8px] tracking-[0.14em] text-emerald-300/70 uppercase">
                                  {selectedFmt.toUpperCase()} MASTER
                                </span>
                              </div>
                              <div className="flex items-center justify-between px-1 h-2.5">
                                {Array.from({ length: 12 }).map((__, hole) => (
                                  <span
                                    key={hole}
                                    className="w-2.5 h-2 rounded-[1.5px] bg-white/95 shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]"
                                  />
                                ))}
                              </div>

                              {/* Screen Window: starts with video frame (or generated GIF), sweeps into luminous emerald green, reveals Download */}
                              <div className="relative my-2 rounded-[4px] overflow-hidden bg-[#0a0c0e] border border-white/15 min-h-[148px] flex flex-col items-center justify-center shadow-[inset_0_0_24px_rgba(0,0,0,0.7)]">
                                {(selectedFmt === 'gif' && result.job_id) ? (
                                  <img
                                    src={api.converterPreviewUrl(result.job_id)}
                                    alt="Generated GIF preview"
                                    className="absolute inset-0 w-full h-full object-cover"
                                  />
                                ) : (frameSnapshots[0] || thumbnailUrl) ? (
                                  <img
                                    src={frameSnapshots[0] || thumbnailUrl}
                                    alt=""
                                    className="absolute inset-0 w-full h-full object-cover"
                                  />
                                ) : null}

                                {/* Luminous Emerald Transition Layer */}
                                <motion.div
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: selectedFmt === 'gif' ? 0.72 : 1 }}
                                  transition={{ delay: 0.42, duration: 0.52, ease: 'easeOut' }}
                                  className="relative z-10 w-full h-full min-h-[148px] bg-[radial-gradient(circle_at_50%_20%,rgba(52,211,153,0.92),rgba(5,150,105,0.94)_58%,rgba(6,78,59,0.96)_100%)] px-4 py-4 flex flex-col items-center justify-center gap-2.5 text-center"
                                >
                                  {/* Subtle horizontal film scanline sheen */}
                                  <div
                                    className="absolute inset-0 pointer-events-none opacity-15"
                                    style={{
                                      backgroundImage:
                                        'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.35) 2px, rgba(0,0,0,0.35) 3px)',
                                    }}
                                  />

                                  {/* Corner Viewfinder Registration Marks */}
                                  <span className="absolute top-2 left-2 w-2.5 h-2.5 border-t-2 border-l-2 border-emerald-100/60 rounded-tl-[1px] pointer-events-none" />
                                  <span className="absolute top-2 right-2 w-2.5 h-2.5 border-t-2 border-r-2 border-emerald-100/60 rounded-tr-[1px] pointer-events-none" />
                                  <span className="absolute bottom-2 left-2 w-2.5 h-2.5 border-b-2 border-l-2 border-emerald-100/60 rounded-bl-[1px] pointer-events-none" />
                                  <span className="absolute bottom-2 right-2 w-2.5 h-2.5 border-b-2 border-r-2 border-emerald-100/60 rounded-br-[1px] pointer-events-none" />

                                  {/* Ready Status Chip */}
                                  <motion.div
                                    initial={{ opacity: 0, y: -4 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.6, duration: 0.3 }}
                                    style={{ padding: '3px 10px' }}
                                    className="relative inline-flex items-center gap-1.5 rounded-full bg-black/45 border border-emerald-100/25 text-[10px] font-mono uppercase tracking-wider text-emerald-50"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                                    <span>Render Complete</span>
                                  </motion.div>

                                  {/* File & Size Metadata */}
                                  <motion.div
                                    initial={{ opacity: 0, y: 5 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ delay: 0.66, duration: 0.35 }}
                                    style={{ padding: '5px 12px' }}
                                    className="relative text-[11px] font-mono text-white/95 bg-black/45 rounded-md border border-white/15 max-w-full truncate"
                                  >
                                    {result.filename} · {formatBytes(result.size)}
                                    {savingsPct !== null && (
                                      <span className="ml-1.5 font-semibold text-emerald-200">
                                        ({savingsPct >= 0 ? `-${savingsPct}%` : `+${Math.abs(savingsPct)}%`})
                                      </span>
                                    )}
                                  </motion.div>

                                  {/* Download CTA */}
                                  <motion.a
                                    href={api.converterDownloadUrl(result.job_id)}
                                    download={result.filename}
                                    initial={{ opacity: 0, scale: 0.88 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    transition={{ delay: 0.74, duration: 0.35 }}
                                    whileHover={{ scale: 1.05, y: -1 }}
                                    whileTap={{ scale: 0.96 }}
                                    style={{
                                      padding: '10px 22px',
                                      borderRadius: '9999px',
                                      backgroundColor: '#06080b',
                                      color: '#6ee7b7',
                                      border: '1px solid rgba(110, 231, 183, 0.45)',
                                    }}
                                    className="relative inline-flex items-center justify-center gap-2.5 text-xs font-bold tracking-wide shadow-[0_12px_28px_rgba(0,0,0,0.5)] hover:brightness-110 transition-all no-underline"
                                  >
                                    <Icon name="download" size={15} />
                                    <span>Download {selectedFmt.toUpperCase()}</span>
                                  </motion.a>
                                </motion.div>
                              </div>

                              {/* Bottom Recessed Sprocket Holes + Frame Counter */}
                              <div className="flex items-center justify-between px-1 h-2.5">
                                {Array.from({ length: 12 }).map((__, hole) => (
                                  <span
                                    key={hole}
                                    className="w-2.5 h-2 rounded-[1.5px] bg-white/95 shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]"
                                  />
                                ))}
                              </div>
                              <div className="flex items-center justify-between px-1 mt-1">
                                <span className="font-mono text-[8px] tracking-[0.16em] text-white/45 uppercase">
                                  FRAME 01A
                                </span>
                                <span className="font-mono text-[8px] tracking-[0.16em] text-emerald-300/65 uppercase">
                                  READY
                                </span>
                              </div>
                            </motion.div>

                            {/* Mirrored Reflection under Hero Filmstrip */}
                            <motion.div
                              initial={{ opacity: 0.15 }}
                              animate={{ opacity: 0.32 }}
                              transition={{ delay: 0.45, duration: 0.45 }}
                              className="w-full h-12 mt-1 rounded-[6px] bg-[#050507] border border-emerald-500/15 p-2 pointer-events-none overflow-hidden"
                              style={{
                                transform: 'scaleY(-1)',
                                maskImage: 'linear-gradient(to top, rgba(0,0,0,0.65), transparent 85%)',
                                WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.65), transparent 85%)',
                              }}
                            >
                              <div className="flex items-center justify-between px-1.5 h-2">
                                {Array.from({ length: 12 }).map((__, hole) => (
                                  <span key={hole} className="w-2.5 h-1.5 rounded-[1px] bg-white/80" />
                                ))}
                              </div>
                              <div className="w-full h-6 mt-1 rounded-[3px] bg-emerald-500/70" />
                            </motion.div>
                          </motion.div>
                        )}
                      </div>

                      {animPhase === 'packing' ? (
                        <div className="flex flex-col items-center gap-1 mt-2">
                          <span className="text-xs font-mono text-[var(--fc-text)]">
                            Rendering {selectedFmt.toUpperCase()} with FFmpeg…
                          </span>
                          <span className="text-[11px] font-mono text-[var(--fc-text-dim)]">
                            {activeBadge}
                          </span>
                        </div>
                      ) : (
                        <HouseButton
                          type="button"
                          className="fc-btn fc-btn-ghost text-xs"
                          onClick={() => setAnimPhase('idle')}
                        >
                          <Icon name="eye" size={13} />
                          <span>Back to Preview</span>
                        </HouseButton>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Bottom Size & Savings Comparison Bar */}
              <div className="fc-resizer-footer">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="font-mono text-xs text-[var(--fc-text-dim)] tabular-nums">
                    {file.name} · {formatBytes(file.size)}
                    {mediaMeta.duration > 0 ? ` · ${Math.round(mediaMeta.duration)}s` : ''}
                  </span>
                  <Icon name="arrow-right" size={14} className="text-[var(--fc-text-faint)]" />
                  <span className="font-mono text-xs font-semibold text-[var(--fc-text)] tabular-nums">
                    {result ? `${result.filename} · ${formatBytes(result.size)}` : activeBadge}
                  </span>
                </div>
                {savingsPct !== null && (
                  <span className={`fc-resizer-badge font-semibold ${savingsPct >= 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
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
