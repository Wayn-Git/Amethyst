import React, { useEffect, useRef, useState } from 'react'
import { Check, KeyRound, Cloud, Wifi, Loader2 } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Connecting.dc.html: Sky header, 3-step import progress card,
   "This takes under a minute" info card, Cancel / Continue bottom bar. */
export default function OnbConnecting({
  pcName = 'Desktop PC',
  runPair,
  onBack,
  onCancel,
  onContinue,
  onPairFailed,
  onCompleteImport,
}) {
  // phase: 0 = waiting/connecting, 1 = importing keys, 2 = syncing library, 3 = done
  const [phase, setPhase] = useState(runPair ? 0 : 0)
  const [pairStatus, setPairStatus] = useState('Connecting')
  const cancelledRef = useRef(false)
  const onCompleteImportRef = useRef(onCompleteImport)
  const onPairFailedRef = useRef(onPairFailed)
  onCompleteImportRef.current = onCompleteImport
  onPairFailedRef.current = onPairFailed

  useEffect(() => {
    cancelledRef.current = false
    const controller = new AbortController()

    if (!runPair) {
      const t1 = setTimeout(() => setPhase(1), 650)
      const t2 = setTimeout(() => {
        setPhase(3)
        onCompleteImportRef.current?.()
      }, 1350)
      return () => {
        clearTimeout(t1)
        clearTimeout(t2)
      }
    }

    ;(async () => {
      try {
        const bundle = await runPair({
          signal: controller.signal,
          onStatusChange: (st) => {
            if (cancelledRef.current) return
            if (st === 'waiting_approval') setPairStatus('Approve on PC')
            else if (st === 'connecting') setPairStatus('Connecting')
          },
        })
        if (cancelledRef.current) return
        setPhase(1)
        setPhase(2)
        await Promise.resolve(onCompleteImportRef.current?.(bundle))
        if (cancelledRef.current) return
        setPhase(3)
      } catch (err) {
        if (cancelledRef.current || controller.signal.aborted) return
        onPairFailedRef.current?.(err)
      }
    })()

    return () => {
      cancelledRef.current = true
      controller.abort()
    }
  }, [runPair])

  const codeConfirmed = runPair ? phase >= 1 : true
  const keysDone = runPair ? phase >= 2 : phase >= 1
  const libraryDone = runPair ? phase >= 3 : phase >= 2

  return (
    <SkyShell
      title={libraryDone ? 'Connected' : 'Connecting'}
      subtitle={libraryDone ? `${pcName} ready` : 'Keep both devices awake'}
      onBack={onBack}
      footer={(
        <>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={() => {
              cancelledRef.current = true
              onCancel?.()
            }}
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
          trailing={codeConfirmed ? (
            <SkyCheckPill label="Code confirmed" />
          ) : (
            <span className="sky-row-meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={14} strokeWidth={1.8} className="onb-spin" aria-hidden="true" />
              {pairStatus}
            </span>
          )}
        />

        <SkyRow
          icon={<KeyRound size={18} strokeWidth={1.8} />}
          title="Importing keys and accounts"
          subtitle={keysDone ? '3 of 3' : (codeConfirmed ? '2 of 3' : '1 of 3')}
          trailing={keysDone ? (
            <SkyCheckPill label="Keys imported" />
          ) : (
            <span className="sky-row-meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {codeConfirmed ? <Loader2 size={14} strokeWidth={1.8} className="onb-spin" aria-hidden="true" /> : null}
              Waiting
            </span>
          )}
        />

        <SkyRow
          icon={<Cloud size={18} strokeWidth={1.8} />}
          title="Syncing Library"
          subtitle={libraryDone ? 'Ready' : (phase === 2 || (!runPair && phase === 1) ? 'Syncing' : 'Queued')}
          trailing={libraryDone ? (
            <SkyCheckPill label="Library synced" />
          ) : (
            <span className="sky-row-meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {(phase === 2 || (!runPair && phase === 1)) ? <Loader2 size={14} strokeWidth={1.8} className="onb-spin" aria-hidden="true" /> : null}
              {(phase === 2 || (!runPair && phase === 1)) ? 'Working' : 'Next'}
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
