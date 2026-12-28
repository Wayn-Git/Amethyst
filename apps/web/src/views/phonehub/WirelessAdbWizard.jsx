import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { Icon } from './PhoneHubIcons.jsx'

export default function WirelessAdbWizard({
  nativeId = '',
  online = false,
  status,
  onStatusChange,
  onClose,
  setNotice,
  setError,
}) {
  const [host, setHost] = useState('')
  const [pairPort, setPairPort] = useState('')
  const [pairCode, setPairCode] = useState('')
  const [connectPort, setConnectPort] = useState('')
  const [hostEdited, setHostEdited] = useState(false)
  const [pairPortEdited, setPairPortEdited] = useState(false)
  const [showManual, setShowManual] = useState(false)
  const [checking, setChecking] = useState(false)
  const [usbSwitching, setUsbSwitching] = useState(false)
  const [openingPhone, setOpeningPhone] = useState(false)
  const [pairingBusy, setPairingBusy] = useState(false)

  const syncStatus = useCallback(async ({ autoConnect = true, quiet = false } = {}) => {
    if (!quiet) setChecking(true)
    try {
      const qs = new URLSearchParams()
      if (nativeId) qs.set('device_id', nativeId)
      qs.set('auto_connect', autoConnect ? 'true' : 'false')
      const next = await api.get(`/phone/adb/status?${qs.toString()}`)
      onStatusChange?.(next || null)
      return next
    } catch (err) {
      if (!quiet) setError?.(err?.message || 'Could not check Wireless ADB status')
      return null
    } finally {
      if (!quiet) setChecking(false)
    }
  }, [nativeId, onStatusChange, setError])

  useEffect(() => {
    syncStatus({ autoConnect: true, quiet: true })
    const timer = window.setInterval(() => {
      syncStatus({ autoConnect: true, quiet: true })
    }, 2400)
    return () => window.clearInterval(timer)
  }, [syncStatus])

  const suggestedHost = status?.pairSuggestion?.host || status?.phoneIp || ''
  const suggestedPort = status?.pairSuggestion?.port ? String(status.pairSuggestion.port) : ''
  const effectiveHost = hostEdited ? host : (host || suggestedHost)
  const effectivePairPort = pairPortEdited ? pairPort : (pairPort || suggestedPort)
  const hasMdnsPairing = Boolean(status?.mdnsPairing?.length)
  const devFlags = status?.phoneFlags || {}

  const handleEnableUsbWireless = async () => {
    if (usbSwitching) return
    setUsbSwitching(true)
    setError?.('')
    try {
      const res = await api.post('/phone/adb/enable-wireless', nativeId ? { device_id: nativeId } : {})
      await syncStatus({ autoConnect: false, quiet: true })
      setNotice?.(res?.message || 'Wireless ADB is ready. You can unplug USB now.')
    } catch (err) {
      setError?.(err?.message || 'Could not switch USB to Wireless ADB')
    } finally {
      setUsbSwitching(false)
    }
  }

  const handleOpenPhoneSettings = async () => {
    if (openingPhone) return
    setOpeningPhone(true)
    setError?.('')
    try {
      await api.post('/phone/adb/open-settings', nativeId ? { device_id: nativeId } : {})
      setNotice?.('Opened settings on your phone. Look for Wireless debugging.')
    } catch (err) {
      setError?.(err?.message || 'Connect your phone first to open its settings')
    } finally {
      setOpeningPhone(false)
    }
  }

  const handlePair = async (e) => {
    e.preventDefault()
    const cleanCode = pairCode.replace(/\D/g, '').trim()
    if (cleanCode.length < 4 || pairingBusy) return
    if (!hasMdnsPairing && (!effectiveHost.trim() || !effectivePairPort.trim())) {
      setShowManual(true)
      setError?.('Tap "Pair device with pairing code" on your phone so Amethyst detects it, or enter the IP and port manually.')
      return
    }
    setPairingBusy(true)
    setError?.('')
    try {
      const body = {
        code: cleanCode,
        ...(effectiveHost.trim() ? { host: effectiveHost.trim() } : {}),
        ...(effectivePairPort.trim() ? { port: Number(effectivePairPort) } : {}),
        ...(connectPort.trim() ? { connect_port: Number(connectPort) } : {}),
        ...(nativeId ? { device_id: nativeId } : {}),
      }
      const res = await api.post('/phone/adb/pair', body)
      setPairCode('')
      await syncStatus({ autoConnect: true, quiet: true })
      setNotice?.(
        res?.serial
          ? `Connected Wirelessly (${res.serial}). Apps now open in isolated windows.`
          : 'Paired! Turning on Wireless debugging connection…'
      )
    } catch (err) {
      setError?.(err?.message || 'Wireless ADB pairing failed. Double-check the 6-digit code.')
    } finally {
      setPairingBusy(false)
    }
  }

  const mode = status?.mode || 'needs_setup'
  const badgeLabel = mode === 'ready_wireless'
    ? 'Connected wirelessly'
    : mode === 'ready_usb'
      ? 'USB ready'
      : mode === 'usb_unauthorized'
        ? 'Needs phone tap'
        : mode === 'pairing_detected'
          ? 'Pairing detected'
          : mode === 'missing_tools'
            ? 'PC tools missing'
            : 'Setup needed'

  return (
    <section className="phx-bcard phx-adb-wizard" aria-label="Pair Wireless ADB">
      <div className="phx-adb-head">
        <div className="phx-adb-title">
          <span className={`phx-status-dot${status?.ready ? ' is-on' : ''}`} aria-hidden="true" />
          <div>
            <h2>Wireless App Windows Setup</h2>
            <p className="phx-mut">
              Open Android apps as separate resizable windows on this PC without a USB cable.
            </p>
          </div>
        </div>
        <div className="phx-row-actions">
          <span className={`phx-chip-tag${status?.ready ? ' is-live' : mode === 'pairing_detected' ? ' is-accent' : ''}`}>
            {badgeLabel}
          </span>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={checking}
            onClick={() => syncStatus({ autoConnect: true, quiet: false })}
          >
            <Icon name={checking ? 'loader' : 'refresh'} size={13} /> {checking ? 'Checking…' : 'Check now'}
          </button>
          <button type="button" className="phx-b phx-btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {mode === 'missing_tools' && (
        <div className="phx-adb-callout">
          <b>Install Android tools on this PC</b>
          <p className="phx-mut">
            {!status?.adbInstalled && !status?.scrcpyInstalled
              ? 'Missing adb and scrcpy.'
              : !status?.adbInstalled
                ? 'Missing adb.'
                : 'Missing scrcpy.'}{' '}
            Install <code>adb</code> and <code>scrcpy</code> for separate app windows. Simple wireless app launching on your phone screen still works without them.
          </p>
        </div>
      )}

      {mode === 'ready_wireless' && (
        <div className="phx-adb-callout is-ready">
          <b>Ready to go ({status.wirelessSerial})</b>
          <p className="phx-mut">
            Your phone is wirelessly linked. Click any app below to open it in its own window — no cable needed.
          </p>
        </div>
      )}

      {mode === 'ready_usb' && (
        <div className="phx-adb-callout is-accent">
          <div style={{ minWidth: 0, flex: '1 1 240px' }}>
            <b>Easiest option: USB cable detected ({status.usbSerial})</b>
            <p className="phx-mut">
              Switch your USB connection into wireless mode with one click — zero codes or menus needed{status.phoneIp ? ` (${status.phoneIp})` : ''}.
            </p>
          </div>
          <button
            type="button"
            className="phx-p phx-btn-sm"
            disabled={usbSwitching}
            onClick={handleEnableUsbWireless}
          >
            <Icon name="bolt" size={14} /> {usbSwitching ? 'Switching…' : 'Enable Wireless with 1 click'}
          </button>
        </div>
      )}

      {mode === 'usb_unauthorized' && (
        <div className="phx-adb-callout">
          <div style={{ minWidth: 0, flex: '1 1 240px' }}>
            <b>Check your phone screen</b>
            <p className="phx-mut">
              Tap <b>Allow USB debugging</b> on your phone (and check <b>Always allow from this computer</b>), then click Check now.
            </p>
          </div>
          <button type="button" className="phx-p phx-btn-sm" onClick={() => syncStatus({ autoConnect: true, quiet: false })}>
            I tapped Allow
          </button>
        </div>
      )}

      {mode !== 'ready_wireless' && mode !== 'missing_tools' && (
        <div className="phx-adb-steps">
          <div className="phx-adb-step">
            <span className="phx-adb-num">1</span>
            <div className="phx-adb-step-body">
              <div className="phx-adb-step-top">
                <b>Turn on Wireless debugging on phone</b>
                {devFlags.wirelessDebug === true && <span className="phx-chip-tag is-live">Wireless debugging On</span>}
                {devFlags.developerOptions === false && <span className="phx-chip-tag">Developer options locked</span>}
              </div>
              <p className="phx-mut">
                {devFlags.developerOptions === false
                  ? 'First unlock Developer options: open Phone Settings → About phone → tap Build number 7 times. Then open Developer options → Wireless debugging.'
                  : 'Open Developer options on your phone and switch on Wireless debugging, then tap Pair device with pairing code.'}
              </p>
            </div>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              disabled={!nativeId || !online || openingPhone}
              onClick={handleOpenPhoneSettings}
            >
              <Icon name="phone" size={13} /> {openingPhone ? 'Opening…' : 'Open on phone'}
            </button>
          </div>

          <form className="phx-adb-step" onSubmit={handlePair}>
            <span className="phx-adb-num">2</span>
            <div className="phx-adb-step-body" style={{ width: '100%' }}>
              <div className="phx-adb-step-top">
                <b>Enter the 6-digit pairing code shown on your phone</b>
                {hasMdnsPairing ? (
                  <span className="phx-chip-tag is-live">
                    Detected {status.mdnsPairing[0].target}
                  </span>
                ) : suggestedHost ? (
                  <span className="phx-chip-tag">Phone IP: {suggestedHost}</span>
                ) : (
                  <span className="phx-chip-tag">Waiting for pairing screen…</span>
                )}
              </div>

              <div className="phx-adb-code-row">
                <input
                  className="phx-srch phx-adb-code-inp"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="123456"
                  value={pairCode}
                  onChange={(e) => setPairCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  aria-label="Pairing code"
                />
                <button
                  type="submit"
                  className="phx-p phx-btn-sm"
                  disabled={pairingBusy || pairCode.trim().length < 4}
                >
                  <Icon name="wifi" size={14} /> {pairingBusy ? 'Connecting…' : 'Connect Wirelessly'}
                </button>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => setShowManual((v) => !v)}
                  aria-expanded={showManual}
                >
                  {showManual ? 'Hide IP & port' : 'Enter IP & port manually'}
                </button>
              </div>

              {showManual && (
                <div className="phx-adb-manual">
                  <input
                    className="phx-srch"
                    style={{ flex: '1 1 150px' }}
                    placeholder="Phone IP (e.g. 192.168.1.42)"
                    value={effectiveHost}
                    onChange={(e) => { setHostEdited(true); setHost(e.target.value) }}
                    aria-label="Phone IP address"
                  />
                  <input
                    className="phx-srch"
                    style={{ width: 120 }}
                    inputMode="numeric"
                    placeholder="Pair port"
                    value={effectivePairPort}
                    onChange={(e) => { setPairPortEdited(true); setPairPort(e.target.value) }}
                    aria-label="Pairing port"
                  />
                  <input
                    className="phx-srch"
                    style={{ width: 140 }}
                    inputMode="numeric"
                    placeholder="Connect port (opt.)"
                    value={connectPort}
                    onChange={(e) => setConnectPort(e.target.value)}
                    aria-label="Wireless debugging port"
                  />
                </div>
              )}
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
