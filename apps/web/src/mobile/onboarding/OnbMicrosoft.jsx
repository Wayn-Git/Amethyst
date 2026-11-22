import React, { useState } from 'react'
import OnbMsConsent from './OnbMsConsent.jsx'
import { MicrosoftQuadIcon, MicrosoftToDoIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbMicrosoft({
  onBack,
  onOpenHelp,
  onSkip,
  onConnected,
}) {
  const [showConsent, setShowConsent] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connected, setConnected] = useState(false)

  const handleAllowConsent = async () => {
    setShowConsent(false)
    setConnecting(true)
    try {
      setConnected(true)
      onConnected?.({ connected: true })
    } catch {
      // fallback
    } finally {
      setConnecting(false)
    }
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
            Step 3 of 4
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
        <h1
          className="onb-rise"
          style={{
            margin: 0,
            fontSize: 32,
            lineHeight: '37px',
            fontWeight: 800,
            letterSpacing: '-0.035em',
            color: '#151517',
          }}
        >
          Connect To Do
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Sign in with Microsoft to see your tasks and check them off in the Tasks tab.
        </p>

        {/* Sign in button */}
        <div style={{ marginTop: 18 }}>
          {connected ? (
            <div
              className="onb-rise"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '13px 16px',
                borderRadius: 14,
                background: '#E4F5EA',
                color: '#14703A',
                fontSize: 15,
                fontWeight: 650,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
              <span>Signed in with Microsoft To Do</span>
            </div>
          ) : (
            <button
              className="onb-rise onb-tap"
              type="button"
              style={{
                width: '100%',
                height: 50,
                borderRadius: 14,
                border: '1px solid #D0D0D6',
                background: '#fff',
                color: '#151517',
                fontSize: 15,
                fontWeight: 650,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
              }}
              onClick={() => setShowConsent(true)}
            >
              <MicrosoftQuadIcon size={18} />
              <span>{connecting ? 'Connecting...' : 'Sign in with Microsoft'}</span>
            </button>
          )}
        </div>

        {/* Preview: Tasks tab */}
        <div
          className="onb-rise onb-grp"
          style={{
            marginTop: 16,
            padding: '4px 14px',
          }}
        >
          <div style={{ padding: '8px 0 4px', fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            Preview: Tasks tab
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0' }}>
            <span style={{ flex: 'none', width: 20, height: 20, borderRadius: 10, background: '#0B5FD9' }} />
            <span style={{ fontSize: 14, color: '#8E8E93', textDecoration: 'line-through' }}>Send invoice</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderBottom: '1px solid #ECECF0' }}>
            <span style={{ flex: 'none', width: 20, height: 20, borderRadius: 10, boxShadow: 'inset 0 0 0 1.5px #C9C9CF' }} />
            <span style={{ fontSize: 14, color: '#151517' }}>Book flights</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40 }}>
            <span style={{ flex: 'none', width: 20, height: 20, borderRadius: 10, boxShadow: 'inset 0 0 0 1.5px #C9C9CF' }} />
            <span style={{ fontSize: 14, color: '#151517' }}>Review the Library</span>
          </div>
        </div>

        {/* What Amethyst can do */}
        <div
          className="onb-rise onb-grp"
          style={{
            marginTop: 12,
            padding: '4px 14px',
          }}
        >
          <div style={{ padding: '8px 0 4px', fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            What Amethyst can do
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 38, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14 }}>Read your task lists</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 38, borderBottom: '1px solid #ECECF0', color: '#14703A' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14 }}>Add and complete tasks</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 38, color: '#B3261E' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            <span style={{ color: '#151517', fontSize: 14 }}>Never mail, calendar or files</span>
          </div>
        </div>

        {/* Disclaimer */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, margin: '10px 4px 0', fontSize: 13, lineHeight: '18px', color: '#636366' }}>
          <span style={{ flex: 'none', marginTop: 1, color: '#636366' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 018 0v3" />
            </svg>
          </span>
          <span>You sign in on Microsoft's own page. Amethyst never sees your password.</span>
        </div>
      </div>

      {/* Bottom Sticky Action Bar */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          padding: '0 16px max(24px, env(safe-area-inset-bottom, 16px))',
          background: 'linear-gradient(180deg, rgba(243,243,245,0) 0%, rgba(243,243,245,0.94) 30%, #EAEAEE 100%)',
          zIndex: 10,
        }}
      >
        <button
          className="onb-rise onb-tap"
          style={{
            width: '100%',
            height: 48,
            borderRadius: 14,
            border: 0,
            background: connected ? '#0B5FD9' : 'transparent',
            color: connected ? '#fff' : '#636366',
            fontSize: 16,
            fontWeight: 650,
          }}
          onClick={connected ? () => onConnected?.({ connected: true }) : onSkip}
        >
          {connected ? 'Continue' : 'Skip for now'}
        </button>
      </div>

      {/* Microsoft Consent Modal */}
      {showConsent && (
        <OnbMsConsent
          onAllow={handleAllowConsent}
          onDeny={() => setShowConsent(false)}
        />
      )}
    </div>
  )
}
