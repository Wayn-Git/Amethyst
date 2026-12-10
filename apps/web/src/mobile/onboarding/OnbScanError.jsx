import React from 'react'
import './onboarding.css'

export default function OnbScanError({ onBack, onOpenHelp, onScanAgain, onSetupPhone, errorMessage }) {
  return (
    <div className="onb-shell">
      <div className="onb-bg" />

      {/* Top Header */}
      <div
        style={{
          position: 'absolute',
          top: 'max(48px, calc(env(safe-area-inset-top, 24px) + 16px))',
          left: 20,
          right: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 10,
        }}
      >
        <button
          className="onb-glass"
          aria-label="Back"
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#151517',
          }}
          onClick={onBack}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: '#636366' }}>
            Step 1 of 2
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
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 3.5M12 17v.01" />
            </svg>
          </button>
        </div>
      </div>

      <div
        className="onb-content"
        style={{
          padding: 'max(116px, calc(env(safe-area-inset-top, 24px) + 72px)) 20px max(110px, calc(env(safe-area-inset-bottom, 24px) + 90px))',
        }}
      >
        <span
          style={{
            flex: 'none',
            width: 54,
            height: 54,
            borderRadius: 18,
            background: '#FDECEA',
            color: '#B3261E',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 4l9 16H3z" />
            <path d="M12 10v4M12 17v.01" />
          </svg>
        </span>

        <h1
          className="onb-rise"
          style={{
            margin: '20px 0 0',
            fontSize: 32,
            lineHeight: '37px',
            fontWeight: 800,
            letterSpacing: '-0.035em',
            color: '#151517',
          }}
        >
          Couldn't reach your computer
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          {errorMessage || "The code was read, but this phone couldn't connect. Check these and try again."}
        </p>

        {/* Diagnostic checklist */}
        <div
          className="onb-rise onb-grp"
          style={{
            margin: '22px 0 0',
            padding: '0 18px',
            borderRadius: 22,
          }}
        >
          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 9a14 14 0 0118 0M6 12.5a9.5 9.5 0 0112 0M9.5 16a4.5 4.5 0 015 0" />
                <circle cx="12" cy="19" r="0.8" fill="currentColor" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Same Wi-Fi</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }}>Both devices need the same network.</div>
            </div>
          </div>

          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="12" rx="2" />
                <path d="M8 20h8M12 16v4" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Amethyst is open on your PC</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }}>It must stay open while connecting.</div>
            </div>
          </div>

          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4" y="4" width="6" height="6" rx="1" />
                <rect x="14" y="4" width="6" height="6" rx="1" />
                <rect x="4" y="14" width="6" height="6" rx="1" />
                <path d="M14 14h3v3M20 14v.01M14 20h.01M17 20h3v-3" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Fresh code</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }}>Codes expire after 5 minutes.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Sticky Action Bar */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          padding: '0 20px max(24px, env(safe-area-inset-bottom, 16px))',
          background: 'linear-gradient(180deg, rgba(243,243,245,0) 0%, rgba(243,243,245,0.92) 30%, #EAEAEE 100%)',
          zIndex: 10,
        }}
      >
        <button
          className="onb-rise onb-tap"
          style={{
            width: '100%',
            height: 54,
            borderRadius: 16,
            background: '#0B5FD9',
            color: '#fff',
            fontSize: 17,
            fontWeight: 700,
          }}
          onClick={onScanAgain}
        >
          Scan again
        </button>

        <button
          className="onb-rise onb-tap"
          style={{
            width: '100%',
            height: 48,
            marginTop: 4,
            background: 'transparent',
            color: '#0A55C4',
            fontSize: 16,
            fontWeight: 600,
          }}
          onClick={onSetupPhone}
        >
          Set up on this phone instead
        </button>
      </div>
    </div>
  )
}

