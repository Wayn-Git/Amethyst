import React, { useState } from 'react'
import { RealModelIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbAddModel({ provider, onSave, onClose }) {
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const providerName = provider?.name || 'Anthropic'
  const defaultUrl = provider?.defaultUrl || (
    provider?.id === 'anthropic'
      ? 'https://api.anthropic.com'
      : provider?.id === 'openai'
        ? 'https://api.openai.com/v1'
        : provider?.id === 'openrouter'
          ? 'https://openrouter.ai/api/v1'
          : provider?.id === 'groq'
            ? 'https://api.groq.com/openai/v1'
            : 'http://localhost:11434/v1'
  )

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

  const handleSave = async () => {
    if (!apiKey.trim() && provider?.id !== 'custom') {
      setErrorMsg('Please enter an API key.')
      return
    }

    setSaving(true)
    setErrorMsg('')

    try {
      await onSave?.({
        provider: provider?.id || 'anthropic',
        name: providerName,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || defaultUrl,
      })
    } catch (err) {
      setErrorMsg(err.message || 'Failed to connect provider.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 42 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                background: provider?.color || '#7a4a2b',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {provider?.isCustom ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="2" width="20" height="8" rx="2" />
                  <rect x="2" y="14" width="20" height="8" rx="2" />
                  <line x1="6" y1="6" x2="6.01" y2="6" />
                  <line x1="6" y1="18" x2="6.01" y2="18" />
                </svg>
              ) : (
                <RealModelIcon provider={provider?.id} size={16} color="#fff" />
              )}
            </span>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.025em', color: '#151517' }}>
              Add {providerName}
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

        {/* API Key */}
        <div style={{ marginTop: 12 }}>
          <div style={{ margin: '0 0 4px 4px', fontSize: 12, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            API key
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              height: 48,
              padding: '0 6px 0 14px',
              borderRadius: 12,
              background: '#fff',
              boxShadow: errorMsg ? 'inset 0 0 0 1.5px #B3261E' : '0 0 0 1px #E3E3E8',
              fontSize: 15,
            }}
          >
            <input
              type="password"
              placeholder="API key..."
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value)
                setErrorMsg('')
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
                height: 34,
                padding: '0 12px',
                borderRadius: 8,
                background: '#E4EDFC',
                color: '#0A55C4',
                fontSize: 14,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
              onClick={handlePaste}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="6" y="5" width="12" height="16" rx="2" />
                <path d="M9 5V4h6v1M9 11h6M9 15h4" />
              </svg>
              Paste
            </button>
          </div>
        </div>

        {errorMsg && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '6px 4px 0', fontSize: 13, color: '#B3261E', fontWeight: 600 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4l9 16H3z" />
              <path d="M12 10v4M12 17v.01" />
            </svg>
            {errorMsg}
          </div>
        )}

        {/* Base URL (Optional) */}
        <div style={{ marginTop: 10 }}>
          <div style={{ margin: '0 0 4px 4px', fontSize: 12, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', color: '#636366' }}>
            Base URL (optional)
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              height: 48,
              padding: '0 14px',
              borderRadius: 12,
              background: '#fff',
              boxShadow: '0 0 0 1px #E3E3E8',
              fontSize: 15,
            }}
          >
            <input
              type="text"
              placeholder={defaultUrl}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              style={{
                flex: 1,
                border: 0,
                outline: 'none',
                background: 'transparent',
                fontFamily: 'inherit',
                fontSize: 15,
                color: '#151517',
              }}
            />
          </div>
        </div>

        <button
          className="onb-rise onb-tap"
          disabled={saving}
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
          onClick={handleSave}
        >
          {saving ? 'Testing connection…' : 'Save and test'}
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

