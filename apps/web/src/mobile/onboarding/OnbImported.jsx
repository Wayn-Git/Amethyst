import React from 'react'
import { GoogleDriveIcon, MicrosoftToDoIcon, GeminiSparkIcon, RealModelIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbImported({
  pcName = "Your Computer",
  bundleData,
  onBack,
  onOpenHelp,
  onContinue,
  onSetupMicrosoft,
}) {
  const geminiReady = Boolean(
    bundleData?.llm?.api_key ||
    bundleData?.llm?.providers?.some((p) => p.provider === 'gemini') ||
    bundleData?.llm?.provider === 'gemini'
  )
  const driveReady = Boolean(bundleData?.composio?.api_key || bundleData?.drive?.root_folder_id)
  const modelsCount = bundleData?.llm?.providers?.length || (bundleData?.llm?.provider ? 1 : 0)
  const msReady = Boolean(bundleData?.microsoft?.token || bundleData?.microsoft?.connected)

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
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13, fontWeight: 650, color: '#636366' }}>
            Step 2 of 2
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
            width: 64,
            height: 64,
            borderRadius: 20,
            background: '#E4F5EA',
            color: '#14703A',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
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
          Connected to {pcName}
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Here is what came over. You can change any of it later.
        </p>

        {/* Imported items list */}
        <div
          className="onb-rise onb-grp"
          style={{
            marginTop: 22,
            padding: '0 16px',
            borderRadius: 22,
          }}
        >
          {/* Gemini */}
          <div className="onb-row" style={{ minHeight: 68 }}>
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 13,
                background: '#E4EDFC',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GeminiSparkIcon size={22} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Gemini key</div>
              <div style={{ fontSize: 13, color: '#14703A', marginTop: 2 }}>
                {geminiReady ? 'Imported. Default model is ready.' : 'Ready to use.'}
              </div>
            </div>
            <span
              className="onb-pop"
              style={{
                flex: 'none',
                width: 24,
                height: 24,
                borderRadius: 24,
                background: '#14703A',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>

          {/* Google Drive */}
          <div className="onb-row" style={{ minHeight: 68 }}>
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 13,
                background: '#FFFFFF',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06), inset 0 0 0 1px rgba(0,0,0,0.05)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GoogleDriveIcon size={24} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Google Drive</div>
              <div style={{ fontSize: 13, color: '#14703A', marginTop: 2 }}>
                {driveReady ? 'Connected to Amethyst Library' : 'Connected'}
              </div>
            </div>
            <span
              className="onb-pop"
              style={{
                flex: 'none',
                width: 24,
                height: 24,
                borderRadius: 24,
                background: '#14703A',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>

          {/* Models */}
          <div className="onb-row" style={{ minHeight: 68 }}>
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 13,
                background: '#E4EDFC',
                color: '#0A55C4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Chat models</div>
              <div style={{ fontSize: 13, color: '#14703A', marginTop: 2 }}>
                {modelsCount} model provider{modelsCount === 1 ? '' : 's'} imported
              </div>
            </div>
            <span
              className="onb-pop"
              style={{
                flex: 'none',
                width: 24,
                height: 24,
                borderRadius: 24,
                background: '#14703A',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>

          {/* Microsoft To Do */}
          <div className="onb-row" style={{ minHeight: 68 }}>
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 13,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <MicrosoftToDoIcon size={34} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Microsoft To Do</div>
              <div style={{ fontSize: 13, color: msReady ? '#14703A' : '#636366', marginTop: 2 }}>
                {msReady ? 'Connected' : 'Not set up on your PC'}
              </div>
            </div>
            {msReady ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 24,
                  height: 24,
                  borderRadius: 24,
                  background: '#14703A',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : (
              <button
                className="onb-tap"
                style={{
                  color: '#0A55C4',
                  fontSize: 15,
                  fontWeight: 700,
                  background: 'transparent',
                }}
                onClick={onSetupMicrosoft}
              >
                Connect
              </button>
            )}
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
          background: 'linear-gradient(180deg, rgba(243,243,245,0) 0%, rgba(243,243,245,0.94) 30%, #EAEAEE 100%)',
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
            fontSize: 16,
            fontWeight: 700,
          }}
          onClick={onContinue}
        >
          Continue
        </button>
      </div>
    </div>
  )
}
