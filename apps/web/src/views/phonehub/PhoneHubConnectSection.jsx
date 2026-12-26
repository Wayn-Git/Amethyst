import { useCallback, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { usePhonePairing } from './usePhonePairing.js'

export default function PhoneHubConnectSection() {
  const ctx = usePhoneHub()
  const {
    devices, activeDevice, online, busy, loading, navigate, reconnectDevice, refreshAll,
    phonePerms, askPermission, openAdvanced, setNotice, setError,
  } = ctx
  const [reconnectingKey, setReconnectingKey] = useState('')

  const handlePaired = useCallback(() => {
    setNotice?.('Phone paired')
    refreshAll?.()
  }, [refreshAll, setNotice])

  const pairing = usePhonePairing({ onPaired: handlePaired })
  const { qr, pair, error: pairingError, starting, startPairing, approve, deny, code, host, pending, approved } = pairing

  const runReconnect = async (device) => {
    const key = device?.key || 'active'
    setReconnectingKey(key)
    try {
      await reconnectDevice?.(device)
    } catch (err) {
      setError?.(err.message || 'Could not reconnect device')
    } finally {
      setReconnectingKey('')
    }
  }

  const nativeDevice = activeDevice?.nativeDevice
  const canPrompt = Boolean(nativeDevice && online && !busy)

  return (
    <div className="phx-view">
      <div className="phx-lay phx-lay--2">
        <div className="phx-col">
          <section className="phx-sec" aria-label="Reconnect devices">
            <div className="phx-hd"><h2>Reconnect</h2></div>
            <div className="phx-well">
              {devices.length === 0 ? (
                <p className="phx-mut" style={{ padding: '12px 0' }}>No paired devices yet. Use the code on the right to pair a phone.</p>
              ) : (
                devices.map((device) => {
                  const isActive = activeDevice?.key === device.key
                  const deviceOnline = isActive ? online : device.online
                  const isBusy = busy || loading || reconnectingKey === device.key
                  return (
                    <div className="phx-row" key={device.key || device.id}>
                      <span className={`phx-ico${deviceOnline ? ' is-live' : ''}`}>
                        <Icon name={device.kind === 'native' ? 'phone' : 'laptop'} size={17} />
                      </span>
                      <div className="phx-t">
                        <b>{device.name}</b>
                        <span className="phx-mut">
                          {device.kind === 'native' ? 'Amethyst Android app' : 'Phone link device'}, {deviceOnline ? 'connected' : 'not reachable'}
                        </span>
                      </div>
                      {deviceOnline ? (
                        <span className="phx-chip-tag is-live">Connected</span>
                      ) : (
                        <button
                          type="button"
                          className="phx-p phx-btn-sm"
                          disabled={isBusy}
                          onClick={() => runReconnect(device)}
                        >
                          {reconnectingKey === device.key || isBusy ? 'Connecting…' : 'Reconnect'}
                        </button>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </section>

          <section className="phx-sec" aria-label="Scan with your phone">
            <div className="phx-hd">
              <h2>Scan with your phone</h2>
              <button type="button" className="phx-b phx-btn-sm" disabled={starting} onClick={startPairing}>
                <Icon name="refresh" size={14} /> {starting ? 'Starting…' : 'New code'}
              </button>
            </div>
            <div className="phx-well is-outline is-plain">
              {pairingError && (
                <div className="phx-select-bar" style={{ marginBottom: 10 }}>
                  <span>{pairingError}</span>
                  <button type="button" className="phx-b phx-btn-sm" onClick={startPairing}>Retry</button>
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
                <div className="phx-qr-wrap" style={{ width: 132, height: 132 }}>
                  {qr ? (
                    <img src={qr} alt="Amethyst pairing QR code" />
                  ) : pair?.qr_svg ? (
                    <div style={{ width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: pair.qr_svg }} />
                  ) : (
                    <span className="phx-mut" style={{ fontSize: 12, textAlign: 'center' }}>{starting ? 'Generating…' : 'No code yet'}</span>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <p className="phx-pair-code" style={{ marginTop: 0 }} aria-label={code ? `Pairing code ${code}` : undefined}>
                    {code || '--- ---'}
                  </p>
                  <p className="phx-mut" style={{ marginTop: 4 }}>
                    {pending
                      ? `Waiting to approve “${pairing.status?.device_label || 'Phone'}”`
                      : approved
                        ? 'Phone paired. Open Home to use it.'
                        : 'Scan this code in the Amethyst Android app, or enter the 6-digit code.'}
                  </p>
                  {host && <p className="phx-hint" style={{ margin: '6px 0 0' }}>Host: {host}</p>}
                  {pending && (
                    <div className="phx-actions-row">
                      <button type="button" className="phx-p phx-btn-sm" onClick={approve}>Approve pairing</button>
                      <button type="button" className="phx-b phx-btn-sm" onClick={deny}>Deny</button>
                    </div>
                  )}
                  {approved && (
                    <div className="phx-actions-row">
                      <button type="button" className="phx-p phx-btn-sm" onClick={() => navigate('home')}>Open Home</button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>

        <div className="phx-col">
          <section className="phx-sec" aria-label="Other ways to connect">
            <div className="phx-hd"><h2>Other ways</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="keypad" size={17} /></span>
                <div className="phx-t">
                  <b>Enter a code</b>
                  <span className="phx-mut">From the phone app connect screen</span>
                </div>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('pair')}>
                  {code ? 'View code' : 'Enter'}
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="usb" size={17} /></span>
                <div className="phx-t">
                  <b>Use a USB cable</b>
                  <span className="phx-mut">Install the Android app over ADB</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                >
                  Open steps
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="radio" size={17} /></span>
                <div className="phx-t">
                  <b>Find nearby devices</b>
                  <span className="phx-mut">Confirm a 6-digit safety code</span>
                </div>
                <button type="button" className="phx-b phx-btn-sm" onClick={openAdvanced}>
                  Discover
                </button>
              </div>
            </div>
          </section>

          <section className="phx-sec" aria-label="Connection help">
            <div className="phx-hd"><h2>Not connecting?</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="shield" size={17} /></span>
                <div className="phx-t">
                  <b>Connection Doctor</b>
                  <span className="phx-mut">Checks backend, paired devices, telemetry and bridge</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => navigate('settings', { settingsCategory: 'Connection & About' })}
                >
                  Run
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="wifi" size={17} /></span>
                <div className="phx-t">
                  <b>Same Wi-Fi network</b>
                  <span className="phx-mut">{host ? `This PC is at ${host}` : 'Phone and PC must share one network'}</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={loading}
                  onClick={() => {
                    refreshAll?.()
                    setNotice?.(host ? `Pairing host: ${host}` : 'Refreshing the host list')
                  }}
                >
                  Check
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="bell" size={17} /></span>
                <div className="phx-t">
                  <b>Allow the app</b>
                  <span className="phx-mut">Notifications and storage access on the phone</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={!canPrompt}
                  onClick={() => askPermission('all', 'Enable Amethyst companion permissions.')}
                >
                  {phonePerms ? 'Prompt phone' : 'Connect first'}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
