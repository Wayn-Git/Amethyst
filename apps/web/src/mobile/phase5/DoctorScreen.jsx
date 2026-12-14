import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Bluetooth,
  Cloud,
  Power,
  ShieldCheck,
  Usb,
  Wifi,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { isLiveBackendAvailable, runLiveDoctorProbes } from '../liveBridge.js'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { AnimatedCheckSvg } from './StatePrimitives.jsx'
import {
  DOCTOR_CACHE_TTL_MS,
  DOCTOR_CHECK_TIMEOUT_MS,
  DOCTOR_TOTAL_BUDGET_MS,
  evaluateDoctorChecks,
  formatRelativeTimestamp,
  runDoctorCheckWithTimeout,
  summarizeDoctorChecks,
} from './phase5Data.js'
import { getSheetVariants, M_EASE_OUT } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

function CheckIcon({ id }) {
  if (id === 'localNetwork') return <Wifi size={18} strokeWidth={1.8} />
  if (id === 'encryption') return <ShieldCheck size={18} strokeWidth={1.8} />
  if (id === 'battery') return <Power size={18} strokeWidth={1.8} />
  if (id === 'usb') return <Usb size={18} strokeWidth={1.8} />
  if (id === 'bluetooth') return <Bluetooth size={18} strokeWidth={1.8} />
  return <Cloud size={18} strokeWidth={1.8} />
}

export default function DoctorScreen({
  pcConnected,
  networkOnline = true,
  transport = 'direct',
  doctorState,
  onUpdateDoctor,
  onBack,
  onOpenRoute,
  onReconnect,
  onToast,
  reducedMotion = false,
}) {
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(Boolean(doctorState?.paused))
  const [checks, setChecks] = useState(() =>
    Array.isArray(doctorState?.checks) && doctorState.checks.length > 0
      ? doctorState.checks
      : evaluateDoctorChecks({ pcConnected, networkOnline, transport, doctorState })
  )
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const [tlsSheetOpen, setTlsSheetOpen] = useState(false)
  const [relaySheetOpen, setRelaySheetOpen] = useState(false)
  const [relayConnecting, setRelayConnecting] = useState(false)
  const [btInfoOpen, setBtInfoOpen] = useState(false)
  const abortRef = useRef(null)
  const mountedRef = useRef(true)

  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(
    tlsSheetOpen || (relaySheetOpen && !relayConnecting) || btInfoOpen,
    () => {
      setTlsSheetOpen(false)
      if (!relayConnecting) setRelaySheetOpen(false)
      setBtInfoOpen(false)
    }
  )

  const runChecks = useCallback(async (overrideDoctor = null) => {
    const activeDoc = overrideDoctor || doctorState
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setRunning(true)
    setPaused(false)
    setChecks((prev) => prev.map((c) => ({ ...c, status: 'running' })))

    const budgetTimer = setTimeout(() => {
      controller.abort()
    }, DOCTOR_TOTAL_BUDGET_MS)

    let measuredTransport = transport
    let measuredConnected = pcConnected
    let measuredLatency = null
    let measuredHttps = false
    if (isLiveBackendAvailable()) {
      const liveProbe = await runLiveDoctorProbes().catch(() => null)
      if (liveProbe) {
        measuredConnected = Boolean(liveProbe.pingOk)
        measuredTransport = liveProbe.transport && liveProbe.transport !== 'offline' ? liveProbe.transport : transport
        measuredLatency = typeof liveProbe.latencyMs === 'number' && liveProbe.latencyMs >= 0 ? liveProbe.latencyMs : null
        measuredHttps = Boolean(liveProbe.isHttps)
      }
    }

    const measured = evaluateDoctorChecks({
      pcConnected: measuredConnected,
      networkOnline,
      transport: measuredTransport,
      doctorState: activeDoc,
      now: Date.now(),
    }).map((item) => {
      if (item.id === 'localNetwork' && measuredLatency !== null && measuredConnected) {
        return { ...item, detail: `${measuredTransport === 'relay' ? 'Relay' : 'Direct'} · ${measuredLatency} ms` }
      }
      if (item.id === 'encryption' && measuredConnected) {
        return { ...item, detail: measuredHttps ? 'TLS encrypted' : 'Local HTTP (paired token)' }
      }
      return item
    })

    const tasks = measured.map((item) =>
      runDoctorCheckWithTimeout(
        () => Promise.resolve(item),
        DOCTOR_CHECK_TIMEOUT_MS,
        controller.signal
      )
    )

    const outcomes = await Promise.all(tasks)
    clearTimeout(budgetTimer)

    if (!mountedRef.current || controller.signal.aborted) {
      setRunning(false)
      setPaused(true)
      onUpdateDoctor?.({ paused: true })
      return null
    }

    const nextChecks = outcomes.map((o, idx) => {
      if (o.timedOut || !o.result) {
        return {
          ...measured[idx],
          status: 'unknown',
          detail: 'Timed out',
          action: { label: 'Try again', kind: 'rerun' },
        }
      }
      return o.result
    })

    const finishedAt = Date.now()
    setChecks(nextChecks)
    setRunning(false)
    setPaused(false)
    onUpdateDoctor?.({
      lastRunAt: finishedAt,
      paused: false,
      checks: nextChecks,
    })

    const summary = summarizeDoctorChecks(nextChecks, { networkOnline, pcConnected })
    const failedLabels = nextChecks
      .filter((c) => c.status === 'fail' || c.status === 'warn')
      .map((c) => `${c.label}: ${c.detail}`)
    setLiveAnnouncement(
      failedLabels.length > 0 ? `${summary}. ${failedLabels.join('. ')}` : summary
    )
    return nextChecks
  }, [doctorState, networkOnline, onUpdateDoctor, pcConnected, transport])

  // Run checks on entry only if cache is older than 30s; cancel if app backgrounds.
  useEffect(() => {
    mountedRef.current = true
    const age = doctorState?.lastRunAt ? Date.now() - doctorState.lastRunAt : Infinity
    if (age >= DOCTOR_CACHE_TTL_MS) {
      runChecks()
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && abortRef.current) {
        abortRef.current.abort()
        setRunning(false)
        setPaused(true)
        onUpdateDoctor?.({ paused: true })
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      mountedRef.current = false
      document.removeEventListener('visibilitychange', onVisibility)
      abortRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const lastCheckedTs = doctorState?.lastRunAt
  const subtitle = running
    ? 'Checking connection'
    : paused
      ? 'Check paused'
      : formatRelativeTimestamp(lastCheckedTs)

  const handleRowAction = (check) => {
    const act = check.action
    if (!act) return
    if (act.route) {
      onOpenRoute(act.route)
      return
    }
    if (act.kind === 'tls-details') {
      setTlsSheetOpen(true)
      return
    }
    if (act.kind === 'open-battery-settings') {
      onUpdateDoctor({ batteryMode: 'unrestricted' })
      onToast({ message: 'Battery optimization set to Unrestricted', tone: 'success' })
      runChecks({ ...doctorState, batteryMode: 'unrestricted' })
      return
    }
    if (act.kind === 'authorise-usb') {
      onUpdateDoctor({ usbState: 'authorized' })
      onToast({ message: 'USB debugging authorised', tone: 'success' })
      runChecks({ ...doctorState, usbState: 'authorized' })
      return
    }
    if (act.kind === 'bt-why') {
      setBtInfoOpen(true)
      return
    }
    if (act.kind === 'bt-pair') {
      onUpdateDoctor({ bluetoothOn: true, bluetoothPaired: true })
      onToast({ message: 'Bluetooth fallback paired', tone: 'success' })
      runChecks({ ...doctorState, bluetoothOn: true, bluetoothPaired: true })
      return
    }
    if (act.kind === 'rerun') {
      runChecks()
      return
    }
    if (check.id === 'localNetwork' && act.label === 'Reconnect') {
      onReconnect?.()
    }
  }

  const handleConfirmRelay = () => {
    if (relayConnecting) return
    setRelayConnecting(true)
    setTimeout(() => {
      if (!mountedRef.current) return
      setRelayConnecting(false)
      if (!networkOnline) {
        onUpdateDoctor({ relayEnabled: false })
        setRelaySheetOpen(false)
        onToast({
          message: 'Mobile data relay unavailable',
          detail: 'Offline — switched back off',
          tone: 'error',
        })
        runChecks({ ...doctorState, relayEnabled: false })
        return
      }
      const nextDoc = { ...doctorState, relayEnabled: true }
      onUpdateDoctor(nextDoc)
      setRelaySheetOpen(false)
      onToast({ message: 'Mobile data relay enabled', tone: 'success' })
      runChecks(nextDoc)
    }, 320)
  }

  const renderTrailingStatus = (check) => {
    if (check.id === 'relay') {
      const relayDisabled = !doctorState?.relayAvailable
      return (
        <Phase2Switch
          label="Mobile data relay"
          checked={Boolean(doctorState?.relayEnabled) && !relayDisabled}
          disabled={relayDisabled || running}
          onToggle={(nextVal) => {
            if (relayDisabled) {
              onToast({ message: 'Relay is not available on this network', tone: 'error' })
              return
            }
            if (nextVal) {
              setRelaySheetOpen(true)
            } else {
              const nextDoc = { ...doctorState, relayEnabled: false }
              onUpdateDoctor(nextDoc)
              onToast({ message: 'Mobile data relay turned off', tone: 'neutral' })
              runChecks(nextDoc)
            }
          }}
        />
      )
    }

    if (check.status === 'running') {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="m5-spinner" aria-hidden="true" />
          <span className="m4-sr-only">Checking</span>
        </span>
      )
    }

    if (check.action && check.action.label !== 'Details' && check.status !== 'pass') {
      return (
        <AppButton
          variant="plain"
          className="m5-row-trail"
          aria-label={`${check.action.label} — ${check.label}`}
          onClick={() => handleRowAction(check)}
        >
          {check.action.label}
        </AppButton>
      )
    }

    return (
      <motion.span
        key={`${check.id}:${check.status}`}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reducedMotion ? 0.01 : 0.16, ease: M_EASE_OUT }}
      >
        {check.action?.kind === 'tls-details' && (
          <AppButton
            variant="plain"
            className="m5-row-trail"
            aria-label={`Details — ${check.label}`}
            onClick={() => handleRowAction(check)}
          >
            Details
          </AppButton>
        )}
        {check.status === 'pass' ? (
          <span className="m5-doc-check" aria-label="Passed">
            <AnimatedCheckSvg size={15} color="#0A7A3D" duration={0.24} reducedMotion={reducedMotion} />
          </span>
        ) : check.status === 'warn' ? (
          <span className="m5-doc-warn" aria-label="Warning">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
          </span>
        ) : check.status === 'fail' ? (
          <span className="m5-doc-fail" aria-label="Failed">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
          </span>
        ) : check.status === 'unknown' ? (
          <span className="m5-row-trail m5-row-trail--muted">Unknown</span>
        ) : null}
      </motion.span>
    )
  }

  return (
    <Phase3SkyShell
      title="Connection doctor"
      subtitle={
        <time dateTime={lastCheckedTs ? new Date(lastCheckedTs).toISOString() : undefined}>
          {subtitle}
        </time>
      }
      onBack={onBack}
      screenName="doctor"
      footer={(
        <div className="m3-bottom-bar" style={{ width: '100%', padding: '10px 16px 20px' }}>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={running}
            onClick={() => runChecks()}
          >
            {running ? (
              <>
                <span className="m5-spinner m5-spinner--light" aria-hidden="true" />
                <span>Checking</span>
              </>
            ) : (
              'Run again'
            )}
          </AppButton>
        </div>
      )}
    >
      <div className="m4-sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      <div className="m2-group m3-group" role="list" aria-label="Connection checks">
        {checks.map((check) => {
          const isRelayUnavailable = check.id === 'relay' && !doctorState?.relayAvailable
          return (
            <div key={check.id} className="m2-row" role="listitem">
              <span className="m2-row-ic" aria-hidden="true">
                <CheckIcon id={check.id} />
              </span>
              <span className="m2-row-copy">
                <b>{check.label}</b>
                <span style={{ whiteSpace: 'normal', lineHeight: 1.35 }}>
                  {isRelayUnavailable
                    ? 'Relay is not available on this network'
                    : check.status === 'running'
                      ? 'Checking…'
                      : check.detail}
                </span>
              </span>
              {renderTrailingStatus(check)}
            </div>
          )
        })}
      </div>

      <AnimatePresence>
        {tlsSheetOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Encryption details"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setTlsSheetOpen(false)}
          >
            <motion.div
              className="m3-modal-sheet"
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="onb-sheet-handle" aria-hidden="true" />
              <h2 className="m2-section-h2">Encryption details</h2>
              <div className="m5-facts-list">
                <div className="m5-facts-row">
                  <span>Protocol</span>
                  <span>{doctorState?.tlsProtocol || 'TLS 1.3'}</span>
                </div>
                <div className="m5-facts-row">
                  <span>Cipher suite</span>
                  <span>{doctorState?.tlsCipher || 'TLS_AES_256_GCM_SHA384'}</span>
                </div>
                <div className="m5-facts-row">
                  <span>Certificate</span>
                  <span>{doctorState?.tlsIssuer || 'Amethyst Local Device CA'}</span>
                </div>
              </div>
              <p className="m5-sheet-note">
                Keys and device tokens stay in your phone keystore and are never shown here.
              </p>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setTlsSheetOpen(false)}>
                Done
              </AppButton>
            </motion.div>
          </motion.div>
        )}

        {relaySheetOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="m5-relay-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => (!relayConnecting ? setRelaySheetOpen(false) : null)}
          >
            <motion.div
              className="m3-modal-sheet"
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="onb-sheet-handle" aria-hidden="true" />
              <h2 id="m5-relay-title" className="m2-section-h2">
                Use mobile data relay?
              </h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                Traffic will leave your local network and may use carrier data. It is slower and less private than a direct connection.
              </p>
              <div className="m5-facts-list">
                <div className="m5-facts-row">
                  <span>Network</span>
                  <span>{doctorState?.carrierName || 'Mobile carrier'}</span>
                </div>
                <div className="m5-facts-row">
                  <span>Estimated usage</span>
                  <span>{doctorState?.estimatedDataRate || '1.8 MB/min idle'}</span>
                </div>
                <div className="m5-facts-row">
                  <span>Relay region</span>
                  <span>{doctorState?.relayRegion || 'ap-south'}</span>
                </div>
              </div>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  disabled={relayConnecting}
                  onClick={() => setRelaySheetOpen(false)}
                >
                  Cancel
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  disabled={relayConnecting}
                  onClick={handleConfirmRelay}
                >
                  {relayConnecting ? 'Connecting' : 'Turn on relay'}
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}

        {btInfoOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Bluetooth fallback"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setBtInfoOpen(false)}
          >
            <motion.div
              className="m3-modal-sheet"
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="onb-sheet-handle" aria-hidden="true" />
              <h2 className="m2-section-h2">Bluetooth fallback</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                Bluetooth wakes or discovers the PC when local Wi-Fi multicast is blocked. Turn Bluetooth on in system settings to keep fallback ready.
              </p>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setBtInfoOpen(false)}>
                Done
              </AppButton>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

