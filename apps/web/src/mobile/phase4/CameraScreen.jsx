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
  onOpenScanner,
  onOpenPhotos,
  onBack,
  onToast,
}) {
  const [showHelp, setShowHelp] = useState(false)
  const activeRef = useRef(camera.active)
  const updateRef = useRef(onUpdateCamera)
  useEffect(() => {
    activeRef.current = camera.active
    updateRef.current = onUpdateCamera
  }, [camera.active, onUpdateCamera])
  const camPerm = permissions?.camera || 'prompt'
  const micPerm = permissions?.microphone || 'prompt'

  useEffect(() => {
    return () => {
      if (activeRef.current) {
        updateRef.current?.({ active: false })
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
          <div className="m4-placeholder-feed" data-testid="camera-placeholder">
            <Camera size={28} strokeWidth={1.8} />
            <p className="m4-placeholder-title">
              {camera.active
                ? `Streaming ${camera.facing} camera (${camera.zoom})`
                : `Webcam preview (${camera.facing}, ${camera.zoom})`}
            </p>
            <p className="m4-placeholder-sub">
              Marked camera surface placeholder.{' '}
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
