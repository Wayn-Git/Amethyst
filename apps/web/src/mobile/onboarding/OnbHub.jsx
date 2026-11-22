import React from 'react'
import { motion } from 'framer-motion'
import { GoogleDriveIcon, MicrosoftToDoIcon, GeminiSparkIcon, RealModelIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbHub({
  geminiConfigured = false,
  driveConfigured = false,
  msConfigured = false,
  modelsCount = 0,
  onBack,
  onOpenHelp,
  onOpenGemini,
  onOpenDrive,
  onOpenMicrosoft,
  onOpenModels,
  onContinue,
}) {
  const requiredReadyCount = (geminiConfigured ? 1 : 0) + (driveConfigured ? 1 : 0)
  const canContinue = geminiConfigured && driveConfigured

  return (
    <div className="onb-shell">
      <div className="onb-bg" />

      {/* Top Header Buttons */}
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
            {requiredReadyCount} of 2 required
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
          padding: 'max(116px, calc(env(safe-area-inset-top, 24px) + 72px)) 0 max(110px, calc(env(safe-area-inset-bottom, 24px) + 90px))',
        }}
      >
        <div style={{ padding: '0 20px' }}>
          <h1
            className="onb-rise"
            style={{
              margin: 0,
              fontSize: 34,
              lineHeight: '38px',
              fontWeight: 800,
              letterSpacing: '-0.035em',
              color: '#151517',
            }}
          >
            Set up Amethyst
          </h1>
          <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
            Two things power the Library. Everything else is optional.
          </p>
        </div>

        {/* Required Section */}
        <div
          className="onb-lbl"
          style={{
            margin: '22px 20px 8px',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '0.07em',
            textTransform: 'uppercase',
            color: '#636366',
          }}
        >
          Required
        </div>
        <div
          className="onb-rise onb-grp"
          style={{
            margin: '0 16px',
            padding: '0 16px',
            borderRadius: 22,
            background: '#fff',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
          }}
        >
          {/* Gemini Key */}
          <div
            className="onb-row onb-tap"
            style={{ minHeight: 84, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            onClick={onOpenGemini}
          >
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 14,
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
              <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.01em', color: '#151517', whiteSpace: 'nowrap' }}>
                Gemini key
              </div>
              <div style={{ fontSize: 13, lineHeight: '18px', color: '#636366', marginTop: 2 }}>
                Summaries and the default model
              </div>
            </div>
            {geminiConfigured ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  background: '#14703A',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : (
              <span
                style={{
                  flex: 'none',
                  padding: '3px 8px',
                  borderRadius: 9,
                  background: '#FDECDD',
                  color: '#A8480E',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.02em',
                }}
              >
                REQUIRED
              </span>
            )}
            <span style={{ color: '#8E8E93', marginLeft: 2 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </div>

          {/* Google Drive */}
          <div
            className="onb-row onb-tap"
            style={{ minHeight: 84, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            onClick={onOpenDrive}
          >
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 14,
                background: '#fff',
                boxShadow: '0 0 0 1px rgba(0,0,0,0.08), 0 2px 6px rgba(0,0,0,0.04)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GoogleDriveIcon size={24} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.01em', color: '#151517', whiteSpace: 'nowrap' }}>
                Google Drive
              </div>
              <div style={{ fontSize: 13, lineHeight: '18px', color: '#636366', marginTop: 2 }}>
                Library sync through Composio
              </div>
            </div>
            {driveConfigured ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  background: '#14703A',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : (
              <span
                style={{
                  flex: 'none',
                  padding: '3px 8px',
                  borderRadius: 9,
                  background: '#FDECDD',
                  color: '#A8480E',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.02em',
                }}
              >
                REQUIRED
              </span>
            )}
            <span style={{ color: '#8E8E93', marginLeft: 2 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </div>
        </div>

        {/* Optional Section */}
        <div
          className="onb-lbl"
          style={{
            margin: '22px 20px 8px',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '0.07em',
            textTransform: 'uppercase',
            color: '#636366',
          }}
        >
          Optional
        </div>
        <div
          className="onb-rise onb-grp"
          style={{
            margin: '0 16px',
            padding: '0 16px',
            borderRadius: 22,
            background: '#fff',
            boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
          }}
        >
          {/* Microsoft To Do */}
          <div
            className="onb-row onb-tap"
            style={{ minHeight: 74, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            onClick={onOpenMicrosoft}
          >
            <MicrosoftToDoIcon size={44} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 650,
                  color: '#151517',
                  whiteSpace: 'nowrap',
                }}
              >
                Microsoft To Do
              </div>
              <div style={{ fontSize: 13, lineHeight: '18px', color: '#636366', marginTop: 2 }}>
                See your tasks in Amethyst
              </div>
            </div>
            {msConfigured ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  background: '#14703A',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : (
              <span
                style={{
                  flex: 'none',
                  padding: '3px 8px',
                  borderRadius: 9,
                  background: '#F2F2F7',
                  color: '#636366',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.02em',
                }}
              >
                OPTIONAL
              </span>
            )}
            <span style={{ color: '#8E8E93', marginLeft: 2 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </div>

          {/* Chat models */}
          <div
            className="onb-row onb-tap"
            style={{ minHeight: 74, display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer' }}
            onClick={onOpenModels}
          >
            <span
              style={{
                flex: 'none',
                width: 44,
                height: 44,
                borderRadius: 14,
                background: '#E4EDFC',
                color: '#0A55C4',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 5h16v11H9l-5 4z" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 650,
                  color: '#151517',
                  whiteSpace: 'nowrap',
                }}
              >
                Chat models
              </div>
              <div style={{ fontSize: 13, lineHeight: '18px', color: '#636366', marginTop: 2 }}>
                {modelsCount > 0 ? `${modelsCount} models added` : 'Add OpenAI, Claude & more'}
              </div>
            </div>
            {modelsCount > 0 ? (
              <span
                className="onb-pop"
                style={{
                  flex: 'none',
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  background: '#14703A',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : null}
            <span style={{ color: '#8E8E93', marginLeft: 2 }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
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
          disabled={!canContinue}
          style={{
            width: '100%',
            height: 54,
            borderRadius: 16,
            background: canContinue ? '#0B5FD9' : '#B7C6E2',
            color: '#fff',
            fontSize: 17,
            fontWeight: 700,
            cursor: canContinue ? 'pointer' : 'default',
            opacity: canContinue ? 1 : 0.85,
            transition: 'background 0.2s, opacity 0.2s',
          }}
          onClick={canContinue ? onContinue : undefined}
        >
          Continue
        </button>
        <div style={{ marginTop: 8, textAlign: 'center', fontSize: 13, color: '#636366' }}>
          {canContinue
            ? 'Ready to finish setup'
            : !geminiConfigured && !driveConfigured
              ? 'Add your Gemini key and Drive to continue'
              : !geminiConfigured
                ? 'Add your Gemini key to continue'
                : 'Add your Drive connection to continue'}
        </div>
      </div>
    </div>
  )
}
