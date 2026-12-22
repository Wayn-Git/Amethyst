import { useEffect, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { usePhonePairing } from './usePhonePairing.js'
import { formatSize } from './phonehubUtils.js'

export default function PhoneHubPairSection() {
  const ctx = usePhoneHub()
  const {
    devices, refreshAll, disconnectDevice, unpairDevice, openAdvanced, navigate, setNotice, setError, phonePerms,
    askPermission, activeDevice, online,
  } = ctx
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateError, setUpdateError] = useState('')
  const [busyAction, setBusyAction] = useState('')

  const handlePaired = async () => {
    setNotice('Phone paired')
    await refreshAll?.()
    navigate('home')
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
    if (device.nativeDevice) await (unpairDevice || disconnectDevice)?.(device)
    else await api.revokeDevice(device.id).catch(() => {})
    setNotice(`Unpaired ${device.name}`)
    refreshAll?.()
  })

  const nativeDevice = activeDevice?.nativeDevice

  return (
    <div className="phx-view">
      <div className="phx-lay" style={{ gridTemplateColumns: 'minmax(0, 440px) minmax(0, 1fr)', gap: 16, alignItems: 'stretch' }}>
        <section className="phx-bcard phx-anim" aria-label="Pair with QR code" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 28, gap: 18 }}>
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
                padding: '22px 18px',
                borderRadius: 'var(--phx-r-md, 14px)',
                background: 'color-mix(in srgb, var(--phx-accent, #3b82f6) 12%, var(--phx-card-low))',
                border: '1.5px solid var(--phx-accent, #3b82f6)',
              }}
            >
              <div style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--phx-accent, #3b82f6)', color: '#fff', display: 'grid', placeItems: 'center' }}>
                <Icon name="phone" size={24} />
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: 'calc(18px * var(--phx-text-scale))', fontWeight: 700, color: 'var(--phx-text)' }}>
                  Allow “{status?.device_label || 'Phone'}” to pair?
                </h2>
                <p className="phx-mut" style={{ margin: '6px 0 0', maxWidth: 320 }}>
                  This phone scanned your pairing code on local Wi-Fi.
                </p>
              </div>
              <div className="phx-actions-row" style={{ justifyContent: 'center', gap: 10 }}>
                <button type="button" className="phx-p" style={{ padding: '10px 22px', fontSize: 14, fontWeight: 600 }} disabled={busyAction === 'approve'} onClick={approvePairing}>
                  {busyAction === 'approve' ? 'Approving…' : 'Allow pairing'}
                </button>
                <button type="button" className="phx-b" style={{ padding: '10px 18px', fontSize: 14 }} disabled={busyAction === 'deny'} onClick={denyPairing}>
                  Deny
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="phx-qr-wrap" style={{ width: 256, height: 256, maxWidth: '100%', padding: 14, borderRadius: 'var(--phx-r-md, 14px)', background: '#FFFFFF', border: '1px solid var(--phx-line)' }}>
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
                  <div style={{ fontFamily: 'var(--phx-mono)', fontSize: 'calc(22px * var(--phx-text-scale))', fontWeight: 600, letterSpacing: '0.12em', fontVariantNumeric: 'tabular-nums', color: 'var(--phx-text)' }}>
                    {code || '--- ---'}
                  </div>
                </div>
                <button type="button" className="phx-b phx-btn-sm" disabled={starting} onClick={startPairing}>
                  <Icon name="refresh" size={14} /> {starting ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>

              <p className="phx-mut" style={{ fontSize: 'var(--phx-fs-xs)', maxWidth: 320 }}>
                {approved
                  ? 'Phone paired successfully.'
                  : host
                    ? `Waiting on ${host}`
                    : 'Phone and PC must share the same local network.'}
              </p>

              {approved && (
                <button type="button" className="phx-p phx-btn-sm" onClick={() => navigate('home')}>Open Home</button>
              )}
            </>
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
