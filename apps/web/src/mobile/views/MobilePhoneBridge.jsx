import { useCallback, useEffect, useState } from 'react'
import { capabilities, isNativePhone, openPermission, startRelay } from '../../lib/phone/native.js'

const rows = [
  { key: 'notifications', label: 'Notification access', hint: 'Mirror notifications and reply from the desktop.', granted: 'notifications' },
  { key: 'dnd', label: 'Do Not Disturb access', hint: 'Let the desktop switch Do Not Disturb.', granted: 'dnd' },
  { key: 'write', label: 'Modify system settings', hint: 'Let the desktop change screen brightness.', granted: 'writeSettings' },
]

export default function MobilePhoneBridge({ onClose }) {
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    setBusy(true)
    try {
      setState(await capabilities())
      setError('')
    } catch (err) {
      setError(err?.message || 'Could not read the phone bridge.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  async function enable(which) {
    try {
      await openPermission(which)
    } catch (err) {
      setError(err?.message || 'Could not open settings.')
    }
  }

  async function reconnect() {
    setBusy(true)
    try {
      const result = await startRelay()
      setError(result.started ? '' : `Relay did not start: ${result.reason}`)
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  if (!isNativePhone()) {
    return <div style={{ padding: 16 }}><p>Native phone features run in the Amethyst Android app.</p></div>
  }

  return (
    <div style={{ padding: '4px 16px 24px' }}>
      <p style={{ fontSize: 13, color: '#8E8E93', marginTop: 0 }}>
        These permissions let your paired desktop use this phone. Nothing leaves the phone until a
        desktop holding the phone grant asks for it.
      </p>
      {error && <p role="alert" style={{ color: '#C0392B', fontSize: 13 }}>{error}</p>}
      <div className="c" style={{ padding: '4px 14px' }}>
        {rows.map((row) => {
          const granted = Boolean(state?.[row.granted])
          return (
            <div key={row.key} className="r" style={{ padding: '12px 0', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500 }}>{row.label}</div>
                <div className="m">{row.hint}</div>
              </div>
              <button type="button" className="ib" disabled={busy || granted} onClick={() => enable(row.key)}>
                {granted ? 'Granted' : 'Open'}
              </button>
            </div>
          )
        })}
        <div className="r" style={{ padding: '12px 0', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 500 }}>Relay</div>
            <div className="m">{state?.polling ? 'Listening for desktop requests.' : 'Not connected to the desktop.'}</div>
          </div>
          <button type="button" className="ib" disabled={busy} onClick={reconnect}>Reconnect</button>
        </div>
      </div>
      <p style={{ fontSize: 12, color: '#8E8E93', marginTop: 12 }}>
        Android does not allow an app to switch Wi-Fi or Bluetooth directly. Those controls open the
        system panel so you can confirm.
      </p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" className="ib" onClick={onClose}>Done</button>
      </div>
    </div>
  )
}
