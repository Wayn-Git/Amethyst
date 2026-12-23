import { useCallback, useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { api } from '../../api'

/* Runs the LAN pairing window shared by the Pair screen and the Connect screen. */
export function usePhonePairing({ autoStart = true, onPaired } = {}) {
  const [pair, setPair] = useState(null)
  const [status, setStatus] = useState(null)
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(false)
  const [pairedOnce, setPairedOnce] = useState(false)

  const startPairing = useCallback(async () => {
    setStarting(true)
    setError('')
    setPairedOnce(false)
    try {
      const res = await api.startPairingV2()
      setPair(res)
      setStatus({ status: 'waiting_for_phone' })
    } catch (err) {
      setError(err.message || 'Could not start the pairing window')
      setPair(null)
    } finally {
      setStarting(false)
    }
  }, [])

  useEffect(() => {
    if (autoStart) Promise.resolve().then(() => startPairing())
    return () => {
      api.cancelPairingV2().catch(() => {})
      api.nectarlinkCancelPairing().catch(() => {})
    }
  }, [autoStart, startPairing])

  useEffect(() => {
    if (!pair) return undefined
    let active = true
    const timer = window.setInterval(async () => {
      try {
        const st = await api.pairingV2Status()
        if (!active) return
        setStatus(st)
        if ((st?.status === 'approved' || st?.status === 'completed') && !pairedOnce) {
          setPairedOnce(true)
          onPaired?.()
        }
      } catch {
        // Keep polling until the pairing window ends.
      }
    }, 450)
    return () => { active = false; window.clearInterval(timer) }
  }, [pair, onPaired, pairedOnce])

  useEffect(() => {
    const payload = pair?.qr || pair?.qr_payload || pair?.qr_text || ''
    let active = true
    if (!payload) {
      Promise.resolve().then(() => { if (active) setQr('') })
      return () => { active = false }
    }
    QRCode.toDataURL(typeof payload === 'string' ? payload : JSON.stringify(payload), { width: 320, margin: 1 })
      .then((url) => { if (active) setQr(url) })
      .catch(() => { if (active) setQr('') })
    return () => { active = false }
  }, [pair])

  const approve = useCallback(async () => {
    await api.approvePairingV2(status?.device_label || 'Phone')
    if (!pairedOnce) {
      setPairedOnce(true)
      setStatus({ status: 'approved' })
      onPaired?.()
    }
  }, [onPaired, pairedOnce, status?.device_label])

  const deny = useCallback(async () => {
    await api.denyPairingV2()
    setStatus({ status: 'waiting_for_phone' })
  }, [])

  const rawCode = pair?.payload?.code || pair?.code || ''
  const code = rawCode ? `${rawCode.slice(0, 3)} ${rawCode.slice(3)}` : ''
  const host = pair?.payload?.hosts?.find((h) => h && !String(h).includes('127.0.0.1') && !String(h).includes('localhost'))
    || pair?.payload?.hosts?.[0]
    || ''

  const liveStatus = status?.status || 'waiting_for_phone'
  const approved = pairedOnce || liveStatus === 'approved' || liveStatus === 'completed'
  const pending = !approved && liveStatus === 'pending_approval'

  return {
    pair,
    status: { ...(status || {}), status: approved ? 'approved' : liveStatus },
    qr,
    error,
    starting,
    startPairing,
    approve,
    deny,
    code,
    host,
    pending,
    approved,
  }
}
