import React from 'react'
import './onboarding.css'

export default function OnbCamera({ onBack, onOpenHelp, onEnterCode, onRetry }) {
  const handleOpenSettings = async () => {
    // Try to prompt camera again or open native app settings if capacitor available
    if (typeof window !== 'undefined' && window.Capacitor?.Plugins?.App) {
      try {
        // Some native wrappers allow opening settings
        onRetry?.()
        return
      } catch {}
    }
    onRetry?.()
  }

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
            background: '#F2F2F7',
            color: '#3A3A3C',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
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
          Camera access is off
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Amethyst needs the camera to read the code on your PC. Nothing is recorded or saved.
        </p>

        <div
          className="onb-rise"
          style={{
            margin: '22px 0 0',
            padding: '8px 18px',
            borderRadius: 22,
            background: '#fff',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ padding: '10px 0 2px', fontSize: 12, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            To turn it on
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }}>
            <span style={{ flex: 'none', width: 24, height: 24, borderRadius: 12, background: '#E4EDFC', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700 }}>
              1
            </span>
            <span style={{ fontSize: 14, lineHeight: '20px', color: '#151517' }}>Open Settings</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }}>
            <span style={{ flex: 'none', width: 24, height: 24, borderRadius: 12, background: '#E4EDFC', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700 }}>
              2
            </span>
            <span style={{ fontSize: 14, lineHeight: '20px', color: '#151517' }}>Tap Amethyst or Site permissions</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0' }}>
            <span style={{ flex: 'none', width: 24, height: 24, borderRadius: 12, background: '#E4EDFC', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700 }}>
              3
            </span>
            <span style={{ fontSize: 14, lineHeight: '20px', color: '#151517' }}>Turn on Camera</span>
          </div>
        </div>
      </div>

      {/* Bottom Buttons */}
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
          onClick={handleOpenSettings}
        >
          Try Camera Again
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
          onClick={onEnterCode}
        >
          Enter code instead
        </button>
      </div>
    </div>
  )
}

