import React from 'react'
import { Check, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { GoogleDriveIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbDriveConsent({ onApprove, onClose }) {
  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise" role="dialog" aria-modal="true" aria-labelledby="drive-consent-title">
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
              <GoogleDriveIcon size={18} />
            </span>
            <h2 id="drive-consent-title" style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--onb-ink)' }}>
              Google Drive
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
          Amethyst requests access only to:
        </p>

        <div className="sky-group" style={{ marginTop: 10 }}>
          <div className="sky-row">
            <span className="sky-badge" aria-hidden="true"><Check size={16} strokeWidth={2} /></span>
            <span className="sky-row-copy">
              <b className="sky-row-title">Files and folders Amethyst creates</b>
            </span>
          </div>
          <div className="sky-row">
            <span className="sky-badge" style={{ color: 'var(--onb-danger)' }} aria-hidden="true"><X size={16} strokeWidth={2} /></span>
            <span className="sky-row-copy">
              <b className="sky-row-title">Your other files and folders</b>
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
            onClick={onApprove}
          >
            Continue to Google
          </AppButton>
        </div>
      </div>
    </>
  )
}
