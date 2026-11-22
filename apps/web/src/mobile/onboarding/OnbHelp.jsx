import React from 'react'
import './onboarding.css'

export default function OnbHelp({ onClose }) {
  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 42 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.025em', color: '#151517' }}>
            Help
          </h2>
          <button
            className="onb-glass onb-tap"
            aria-label="Close"
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#151517',
            }}
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div style={{ marginTop: 8, padding: '0 12px', borderRadius: 18, background: '#fff', boxShadow: '0 0 0 1px #E3E3E8' }}>
          {/* Where is QR code */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, borderBottom: '1px solid #ECECF0' }}>
            <span
              style={{
                flex: 'none',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4" y="4" width="6" height="6" rx="1" />
                <rect x="14" y="4" width="6" height="6" rx="1" />
                <rect x="4" y="14" width="6" height="6" rx="1" />
                <path d="M14 14h3v3M20 14v.01M14 20h.01M17 20h3v-3" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: '#151517' }}>Where is the QR code?</div>
              <div style={{ fontSize: 12, color: '#636366', marginTop: 1 }}>On your PC: Settings, then Connect phone</div>
            </div>
          </div>

          {/* Get Gemini Key */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, borderBottom: '1px solid #ECECF0' }}>
            <span
              style={{
                flex: 'none',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
                <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: '#151517' }}>Get a Gemini key</div>
              <div style={{ fontSize: 12, color: '#636366', marginTop: 1 }}>Free from Google AI Studio</div>
            </div>
          </div>

          {/* Get Composio Key */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, borderBottom: '1px solid #ECECF0' }}>
            <span
              style={{
                flex: 'none',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 4h6l6 10-3 5H6l-3-5z" />
                <path d="M9 4l-6 10M15 4l6 10M6 19l3-5h12" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: '#151517' }}>Get a Composio key</div>
              <div style={{ fontSize: 12, color: '#636366', marginTop: 1 }}>Needed to link Google Drive</div>
            </div>
          </div>

          {/* Using Amethyst without computer */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, borderBottom: '1px solid #ECECF0' }}>
            <span
              style={{
                flex: 'none',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="7" y="3" width="10" height="18" rx="2.5" />
                <path d="M11 18h2" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: '#151517' }}>Using Amethyst without a computer</div>
              <div style={{ fontSize: 12, color: '#636366', marginTop: 1 }}>Everything stays on this phone</div>
            </div>
          </div>

          {/* Contact support */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52 }}>
            <span
              style={{
                flex: 'none',
                width: 34,
                height: 34,
                borderRadius: 10,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 5h16v11H9l-5 4z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 650, color: '#151517' }}>Contact support</div>
              <div style={{ fontSize: 12, color: '#636366', marginTop: 1 }}>We usually reply within a day</div>
            </div>
          </div>
        </div>

        <button
          className="onb-rise onb-tap"
          style={{
            marginTop: 14,
            width: '100%',
            height: 48,
            borderRadius: 14,
            background: '#0B5FD9',
            color: '#fff',
            fontSize: 16,
            fontWeight: 700,
          }}
          onClick={onClose}
        >
          Close
        </button>
      </div>
    </>
  )
}

