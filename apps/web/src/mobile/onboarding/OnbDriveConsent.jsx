import React from 'react'
import './onboarding.css'

export default function OnbDriveConsent({ onApprove, onClose }) {
  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 42 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              style={{
                flex: 'none',
                width: 28,
                height: 28,
                borderRadius: 8,
                background: '#E4EDFC',
                color: '#0A55C4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 4h6l6 10-3 5H6l-3-5z" />
                <path d="M9 4l-6 10M15 4l6 10M6 19l3-5h12" />
              </svg>
            </span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.025em', color: '#151517' }}>
              Google Drive
            </h2>
          </div>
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

        <div style={{ marginTop: 6, fontSize: 14, lineHeight: '20px', color: '#636366' }}>
          Amethyst is asking Google for access to:
        </div>

        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>
              Files and folders Amethyst creates
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#B3261E' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>
              Your other files and folders
            </span>
          </div>
        </div>

        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#636366' }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 018 0v3" />
          </svg>
          You will approve on Google's own page next.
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
          onClick={onApprove}
        >
          Continue to Google
        </button>

        <button
          className="onb-rise onb-tap"
          style={{
            marginTop: 4,
            width: '100%',
            height: 42,
            background: 'transparent',
            color: '#636366',
            fontSize: 15,
            fontWeight: 600,
          }}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </>
  )
}

