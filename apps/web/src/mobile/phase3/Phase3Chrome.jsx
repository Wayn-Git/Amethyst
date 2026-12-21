import { useId } from 'react'
import { motion } from 'framer-motion'
import { ChevronLeft, ShieldAlert } from 'lucide-react'
import { siWhatsapp } from 'simple-icons'
import AppButton from '../../components/ui/AppButton.jsx'
import { M_SPRING_PILL } from '../motionTokens.js'

export function Phase3Header({ title, subtitle, onBack, rightAction = null, gradient = 'sheet' }) {
  const skyClass =
    gradient === 'files'
      ? 'm2-sky m2-sky--tasks'
      : 'm2-sky m2-sky--sheet'
  return { skyClass, header: (
    <header className="m2-header">
      <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onBack}>
        <ChevronLeft size={20} strokeWidth={1.8} />
      </AppButton>
      <div className="m3-header-center">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {rightAction || <span className="m3-header-spacer" aria-hidden="true" />}
    </header>
  ) }
}

export function Phase3SkyShell({ title, subtitle, onBack, rightAction = null, gradient = 'sheet', screenName, children, footer = null }) {
  const { skyClass, header } = Phase3Header({ title, subtitle, onBack, rightAction, gradient })
  return (
    <div className="m2-overlay" data-screen={screenName}>
      <div className={skyClass}>
        {header}
        <main className={`m2-scroll${gradient === 'sheet' ? ' m2-scroll--sheet' : ''} m2-scroll--overlay`}>
          {children}
        </main>
        {footer}
      </div>
    </div>
  )
}

export function Phase3Segmented({ options, value, onChange, label, pillLayoutId }) {
  const generatedId = useId()
  const pillId = pillLayoutId || generatedId
  return (
    <div className="m3-seg" role="tablist" aria-label={label}>
      {options.map((opt, idx) => {
        const active = opt.id === value
        return (
          <AppButton
            key={opt.id}
            variant="plain"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            className={`m3-seg-btn${active ? ' is-active' : ''}`}
            onClick={() => onChange(opt.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault()
                onChange(options[(idx + 1) % options.length].id)
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                onChange(options[(idx - 1 + options.length) % options.length].id)
              }
            }}
          >
            {active ? (
              <motion.span
                layoutId={pillId}
                className="m3-seg-active-bg"
                aria-hidden="true"
                transition={M_SPRING_PILL}
              />
            ) : null}
            <span className="m3-seg-label">{opt.label}</span>
          </AppButton>
        )
      })}
    </div>
  )
}

export function WhatsAppMark({ size = 15 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={`#${siWhatsapp.hex}`}
      role="img"
      aria-label="WhatsApp"
      style={{ flexShrink: 0 }}
    >
      <path d={siWhatsapp.path} />
    </svg>
  )
}

export function PermissionGateCard({ title, body, denied = false, onGrant, onOpenSettings }) {
  return (
    <div className="m3-banner m3-banner--warn" role="status">
      <ShieldAlert size={20} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
      <span className="m3-banner-copy">
        <b>{title}</b>
        <span>{body}</span>
      </span>
      <AppButton
        variant="plain"
        className="m3-row-trail"
        onClick={denied ? onOpenSettings : onGrant}
      >
        {denied ? 'Open settings' : 'Allow'}
      </AppButton>
    </div>
  )
}

