import React, { useEffect, useState } from 'react'
import { Check, KeyRound, Cloud, Wifi, Loader2 } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Connecting.dc.html: Sky header, 3-step deterministic import progress card,
   "This takes under a minute" info card, Cancel / Continue bottom bar. */
export default function OnbConnecting({
  pcName = 'Desktop PC',
  onBack,
  onCancel,
  onContinue,
  onCompleteImport,
}) {
  // phase: 0 = importing keys (2 of 3), 1 = syncing library, 2 = done
  const [phase, setPhase] = useState(0)

  useEffect(() => {
    const t1 = setTimeout(() => setPhase(1), 650)
    const t2 = setTimeout(() => {
      setPhase(2)
      onCompleteImport?.()
    }, 1350)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [onCompleteImport])

  const keysDone = phase >= 1
  const libraryDone = phase >= 2

  return (
    <SkyShell
      title="Connecting"
      subtitle="Keep both devices awake"
      onBack={onBack}
      footer={(
        <>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onCancel}
          >
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            disabled={!libraryDone}
            onClick={onContinue}
          >
            Continue
          </AppButton>
        </>
      )}
    >
      <SkyGroup>
        <SkyRow
          icon={<Check size={18} strokeWidth={1.8} />}
          title="Code confirmed"
          subtitle={pcName}
          trailing={<SkyCheckPill label="Code confirmed" />}
        />

        <SkyRow
          icon={<KeyRound size={18} strokeWidth={1.8} />}
          title="Importing keys and accounts"
          subtitle={keysDone ? '3 of 3' : '2 of 3'}
          trailing={keysDone ? (
            <SkyCheckPill label="Keys imported" />
          ) : (
            <span className="sky-row-meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={14} strokeWidth={1.8} className="onb-spin" aria-hidden="true" />
              Waiting
            </span>
          )}
        />

        <SkyRow
          icon={<Cloud size={18} strokeWidth={1.8} />}
          title="Syncing Library"
          subtitle={libraryDone ? 'Ready' : phase === 1 ? 'Syncing' : 'Queued'}
          trailing={libraryDone ? (
            <SkyCheckPill label="Library synced" />
          ) : (
            <span className="sky-row-meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {phase === 1 ? <Loader2 size={14} strokeWidth={1.8} className="onb-spin" aria-hidden="true" /> : null}
              {phase === 1 ? 'Working' : 'Next'}
            </span>
          )}
        />
      </SkyGroup>

      <SkyInfoCard
        icon={<Wifi size={20} strokeWidth={1.8} />}
        title="This takes under a minute"
        body="You can leave this screen open."
      />

      <div className="sky-spacer" />
    </SkyShell>
  )
}

