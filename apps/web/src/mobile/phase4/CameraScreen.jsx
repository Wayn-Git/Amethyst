import React, { useEffect, useRef, useState } from 'react'
import {
  Camera,
  Flashlight,
  HelpCircle,
  Image,
  RefreshCw,
  ScanLine,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { PermissionGateCard } from '../phase3/Phase3Chrome'

/**
 * Webcam preview and bridge screen (/pc/camera).
 */
export function CameraScreen({
  pcName,
  pcConnected,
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
  const [hasLiveVideo, setHasLiveVideo] = useState(false)
  const activeRef = useRef(camera.active)
  const updateRef = useRef(onUpdateCamera)
  const stopStreamRef = useRef(onStopStream)
  const streamFrameRef = useRef(onStreamFrame)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const canvasRef = useRef(null)
  useEffect(() => {
    activeRef.current = camera.active
    updateRef.current = onUpdateCamera
    stopStreamRef.current = onStopStream
    streamFrameRef.current = onStreamFrame
  }, [camera.active, onUpdateCamera, onStopStream, onStreamFrame])
  const camPerm = permissions?.camera || 'prompt'
  const micPerm = permissions?.microphone || 'prompt'

  useEffect(() => {
    let active = true
    if (camPerm !== 'granted' || !camera.active || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      stopStreamRef.current?.()
      return undefined
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: camera.facing === 'front' ? 'user' : 'environment' },
        audio: micPerm === 'granted',
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }
        setHasLiveVideo(true)
      })
      .catch((err) => {
        if (active) {
          setHasLiveVideo(false)
          onToast?.(err?.message || 'Camera permission denied')
        }
      })
    return () => {
      active = false
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
    }
  }, [camera.active, camera.facing, camPerm, micPerm, onToast])

  useEffect(() => {
    if (!camera.active || !hasLiveVideo || !pcConnected || !streamFrameRef.current) {
      return undefined
    }
    if (!canvasRef.current && typeof document !== 'undefined') {
      canvasRef.current = document.createElement('canvas')
    }
    const timer = setInterval(() => {
      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return
      const targetW = Math.min(640, video.videoWidth)
      const targetH = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * targetW))
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(video, 0, 0, targetW, targetH)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7)
      streamFrameRef.current?.(dataUrl, camera.facing || 'back')
    }, 110)
    return () => clearInterval(timer)
  }, [camera.active, camera.facing, hasLiveVideo, pcConnected])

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

  const toggleWebcam = () => {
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
  }

  return (
    <div className="m4-dark-screen" data-screen="camera">
      <div className="m4-dark-top">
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

        <div className="m4-top-pill" aria-live="polite">
          <span
            className={`m4-live-dot ${
              camera.active ? '' : 'm4-live-dot--idle'
            }`}
          />
          <span>
            {camera.active
              ? `Live on ${pcName}, 1080p`
              : 'Webcam, 1080p'}
          </span>
        </div>

        <AppButton
          variant="plain"
          className="m4-circle-btn"
          aria-label="Webcam help"
          onClick={() => setShowHelp((v) => !v)}
        >
          <HelpCircle size={20} strokeWidth={2} />
        </AppButton>
      </div>

      <div className="m4-viewport-stage">
        {camPerm !== 'granted' ? (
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
        ) : (
          <div className="m4-placeholder-feed" data-testid="camera-placeholder" style={{ position: 'relative', overflow: 'hidden' }}>
            {camera.active && hasLiveVideo && (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }}
              />
            )}
            <Camera size={28} strokeWidth={1.8} />
            <p className="m4-placeholder-title">
              {camera.active
                ? `Streaming ${camera.facing} camera (${camera.zoom})`
                : `Webcam preview (${camera.facing}, ${camera.zoom})`}
            </p>
            <p className="m4-placeholder-sub">
              {hasLiveVideo && camera.active
                ? `Live camera active on ${pcName}`
                : 'Ready to stream camera feed.'}{' '}
              {micPerm === 'granted'
                ? 'Microphone ready for PC calls.'
                : 'Tap Help to allow optional phone mic audio.'}
            </p>
          </div>
        )}
      </div>

      <div className="m4-dark-panel">
        <div className="m4-cam-tools-row">
          <div className="m4-zoom-pills" role="group" aria-label="Camera zoom">
            {['0.6x', '1x', '2x'].map((z) => (
              <AppButton
                key={z}
                variant="plain"
                className={`m4-zoom-btn ${
                  camera.zoom === z ? 'm4-zoom-btn--active' : ''
                }`}
                onClick={() => onUpdateCamera({ zoom: z })}
              >
                {z}
              </AppButton>
            ))}
          </div>

          <AppButton
            variant="plain"
            className={`m4-torch-btn ${
              camera.torch ? 'm4-torch-btn--active' : ''
            }`}
            disabled={camera.facing === 'front' || !camera.torchSupported}
            aria-pressed={camera.torch}
            onClick={() => {
              if (camera.facing === 'front') {
                onToast?.('Torch is only available on the back camera')
                return
              }
              onUpdateCamera({ torch: !camera.torch })
            }}
          >
            <Flashlight size={16} strokeWidth={2} />
            <span>Torch</span>
          </AppButton>
        </div>

        <div className="m4-shutter-row">
          <AppButton
            variant="plain"
            className="m4-side-action-btn"
            onClick={onOpenPhotos}
          >
            <Image size={16} strokeWidth={2} />
            <span>Gallery</span>
          </AppButton>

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

          <AppButton
            variant="plain"
            className="m4-side-action-btn"
            onClick={() => {
              const nextFacing = camera.facing === 'back' ? 'front' : 'back'
              onUpdateCamera({
                facing: nextFacing,
                torch: nextFacing === 'front' ? false : camera.torch,
              })
            }}
          >
            <RefreshCw size={16} strokeWidth={2} />
            <span>Flip</span>
          </AppButton>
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
              Select Amethyst Virtual Camera inside Zoom, Meet, or OBS on {pcName}.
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
