import React, { useState } from 'react'
import QrScanner from '../../components/QrScanner.jsx'
import './onboarding.css'

export default function OnbScan({
  onScan,
  onClose,
  onOpenHelp,
  onEnterCode,
  onCameraOff,
}) {
  const [torch, setTorch] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)

  const handleScannerError = (err) => {
    if (err.code === 'PERMISSION_DENIED' || err.code === 'NO_CAMERA') {
      onCameraOff?.(err)
    }
  }

  return (
    <div className="onb-shell" style={{ background: '#08090B', color: '#fff' }}>
      <div className="onb-scan-backdrop" />

      {/* Camera Video Viewport with Center Reticle */}
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <QrScanner
          inline
          torch={torch}
          onTorchSupport={(sup) => setTorchSupported(sup)}
          onScan={onScan}
          onError={handleScannerError}
        />
      </div>

      {/* Top Header Controls */}
      <div
        style={{
          position: 'absolute',
          top: 'max(48px, calc(env(safe-area-inset-top, 24px) + 16px))',
          left: 20,
          right: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 20,
        }}
      >
        <button
          className="onb-glass"
          aria-label="Close"
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#151517',
          }}
          onClick={onClose}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        <span
          className="onb-glass-dark"
          style={{
            height: 38,
            padding: '0 16px',
            borderRadius: 19,
            color: '#fff',
            fontSize: 14,
            fontWeight: 650,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          Scan QR code
        </span>

        <button
          className="onb-glass"
          aria-label="Help"
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#151517',
          }}
          onClick={onOpenHelp}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 3.5M12 17v.01" />
          </svg>
        </button>
      </div>

      {/* Bottom Instructions Card */}
      <div
        className="onb-glass-dark"
        style={{
          position: 'absolute',
          left: 20,
          right: 20,
          bottom: 'max(24px, env(safe-area-inset-bottom, 16px))',
          padding: '16px 18px',
          borderRadius: 24,
          color: '#fff',
          zIndex: 20,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.65)' }}>
          On your computer
        </div>
        <div style={{ marginTop: 6, fontSize: 14, lineHeight: '21px', color: 'rgba(255,255,255,0.92)' }}>
          1. Open Amethyst on PC<br />
          2. Go to Settings &rarr; Connect phone<br />
          3. Point this camera at the code
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
          <button
            className="onb-glass onb-tap"
            style={{
              flex: 1,
              height: 52,
              borderRadius: 16,
              color: '#151517',
              fontSize: 15,
              fontWeight: 650,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
            onClick={onEnterCode}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="6" width="18" height="12" rx="2" />
              <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
            </svg>
            Enter code
          </button>

          <button
            className="onb-glass onb-tap"
            aria-label="Flashlight"
            style={{
              flex: 'none',
              width: 52,
              height: 52,
              borderRadius: 16,
              color: torch ? '#0B5FD9' : '#151517',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: torch ? '#E4EDFC' : undefined,
            }}
            onClick={() => setTorch((prev) => !prev)}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3h8v5l-2 3v10h-4V11L8 8z" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}
