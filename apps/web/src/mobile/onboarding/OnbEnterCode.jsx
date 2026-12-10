import React, { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../../api.js'
import { saveBundle } from '../bundle.js'
import { saveIdentity } from '../../lib/credentials.js'
import './onboarding.css'

export default function OnbEnterCode({
  onBack,
  onOpenHelp,
  onScanCode,
  onPaired,
  onSetupPhone,
}) {
  const [code, setCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [waitingApproval, setWaitingApproval] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const inputRef = useRef(null)
  const pollTimerRef = useRef(null)

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => stopPolling()
  }, [stopPolling])

  useEffect(() => {
    // Focus the hidden input to bring up numeric keyboard on mobile
    inputRef.current?.focus()
  }, [])

  const handleChange = (e) => {
    const raw = e.target.value.replace(/\D/g, '').slice(0, 6)
    setCode(raw)
    setErrorMessage('')
  }

  const handleConnect = async () => {
    if (code.length !== 6 || submitting || waitingApproval) return
    setSubmitting(true)
    setErrorMessage('')

    try {
      const res = await api.claimPairingCode(code, 'Mobile Companion')
      if (res.status === 'waiting_approval' || res.ok) {
        setWaitingApproval(true)
        // Poll for approval on PC
        pollTimerRef.current = setInterval(async () => {
          try {
            const st = await api.getPairingCodeStatus(code)
            if (st.status === 'approved' && st.bundle) {
              stopPolling()
              await saveBundle(st.bundle)
              const matchedHost = st.bundle.hosts?.[0] || ''
              const apiPort = st.bundle.api_port || 8000
              const computedHost = matchedHost
                ? matchedHost.startsWith('http')
                  ? matchedHost
                  : `http://${matchedHost}:${apiPort}`
                : ''

              await saveIdentity({
                deviceId: st.bundle.device_id,
                token: st.bundle.token,
                hostUrl: computedHost,
                name: 'Paired Phone',
                permissions: { library: true, agent: true, terminal: true, pc: true },
              })
              onPaired?.(st.bundle)
            } else if (st.status === 'expired' || st.status === 'invalid') {
              stopPolling()
              setWaitingApproval(false)
              setSubmitting(false)
              setErrorMessage('Pairing window closed or expired. Please generate a new code on your PC.')
            } else if (st.status === 'denied') {
              stopPolling()
              setWaitingApproval(false)
              setSubmitting(false)
              setErrorMessage('Pairing was denied on your PC.')
            }
          } catch {
            // Keep polling
          }
        }, 1000)
      } else {
        setSubmitting(false)
        setErrorMessage(res.error || res.message || 'Invalid code. Check the code on your PC and try again.')
      }
    } catch (err) {
      setSubmitting(false)
      setErrorMessage(err.message || 'Could not reach computer. Make sure both devices are on the same Wi-Fi.')
    }
  }

  return (
    <div className="onb-shell" onClick={() => inputRef.current?.focus()}>
      <div className="onb-bg" />

      {/* Hidden real input for mobile keyboard */}
      <input
        ref={inputRef}
        type="tel"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={6}
        value={code}
        onChange={handleChange}
        style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 0, height: 0 }}
      />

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
          Enter code
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 16, lineHeight: '22px', color: '#636366' }}>
          On your PC, open Settings, then Connect phone. Type the 6-digit code shown there.
        </p>

        {/* 6 Digit Input Boxes */}
        <div style={{ display: 'flex', gap: 8, padding: '24px 0 0' }}>
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const digit = code[idx] || ''
            const isActive = code.length === idx
            return (
              <div
                key={idx}
                style={{
                  flex: 1,
                  height: 58,
                  borderRadius: 14,
                  background: '#fff',
                  boxShadow: isActive
                    ? 'inset 0 0 0 2px #0B5FD9'
                    : '0 0 0 1px #E3E3E8',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 24,
                  fontWeight: 700,
                  color: '#151517',
                }}
              >
                {digit ? (
                  digit
                ) : isActive ? (
                  <span
                    style={{
                      width: 2,
                      height: 24,
                      background: '#0B5FD9',
                      display: 'inline-block',
                      animation: 'onb-rise 0.8s infinite alternate',
                    }}
                  />
                ) : null}
              </div>
            )
          })}
        </div>

        {/* Status / Error feedback */}
        {waitingApproval ? (
          <div
            className="onb-rise"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginTop: 16,
              padding: '12px 14px',
              borderRadius: 14,
              background: '#E4EDFC',
              color: '#0A55C4',
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            <span
              style={{
                width: 14,
                height: 14,
                border: '2px solid #0A55C4',
                borderTopColor: 'transparent',
                borderRadius: '50%',
                display: 'inline-block',
                animation: 'spin 0.8s linear infinite',
              }}
            />
            Code verified. Please approve the connection on your PC.
          </div>
        ) : errorMessage ? (
          <div
            className="onb-rise"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 14,
              fontSize: 14,
              color: '#B3261E',
              fontWeight: 600,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 4l9 16H3z" />
              <path d="M12 10v4M12 17v.01" />
            </svg>
            {errorMessage}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '14px 4px 0', fontSize: 14, color: '#636366' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 018 0v3" />
            </svg>
            Codes expire after 5 minutes.
          </div>
        )}
      </div>

      {/* Bottom Actions */}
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
          disabled={code.length !== 6 || submitting || waitingApproval}
          style={{
            width: '100%',
            height: 54,
            borderRadius: 16,
            background: code.length === 6 && !submitting && !waitingApproval ? '#0B5FD9' : '#B7C6E2',
            color: '#fff',
            fontSize: 17,
            fontWeight: 700,
            cursor: code.length === 6 ? 'pointer' : 'default',
          }}
          onClick={handleConnect}
        >
          {waitingApproval ? 'Waiting for PC approval…' : submitting ? 'Connecting…' : 'Connect'}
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
          onClick={onScanCode}
        >
          Scan QR code instead
        </button>
      </div>
    </div>
  )
}

