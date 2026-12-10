import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import Button from '../components/ui/AppButton.jsx'
import './phone-hub.css'

function deviceList(payload) {
  const devices = payload?.devices ?? payload?.paired_devices ?? []
  return Array.isArray(devices) ? devices : []
}

function isConnected(device) {
  return device.connected === true || ['connected', 'online'].includes(String(device.status || '').toLowerCase())
}

export default function PhoneHub() {
  const [snapshot, setSnapshot] = useState(null)
  const [pairing, setPairing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pairState, setPairState] = useState('idle')

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [status, pairingStatus] = await Promise.all([api.nectarlinkStatus(), api.nectarlinkPairingStatus()])
      setSnapshot(status)
      setPairState(pairingStatus.state || 'idle')
    } catch (err) {
      setError(err.message || 'Could not reach the phone service.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let current = true
    Promise.all([api.nectarlinkStatus(), api.nectarlinkPairingStatus()])
      .then(([status, pairingStatus]) => {
        if (!current) return
        setSnapshot(status)
        setPairState(pairingStatus.state || 'idle')
        setError('')
      })
      .catch((err) => {
        if (current) setError(err.message || 'Could not reach the phone service.')
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [])

  useEffect(() => {
    if (pairState !== 'running') return undefined
    const timer = window.setInterval(async () => {
      try {
        const result = await api.nectarlinkPairingStatus()
        if (result.state !== 'running') {
          setPairState(result.state)
          if (result.state === 'complete') setNotice('Pairing completed.')
          if (result.state === 'failed') setError('Pairing failed. Check the phone and try again.')
          await refresh()
        }
      } catch (err) {
        setError(err.message || 'Could not check pairing status.')
      }
    }, 1500)
    return () => window.clearInterval(timer)
  }, [pairState, refresh])

  const devices = useMemo(() => deviceList(snapshot), [snapshot])
  const available = snapshot?.available === true || snapshot?.engine_available === true
  const connectedCount = devices.filter(isConnected).length
  const startPairing = async () => {
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await api.nectarlinkPair()
      setPairing(result)
      setPairState(result.state || 'running')
      setNotice('Pairing is running. Complete the prompts on your phone.')
    } catch (err) {
      setError(err.message || 'Could not start pairing.')
    } finally {
      setWorking(false)
    }
  }
  const ring = async (device) => {
    if (!window.confirm(`Ring ${device.name || device.device_name || 'this phone'}?`)) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      await api.nectarlinkRing(device.id || device.device_id)
      setNotice('Ring request sent.')
    } catch (err) {
      setError(err.message || 'Could not ring this phone.')
    } finally {
      setWorking(false)
    }
  }

  const code = pairing?.pairing_code || pairing?.code
  const qr = pairing?.qr_code || pairing?.qr
  const prerequisite = snapshot?.prerequisite || snapshot?.message
  return (
    <main className="phone-hub">
      <header className="phone-hub__header">
        <div><div className="phone-hub__eyebrow">NECTARLINK</div><h1>Phone</h1><p>Pair and manage your companion phone.</p></div>
        <Button type="button" className="phone-hub__refresh" onClick={refresh} disabled={loading} aria-label="Refresh phone status">↻ <span>Refresh</span></Button>
      </header>

      <section className="phone-hub__status" aria-live="polite">
        <div className="phone-hub__device-icon" aria-hidden="true">⌁</div>
        <div className="phone-hub__status-copy">
          <span className={`phone-hub__pill ${available ? 'is-ready' : 'is-muted'}`}><i />{loading ? 'Checking status' : available ? 'Engine available' : 'Engine unavailable'}</span>
          <h2>{loading ? 'Checking your setup…' : available ? 'Ready to connect' : 'Native engine not available'}</h2>
          <p>{loading ? 'Checking the NectarLink service.' : available ? 'Pair a phone to get started.' : prerequisite || 'The native NectarLink engine is not installed or running on this device.'}</p>
        </div>
        <div className="phone-hub__counts"><strong>{devices.length}</strong><span>paired</span><strong>{connectedCount}</strong><span>connected</span></div>
      </section>

      {error && <div className="phone-hub__alert" role="alert"><span>{error}</span><Button onClick={refresh}>Try again</Button></div>}
      {notice && <div className="phone-hub__notice" role="status">{notice}</div>}

      {!available && !loading && <section className="phone-hub__setup"><div className="phone-hub__setup-mark">i</div><div><h3>Setup required</h3><p>NectarLink needs its native engine before pairing or phone actions can be used. Once it is available, this page will show the setup and connection state here.</p></div></section>}

      <section className="phone-hub__section">
        <div className="phone-hub__section-title"><div><h2>Your phones</h2><p>Paired devices and their current connection state.</p></div><Button onClick={startPairing} disabled={!available || working}>{working ? 'Working…' : '＋ Pair a phone'}</Button></div>
        {pairing && (code || qr) && <div className="phone-hub__pairing"><div><h3>Finish pairing</h3><p>Open NectarLink on your phone and use this pairing information.</p>{code && <code>{code}</code>}</div>{qr && <img src={qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`} alt="NectarLink pairing QR code" />}</div>}
        {pairState === 'running' && <div className="phone-hub__pairing-state" role="status"><span className="phone-hub__spinner" />Pairing in progress · follow the prompts on your phone <Button disabled={working} onClick={async () => { setWorking(true); try { await api.nectarlinkCancelPairing(); setPairState('idle'); setNotice('Pairing cancelled.') } catch (err) { setError(err.message || 'Could not cancel pairing.') } finally { setWorking(false) } }}>Cancel</Button></div>}
        {!loading && devices.length === 0 && <div className="phone-hub__empty"><div className="phone-hub__empty-icon">▯</div><h3>No phones paired</h3><p>{available ? 'Pair your phone to see its connection status and available actions here.' : 'Phone pairing will be available when the native engine is ready.'}</p></div>}
        {devices.map((device, index) => {
          const connected = isConnected(device)
          const id = device.id || device.device_id || `${device.name}-${index}`
          return <article className="phone-hub__device" key={id}>
            <div className="phone-hub__device-icon">▯</div><div className="phone-hub__device-info"><h3>{device.name || device.device_name || 'Phone'}</h3><span>{device.platform || device.model || 'NectarLink companion'}</span></div>
            <span className={`phone-hub__connection ${connected ? 'is-connected' : ''}`}><i />{connected ? 'Connected' : device.connected === false ? 'Paired · offline' : 'Paired · connection unknown'}</span>
            <Button onClick={() => ring(device)} disabled={!available || !device.id || working}>Ring phone</Button>
          </article>
        })}
      </section>
    </main>
  )
}
