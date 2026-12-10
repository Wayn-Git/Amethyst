import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import { api } from '../api'
import Button from '../components/ui/AppButton.jsx'
import Icon from '../components/Icon.jsx'
import './phone-hub.css'
import PhoneFeatures from './PhoneFeatures.jsx'
import NativePhonePanel from './NativePhonePanel.jsx'

function deviceList(payload) {
  const devices = payload?.devices ?? []
  return Array.isArray(devices) ? devices : []
}

function operationError(err, fallback) {
  if (err.message?.startsWith('409:')) return 'NectarLink is busy with another phone operation. Try again when it finishes.'
  return err.message || fallback
}

export default function PhoneHub() {
  const [snapshot, setSnapshot] = useState(null)
  const [pairing, setPairing] = useState(null)
  const [devices, setDevices] = useState([])
  const [devicesLoaded, setDevicesLoaded] = useState(false)
  const [qrData, setQrData] = useState('')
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
      setPairing(pairingStatus)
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
        setPairing(pairingStatus)
        setPairState(pairingStatus.state || 'idle')
      })
      .catch((err) => { if (current) setError(err.message || 'Could not reach the phone service.') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [])

  useEffect(() => {
    const link = pairing?.pairing_link
    let current = true
    if (link) QRCode.toDataURL(link, { width: 192, margin: 1 })
      .then((data) => { if (current) setQrData({ link, data }) })
      .catch(() => { if (current) setError('Could not create the pairing QR code. Use the pairing link instead.') })
    return () => { current = false }
  }, [pairing?.pairing_link])

  useEffect(() => {
    if (!['running', 'confirmation_required'].includes(pairState)) return undefined
    let active = true
    const timer = window.setInterval(async () => {
      try {
        const result = await api.nectarlinkPairingStatus()
        if (!active) return
        setPairing(result)
        setPairState(result.state || 'idle')
        if (result.state === 'complete') {
          setNotice('Pairing completed. Load your paired phones to see the device list.')
          setDevicesLoaded(false)
        }
        if (result.state === 'failed') setError('Pairing failed. Check the phone and try again.')
        if (result.state === 'expired') setError('Pairing expired. Start again when your phone is ready.')
      } catch (err) {
        if (active) setError(err.message || 'Could not check pairing status.')
      }
    }, 1500)
    return () => { active = false; window.clearInterval(timer) }
  }, [pairState])

  const available = snapshot?.available === true
  const loadDevices = async () => {
    setWorking(true)
    setError('')
    try {
      const result = await api.nectarlinkDevices()
      setDevices(deviceList(result))
      setDevicesLoaded(true)
    } catch (err) {
      setError(operationError(err, 'Could not load paired phones.'))
    } finally {
      setWorking(false)
    }
  }
  const startPairing = async () => {
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const result = await api.nectarlinkPair()
      setPairing(result)
      setPairState(result.state || 'running')
      setNotice('Pairing started. Scan the private QR code on your phone. Compare safety codes if prompted.')
    } catch (err) {
      setError(operationError(err, 'Could not start pairing.'))
    } finally {
      setWorking(false)
    }
  }
  const answerPairing = async (confirmed) => {
    const sasCode = pairing?.sas_code
    if (!/^\d{6}$/.test(sasCode || '')) {
      setError('The safety code is no longer available. Wait for the current code or restart pairing.')
      return
    }
    setWorking(true)
    setError('')
    try {
      const result = confirmed
        ? await api.nectarlinkConfirmPairing(true, sasCode)
        : await api.nectarlinkCancelPairing()
      setPairing(result)
      setPairState(result.state || (confirmed ? 'running' : 'rejected'))
      setNotice(confirmed ? 'Safety code confirmed. Completing pairing…' : 'Pairing rejected.')
    } catch (err) {
      setError(err.message?.startsWith('409:')
        ? 'Pairing changed before the safety-code decision was accepted. Review the current code and try again.'
        : err.message || 'Could not submit the safety-code decision.')
    } finally {
      setWorking(false)
    }
  }
  const cancelPairing = async () => {
    setWorking(true)
    try {
      await api.nectarlinkCancelPairing()
      setPairState('cancelled')
      setPairing(null)
      setNotice('Pairing cancelled.')
    } catch (err) {
      setError(err.message || 'Could not cancel pairing.')
    } finally {
      setWorking(false)
    }
  }
  const ring = async (device) => {
    if (!window.confirm(`Ring ${device.name || 'this phone'}?`)) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      await api.nectarlinkRing(device.id)
      setNotice('Ring request sent.')
    } catch (err) {
      setError(operationError(err, 'Could not ring this phone.'))
    } finally {
      setWorking(false)
    }
  }

  const pairedDevices = useMemo(() => deviceList({ devices }), [devices])
  const sasCode = pairing?.sas_code
  const pairingLink = pairing?.pairing_link
  const pairingQr = qrData?.link === pairingLink ? qrData.data : ''
  const pairingActive = ['running', 'confirmation_required'].includes(pairState)

  return (
    <main className="phone-hub">
      <header className="phone-hub__header">
        <div><div className="phone-hub__eyebrow">PHONE</div><h1>Phone</h1><p>Pair and manage your companion phone.</p></div>
        <Button type="button" className="phone-hub__refresh" onClick={refresh} disabled={loading} aria-label="Refresh phone status"><Icon name="refresh" size={16} /> Refresh</Button>
      </header>

      <section className="phone-hub__status" aria-live="polite">
        <div className="phone-hub__device-icon" aria-hidden="true"><Icon name="device-mobile" size={26} /></div>
        <div className="phone-hub__status-copy">
          <span className={`phone-hub__pill ${available ? 'is-ready' : 'is-muted'}`}><i />{loading ? 'Checking status' : available ? 'Engine available' : 'Native bridge ready'}</span>
          <h2>{loading ? 'Checking your setup…' : available ? 'Ready to connect' : 'Native phone features'}</h2>
          <p>{loading ? 'Checking the NectarLink service.' : available ? 'Start pairing to connect your phone.' : 'Use the native bridge below with the Amethyst Android app. NectarLink is not required for these features.'}</p>
        </div>
      </section>

      {error && <div className="phone-hub__alert" role="alert"><span>{error}</span><Button onClick={refresh}>Try again</Button></div>}
      {notice && <div className="phone-hub__notice" role="status">{notice}</div>}

      {!available && !loading && <section className="phone-hub__setup"><div className="phone-hub__setup-mark"><Icon name="info" size={16} /></div><div><h3>Extra features need NectarLink</h3><p>SMS, calls, contacts, photos, input and screen capture still use the optional NectarLink CLI. Build it with <code>npm run build:nectarlink</code> if you need those; core features above do not.</p></div></section>}

      <section className="phone-hub__section">
        <div className="phone-hub__section-title"><div><h2>Your phones</h2><p>Paired devices managed by the local NectarLink engine.</p></div><Button onClick={loadDevices} disabled={!available || working || pairingActive}>{working ? 'Working…' : 'Load paired phones'}</Button></div>
        {pairingActive && <div className="phone-hub__pairing" role="status">
          <div className="phone-hub__pairing-copy"><h3>{pairState === 'confirmation_required' ? 'Compare safety codes' : 'Pairing in progress'}</h3><p>{pairState === 'confirmation_required' ? 'Confirm only if the code shown on your phone matches exactly.' : 'Scan this pairing code with your phone. The device list is paused until pairing finishes.'}</p>
            {sasCode && <div className="phone-hub__sas" aria-label={`Safety code ${sasCode}`}>{sasCode.slice(0, 3)} {sasCode.slice(3)}</div>}
            {pairingLink && <a className="phone-hub__link" href={pairingLink}>{pairingLink}</a>}
            {pairState === 'confirmation_required' ? <div className="phone-hub__pairing-actions"><Button onClick={() => answerPairing(true)} disabled={working}>Codes match — confirm</Button><Button className="phone-hub__reject" onClick={() => answerPairing(false)} disabled={working}>Codes differ — reject</Button></div> : <Button onClick={cancelPairing} disabled={working}>Cancel pairing</Button>}
          </div>{pairingQr && <img src={pairingQr} alt="NectarLink pairing link QR code" />}
        </div>}
        {!pairingActive && (!devicesLoaded || pairedDevices.length === 0) && <div className="phone-hub__empty"><div className="phone-hub__empty-icon"><Icon name="device-mobile" size={25} /></div><h3>{devicesLoaded ? 'No phones paired' : 'Paired-device list not loaded'}</h3><p>{devicesLoaded ? 'Pair your phone to see it here.' : available ? 'Load the list when you want to check which phones are paired.' : 'The paired-device list will be available when the native engine is ready.'}</p></div>}
        {!pairingActive && pairedDevices.map((device) => {
          const state = ['online', 'offline', 'connecting'].includes(device.status) ? device.status : 'unknown'
          const label = { online: 'Online · current snapshot', offline: 'Offline · current snapshot', connecting: 'Connecting · current snapshot', unknown: 'Status unavailable' }[state]
          return <article className="phone-hub__device" key={device.id}>
          <div className="phone-hub__device-icon"><Icon name="device-mobile" size={24} /></div><div className="phone-hub__device-info"><h3>{device.name || 'Phone'}</h3><span className={`phone-hub__device-status is-${state}`}><i />{label}</span></div>
          <Button onClick={() => ring(device)} disabled={!available || !device.id || working}>Ring phone</Button>
        </article>
        })}
      </section>

      <NativePhonePanel onRefreshDevices={refresh} />

      {available && <PhoneFeatures devices={pairedDevices} disabled={!available || working || pairingActive} onNearbyPaired={refresh} />}

      {available && <section className="phone-hub__pair-cta"><div><h2>Pair a phone</h2><p>Install the <a href="https://github.com/thtbee/nectarlink/releases/latest" target="_blank" rel="noreferrer">NectarLink Android companion</a>, then scan the private QR code. Compare safety codes if prompted.</p></div><Button onClick={startPairing} disabled={working || pairingActive}>＋ Pair a phone</Button></section>}
    </main>
  )
}
