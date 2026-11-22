import React, { useState } from 'react'
import { setSecureKey } from '../secureStorage.js'
import { GoogleDriveIcon } from './OnbIcons.jsx'
import OnbDriveConsent from './OnbDriveConsent.jsx'
import './onboarding.css'

export default function OnbDrive({
  initialKey = '',
  onBack,
  onOpenHelp,
  onSaved,
}) {
  const [apiKey, setApiKey] = useState(initialKey)
  const [verifying, setVerifying] = useState(false)
  const [verified, setVerified] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [showConsent, setShowConsent] = useState(false)

  const handlePaste = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText()
        if (text) {
          setApiKey(text.trim())
          setErrorMsg('')
        }
      }
    } catch {}
  }

  const handleVerify = async () => {
    if (!apiKey.trim()) {
      setErrorMsg('Please enter your Composio API key.')
      return
    }
    setVerifying(true)
    setErrorMsg('')

    try {
      const isComposioKey = apiKey.startsWith('comp_') || apiKey.startsWith('ck_') || apiKey.startsWith('uak_') || apiKey.length >= 20
      if (!isComposioKey) {
        throw new Error("That key wasn't accepted. Check it and try again.")
      }

      await setSecureKey('COMPOSIO_API_KEY', apiKey.trim())
      setVerified(true)
    } catch (err) {
      setErrorMsg(err.message || "That key wasn't accepted. Check it and try again.")
    } finally {
      setVerifying(false)
    }
  }

  const handleConsentApproved = async () => {
    setShowConsent(false)
    await setSecureKey('COMPOSIO_API_KEY', apiKey.trim())
    await setSecureKey('SPIKE_DRIVE_FOLDER', 'amethyst-library')
    onSaved?.(apiKey.trim())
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
            Step 2 of 4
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
          Connect Google Drive
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Amethyst stores your saves in your own Google Drive.
        </p>

        {/* Input box */}
        <div style={{ marginTop: 20 }}>
          <div style={{ margin: '0 0 6px 2px', fontSize: 12, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            Composio API key
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 50,
              padding: '0 6px 0 14px',
              borderRadius: 14,
              background: '#fff',
              boxShadow: errorMsg ? 'inset 0 0 0 1.5px #B3261E' : '0 0 0 1px #E3E3E8',
            }}
          >
            <input
              type="password"
              placeholder="ck_..."
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value)
                setErrorMsg('')
                setVerified(false)
              }}
              style={{
                flex: 1,
                minWidth: 0,
                border: 0,
                outline: 'none',
                background: 'transparent',
                fontFamily: 'inherit',
                fontSize: 15,
                color: '#151517',
              }}
            />
            <button
              className="onb-rise onb-tap"
              type="button"
              style={{
                flex: 'none',
                height: 36,
                padding: '0 12px',
                borderRadius: 10,
                background: '#E4EDFC',
                color: '#0A55C4',
                fontSize: 14,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
              onClick={handlePaste}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="6" y="5" width="12" height="16" rx="2" />
                <path d="M9 5V4h6v1M9 11h6M9 15h4" />
              </svg>
              Paste
            </button>
          </div>
          {errorMsg && (
            <div style={{ marginTop: 6, fontSize: 13, color: '#B3261E', display: 'flex', alignItems: 'center', gap: 6 }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v4M12 16v.01" />
              </svg>
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Composio link card */}
        <div
          className="onb-rise"
          style={{
            marginTop: 18,
            padding: 14,
            borderRadius: 18,
            background: '#fff',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                flex: 'none',
                width: 38,
                height: 38,
                borderRadius: 12,
                background: '#F2F6FE',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GoogleDriveIcon size={20} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#151517' }}>Need a Composio key?</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>Sign up at composio.dev to link your Drive.</div>
            </div>
          </div>
          <a
            href="https://app.composio.dev/settings"
            target="_blank"
            rel="noopener noreferrer"
            className="onb-tap"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              height: 42,
              marginTop: 12,
              borderRadius: 12,
              background: '#F2F2F7',
              color: '#0A55C4',
              fontSize: 14,
              fontWeight: 650,
            }}
          >
            <span>Open Composio dashboard</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3" />
            </svg>
          </a>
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
        {verified ? (
          <button
            className="onb-rise onb-tap"
            style={{
              width: '100%',
              height: 50,
              borderRadius: 14,
              background: '#0B5FD9',
              color: '#fff',
              fontSize: 16,
              fontWeight: 700,
            }}
            onClick={() => setShowConsent(true)}
          >
            Grant Drive access
          </button>
        ) : (
          <button
            className="onb-rise onb-tap"
            disabled={!apiKey.trim() || verifying}
            style={{
              width: '100%',
              height: 50,
              borderRadius: 14,
              background: apiKey.trim() ? '#0B5FD9' : '#B7C6E2',
              color: '#fff',
              fontSize: 16,
              fontWeight: 700,
              cursor: apiKey.trim() ? 'pointer' : 'default',
              opacity: apiKey.trim() ? 1 : 0.85,
            }}
            onClick={handleVerify}
          >
            {verifying ? 'Checking key...' : 'Continue'}
          </button>
        )}
      </div>

      {/* Drive Consent Modal Sheet */}
      {showConsent && (
        <OnbDriveConsent
          onAllow={handleConsentApproved}
          onDeny={() => setShowConsent(false)}
        />
      )}
    </div>
  )
}
