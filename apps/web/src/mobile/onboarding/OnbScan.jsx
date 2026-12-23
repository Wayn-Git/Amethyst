import React, { useState } from 'react'
import { X, HelpCircle, Flashlight, CameraOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import QrScanner from '../../components/QrScanner.jsx'
import './onboarding.css'

/* Pair.dc.html: full-bleed dark camera surface, 40px top actions,
   four white corner brackets, rgba(10,12,16,.72) bottom sheet with
   instructions, Enter code and Torch actions. */
export default function OnbScan({
  onScan,
  onClose,
  onOpenHelp,
  onEnterCode,
  onCameraOff,
  onNotify,
}) {
  const [torch, setTorch] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraBlocked, setCameraBlocked] = useState(false)

  const handleScannerError = (err) => {
    if (err.code === 'PERMISSION_DENIED' || err.code === 'NO_CAMERA' || err.code === 'INSECURE_CONTEXT' || err.code === 'UNSUPPORTED') {
      setCameraBlocked(true)
      onCameraOff?.(err)
    }
  }

  const handleTorch = () => {
    if (cameraBlocked || !torchSupported) {
      setTorch((prev) => !prev)
      onNotify?.(cameraBlocked ? 'Camera is off' : torchSupported ? (torch ? 'Torch off' : 'Torch on') : 'Torch unavailable in browser')
      return
    }
    setTorch((prev) => !prev)
  }

  return (
    <div className="onb-shell pair-cam-shell">
      {cameraBlocked ? <div className="onb-scan-backdrop" /> : null}

      {!cameraBlocked ? (
        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }} aria-label="Camera QR scanner preview">
          <QrScanner
            inline
            showReticle={false}
            torch={torch}
            onTorchSupport={(sup) => setTorchSupported(sup)}
            onScan={onScan}
            onError={handleScannerError}
          />
        </div>
      ) : (
        <div
          role="status"
          style={{
            position: 'absolute',
            left: '50%',
            top: 215,
            transform: 'translateX(-50%)',
            width: 224,
            height: 190,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 8,
            zIndex: 5,
            padding: '0 12px',
          }}
        >
          <span
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              background: 'rgba(255,255,255,0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            aria-hidden="true"
          >
            <CameraOff size={20} strokeWidth={1.8} />
          </span>
          <p style={{ fontSize: 14, fontWeight: 600, color: '#fff' }}>Camera unavailable</p>
          <p style={{ fontSize: 12, lineHeight: 1.4, color: 'rgba(255,255,255,0.75)' }}>
            Use Enter code below to match your PC.
          </p>
        </div>
      )}

      <header className="pair-cam-topbar">
        <AppButton
          variant="plain"
          className="pair-cam-btn"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={20} strokeWidth={1.8} aria-hidden="true" />
        </AppButton>

        <h1 className="pair-cam-pill">Scan QR code</h1>

        <AppButton
          variant="plain"
          className="pair-cam-btn"
          aria-label="Help"
          onClick={onOpenHelp}
        >
          <HelpCircle size={20} strokeWidth={1.8} aria-hidden="true" />
        </AppButton>
      </header>

      <div className="pair-reticle-box" aria-hidden="true">
        <span className="pair-corner pair-corner--tl" />
        <span className="pair-corner pair-corner--tr" />
        <span className="pair-corner pair-corner--bl" />
        <span className="pair-corner pair-corner--br" />
      </div>

      {!cameraBlocked ? (
        <p
          style={{
            position: 'absolute',
            left: 20,
            right: 20,
            top: 448,
            textAlign: 'center',
            fontSize: 16,
            fontWeight: 600,
            color: '#fff',
            textShadow: '0 1px 6px rgba(0,0,0,0.75)',
            zIndex: 10,
            pointerEvents: 'none',
          }}
        >
          Point at the code on your PC
        </p>
      ) : null}

      <div className="pair-cam-sheet">
        <p className="pair-cam-instructions">
          1. Open Amethyst on your PC<br />
          2. Go to Settings, then Connect phone<br />
          3. Point this camera at the code
        </p>

        <div className="pair-cam-actions">
          <AppButton
            variant="plain"
            className="pair-cam-cta-white"
            onClick={onEnterCode}
          >
            Enter code
          </AppButton>

          <AppButton
            variant="plain"
            className={`pair-cam-cta-ghost${torch ? ' is-on' : ''}`}
            aria-pressed={torch}
            onClick={handleTorch}
          >
            <Flashlight size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>Torch</span>
          </AppButton>
        </div>
      </div>
    </div>
  )
}
