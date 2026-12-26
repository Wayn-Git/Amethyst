import React from 'react'
import { siGooglegemini } from 'simple-icons'
import AiProviderIcon from '../../components/AiProviderIcon.jsx'

export function GoogleDriveIcon({ size = 24, className = '', style = {} }) {
  return (
    <svg width={size} height={size} viewBox="0 0 87.3 78" className={className} style={{ flexShrink: 0, ...style }} aria-hidden="true">
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.45z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44c-.8 1.35-1.2 2.9-1.2 4.45h27.45z" fill="#00ac47" />
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.35 1.2-2.9 1.2-4.45h-27.5l5.85 10.15z" fill="#ea4335" />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.45-1.2h-18.6c-1.55 0-3.1.4-4.45 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.45 1.2h50.8c1.55 0 3.1-.4 4.45-1.2z" fill="#2684fc" />
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.45z" fill="#ffba00" />
    </svg>
  )
}

export function MicrosoftToDoIcon({ size = 24, className = '', style = {} }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} style={{ flexShrink: 0, ...style }} aria-hidden="true">
      <defs>
        <linearGradient id="ms-todo-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2F7BFE" />
          <stop offset="100%" stopColor="#1C55D6" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill="url(#ms-todo-bg)" />
      <path d="M14 24.5L21 31.5L34 17" fill="none" stroke="#FFFFFF" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function MicrosoftQuadIcon({ size = 18, className = '', style = {} }) {
  return (
    <svg width={size} height={size} viewBox="0 0 21 21" className={className} style={{ flexShrink: 0, ...style }} aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  )
}

export function GeminiSparkIcon({ size = 20, className = '', style = {}, color = '#1D6EF5' }) {
  const path = siGooglegemini?.path
  if (path) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill={color} className={className} style={{ flexShrink: 0, ...style }} aria-hidden="true">
        <path d={path} />
      </svg>
    )
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} style={{ flexShrink: 0, ...style }} aria-hidden="true">
      <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
      <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
    </svg>
  )
}

export function RealModelIcon({ provider, size = 18, className = '', style = {}, color }) {
  const p = (provider || '').toLowerCase()
  if (p === 'gemini' || p === 'google') {
    return <GeminiSparkIcon size={size} className={className} style={style} color={color} />
  }

  return (
    <AiProviderIcon
      provider={p}
      size={size}
      color={color}
      className={className}
      style={{ flexShrink: 0, ...style }}
    />
  )
}
