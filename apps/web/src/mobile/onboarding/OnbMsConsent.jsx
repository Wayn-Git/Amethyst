import React from 'react'
import { Check, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { MicrosoftQuadIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbMsConsent({ onAllow, onClose }) {
  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise" role="dialog" aria-modal="true" aria-labelledby="ms-consent-title">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 44 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 10,
                background: 'var(--onb-surface-2)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              aria-hidden="true"
            >
              <MicrosoftQuadIcon size={18} />
            </span>
            <h2 id="ms-consent-title" style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--onb-ink)' }}>
              Microsoft To Do
            </h2>
          </div>
          <AppButton
            variant="plain"
            aria-label="Close"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              background: 'var(--onb-ground)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--onb-ink)',
            }}
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </AppButton>
        </div>

        <p style={{ marginTop: 6, fontSize: 14, color: 'var(--onb-muted)' }}>
          Amethyst requests task scopes only:
        </p>

        <div className="sky-group" style={{ marginTop: 10 }}>
          <div className="sky-row">
            <span className="sky-badge" aria-hidden="true"><Check size={16} strokeWidth={2} /></span>
            <span className="sky-row-copy">
              <b className="sky-row-title">Read your task lists</b>
            </span>
          </div>
          <div className="sky-row">
            <span className="sky-badge" aria-hidden="true"><Check size={16} strokeWidth={2} /></span>
            <span className="sky-row-copy">
              <b className="sky-row-title">Create and complete tasks</b>
            </span>
          </div>
          <div className="sky-row">
            <span className="sky-badge" style={{ color: 'var(--onb-danger)' }} aria-hidden="true"><X size={16} strokeWidth={2} /></span>
            <span className="sky-row-copy">
              <b className="sky-row-title">Never mail, calendar or files</b>
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onClose}
          >
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onAllow}
          >
            Allow tasks
          </AppButton>
        </div>
      </div>
    </>
  )
}
