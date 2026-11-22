import React, { useState } from 'react'
import OnbAddModel from './OnbAddModel.jsx'
import OnbModelResult from './OnbModelResult.jsx'
import { GeminiSparkIcon, RealModelIcon } from './OnbIcons.jsx'
import { setSecureKey } from '../secureStorage.js'
import './onboarding.css'

export default function OnbModels({ onBack, onOpenHelp, onDone }) {
  const [providers, setProviders] = useState([
    { id: 'openai', name: 'OpenAI', color: '#10A37F', subtitle: '3 models available', connected: false },
    { id: 'anthropic', name: 'Anthropic', color: '#D97757', subtitle: 'Claude models', connected: false },
    { id: 'openrouter', name: 'OpenRouter', color: '#6366F1', subtitle: 'Many models, one key', connected: false },
    { id: 'groq', name: 'Groq', color: '#F55036', subtitle: 'Fast open models', connected: false },
    { id: 'custom', name: 'Custom endpoint', color: '#4B5563', isCustom: true, subtitle: 'Ollama, LM Studio or any URL', connected: false },
  ])

  const [activeProvider, setActiveProvider] = useState(null)
  const [sheetMode, setSheetMode] = useState(null) // 'add' | 'result' | null

  const handleOpenAdd = (p) => {
    setActiveProvider(p)
    setSheetMode('add')
  }

  const handleSaveProvider = async (providerData) => {
    try {
      await setSecureKey(`PROVIDER_${providerData.provider.toUpperCase()}_KEY`, providerData.apiKey)
    } catch {}

    setProviders((prev) =>
      prev.map((p) => (p.id === providerData.provider ? { ...p, connected: true } : p))
    )
    setSheetMode('result')
  }

  const handleResultDone = () => {
    setSheetMode(null)
    setActiveProvider(null)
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
            Step 4 of 4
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
          Chat models
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          Gemini is your default. Add others to chat with them.
        </p>

        {/* Models list */}
        <div
          className="onb-rise onb-grp"
          style={{
            marginTop: 20,
            padding: '0 16px',
            borderRadius: 22,
          }}
        >
          {/* Default Gemini Row */}
          <div
            className="onb-row"
            style={{ minHeight: 68, borderBottom: '1px solid #ECECF0' }}
          >
            <span
              style={{
                flex: 'none',
                width: 42,
                height: 42,
                borderRadius: 13,
                background: '#E4EDFC',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <GeminiSparkIcon size={24} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>Gemini 2.5 Flash</div>
              <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>Used for the Library</div>
            </div>
            <span
              style={{
                flex: 'none',
                padding: '3px 10px',
                borderRadius: 10,
                background: '#E4EDFC',
                color: '#0A55C4',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.04em',
              }}
            >
              DEFAULT
            </span>
          </div>

          {/* Providers */}
          {providers.map((p, idx) => (
            <div
              key={p.id}
              className="onb-row"
              style={{
                minHeight: 64,
                borderBottom: idx === providers.length - 1 ? 0 : '1px solid #ECECF0',
              }}
            >
              <span
                style={{
                  flex: 'none',
                  width: 42,
                  height: 42,
                  borderRadius: 13,
                  background: p.color || '#F2F2F7',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {p.isCustom ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="2" y="2" width="20" height="8" rx="2" />
                    <rect x="2" y="14" width="20" height="8" rx="2" />
                    <line x1="6" y1="6" x2="6.01" y2="6" />
                    <line x1="6" y1="18" x2="6.01" y2="18" />
                  </svg>
                ) : (
                  <RealModelIcon provider={p.id} size={20} color="#fff" />
                )}
              </span>
              <div style={{ flex: 1, minWidth: 0, paddingRight: 4 }}>
                <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>{p.name}</div>
                <div style={{ fontSize: 13, color: '#636366', marginTop: 1 }}>{p.subtitle}</div>
              </div>

              {p.connected ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#14703A', fontSize: 14, fontWeight: 700 }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                  Connected
                </span>
              ) : (
                <button
                  className="onb-tap"
                  style={{
                    color: '#0A55C4',
                    fontSize: 14,
                    fontWeight: 700,
                    background: 'transparent',
                    padding: '6px 10px',
                  }}
                  onClick={() => handleOpenAdd(p)}
                >
                  Add
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Tip Box */}
        <div
          style={{
            margin: '12px 0 0',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 14,
            background: '#E4EDFC',
            color: '#0A3F94',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8h.01M11 12h1v4h1" />
          </svg>
          <div style={{ flex: 1, fontSize: 13, lineHeight: '18px' }}>
            <b>Not sure where to start?</b> OpenRouter gives you many models with one key. Tap any row to add it.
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
          onClick={onDone}
        >
          Done
        </button>
      </div>

      {/* Add Model Provider Modal Sheet */}
      {sheetMode === 'add' && activeProvider && (
        <OnbAddModel
          provider={activeProvider}
          onSave={handleSaveProvider}
          onClose={() => setSheetMode(null)}
        />
      )}

      {/* Model Connected Success Modal Sheet */}
      {sheetMode === 'result' && activeProvider && (
        <OnbModelResult
          providerName={activeProvider.name}
          onDone={handleResultDone}
        />
      )}
    </div>
  )
}
