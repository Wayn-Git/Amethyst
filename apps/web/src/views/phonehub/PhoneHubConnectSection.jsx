import { useCallback, useRef, useState } from 'react'
import { api } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { usePhonePairing } from './usePhonePairing.js'

export default function PhoneHubConnectSection() {
  const ctx = usePhoneHub()
  const {
    devices, activeDevice, online, busy, loading, navigate, reconnectDevice, disconnectDevice, unpairDevice, refreshAll,
    openAdvanced, setNotice, setError,
  } = ctx
  const [reconnectingKey, setReconnectingKey] = useState('')
  const [awaitingApprovalKey, setAwaitingApprovalKey] = useState('')
  const [unpairingKey, setUnpairingKey] = useState('')
  const qrCardRef = useRef(null)

  const handlePaired = useCallback(async () => {
    setNotice?.('Phone paired')
    await refreshAll?.()
    navigate('home')
  }, [navigate, refreshAll, setNotice])

  const pairing = usePhonePairing({ onPaired: handlePaired })
  const { qr, pair, error: pairingError, starting, startPairing, approve, deny, code, host, pending, approved } = pairing

  const runReconnect = async (device) => {
    const key = device?.key || 'active'
    setReconnectingKey(key)
    try {
      const ok = await reconnectDevice?.(device)
      if (ok) {
        setAwaitingApprovalKey(key)
        window.setTimeout(() => {
          setAwaitingApprovalKey((cur) => (cur === key ? '' : cur))
        }, 30000)
      }
    } catch (err) {
      setError?.(err.message || 'Could not reconnect device')
    } finally {
      setReconnectingKey('')
    }
  }

  const runUnpair = async (device) => {
    const key = device?.key || device?.id || 'active'
    setUnpairingKey(key)
    try {
      if (device?.nativeDevice) await (unpairDevice || disconnectDevice)?.(device)
      else await api.revokeDevice(device.id).catch(() => {})
      setNotice?.(`Removed ${device?.name || 'device'}`)
      await refreshAll?.()
    } catch (err) {
      setError?.(err.message || 'Could not remove device')
    } finally {
      setUnpairingKey('')
    }
  }

  const focusPairNew = () => {
    startPairing()
    qrCardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }

  return (
    <div className="phx-view">
      <div className="phx-lay" style={{ gridTemplateColumns: 'minmax(0, 400px) minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
        <section ref={qrCardRef} className="phx-bcard phx-anim" aria-label="Pair a phone" style={{ alignItems: 'center', textAlign: 'center', padding: 24, gap: 16 }}>
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <h2 style={{ margin: 0, fontSize: 'var(--phx-fs-h2)', fontWeight: 600 }}>Pair a phone</h2>
            <button type="button" className="phx-b phx-btn-sm" disabled={starting} onClick={startPairing}>
              <Icon name="refresh" size={14} /> {starting ? 'Refreshing…' : 'New code'}
            </button>
          </div>

          {pairingError && (
            <div className="phx-select-bar" style={{ width: '100%' }}>
              <span>{pairingError}</span>
              <button type="button" className="phx-b phx-btn-sm" onClick={startPairing}>Retry</button>
            </div>
          )}

          {pending ? (
            <div
              role="alert"
              style={{
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                textAlign: 'center',
                gap: 14,
                padding: '22px 16px',
                borderRadius: 'var(--phx-r-md, 14px)',
                background: 'color-mix(in srgb, var(--phx-accent, #3b82f6) 12%, var(--phx-card-low))',
                border: '1.5px solid var(--phx-accent, #3b82f6)',
              }}
            >
              <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--phx-accent, #3b82f6)', color: '#fff', display: 'grid', placeItems: 'center' }}>
                <Icon name="phone" size={24} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 'calc(18px * var(--phx-text-scale))', fontWeight: 700, color: 'var(--phx-text)' }}>
                  Allow “{pairing.status?.device_label || 'Phone'}” to pair?
                </h3>
                <p className="phx-mut" style={{ margin: '6px 0 0', maxWidth: 300 }}>
                  This phone scanned your code on local Wi-Fi.
                </p>
                {host && <p className="phx-hint" style={{ margin: '6px 0 0' }}>PC Address: {host}</p>}
              </div>
              <div className="phx-actions-row" style={{ justifyContent: 'center', gap: 10, marginTop: 4 }}>
                <button type="button" className="phx-p" style={{ padding: '10px 22px', fontSize: 14, fontWeight: 600 }} onClick={approve}>
                  Allow pairing
                </button>
                <button type="button" className="phx-b" style={{ padding: '10px 18px', fontSize: 14 }} onClick={deny}>
                  Deny
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 14, padding: '4px 0', width: '100%' }}>
              <div className="phx-qr-wrap" style={{ width: 224, height: 224, padding: 14, borderRadius: 'var(--phx-r-md, 14px)' }}>
                {qr ? (
                  <img src={qr} alt="Amethyst pairing QR code" />
                ) : pair?.qr_svg ? (
                  <div style={{ width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: pair.qr_svg }} />
                ) : (
                  <span className="phx-mut" style={{ fontSize: 12, textAlign: 'center' }}>{starting ? 'Generating…' : 'No code yet'}</span>
                )}
              </div>
              <div style={{ width: '100%', maxWidth: 300 }}>
                <p className="phx-pair-code" style={{ marginTop: 0, fontSize: 'calc(24px * var(--phx-text-scale))', letterSpacing: '0.16em' }} aria-label={code ? `Pairing code ${code}` : undefined}>
                  {code || '--- ---'}
                </p>
                <p className="phx-mut" style={{ marginTop: 6 }}>
                  {approved
                    ? 'Phone paired. Opening Home…'
                    : 'Scan with Amethyst on Android, or enter this 6-digit code.'}
                </p>
                {host && <p className="phx-hint" style={{ margin: '8px 0 0' }}>PC Address: {host}</p>}
                {approved && (
                  <div className="phx-actions-row" style={{ justifyContent: 'center' }}>
                    <button type="button" className="phx-p phx-btn-sm" onClick={() => navigate('home')}>Open Home</button>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        <div className="phx-col" style={{ gap: 16 }}>
          <section className="phx-sec" aria-label="Paired devices">
            <div className="phx-hd">
              <h2>Paired devices</h2>
              <button type="button" className="phx-b phx-btn-sm" disabled={starting} onClick={focusPairNew}>
                <Icon name="plus" size={14} /> Pair new device
              </button>
            </div>
            <div className="phx-well">
              {devices.length === 0 ? (
                <p className="phx-mut" style={{ padding: '12px 0' }}>No paired devices yet. Scan the QR code on the left to pair your phone.</p>
              ) : (
                devices.map((device) => {
                  const isActive = activeDevice?.key === device.key
                  const deviceOnline = isActive ? online : device.online
                  const isBusy = busy || loading || reconnectingKey === device.key || unpairingKey === device.key
                  return (
                    <div className="phx-row" key={device.key || device.id}>
                      <span className={`phx-ico${deviceOnline ? ' is-live' : ''}`}>
                        <Icon name={device.kind === 'native' ? 'phone' : 'laptop'} size={17} />
                      </span>
                      <div className="phx-t">
                        <b>{device.name}</b>
                        <span className="phx-mut">
                          {deviceOnline ? 'Connected' : 'Offline'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {deviceOnline ? (
                          <span className="phx-chip-tag is-live">Connected</span>
                        ) : (
                          <button
                            type="button"
                            className="phx-p phx-btn-sm"
                            disabled={isBusy}
                            onClick={() => runReconnect(device)}
                          >
                            {reconnectingKey === device.key
                              ? 'Sending…'
                              : awaitingApprovalKey === device.key
                                ? 'Approve on phone…'
                                : 'Reconnect'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="phx-b phx-btn-sm"
                          title={`Remove ${device.name}`}
                          aria-label={`Remove ${device.name}`}
                          disabled={isBusy}
                          onClick={() => runUnpair(device)}
                        >
                          {unpairingKey === device.key ? '…' : 'Remove'}
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </section>

          <section className="phx-sec" aria-label="Troubleshooting and setup">
            <div className="phx-hd"><h2>Other ways &amp; help</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="usb" size={17} /></span>
                <div className="phx-t">
                  <b>USB cable &amp; APK</b>
                  <span className="phx-mut">Install or pair the Android app over ADB</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                >
                  Steps
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="radio" size={17} /></span>
                <div className="phx-t">
                  <b>Find nearby devices</b>
                  <span className="phx-mut">Discover phones on this Wi-Fi</span>
                </div>
                <button type="button" className="phx-b phx-btn-sm" onClick={openAdvanced}>
                  Discover
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="shield" size={17} /></span>
                <div className="phx-t">
                  <b>Connection Doctor</b>
                  <span className="phx-mut">{host ? `Host ${host} · Diagnostics` : 'Run backend & bridge checks'}</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => navigate('settings', { settingsCategory: 'Connection & About' })}
                >
                  Run
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
