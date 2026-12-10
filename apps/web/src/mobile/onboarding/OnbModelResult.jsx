import React from 'react'
import './onboarding.css'

export default function OnbModelResult({ providerName = 'Anthropic', models = [], onDone }) {
  const displayModels = models.length > 0 ? models : [
    { name: `${providerName} High Capability`, note: 'Most capable' },
    { name: `${providerName} Standard`, note: 'Balanced' },
    { name: `${providerName} Fast`, note: 'Fastest' },
  ]

  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onDone} />
      <div className="onb-sheet onb-rise">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 48 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              className="onb-pop"
              style={{
                flex: 'none',
                width: 28,
                height: 28,
                borderRadius: 28,
                background: '#14703A',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.025em', color: '#151517' }}>
              {providerName} connected
            </h2>
          </div>
          <button
            className="onb-glass onb-tap"
            aria-label="Close"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#151517',
            }}
            onClick={onDone}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div style={{ margin: '6px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          We found {displayModels.length} models. They will appear in chat.
        </div>

        <div style={{ marginTop: 8, padding: '0 14px', borderRadius: 18, background: '#fff', boxShadow: '0 0 0 1px #E3E3E8' }}>
          {displayModels.map((m, idx) => (
            <div
              key={idx}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                minHeight: 56,
                borderBottom: idx === displayModels.length - 1 ? 0 : '1px solid #ECECF0',
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 650, color: '#151517' }}>{m.name}</div>
                <div style={{ fontSize: 13, color: '#636366' }}>{m.note || 'Available'}</div>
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
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            </div>
          ))}
        </div>

        <button
          className="onb-rise onb-tap"
          style={{
            animationDelay: '0.15s',
            marginTop: 16,
            width: '100%',
            height: 56,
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
    </>
  )
}

