import { useEffect, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { usePhonePairing } from './usePhonePairing.js'
import { formatSize } from './phonehubUtils.js'

export default function PhoneHubPairSection() {
  const ctx = usePhoneHub()
  const {
    devices, refreshAll, disconnectDevice, openAdvanced, navigate, setNotice, setError, phonePerms,
    askPermission, activeDevice, online,
  } = ctx
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateError, setUpdateError] = useState('')
  const [busyAction, setBusyAction] = useState('')

  const handlePaired = () => {
    setNotice('Phone paired')
    refreshAll?.()
  }
  const pairing = usePhonePairing({ onPaired: handlePaired })
  const { pair, qr, error, starting, startPairing, approve, deny, code, host, pending, approved, status } = pairing

  useEffect(() => {
    api.get('/mobile/update')
      .then((info) => { setUpdateInfo(info); setUpdateError('') })
      .catch((err) => { setUpdateInfo(null); setUpdateError(err.message || 'No Android build available') })
  }, [])

  const runAction = async (key, fn) => {
    setBusyAction(key)
    try {
      await fn()
    } catch (err) {
      setError?.(err.message || 'Action failed')
    } finally {
      setBusyAction('')
    }
  }

  const approvePairing = () => runAction('approve', approve)
  const denyPairing = () => runAction('deny', deny)

  const unpair = (device) => runAction(device.key, async () => {
    if (device.nativeDevice) await disconnectDevice?.(device)
    else await api.revokeDevice(device.id).catch(() => {})
    setNotice(`Unpaired ${device.name}`)
    refreshAll?.()
  })

  const nativeDevice = activeDevice?.nativeDevice

  return (
    <div className="phx-view">
      <div className="phx-lay" style={{ gridTemplateColumns: 'minmax(0, 380px) minmax(0, 1fr)', gap: 16, alignItems: 'stretch' }}>
        <section className="phx-bcard phx-anim" aria-label="Pair with QR code" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 24, gap: 16 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
            <div style={{ width: 44, height: 44, borderRadius: 'var(--phx-r-ctl)', background: 'var(--phx-card-low)', display: 'grid', placeItems: 'center', marginBottom: 6, color: 'var(--phx-accent-ink)' }}>
              <Icon name={online ? 'phone' : 'phone_off'} size={22} />
            </div>
            <h1 style={{ fontSize: 'var(--phx-fs-h1)' }}>
              {activeDevice && !online ? `${activeDevice.name} offline` : activeDevice ? 'Pair another phone' : 'No phone connected'}
            </h1>
            <p className="phx-mut" style={{ maxWidth: 300 }}>
              Open Amethyst on Android and tap Pair PC, or enter the code below.
            </p>
          </div>

          {error && (
            <div className="phx-select-bar" style={{ width: '100%' }}>
              <span>{error}</span>
              <button type="button" className="phx-b phx-btn-sm" onClick={startPairing}>Retry</button>
            </div>
          )}

          <div className="phx-qr-wrap" style={{ padding: 12, borderRadius: 'var(--phx-r-sm)', background: '#FFFFFF', border: '1px solid var(--phx-line)' }}>
            {qr ? (
              <img src={qr} alt="Amethyst pairing QR code" />
            ) : pair?.qr_svg ? (
              <div style={{ width: '100%', height: '100%' }} dangerouslySetInnerHTML={{ __html: pair.qr_svg }} />
            ) : (
              <span style={{ color: '#434655', fontSize: 'var(--phx-fs-xs)' }}>
                {starting ? 'Generating code…' : 'No QR code yet'}
              </span>
            )}
          </div>

          <div style={{ width: '100%', padding: '12px 14px', borderRadius: 'var(--phx-r-sm)', background: 'var(--phx-card-low)', border: '1px solid var(--phx-line)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: 'var(--phx-fs-xs)', color: 'var(--phx-text-faint)' }}>Pairing code</div>
              <div style={{ fontFamily: 'var(--phx-mono)', fontSize: 'calc(18px * var(--phx-text-scale))', fontWeight: 600, letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums', color: 'var(--phx-text)' }}>
                {code || '--- ---'}
              </div>
            </div>
            <button type="button" className="phx-b phx-btn-sm" disabled={starting} onClick={startPairing}>
              <Icon name="refresh" size={14} /> {starting ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>

          <p className="phx-mut" style={{ fontSize: 'var(--phx-fs-xs)', maxWidth: 320 }}>
            {pending
              ? `Waiting to approve “${status?.device_label || 'Phone'}”`
              : approved
                ? 'Phone paired successfully.'
                : host
                  ? `Waiting on ${host}`
                  : 'Phone and PC must share the same local network.'}
          </p>

          {pending && (
            <div className="phx-actions-row" style={{ justifyContent: 'center' }}>
              <button type="button" className="phx-p phx-btn-sm" disabled={busyAction === 'approve'} onClick={approvePairing}>
                {busyAction === 'approve' ? 'Approving…' : 'Approve pairing'}
              </button>
              <button type="button" className="phx-b phx-btn-sm" disabled={busyAction === 'deny'} onClick={denyPairing}>
                Deny
              </button>
            </div>
          )}
          {approved && (
            <button type="button" className="phx-p phx-btn-sm" onClick={() => navigate('home')}>Open Home</button>
          )}
        </section>

        <div className="phx-col" style={{ gap: 16 }}>
          <section className="phx-bcard phx-anim phx-anim-d1" aria-label="Paired devices">
            <div className="phx-bcard-head">
              <h2>Paired devices</h2>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => refreshAll?.()}>Refresh</button>
            </div>
            <div className="phx-well">
              {devices.length === 0 ? (
                <p className="phx-mut" style={{ padding: '12px 0' }}>No paired devices yet.</p>
              ) : (
                devices.map((device) => (
                  <div className="phx-row" key={device.key || device.id}>
                    <span className="phx-ico"><Icon name={device.kind === 'native' ? 'phone' : 'laptop'} size={17} /></span>
                    <div className="phx-t">
                      <b>{device.name}</b>
                      <span className="phx-mut">
                        {device.kind === 'native' ? 'Amethyst Android app' : 'Phone link device'}, {device.online ? 'online' : 'offline'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={busyAction === device.key}
                      onClick={() => unpair(device)}
                    >
                      {busyAction === device.key ? 'Unpairing…' : 'Unpair'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="phx-sec" aria-label="Install on a phone">
            <div className="phx-hd"><h2>Install on a phone</h2></div>
            <div className="phx-well is-plain">
              {updateInfo ? (
                <>
                  <p className="phx-mut" style={{ marginBottom: 8 }}>
                    Amethyst Android {updateInfo.version}, {formatSize(updateInfo.size)}. Download the APK, enable USB debugging, and install it over USB.
                  </p>
                  <div className="phx-actions-row" style={{ marginTop: 0 }}>
                    <a
                      className="phx-p phx-btn-sm"
                      href={appendAuthToken(`${getBase()}/mobile/update/apk`)}
                      download
                    >
                      <Icon name="download" size={14} /> Download APK
                    </a>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                    >
                      Install steps
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="phx-mut" style={{ marginBottom: 8 }}>
                    {updateError || 'No Android update has been published on this desktop yet.'}
                  </p>
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                  >
                    Open install settings
                  </button>
                </>
              )}
            </div>
          </section>

          <section className="phx-sec" aria-label="Other pairing options">
            <div className="phx-hd"><h2>Other ways</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="keypad" size={17} /></span>
                <div className="phx-t">
                  <b>Enter a code</b>
                  <span className="phx-mut">Type the 6-digit code shown on this PC into the phone app</span>
                </div>
                <span className="phx-chip-tag">{code || 'Waiting'}</span>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="usb" size={17} /></span>
                <div className="phx-t">
                  <b>Use a USB cable</b>
                  <span className="phx-mut">Install and pair the Android app over ADB</span>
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
                  <span className="phx-mut">Discover devices on this network and compare a safety code</span>
                </div>
                <button type="button" className="phx-b phx-btn-sm" onClick={openAdvanced}>
                  Open discovery
                </button>
              </div>
            </div>
          </section>

          <section className="phx-sec" aria-label="Pairing help">
            <div className="phx-hd"><h2>Not connecting?</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="wifi" size={17} /></span>
                <div className="phx-t">
                  <b>Same Wi-Fi network</b>
                  <span className="phx-mut">{host ? `This PC is reachable at ${host}` : 'Phone and PC must share one network'}</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => {
                    refreshAll?.()
                    setNotice(host ? `Pairing host: ${host}` : 'Refreshing the pairing host list')
                  }}
                >
                  Check
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="shield" size={17} /></span>
                <div className="phx-t">
                  <b>Allow the app</b>
                  <span className="phx-mut">Notifications and storage access on your phone</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={!nativeDevice || !online}
                  onClick={() => askPermission('all', 'Enable Amethyst companion permissions.')}
                >
                  {phonePerms ? 'Prompt phone' : 'Pair first'}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
