import React from 'react'
import { Check, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyGroup, SkyRow, SkyCheckPill } from './SkyShell.jsx'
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
      <div className="onb-sheet onb-rise" role="dialog" aria-modal="true" aria-labelledby="model-result-title">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 44 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <SkyCheckPill label="Connected" />
            <h2 id="model-result-title" style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--onb-ink)' }}>
              {providerName} connected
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
            onClick={onDone}
          >
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </AppButton>
        </div>

        <p style={{ marginTop: 6, fontSize: 14, color: 'var(--onb-muted)' }}>
          {displayModels.length} models ready in chat.
        </p>

        <SkyGroup className="mt-3">
          {displayModels.map((m, idx) => (
            <SkyRow
              key={idx}
              icon={<Check size={16} strokeWidth={2} />}
              title={m.name}
              subtitle={m.note || 'Available'}
              trailing={<SkyCheckPill label="Available" />}
            />
          ))}
        </SkyGroup>

        <div style={{ marginTop: 14 }}>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            style={{ width: '100%' }}
            onClick={onDone}
          >
            Done
          </AppButton>
        </div>
      </div>
    </>
  )
}
