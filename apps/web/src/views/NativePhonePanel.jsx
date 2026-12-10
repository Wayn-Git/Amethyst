import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import Button from '../components/ui/AppButton.jsx'
import { Input } from '../components/ui/input.tsx'
import { Textarea } from '../components/ui/bento/index.jsx'
import './native-phone.css'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function pretty(value) {
  if (value === undefined) return ''
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

function deviceList(payload) {
  const devices = payload?.devices ?? []
  return Array.isArray(devices) ? devices : []
}

export default function NativePhonePanel({ title = 'Native phone bridge', onRefreshDevices }) {
  const [devices, setDevices] = useState([])
  const [deviceId, setDeviceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [output, setOutput] = useState('')
  const [status, setStatus] = useState(null)
  const [controls, setControls] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [files, setFiles] = useState([])
  const [clipboardText, setClipboardText] = useState('')
  const [replyFor, setReplyFor] = useState('')
  const [replyText, setReplyText] = useState('')

  const loadDevices = useCallback(async () => {
    try {
      const payload = await api.devices()
      const list = deviceList(payload).filter((device) => device.role === 'control')
      setDevices(list)
      setDeviceId((current) => (current && list.some((d) => d.id === current) ? current : list[0]?.id || ''))
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load paired phones.')
    }
  }, [])

  useEffect(() => { loadDevices() }, [loadDevices])

  const device = useMemo(() => devices.find((item) => item.id === deviceId), [devices, deviceId])
  const granted = device?.permissions?.phone === true

  async function grantPhoneAccess() {
    if (!device) return
    setBusy(true)
    setError('')
    try {
      await api.updateDevicePermissions(device.id, { ...device.permissions, phone: true })
      await loadDevices()
      onRefreshDevices?.()
    } catch (err) {
      setError(err.message || 'Could not grant phone access.')
    } finally {
      setBusy(false)
    }
  }

  function fail(message) {
    setError(message)
    setOutput('')
  }

  async function run(op, payload = {}) {
    if (!device || !granted) return null
    setBusy(true)
    setError('')
    try {
      const queued = await api.phoneEnqueue(device.id, op, payload)
      const commandId = queued?.command?.id
      if (!commandId) throw new Error('The queue did not return a command id.')
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        await sleep(700)
        const current = await api.phoneCommand(commandId)
        const row = current?.command
        if (!row) throw new Error('The command disappeared from the queue.')
        if (row.state === 'done') return row.result
        if (row.state === 'failed') throw new Error(row.error || 'The phone reported a failure.')
        if (row.state === 'expired') throw new Error('The phone did not answer in time. Check that the Amethyst app is open.')
      }
      throw new Error('The phone did not answer in time. Check that the Amethyst app is open.')
    } catch (err) {
      fail(err.message || 'Phone operation failed.')
      return null
    } finally {
      setBusy(false)
    }
  }

  async function loadStatus() {
    const result = await run('status.get')
    if (result) { setStatus(result); setOutput(pretty(result)) }
  }

  async function ring() {
    const result = await run('ring', { on: true })
    if (result) setOutput(pretty(result))
  }

  async function stopRing() {
    const result = await run('ring', { on: false })
    if (result) setOutput(pretty(result))
  }

  async function readClipboard() {
    const result = await run('clipboard.get')
    if (result) { setClipboardText(result.text || ''); setOutput(pretty(result)) }
  }

  async function writeClipboard() {
    const result = await run('clipboard.set', { text: clipboardText })
    if (result) setOutput(pretty(result))
  }

  async function loadControls() {
    const result = await run('control.get')
    if (result) { setControls(result); setOutput(pretty(result)) }
  }

  async function setControl(name, value) {
    const result = await run('control.set', { name, value })
    if (result) { setOutput(pretty(result)); await loadControls() }
  }

  async function loadNotifications() {
    const result = await run('notifications.list', { limit: 20 })
    if (result) { setNotifications(Array.isArray(result.items) ? result.items : []); setOutput(pretty(result)) }
  }

  async function dismissNotification(key) {
    const result = await run('notification.dismiss', { key })
    if (result) { await loadNotifications() }
  }

  async function replyNotification() {
    if (!replyFor || !replyText.trim()) return
    const result = await run('notification.reply', { key: replyFor, text: replyText })
    if (result) { setReplyFor(''); setReplyText(''); await loadNotifications() }
  }

  async function browse(path = '') {
    const result = await run('files.list', { path, limit: 100 })
    if (result) { setFiles(Array.isArray(result.items) ? result.items : []); setOutput(pretty(result)) }
  }

  async function download(path) {
    const result = await run('files.download', { uri: path })
    if (result) setOutput(pretty(result))
  }

  async function loadTransfers() {
    setBusy(true); setError('')
    try {
      const result = await api.phoneFiles()
      setOutput(pretty(result))
    } catch (err) {
      fail(err.message || 'Could not list transferred files.')
    } finally { setBusy(false) }
  }

  const volume = controls?.volumePercent

  return (
    <section className="native-phone" aria-labelledby="native-phone-title">
      <header className="native-phone__header">
        <div>
          <h2 id="native-phone-title">{title}</h2>
          <p>Uses the paired Amethyst Android app. No NectarLink CLI or APK involved.</p>
        </div>
        <Button onClick={loadDevices} disabled={busy}>Refresh phones</Button>
      </header>

      <div className="native-phone__picker">
        <label htmlFor="native-phone-device">Paired phone</label>
        <select id="native-phone-device" value={deviceId} onChange={(event) => setDeviceId(event.target.value)} disabled={busy}>
          <option value="">Choose a phone</option>
          {devices.map((item) => <option key={item.id} value={item.id}>{item.name || item.id}</option>)}
        </select>
        {device && !granted && <Button onClick={grantPhoneAccess} disabled={busy}>Grant phone access</Button>}
        {device && granted && <span className="native-phone__pill">Phone access granted</span>}
      </div>

      {error && <p className="native-phone__alert" role="alert">{error}</p>}

      {!device && <p className="native-phone__empty">Pair the Amethyst Android app under Settings → Devices first.</p>}

      {device && !granted && (
        <p className="native-phone__hint">Grant phone access, then open the Amethyst app on the phone and enable the Phone bridge permissions.</p>
      )}

      {device && granted && (
        <div className="native-phone__grid">
          <div className="native-phone__card">
            <h3>Status</h3>
            <div className="native-phone__actions">
              <Button onClick={loadStatus} disabled={busy}>Read status</Button>
              <Button onClick={ring} disabled={busy}>Ring</Button>
              <Button onClick={stopRing} disabled={busy}>Stop ringing</Button>
            </div>
            {status && <dl className="native-phone__facts">
              <div><dt>Battery</dt><dd>{status.battery?.level ?? '—'}%{status.battery?.charging ? ' · charging' : ''}</dd></div>
              <div><dt>Network</dt><dd>{status.connectivity?.type || '—'}{status.connectivity?.wifi ? ' · Wi-Fi' : ''}</dd></div>
              <div><dt>Device</dt><dd>{status.manufacturer} {status.model}</dd></div>
              <div><dt>Android</dt><dd>{status.android}</dd></div>
            </dl>}
          </div>

          <div className="native-phone__card">
            <h3>Controls</h3>
            <div className="native-phone__actions">
              <Button onClick={loadControls} disabled={busy}>Refresh controls</Button>
            </div>
            {controls && <div className="native-phone__controls">
              <label htmlFor="native-volume">Volume {Number.isFinite(volume) ? `${volume}%` : ''}</label>
              <Input
                id="native-volume"
                type="range"
                min="0"
                max="100"
                defaultValue={volume ?? 50}
                disabled={busy}
                onMouseUp={(event) => setControl('volume', Number(event.target.value))}
                onTouchEnd={(event) => setControl('volume', Number(event.currentTarget.value))}
              />
              <div className="native-phone__toggles">
                <Button onClick={() => setControl('dnd', !controls.dnd)} disabled={busy}>{controls.dnd ? 'Turn DND off' : 'Turn DND on'}</Button>
                <Button onClick={() => setControl('flashlight', true)} disabled={busy}>Flashlight on</Button>
                <Button onClick={() => setControl('flashlight', false)} disabled={busy}>Flashlight off</Button>
                <Button onClick={() => setControl('wifi', true)} disabled={busy}>Wi-Fi panel</Button>
                <Button onClick={() => setControl('bluetooth', true)} disabled={busy}>Bluetooth panel</Button>
              </div>
              <p className="native-phone__hint">Android does not let an app switch Wi-Fi or Bluetooth directly. Those buttons open the system panel on the phone.</p>
            </div>}
          </div>

          <div className="native-phone__card">
            <h3>Clipboard</h3>
            <Textarea value={clipboardText} onChange={(event) => setClipboardText(event.target.value)} rows={4} aria-label="Phone clipboard text" />
            <div className="native-phone__actions">
              <Button onClick={readClipboard} disabled={busy}>Copy from phone</Button>
              <Button onClick={writeClipboard} disabled={busy || !clipboardText}>Send to phone</Button>
            </div>
          </div>

          <div className="native-phone__card native-phone__card--wide">
            <h3>Notifications</h3>
            <div className="native-phone__actions">
              <Button onClick={loadNotifications} disabled={busy}>Load notifications</Button>
            </div>
            {notifications.length === 0 ? <p className="native-phone__empty">No mirrored notifications yet. Enable notification access on the phone.</p> : (
              <ul className="native-phone__notifications">
                {notifications.map((item) => <li key={item.key}>
                  <div><strong>{item.app || item.package}</strong><span>{item.title}</span><p>{item.text}</p></div>
                  <div className="native-phone__actions">
                    {item.canReply && <Button onClick={() => { setReplyFor(item.key); setReplyText('') }} disabled={busy}>Reply</Button>}
                    <Button onClick={() => dismissNotification(item.key)} disabled={busy}>Dismiss</Button>
                  </div>
                </li>)}
              </ul>
            )}
            {replyFor && <div className="native-phone__reply">
              <Input value={replyText} onChange={(event) => setReplyText(event.target.value)} placeholder="Reply text" aria-label="Reply text" />
              <Button onClick={replyNotification} disabled={busy || !replyText.trim()}>Send reply</Button>
              <Button onClick={() => setReplyFor('')} disabled={busy}>Cancel</Button>
            </div>}
          </div>

          <div className="native-phone__card native-phone__card--wide">
            <h3>Files</h3>
            <div className="native-phone__actions">
              <Button onClick={() => browse('')} disabled={busy}>Browse phone storage</Button>
              <Button onClick={loadTransfers} disabled={busy}>List received files</Button>
            </div>
            {files.length > 0 && <ul className="native-phone__files">
              {files.map((file) => <li key={file.path || file.name}>
                <span>{file.dir ? '📁' : '📄'} {file.name}</span>
                {!file.dir && <Button onClick={() => download(file.path)} disabled={busy}>Send to PC</Button>}
                {file.dir && <Button onClick={() => browse(file.path)} disabled={busy}>Open</Button>}
              </li>)}
            </ul>}
            <p className="native-phone__hint">Only files the companion app can read are listed. Received files land in <code>~/Downloads/Amethyst Transfers</code>.</p>
          </div>
        </div>
      )}

      {output && <section className="native-phone__output" aria-live="polite"><h3>Result</h3><pre>{output}</pre></section>}
    </section>
  )
}
