import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clipboard, FileText, RefreshCw, Wifi, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { isLiveBackendAvailable, probePcReconnect, requestPcWake } from '../liveBridge.js'
import { Phase3SkyShell } from './Phase3Chrome.jsx'

export default function DisconnectedScreen({
  pcName = 'cavelinux',
  connection,
  pcConnected,
  offlineQueueCount = 0,
  onBack,
  onUpdateConnection,
  onReconnectSuccess,
  onOpenClipboard,
  onOpenFiles,
  onOpenDoctor,
  onToast,
}) {
  const [wakeState, setWakeState] = useState('idle') // 'idle' | 'waking' | 'unsupported' | 'no-answer'
  const [reconnecting, setReconnecting] = useState(false)
  const [returned, setReturned] = useState(false)
  const [attempt, setAttempt] = useState(connection?.attempt || 0)
  const [lastError, setLastError] = useState(connection?.lastError || '')
  const [doctorOpen, setDoctorOpen] = useState(false)
  const timersRef = useRef([])

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((t) => clearTimeout(t))
    }
  }, [])

  const schedule = (fn, ms) => {
    const id = setTimeout(fn, ms)
    timersRef.current.push(id)
    return id
  }

  const handleWakePc = async () => {
    if (isLiveBackendAvailable()) {
      setWakeState('waking')
      onUpdateConnection?.({ status: 'reconnecting' })
      const res = await requestPcWake()
      if (!res.supported && !res.sent) {
        setWakeState('unsupported')
        onToast(`Wake-on-LAN isn’t enabled on ${pcName}`)
        return
      }
      setWakeState('no-answer')
      setLastError('Magic packet sent; waiting for network reply')
      onUpdateConnection?.({ status: 'asleep', lastError: 'Magic packet sent; PC has not answered yet' })
      return
    }
    if (!connection?.wakeOnLanSupported) {
      setWakeState('unsupported')
      onToast(`Wake-on-LAN isn’t enabled on ${pcName}`)
      return
    }
    setWakeState('waking')
    onUpdateConnection?.({ status: 'reconnecting' })
    schedule(() => {
      setWakeState('no-answer')
      setLastError('Magic packet sent; waiting for network reply')
      onUpdateConnection?.({ status: 'asleep', lastError: 'Magic packet sent; PC has not answered yet' })
    }, 900)
  }

  const handleReconnect = async () => {
    if (reconnecting) return
    const nextAttempt = attempt + 1
    setReconnecting(true)
    setAttempt(nextAttempt)
    setLastError('')
    onUpdateConnection?.({
      status: 'reconnecting',
      attempt: nextAttempt,
      lastAttemptLabel: 'Just now',
    })

    if (isLiveBackendAvailable()) {
      const probe = await probePcReconnect()
      setReconnecting(false)
      if (probe.ok) {
        setReturned(true)
        onUpdateConnection?.({
          status: 'connected',
          attempt: 0,
          lastError: '',
          lastAttemptLabel: 'Just now',
        })
        onReconnectSuccess?.()
      } else {
        setReturned(false)
        const errText = `${pcName} did not respond on LAN or tunnel.`
        setLastError(errText)
        onUpdateConnection?.({
          status: 'disconnected',
          attempt: nextAttempt,
          lastError: errText,
          lastAttemptLabel: 'Just now',
        })
      }
      return
    }

    const delay = Math.min(2400, 450 * nextAttempt)
    schedule(() => {
      setReconnecting(false)
      setReturned(true)
      onUpdateConnection?.({
        status: 'connected',
        attempt: 0,
        lastError: '',
        lastAttemptLabel: 'Just now',
      })
      onReconnectSuccess?.()
    }, delay)
  }

  const isReturned = returned && pcConnected
  const isAsleep = !isReturned && (wakeState === 'no-answer' || connection?.status === 'asleep')

  const subtitle = isReturned
    ? `Connected to ${pcName}`
    : reconnecting
      ? `Reconnecting, attempt ${attempt}`
      : isAsleep
        ? `${pcName} may be asleep`
        : `Disconnected, last seen ${connection?.lastSeenLabel || '12 min ago'}`

  const statusTitle = isReturned
    ? `${pcName} is back online`
    : wakeState === 'waking'
      ? `Waking ${pcName}`
      : reconnecting
        ? `Reconnecting to ${pcName}`
        : isAsleep
          ? `${pcName} is asleep`
          : 'PC isn’t reachable'

  const statusBody = isReturned
    ? 'Queued actions and transfers are resuming.'
    : wakeState === 'unsupported'
      ? 'Wake-on-LAN is off in BIOS or Ethernet settings. Use Reconnect once awake.'
      : wakeState === 'waking'
        ? 'Sending Wake-on-LAN packet on your local network.'
        : isAsleep
          ? 'It may be asleep or on another network.'
          : 'It may be asleep or on another network.'

  return (
    <Phase3SkyShell
      title="Desktop PC"
      subtitle={subtitle}
      onBack={onBack}
      screenName="disconnected"
    >
      <div
        className={`m3-banner ${isReturned ? 'm3-banner--success' : 'm3-banner--warn'}`}
        role="status"
      >
        {isReturned ? (
          <CheckCircle2 size={20} strokeWidth={1.8} color="#0A7A3D" style={{ flex: 'none' }} />
        ) : (
          <WifiOff size={20} strokeWidth={1.8} color="#111318" style={{ flex: 'none' }} />
        )}
        <span className="m3-banner-copy">
          <b>{statusTitle}</b>
          <span>{statusBody}</span>
        </span>
      </div>

      <div className="m3-action-row">
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--secondary"
          disabled={wakeState === 'waking' || isReturned}
          onClick={handleWakePc}
        >
          {wakeState === 'waking' ? `Waking ${pcName}…` : 'Wake PC'}
        </AppButton>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--primary"
          disabled={reconnecting || isReturned}
          onClick={handleReconnect}
        >
          {reconnecting ? (
            <>
              <RefreshCw size={16} strokeWidth={2} aria-hidden="true" />
              <span>Retrying…</span>
            </>
          ) : isReturned ? (
            'Connected'
          ) : (
            'Reconnect'
          )}
        </AppButton>
      </div>

      {(attempt > 0 || lastError) && !isReturned && (
        <p className="m3-tabular" style={{ fontSize: 12, color: '#5B6270', padding: '0 2px' }}>
          Attempt {attempt} · {lastError || 'Waiting for peer response'}
        </p>
      )}

      <div className="m2-group m3-group">
        <AppButton variant="plain" className="m3-row-btn" onClick={onOpenClipboard}>
          <span className="m2-row-ic">
            <Clipboard size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Clipboard history</b>
            <span>Available offline</span>
          </span>
          <span className="m3-row-trail">Open</span>
        </AppButton>

        <AppButton variant="plain" className="m3-row-btn" onClick={onOpenFiles}>
          <span className="m2-row-ic">
            <FileText size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b className="m3-tabular">
              {offlineQueueCount > 0 ? `${offlineQueueCount} files queued` : '2 files queued'}
            </b>
            <span>Send when reconnected</span>
          </span>
          <span className="m3-row-trail">View</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => {
            if (onOpenDoctor) onOpenDoctor()
            else setDoctorOpen(true)
          }}
        >
          <span className="m2-row-ic">
            <Wifi size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Connection doctor</b>
            <span>Find the problem</span>
          </span>
          <span className="m3-row-trail">Run</span>
        </AppButton>
      </div>

      {doctorOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Connection doctor">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Connection doctor</h2>
            <p style={{ fontSize: 13, color: '#5B6270', lineHeight: 1.45 }}>
              Local checks for {pcName} (full diagnostics land in Phase 05).
            </p>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Phone Wi-Fi</b>
                  <span>Connected on local subnet</span>
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#0A7A3D' }}>OK</span>
              </div>
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Desktop relay</b>
                  <span>{isReturned ? 'Responding normally' : 'No response from peer'}</span>
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: isReturned ? '#0A7A3D' : '#8A5A00' }}>
                  {isReturned ? 'OK' : 'Offline'}
                </span>
              </div>
            </div>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setDoctorOpen(false)}>
                Close
              </AppButton>
              {!isReturned && (
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => {
                    setDoctorOpen(false)
                    handleReconnect()
                  }}
                >
                  Retry now
                </AppButton>
              )}
            </div>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

