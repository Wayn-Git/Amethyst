import React from 'react'
import { ChevronLeft, HelpCircle, Check } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { AnimatedCheckSvg } from '../phase5/StatePrimitives.jsx'
import './onboarding.css'

export function SkyShell({
  title,
  subtitle,
  onBack,
  backLabel = 'Back',
  onOpenHelp,
  rightSlot = null,
  footer = null,
  children,
}) {
  return (
    <div className="onb-shell sky-shell">
      <header className="sky-header">
        {onBack ? (
          <AppButton
            variant="plain"
            className="sky-header-btn"
            aria-label={backLabel}
            onClick={onBack}
          >
            <ChevronLeft size={20} strokeWidth={1.8} aria-hidden="true" />
          </AppButton>
        ) : (
          <span className="sky-header-spacer" aria-hidden="true" />
        )}

        <div className="sky-header-title-wrap">
          <h1 className="sky-header-title">{title}</h1>
          {subtitle ? <p className="sky-header-sub">{subtitle}</p> : null}
        </div>

        {rightSlot ? (
          rightSlot
        ) : onOpenHelp ? (
          <AppButton
            variant="plain"
            className="sky-header-btn sky-header-btn--help"
            aria-label="Help"
            onClick={onOpenHelp}
          >
            <HelpCircle size={20} strokeWidth={1.8} aria-hidden="true" />
          </AppButton>
        ) : (
          <span className="sky-header-spacer" aria-hidden="true" />
        )}
      </header>

      <main className="sky-sheet">
        {children}
      </main>

      {footer ? <div className="sky-footer">{footer}</div> : null}
    </div>
  )
}

export function SkyGroup({ children, className = '' }) {
  return <div className={`sky-group ${className}`.trim()}>{children}</div>
}

export function SkyCheckPill({ label }) {
  return (
    <span className="sky-check-pill" aria-label={label || 'Done'}>
      <AnimatedCheckSvg size={14} strokeWidth={2.2} duration={0.24} />
    </span>
  )
}

export function SkyRow({
  icon,
  title,
  subtitle,
  dangerSubtitle = false,
  trailing,
  onClick,
  ariaLabel,
}) {
  const inner = (
    <>
      {icon ? <span className="sky-badge" aria-hidden="true">{icon}</span> : null}
      <span className="sky-row-copy">
        <b className="sky-row-title">{title}</b>
        {subtitle ? (
          <span className={`sky-row-sub${dangerSubtitle ? ' sky-row-sub--danger' : ''}`}>
            {subtitle}
          </span>
        ) : null}
      </span>
      {trailing}
    </>
  )

  if (onClick) {
    return (
      <AppButton
        variant="plain"
        className="sky-row-btn"
        aria-label={ariaLabel}
        onClick={onClick}
      >
        {inner}
      </AppButton>
    )
  }

  return <div className="sky-row">{inner}</div>
}

export function SkyInfoCard({ icon, title, body, tone = 'info', role = 'status' }) {
  const toneClass = tone === 'alert' ? ' sky-info--alert' : tone === 'success' ? ' sky-info--success' : ''
  return (
    <div className={`sky-info${toneClass}`} role={role}>
      {icon ? <span className="sky-info-icon" aria-hidden="true">{icon}</span> : null}
      <span>
        <b className="sky-info-title">{title}</b>
        {body ? <span className="sky-info-body">{body}</span> : null}
      </span>
    </div>
  )
}

export function SkyToast({ toast }) {
  if (!toast?.message) return null
  return (
    <div
      className="onb-toast"
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <Check size={16} strokeWidth={2.2} aria-hidden="true" />
      <span>{toast.message}</span>
    </div>
  )
}

