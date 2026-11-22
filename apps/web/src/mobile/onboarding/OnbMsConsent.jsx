import React from 'react'
import './onboarding.css'

export default function OnbMsConsent({ onAllow, onClose }) {
  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 42 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                background: '#fff',
                boxShadow: '0 0 0 1px #E3E3E8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, width: 16, height: 16 }}>
                <i style={{ background: '#F25022', borderRadius: 1 }} />
                <i style={{ background: '#7FBA00', borderRadius: 1 }} />
                <i style={{ background: '#00A4EF', borderRadius: 1 }} />
                <i style={{ background: '#FFB900', borderRadius: 1 }} />
              </span>
            </span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.025em', color: '#151517' }}>
              Microsoft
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

        <div style={{ margin: '6px 0 0', fontSize: 14, lineHeight: '20px', color: '#636366' }}>
          Amethyst would like to:
        </div>

        <div style={{ marginTop: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>Read your task lists</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>Create and complete tasks</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>Keep you signed in</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0', color: '#B3261E' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14, lineHeight: '19px' }}>Never mail, calendar or files</span>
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
          onClick={onAllow}
        >
          Allow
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

