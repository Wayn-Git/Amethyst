import { useState, useEffect } from 'react'
import { getGeminiHealth } from '../../llmClient.js'

export default function GeminiHealthBanner({ onOpenSettings, onRescanQr }) {
  const [health, setHealth] = useState(() => getGeminiHealth())
  const [dismissedAt, setDismissedAt] = useState(null)

  useEffect(() => {
    const handleUpdate = (e) => {
      if (e.detail) setHealth(e.detail)
    }
    window.addEventListener('amethyst:llm:gemini-health', handleUpdate)
    return () => window.removeEventListener('amethyst:llm:gemini-health', handleUpdate)
  }, [])

  if (!health?.needsAttention) return null
  if (dismissedAt && health.lastError?.at && health.lastError.at <= dismissedAt) return null

  const errorTitle = health.lastError?.message || 'Gemini API key needs attention'
  const remediation =
    health.lastError?.remediation ||
    'Gemini is your primary library summarizer. Re-enter your key or re-scan your PC QR code to restore AI summaries.'

  return (
    <div
      style={{
        margin: '0 16px 14px',
        padding: '14px 16px',
        borderRadius: 20,
        background: 'linear-gradient(135deg, rgba(254, 243, 199, 0.95), rgba(253, 230, 138, 0.95))',
        border: '1px solid rgba(245, 158, 11, 0.4)',
        boxShadow: '0 2px 10px rgba(245, 158, 11, 0.12)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        position: 'relative',
        zIndex: 5,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              background: 'var(--warn)',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            !
          </div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#92400E', letterSpacing: '-0.01em' }}>
              {errorTitle}
            </div>
            <div style={{ fontSize: 11, fontWeight: 600, color: '#B45309', marginTop: 1 }}>
              Strict default for library summaries
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setDismissedAt(Date.now())}
          aria-label="Dismiss banner"
          style={{
            background: 'transparent',
            border: 0,
            color: '#B45309',
            fontSize: 16,
            fontWeight: 700,
            cursor: 'pointer',
            padding: 4,
            lineHeight: 1,
          }}
        >
          ✕
        </button>
      </div>

      <div style={{ fontSize: 12, lineHeight: '17px', color: '#78350F' }}>
        {remediation}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={onOpenSettings}
          style={{
            padding: '7px 14px',
            borderRadius: 12,
            background: '#D97706',
            color: '#FFFFFF',
            fontSize: 12,
            fontWeight: 700,
            border: 0,
            cursor: 'pointer',
            boxShadow: '0 1px 4px rgba(217, 119, 6, 0.3)',
          }}
        >
          Update Gemini Key
        </button>
        {onRescanQr && (
          <button
            type="button"
            onClick={onRescanQr}
            style={{
              padding: '7px 14px',
              borderRadius: 12,
              background: 'rgba(217, 119, 6, 0.15)',
              color: '#92400E',
              fontSize: 12,
              fontWeight: 700,
              border: '1px solid rgba(217, 119, 6, 0.3)',
              cursor: 'pointer',
            }}
          >
            Re-scan PC QR
          </button>
        )}
      </div>
    </div>
  )
}

