import React from 'react'
import { motion } from 'framer-motion'
import './onboarding.css'

export default function OnbWelcome({ onScanPc, onSetupPhone }) {
  return (
    <div className="onb-shell">
      <div className="onb-bg" />

      <div className="onb-content" style={{ padding: 'max(68px, calc(env(safe-area-inset-top, 24px) + 36px)) 20px max(28px, calc(env(safe-area-inset-bottom, 24px) + 12px))' }}>
        {/* Top Logo Badge */}
        <div
          style={{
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
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 4h12l4 6-10 11L2 10z" />
            <path d="M2 10h20M9 4l-2 6 5 11 5-11-2-6" />
          </svg>
        </div>

        {/* Headline & Subtitle */}
        <h1
          className="onb-rise"
          style={{
            margin: '24px 0 0',
            fontSize: 34,
            lineHeight: '39px',
            fontWeight: 800,
            letterSpacing: '-0.035em',
            color: '#151517',
          }}
        >
          Welcome to<br />Amethyst
        </h1>
        <p
          style={{
            margin: '10px 0 0',
            fontSize: 16,
            lineHeight: '23px',
            color: '#636366',
          }}
        >
          Everything you save, ask and plan, in one place.
        </p>

        {/* Choices at bottom */}
        <div style={{ marginTop: 'auto', paddingTop: 28 }}>
          {/* Card 1: Scan from your computer */}
          <motion.div
            className="onb-rise onb-tap"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: 16,
              borderRadius: 22,
              background: '#fff',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
              cursor: 'pointer',
            }}
            onClick={onScanPc}
          >
            <span
              style={{
                flex: 'none',
                width: 48,
                height: 48,
                borderRadius: 15,
                background: '#0B5FD9',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4" y="4" width="6" height="6" rx="1" />
                <rect x="14" y="4" width="6" height="6" rx="1" />
                <rect x="4" y="14" width="6" height="6" rx="1" />
                <path d="M14 14h3v3M20 14v.01M14 20h.01M17 20h3v-3" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.01em', color: '#151517' }}>
                  Scan from your computer
                </span>
              </div>
              <div style={{ marginTop: 2, fontSize: 14, lineHeight: '18px', color: '#636366' }}>
                Import your keys and accounts from your PC.
              </div>
              <div style={{ marginTop: 6 }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '2px 8px',
                    borderRadius: 7,
                    background: '#E4EDFC',
                    color: '#0A55C4',
                    fontSize: 10,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                  }}
                >
                  RECOMMENDED
                </span>
              </div>
            </div>
            <span style={{ color: '#8E8E93' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </motion.div>

          {/* Card 2: Set up on this phone */}
          <motion.div
            className="onb-rise onb-tap"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: 16,
              marginTop: 12,
              borderRadius: 22,
              background: '#fff',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 4px 14px rgba(0,0,0,0.05)',
              cursor: 'pointer',
            }}
            onClick={onSetupPhone}
          >
            <span
              style={{
                flex: 'none',
                width: 48,
                height: 48,
                borderRadius: 15,
                background: '#F2F2F7',
                color: '#3A3A3C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="7" y="3" width="10" height="18" rx="2.5" />
                <path d="M11 18h2" />
              </svg>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.01em', color: '#151517' }}>
                Set up on this phone
              </div>
              <div style={{ marginTop: 2, fontSize: 14, lineHeight: '18px', color: '#636366' }}>
                Add your own keys. Works without a computer.
              </div>
            </div>
            <span style={{ color: '#8E8E93' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </span>
          </motion.div>
        </div>

        {/* Security note */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            marginTop: 18,
            fontSize: 13,
            color: '#636366',
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 018 0v3" />
          </svg>
          Your keys stay on this phone.
        </div>
      </div>
    </div>
  )
}

