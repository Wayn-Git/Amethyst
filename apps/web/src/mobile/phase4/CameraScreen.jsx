import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Flashlight,
  HelpCircle,
  Image,
  Mic,
  MicOff,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import NotchSlider from '../components/NotchSlider'
import {
  execute,
  getCameraCapabilities,
  isNativePhone,
  startNativeWebcam,
  stopNativeWebcam,
  updateNativeWebcam,
} from '../../lib/phone/native.js'
import { PermissionGateCard } from '../phase3/Phase3Chrome'

function parseZoomValue(raw, fallback = 1) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string') {
    const parsed = parseFloat(raw.replace(/x$/i, ''))
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return fallback
}

function formatZoomLabel(z) {
  const rounded = Math.round(z * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}x` : `${rounded.toFixed(1)}x`
}

function dimsForResolution(resHeight) {
  if (resHeight >= 2160) return { width: 3840, height: 2160, label: '4K' }
  if (resHeight >= 1080) return { width: 1920, height: 1080, label: '1080p' }
  return { width: 1280, height: 720, label: '720p' }
}

function qualityConfig(q) {
  if (q === 'high') return { jpeg: 0.8, maxStreamLong: 1280, minCooldownMs: 30 }
  if (q === 'low') return { jpeg: 0.5, maxStreamLong: 480, minCooldownMs: 60 }
  return { jpeg: 0.62, maxStreamLong: 720, minCooldownMs: 40 }
}

/**
 * Webcam preview, settings, and live bridge screen (/pc/camera).
 */
export function CameraScreen({
  pcName,
  pcConnected,
  autoStart = false,
  camera,
  permissions,
  onGrantPermission,
  onUpdateCamera,
  onStreamFrame,
  onStopStream,
  onOpenScanner,
  onOpenPhotos,
  onBack,
  onToast,
}) {
  const [showHelp, setShowHelp] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [hasLiveVideo, setHasLiveVideo] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [nativeWebcamState, setNativeWebcamState] = useState('starting')
  const [nativeWebcamError, setNativeWebcamError] = useState('')
  const [nativeRetryNonce, setNativeRetryNonce] = useState(0)
  const [hwZoomRange, setHwZoomRange] = useState(null) // { min, max } when browser track supports zoom
  const [retryNonce, setRetryNonce] = useState(0)

  const activeRef = useRef(camera.active)
  const updateRef = useRef(onUpdateCamera)
  const stopStreamRef = useRef(onStopStream)
  const streamFrameRef = useRef(onStreamFrame)
  const autoStartDoneRef = useRef(false)
  const inFlightRef = useRef(false)
  const wakeLockRef = useRef(null)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const canvasRef = useRef(null)

  const facing = camera.facing === 'front' ? 'front' : 'back'
  const resolution = Number(camera.resolution) || 1080
  const fps = Number(camera.fps) || 30
  const quality = camera.quality || 'auto'
  const mirrorFront = camera.mirrorFront !== false
  const minZoom = typeof camera.minZoom === 'number' && camera.minZoom > 0 ? camera.minZoom : 1
  const maxZoom = typeof camera.maxZoom === 'number' && camera.maxZoom >= minZoom ? camera.maxZoom : 4
  const zoomValue = Math.min(maxZoom, Math.max(minZoom, parseZoomValue(camera.zoom, 1)))
  const supports4k = Boolean(camera.supports4k)
  const maxFps = Number(camera.maxFps) || 30
  const camPerm = permissions?.camera || 'prompt'
  const micPerm = permissions?.microphone || 'prompt'
  const nativeMode = isNativePhone()
  const nativeStartedRef = useRef(false)

  useEffect(() => {
    activeRef.current = camera.active
    updateRef.current = onUpdateCamera
    stopStreamRef.current = onStopStream
    streamFrameRef.current = onStreamFrame
  }, [camera.active, onUpdateCamera, onStopStream, onStreamFrame])

  // Auto-start webcam when opened from the Home Webcam button
  useEffect(() => {
    if (!autoStart || autoStartDoneRef.current) return
    if (camPerm === 'granted' && pcConnected) {
      autoStartDoneRef.current = true
      if (!camera.active) {
        updateRef.current?.({ active: true })
      }
    }
  }, [autoStart, camPerm, pcConnected, camera.active])

  // Probe native Android Camera2 capabilities when available
  useEffect(() => {
    let cancelled = false
    getCameraCapabilities(facing).then((caps) => {
      if (cancelled || !caps) return
      const nextMin = typeof caps.minZoomRatio === 'number' ? Math.max(0.4, caps.minZoomRatio) : 1
      const nextMax = typeof caps.maxZoomRatio === 'number' ? Math.max(nextMin, caps.maxZoomRatio) : 4
      const clampedZoom = Math.min(nextMax, Math.max(nextMin, parseZoomValue(camera.zoom, 1)))
      updateRef.current?.({
        minZoom: nextMin,
        maxZoom: nextMax,
        zoom: clampedZoom,
        torchSupported: Boolean(caps.hasFlash) && facing === 'back',
        supports4k: Boolean(caps.supports4k),
        maxFps: Number(caps.maxFps) || 30,
      })
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing])

  // Keep screen awake while streaming
  useEffect(() => {
    let cancelled = false
    const acquire = async () => {
      if (!camera.active || typeof navigator === 'undefined' || !navigator.wakeLock?.request) return
      try {
        const sentinel = await navigator.wakeLock.request('screen')
        if (cancelled) {
          sentinel.release().catch(() => {})
          return
        }
        wakeLockRef.current = sentinel
      } catch {
        // WakeLock optional on unsupported browsers
      }
    }
    acquire()
    return () => {
      cancelled = true
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {})
        wakeLockRef.current = null
      }
    }
  }, [camera.active])

  // Listen to native Camera2 lifecycle events from NativeWebcamController
  useEffect(() => {
    if (!nativeMode || typeof window === 'undefined') return undefined
    const handleWebcamState = (evt) => {
      const detail = evt?.detail && typeof evt.detail === 'object' ? evt.detail : evt
      const nextState = String(detail?.state || '')
      if (!nextState) return
      setNativeWebcamState(nextState)
      if (nextState === 'error') {
        setNativeWebcamError(String(detail?.error || 'Could not start camera preview'))
      } else if (nextState === 'started' || nextState === 'starting') {
        setNativeWebcamError('')
      }
    }
    window.addEventListener('amethyst:webcamState', handleWebcamState)
    return () => window.removeEventListener('amethyst:webcamState', handleWebcamState)
  }, [nativeMode])

  // Native Android Camera2 + MediaCodec H.264 pipeline
  useEffect(() => {
    if (!nativeMode || camPerm !== 'granted') return undefined
    let cancelled = false
    const opts = {
      facing,
      resolution,
      fps,
      zoom: zoomValue,
      torch: Boolean(camera.torch) && facing === 'back',
      streaming: Boolean(camera.active && pcConnected),
    }
    if (!nativeStartedRef.current) {
      nativeStartedRef.current = true
      setNativeWebcamState('starting')
      setNativeWebcamError('')
      startNativeWebcam(opts).then((res) => {
        if (!cancelled && res && res.ok === false) {
          setNativeWebcamState('error')
          setNativeWebcamError(res.error || 'Camera bridge unavailable')
        }
      }).catch(() => {
        if (!cancelled) {
          setNativeWebcamState('error')
          setNativeWebcamError('Camera bridge unavailable')
        }
      })
    } else {
      updateNativeWebcam(opts).catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [nativeMode, camPerm, facing, resolution, fps, zoomValue, camera.torch, camera.active, pcConnected, nativeRetryNonce])

  useEffect(() => {
    if (!nativeMode) return undefined
    return () => {
      nativeStartedRef.current = false
      stopNativeWebcam()
    }
  }, [nativeMode])

  // Open WebView camera stream for live preview + webcam streaming (non-native browser fallback)
  useEffect(() => {
    if (nativeMode) return undefined
    let cancelled = false
    if (camPerm !== 'granted' || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      setHasLiveVideo(false)
      if (!camera.active) stopStreamRef.current?.()
      return undefined
    }

    const { width: idealW, height: idealH } = dimsForResolution(resolution)
    const facingConstraint = facing === 'front' ? 'user' : 'environment'

    const openCamera = async () => {
      setCameraError('')
      const attempts = [
        {
          video: {
            facingMode: facingConstraint,
            width: { ideal: idealW },
            height: { ideal: idealH },
            frameRate: { ideal: fps, max: Math.max(30, maxFps) },
          },
          audio: false,
        },
        {
          video: { facingMode: facingConstraint },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ]
      let stream = null
      let lastErr = null
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints)
          break
        } catch (err) {
          lastErr = err
        }
      }
      if (!stream) {
        if (!cancelled) {
          setHasLiveVideo(false)
          const msg = lastErr?.message || 'Camera permission denied or unavailable'
          setCameraError(msg)
          onToast?.(msg)
        }
        return
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        videoRef.current.play?.().catch(() => {})
      }
      setHasLiveVideo(true)

      const videoTrack = stream.getVideoTracks?.()[0]
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities()
          const patch = {}
          if (caps.zoom && typeof caps.zoom.max === 'number') {
            const cMin = typeof caps.zoom.min === 'number' ? caps.zoom.min : 1
            const cMax = Math.max(cMin, caps.zoom.max)
            setHwZoomRange({ min: cMin, max: cMax })
            // Expand range if WebView reports higher zoom than fallback
            if (cMax > maxZoom) {
              patch.minZoom = Math.min(minZoom, cMin)
              patch.maxZoom = cMax
            }
          } else {
            setHwZoomRange(null)
          }
          if (caps.torch === true && facing === 'back') {
            patch.torchSupported = true
          }
          if (caps.width?.max >= 3840 && caps.height?.max >= 2160) {
            patch.supports4k = true
          }
          if (typeof caps.frameRate?.max === 'number' && caps.frameRate.max > 0) {
            patch.maxFps = Math.min(60, Math.round(caps.frameRate.max))
          }
          if (Object.keys(patch).length > 0) {
            updateRef.current?.(patch)
          }
        } catch {
          // Ignore getCapabilities failures on restricted WebViews
        }
      }
    }

    const videoEl = videoRef.current
    openCamera()

    return () => {
      cancelled = true
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      if (videoEl) {
        videoEl.srcObject = null
      }
      setHasLiveVideo(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camPerm, micPerm, facing, resolution, fps, retryNonce])

  // Apply hardware zoom & torch constraints when controls change
  const hwZoomApplied = useMemo(() => {
    if (!hwZoomRange) return 1
    return Math.min(hwZoomRange.max, Math.max(hwZoomRange.min, zoomValue))
  }, [hwZoomRange, zoomValue])

  const digitalZoomScale = useMemo(() => {
    if (!hwZoomRange) return zoomValue
    if (zoomValue <= hwZoomRange.max) return 1
    return zoomValue / hwZoomRange.max
  }, [hwZoomRange, zoomValue])

  useEffect(() => {
    const stream = streamRef.current
    const track = stream?.getVideoTracks?.()[0]
    if (!track || typeof track.applyConstraints !== 'function') return
    if (hwZoomRange) {
      track.applyConstraints({ advanced: [{ zoom: hwZoomApplied }] }).catch(() => {})
    }
  }, [hwZoomRange, hwZoomApplied])

  useEffect(() => {
    const torchOn = Boolean(camera.torch) && facing === 'back'
    const stream = streamRef.current
    const track = stream?.getVideoTracks?.()[0]
    const caps = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : null
    if (track && typeof track.applyConstraints === 'function' && caps?.torch) {
      track.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(() => {
        if (torchOn) {
          execute('control.set', { target: 'flashlight', value: true }).catch(() => {})
        }
      })
    } else if (facing === 'back' && (torchOn || camera.torch === false)) {
      execute('control.set', { target: 'flashlight', value: torchOn }).catch(() => {})
    }
  }, [facing, camera.torch, hasLiveVideo])

  // Notify backend when streaming stops
  useEffect(() => {
    if (!camera.active) {
      stopStreamRef.current?.()
    }
  }, [camera.active])

  // Async off-main-thread JPEG encoding & adaptive frame pacing (non-native browser fallback)
  useEffect(() => {
    if (nativeMode || !camera.active || !hasLiveVideo || !pcConnected || !streamFrameRef.current) {
      return undefined
    }
    if (!canvasRef.current && typeof document !== 'undefined') {
      canvasRef.current = document.createElement('canvas')
    }
    let stopped = false
    let timerId = null
    const intervalMs = Math.max(16, Math.round(1000 / fps))
    const { jpeg: jpegQuality, maxStreamLong, minCooldownMs } = qualityConfig(quality)
    const { width: resLong, height: resShort } = dimsForResolution(resolution)
    const maxLong = Math.min(resLong, maxStreamLong)
    const maxShort = Math.round((resShort / resLong) * maxLong)

    const pump = () => {
      if (stopped) return
      const startedAt = performance.now()
      const scheduleNext = () => {
        if (stopped) return
        const elapsed = performance.now() - startedAt
        const delay = Math.max(minCooldownMs, intervalMs - elapsed)
        timerId = setTimeout(pump, delay)
      }

      if (inFlightRef.current) {
        timerId = setTimeout(pump, minCooldownMs)
        return
      }
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        timerId = setTimeout(pump, 50)
        return
      }

      const vw = video.videoWidth
      const vh = video.videoHeight
      const isLandscape = vw >= vh
      const desiredW = isLandscape ? maxLong : maxShort
      const desiredH = isLandscape ? maxShort : maxLong
      const scale = Math.min(1, desiredW / vw, desiredH / vh)
      const targetW = Math.max(2, Math.round(vw * scale))
      const targetH = Math.max(2, Math.round(vh * scale))

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) {
        scheduleNext()
        return
      }

      const cropScale = Math.max(1, digitalZoomScale)
      const sw = vw / cropScale
      const sh = vh / cropScale
      const sx = (vw - sw) / 2
      const sy = (vh - sh) / 2

      ctx.save()
      if (facing === 'front' && mirrorFront) {
        ctx.translate(targetW, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH)
      ctx.restore()

      inFlightRef.current = true
      canvas.toBlob(
        (blob) => {
          if (stopped || !blob) {
            inFlightRef.current = false
            scheduleNext()
            return
          }
          Promise.resolve(
            streamFrameRef.current?.(blob, {
              facing,
              width: targetW,
              height: targetH,
              fps,
              zoom: zoomValue,
            })
          )
            .catch(() => {})
            .finally(() => {
              inFlightRef.current = false
              scheduleNext()
            })
        },
        'image/jpeg',
        jpegQuality
      )
    }

    timerId = setTimeout(pump, 0)

    return () => {
      stopped = true
      inFlightRef.current = false
      if (timerId !== null) clearTimeout(timerId)
    }
  }, [nativeMode, camera.active, hasLiveVideo, pcConnected, facing, resolution, fps, quality, mirrorFront, digitalZoomScale, zoomValue])

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      if (activeRef.current) {
        updateRef.current?.({ active: false })
        stopStreamRef.current?.()
      }
    }
  }, [])

  const toggleWebcam = useCallback(() => {
    if (camPerm !== 'granted') {
      onGrantPermission?.('camera')
      return
    }
    if (!pcConnected) {
      onToast?.('Connect to your PC to start webcam streaming')
      return
    }
    const next = !camera.active
    onUpdateCamera({ active: next })
    onToast?.(next ? `Webcam live on ${pcName}` : 'Webcam stopped')
  }, [camPerm, pcConnected, camera.active, onGrantPermission, onUpdateCamera, onToast, pcName])

  const zoomPresets = useMemo(() => {
    const presets = []
    if (minZoom < 0.95) {
      presets.push(Number(minZoom.toFixed(1)))
    }
    presets.push(1)
    if (maxZoom >= 2) presets.push(2)
    if (maxZoom >= 4) presets.push(4)
    if (maxZoom >= 8) presets.push(8)
    const roundedMax = Math.floor(maxZoom * 10) / 10
    if (roundedMax > presets[presets.length - 1] + 0.5) {
      presets.push(Number(roundedMax.toFixed(1)))
    }
    return presets
  }, [minZoom, maxZoom])

  const resOptions = useMemo(() => {
    const opts = [
      { value: 720, label: '720p' },
      { value: 1080, label: '1080p' },
    ]
    if (supports4k) {
      opts.push({ value: 2160, label: '4K' })
    }
    return opts
  }, [supports4k])

  const fpsOptions = useMemo(() => {
    const opts = [15, 30]
    if (maxFps >= 55) opts.push(60)
    return opts
  }, [maxFps])

  const resLabel = dimsForResolution(resolution).label
  const videoTransform = `${facing === 'front' && mirrorFront ? 'scaleX(-1) ' : ''}scale(${digitalZoomScale})`.trim()

  return (
    <div
      className={`m4-dark-screen m4-camera-screen ${
        nativeMode && camPerm === 'granted' ? 'm4-dark-screen--native' : ''
      }`}
      data-screen="camera"
    >
      <div className="m4-camera-fullscreen">
        {camPerm !== 'granted' ? (
          <div className="m4-viewport-stage">
            <div style={{ width: '100%', maxWidth: 340 }}>
              <PermissionGateCard
                title="Camera access needed"
                body="Allow camera access to stream your phone lens as a PC webcam or scan documents."
                denied={camPerm === 'denied'}
                onGrant={() => onGrantPermission?.('camera')}
                onOpenSettings={() =>
                  onToast?.('Open system app settings to enable camera access')
                }
              />
            </div>
          </div>
        ) : nativeMode ? (
          <div className="m4-camera-viewport m4-camera-viewport--full m4-camera-viewport--native" data-testid="camera-placeholder">
            {nativeWebcamState !== 'started' && (
              <div
                className={`m4-camera-native-status ${nativeWebcamState === 'error' ? 'is-error' : ''}`}
                role={nativeWebcamState === 'error' ? 'alert' : 'status'}
                aria-live="polite"
              >
                {nativeWebcamState === 'error' ? (
                  <>
                    <div className="m4-camera-native-status-head">
                      <Camera size={18} strokeWidth={2} />
                      <span>Camera preview unavailable</span>
                    </div>
                    <p className="m4-camera-native-status-sub">
                      {nativeWebcamError || 'Check camera access or close other apps using the camera.'}
                    </p>
                    <AppButton
                      variant="plain"
                      className="m4-dark-pill-btn m4-dark-pill-btn--primary"
                      onClick={() => {
                        nativeStartedRef.current = false
                        setNativeWebcamState('starting')
                        setNativeWebcamError('')
                        setNativeRetryNonce((n) => n + 1)
                      }}
                    >
                      Retry camera
                    </AppButton>
                  </>
                ) : (
                  <div className="m4-camera-native-pill">
                    <span className="m4-live-dot m4-live-dot--warn" aria-hidden="true" />
                    <span>Starting {facing} camera ({resLabel})…</span>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="m4-camera-viewport m4-camera-viewport--full" data-testid="camera-placeholder">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: videoTransform,
                transformOrigin: 'center center',
                willChange: 'transform',
                opacity: hasLiveVideo ? 1 : 0,
              }}
            />
            {!hasLiveVideo && (
              <div className="m4-camera-fallback">
                <Camera size={28} strokeWidth={1.8} />
                <p className="m4-placeholder-title">
                  {cameraError
                    ? 'Camera unavailable'
                    : `Starting ${facing} camera (${resLabel})…`}
                </p>
                <p className="m4-placeholder-sub">
                  {cameraError || 'Allow camera permission if prompted.'}
                </p>
                {cameraError && (
                  <AppButton
                    variant="plain"
                    className="m4-dark-pill-btn m4-dark-pill-btn--primary"
                    onClick={() => setRetryNonce((n) => n + 1)}
                  >
                    Retry camera
                  </AppButton>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="m4-dark-top m4-dark-top--overlay">
        <AppButton
          variant="plain"
          className="m4-circle-btn"
          aria-label="Close webcam"
          onClick={() => {
            if (camera.active) onUpdateCamera({ active: false })
            onBack()
          }}
        >
          <X size={20} strokeWidth={2} />
        </AppButton>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <AppButton
            variant="plain"
            className="m4-res-chip"
            aria-label="Switch resolution"
            onClick={() => {
              const idx = resOptions.findIndex((o) => o.value === resolution)
              const next = resOptions[(idx + 1) % resOptions.length]
              onUpdateCamera({ resolution: next.value })
            }}
          >
            {resLabel}
          </AppButton>
          <AppButton
            variant="plain"
            className={`m4-circle-btn ${showSettings ? 'm4-circle-btn--active' : ''}`}
            aria-label="Webcam settings"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((v) => !v)}
          >
            <SlidersHorizontal size={18} strokeWidth={2} />
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-circle-btn"
            aria-label="Webcam help"
            onClick={() => setShowHelp((v) => !v)}
          >
            <HelpCircle size={20} strokeWidth={2} />
          </AppButton>
        </div>
      </div>

      <div className="m4-dark-panel m4-dark-panel--overlay">
        <div className="m4-zoom-control">
          <div className="m4-zoom-pills m4-zoom-pills--scroll" role="group" aria-label="Camera zoom">
            {zoomPresets.map((z) => (
              <AppButton
                key={z}
                variant="plain"
                className={`m4-zoom-btn ${
                  Math.abs(zoomValue - z) < 0.08 ? 'm4-zoom-btn--active' : ''
                }`}
                onClick={() => onUpdateCamera({ zoom: z })}
              >
                {formatZoomLabel(z)}
              </AppButton>
            ))}
          </div>
          <div className="m4-zoom-slider-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <NotchSlider
                variant="compact"
                ticks={false}
                showValue={false}
                label="Zoom level"
                min={minZoom}
                max={Math.max(minZoom + 0.1, maxZoom)}
                step={0.1}
                value={zoomValue}
                onChange={(v) => onUpdateCamera({ zoom: v })}
              />
            </div>
            <span className="m4-zoom-readout">{formatZoomLabel(zoomValue)}</span>
          </div>
        </div>

        <div className="m4-shutter-row">
          <div className="m4-cam-side-pair">
            <AppButton
              variant="plain"
              className="m4-circle-btn"
              aria-label="Gallery"
              onClick={onOpenPhotos}
            >
              <Image size={18} strokeWidth={2} />
            </AppButton>
            <AppButton
              variant="plain"
              className={`m4-circle-btn ${camera.torch ? 'm4-torch-circle--active' : ''}`}
              aria-label="Torch"
              disabled={facing === 'front' || !camera.torchSupported}
              aria-pressed={Boolean(camera.torch)}
              onClick={() => {
                if (facing === 'front') {
                  onToast?.('Torch is only available on the back camera')
                  return
                }
                onUpdateCamera({ torch: !camera.torch })
              }}
            >
              <Flashlight size={18} strokeWidth={2} />
            </AppButton>
          </div>

          <AppButton
            variant="plain"
            className={`m4-shutter-btn ${
              camera.active ? 'm4-shutter-btn--live' : ''
            }`}
            aria-label={camera.active ? 'Stop webcam' : 'Start webcam'}
            onClick={toggleWebcam}
          >
            <span className="m4-shutter-core" />
          </AppButton>

          <div className="m4-cam-side-pair m4-cam-side-pair--end">
            <AppButton
              variant="plain"
              className="m4-circle-btn"
              aria-label="Flip camera"
              onClick={() => {
                const nextFacing = facing === 'back' ? 'front' : 'back'
                onUpdateCamera({
                  facing: nextFacing,
                  torch: nextFacing === 'front' ? false : camera.torch,
                })
              }}
            >
              <RefreshCw size={18} strokeWidth={2} />
            </AppButton>
          </div>
        </div>

        <div className="m4-mode-strip" role="tablist" aria-label="Camera mode">
          <AppButton
            variant="plain"
            className="m4-mode-tab m4-mode-tab--active"
            role="tab"
            aria-selected="true"
            onClick={() => {}}
          >
            Webcam
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-mode-tab"
            role="tab"
            aria-selected="false"
            onClick={onOpenScanner}
          >
            <ScanLine size={14} strokeWidth={2} />
            <span>Scan document</span>
          </AppButton>
        </div>
      </div>

      {showSettings && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Webcam settings"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="m4-sheet-card m4-sheet-card--dark"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Webcam settings</h2>
              <AppButton
                variant="plain"
                className="m4-circle-btn"
                aria-label="Close settings"
                onClick={() => setShowSettings(false)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>

            <div className="m4-setting-group">
              <span className="m4-setting-label">Resolution</span>
              <div className="m4-zoom-pills">
                {resOptions.map((opt) => (
                  <AppButton
                    key={opt.value}
                    variant="plain"
                    className={`m4-zoom-btn ${resolution === opt.value ? 'm4-zoom-btn--active' : ''}`}
                    onClick={() => onUpdateCamera({ resolution: opt.value })}
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
            </div>

            <div className="m4-setting-group">
              <span className="m4-setting-label">Frame rate</span>
              <div className="m4-zoom-pills">
                {fpsOptions.map((f) => (
                  <AppButton
                    key={f}
                    variant="plain"
                    className={`m4-zoom-btn ${fps === f ? 'm4-zoom-btn--active' : ''}`}
                    onClick={() => onUpdateCamera({ fps: f })}
                  >
                    {f} fps
                  </AppButton>
                ))}
              </div>
            </div>

            <div className="m4-setting-group">
              <span className="m4-setting-label">Stream quality</span>
              <div className="m4-zoom-pills">
                {[
                  { id: 'low', label: 'Data saver' },
                  { id: 'auto', label: 'Balanced' },
                  { id: 'high', label: 'High' },
                ].map((q) => (
                  <AppButton
                    key={q.id}
                    variant="plain"
                    className={`m4-zoom-btn ${quality === q.id ? 'm4-zoom-btn--active' : ''}`}
                    onClick={() => onUpdateCamera({ quality: q.id })}
                  >
                    {q.label}
                  </AppButton>
                ))}
              </div>
            </div>

            <div className="m4-setting-row">
              <span className="m4-setting-label">Mirror front camera</span>
              <AppButton
                variant="plain"
                className={`m4-zoom-btn ${mirrorFront ? 'm4-zoom-btn--active' : ''}`}
                onClick={() => onUpdateCamera({ mirrorFront: !mirrorFront })}
              >
                {mirrorFront ? 'On' : 'Off'}
              </AppButton>
            </div>

            <div className="m4-setting-row">
              <span className="m4-setting-label">
                {micPerm === 'granted' ? 'Phone microphone ready' : 'Phone microphone off'}
              </span>
              {micPerm === 'granted' ? (
                <span className="m4-mic-pill">
                  <Mic size={14} strokeWidth={2} />
                  <span>Allowed</span>
                </span>
              ) : (
                <AppButton
                  variant="plain"
                  className="m4-zoom-btn"
                  onClick={() => onGrantPermission?.('microphone')}
                >
                  <MicOff size={14} strokeWidth={2} />
                  <span>Allow</span>
                </AppButton>
              )}
            </div>
          </div>
        </div>
      )}

      {showHelp && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Webcam help"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="m4-sheet-card m4-sheet-card--dark"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Use phone as PC webcam</h2>
              <AppButton
                variant="plain"
                className="m4-circle-btn"
                aria-label="Dismiss"
                onClick={() => setShowHelp(false)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <p className="m4-placeholder-sub" style={{ textAlign: 'left' }}>
              Your phone streams directly to {pcName} over your local network.
              Open Continuity Cam in Amethyst on {pcName} to view the live feed.
              Closing this screen stops the video stream cleanly.
            </p>
            {micPerm !== 'granted' && (
              <AppButton
                variant="plain"
                className="m4-dark-pill-btn m4-dark-pill-btn--primary"
                onClick={() => onGrantPermission?.('microphone')}
              >
                Allow phone microphone
              </AppButton>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
