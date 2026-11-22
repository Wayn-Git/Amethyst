import React from 'react'
import { GoogleDriveIcon, MicrosoftToDoIcon, GeminiSparkIcon, RealModelIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbAllSet({
  geminiReady = true,
  driveReady = false,
  msReady = false,
  modelsReady = true,
  onOpenHelp,
  onFinish,
}) {
  return (
    <div className="onb-shell">
      <div className="onb-bg" />

      {/* Top Header */}
      <div
        style={{
          position: 'absolute',
          top: 'max(48px, calc(env(safe-area-inset-top, 24px) + 16px))',
          right: 20,
          zIndex: 10,
        }}
      >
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

      <div
        className="onb-content"
        style={{
          padding: 'max(116px, calc(env(safe-area-inset-top, 24px) + 72px)) 20px max(110px, calc(env(safe-area-inset-bottom, 24px) + 90px))',
        }}
      >
        <span
          style={{
            flex: 'none',
            width: 58,
            height: 58,
            borderRadius: 18,
            background: '#0B5FD9',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 6px 16px rgba(11,95,217,0.24)',
          }}
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
          You're all set
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Amethyst is ready. Anything skipped can be added from Settings.
        </p>

        {/* Readiness card */}
        <div
          className="onb-rise onb-grp"
          style={{
            marginTop: 20,
            padding: '0 18px',
            borderRadius: 22,
          }}
        >
          {/* Gemini */}
          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#E4EDFC',
                color: '#0A55C4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GeminiSparkIcon size={22} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Gemini</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>Default model</div>
            </div>
            {geminiReady ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 24,
                  height: 24,
                  borderRadius: 12,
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
              <span style={{ flex: 'none', fontSize: 13, fontWeight: 600, color: '#636366' }}>Later</span>
            )}
          </div>

          {/* Google Drive */}
          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#fff',
                boxShadow: '0 0 0 1px rgba(0,0,0,0.08), 0 2px 4px rgba(0,0,0,0.04)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GoogleDriveIcon size={22} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Google Drive</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>Synced to Amethyst</div>
            </div>
            {driveReady ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 24,
                  height: 24,
                  borderRadius: 12,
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
              <span style={{ flex: 'none', fontSize: 13, fontWeight: 600, color: '#636366' }}>Later</span>
            )}
          </div>

          {/* Microsoft To Do */}
          <div className="onb-row" style={{ minHeight: 64 }}>
            <MicrosoftToDoIcon size={40} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Microsoft To Do</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>
                {msReady ? 'Connected' : 'Optional tasks sync'}
              </div>
            </div>
            {msReady ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 24,
                  height: 24,
                  borderRadius: 12,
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
              <span style={{ flex: 'none', fontSize: 13, fontWeight: 600, color: '#636366' }}>Later</span>
            )}
          </div>

          {/* Chat models */}
          <div className="onb-row" style={{ minHeight: 64 }}>
            <span
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#E4EDFC',
                color: '#0A55C4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 5h16v11H9l-5 4z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Chat models</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>
                {modelsReady ? 'Enabled' : 'Default models'}
              </div>
            </div>
            <span
              className="onb-pop"
              style={{
                flex: 'none',
                width: 24,
                height: 24,
                borderRadius: 12,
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
            fontSize: 17,
            fontWeight: 700,
          }}
          onClick={onFinish}
        >
          Open Amethyst
        </button>
      </div>
    </div>
  )
}
