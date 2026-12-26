import { useCallback, useEffect, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'

export default function PhoneHubCameraModal() {
  const ctx = usePhoneHub()
  const {
    cameraModal, closeCamera, uploadFiles, setNotice, setError, activeDevice, askPermission,
    uiPrefs,
  } = ctx
  const mode = cameraModal?.mode || 'photo'
  const [source, setSource] = useState(cameraModal?.source || 'phone')
  const [cameras, setCameras] = useState([])
  const [camera, setCamera] = useState(uiPrefs.defaultCamera || '')
  const [pcStreaming, setPcStreaming] = useState(false)
  const [phoneStatus, setPhoneStatus] = useState(null)
  const [lastShot, setLastShot] = useState('')
  const [capturing, setCapturing] = useState(false)
  const [streamKey, setStreamKey] = useState(0)
  const pcStreamingRef = useRef(false)
  const phoneStatusRef = useRef(null)

  useEffect(() => { pcStreamingRef.current = pcStreaming }, [pcStreaming])
  useEffect(() => { phoneStatusRef.current = phoneStatus }, [phoneStatus])
  useEffect(() => { setStreamKey((k) => k + 1) }, [source])

  const refreshPhone = useCallback(async () => {
    const st = await api.get('/remote/phone-camera/status').catch(() => null)
    setPhoneStatus(st)
    return st
  }, [])

  useEffect(() => {
    let active = true
    api.remoteCameraList().then((res) => {
      if (!active) return
      const list = Array.isArray(res?.cameras) ? res.cameras : []
      setCameras(list)
      setCamera((cur) => {
        if (cur && list.some((c) => c.device === cur)) return cur
        const preferred = uiPrefs.defaultCamera
        if (preferred && list.some((c) => c.device === preferred)) return preferred
        return list[0]?.device || ''
      })
    }).catch(() => {})
    refreshPhone().then((st) => {
      if (!active) return
      if (st?.active && !cameraModal?.source) setSource('phone')
    })
    return () => { active = false }
  }, [cameraModal?.source, refreshPhone, uiPrefs.defaultCamera])

  useEffect(() => {
    if (source !== 'phone') return undefined
    const timer = window.setInterval(() => refreshPhone(), 2000)
    return () => window.clearInterval(timer)
  }, [source, refreshPhone])

  useEffect(() => {
    if (source !== 'pc') return undefined
    setPcStreaming(true)
    return () => {
      setPcStreaming(false)
      api.remoteCameraStop().catch(() => {})
    }
  }, [source])

  useEffect(() => () => {
    if (pcStreamingRef.current) api.remoteCameraStop().catch(() => {})
  }, [])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeCamera?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [closeCamera])

  const capture = async () => {
    if (capturing) return
    setCapturing(true)
    try {
      let dataUrl = ''
      if (source === 'pc') {
        if (!camera) throw new Error('No PC camera is available.')
        const res = await api.remoteCameraSnapshot(camera)
        dataUrl = res?.image || ''
      } else {
        if (!phoneStatusRef.current?.active && !phoneStatusRef.current?.has_frame && !phoneStatus?.has_frame) {
          const st = await refreshPhone()
          if (!st?.active && !st?.has_frame) throw new Error('Phone camera is not streaming yet.')
        }
        const res = await api.get('/remote/phone-camera/snapshot?format=json')
        dataUrl = res?.image || ''
      }
      if (!dataUrl) throw new Error('No camera frame was captured.')
      setLastShot(dataUrl)
      const blob = await (await fetch(dataUrl)).blob()
      const ext = blob.type.includes('png') ? 'png' : 'jpg'
      const file = new File([blob], `${mode === 'scan' ? 'scan' : 'photo'}-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' })
      await uploadFiles?.([file])
      setNotice?.(`Saved ${mode === 'scan' ? 'scan' : 'photo'} to Transfers`)
    } catch (err) {
      setError(err.message || 'Capture failed')
    } finally {
      setCapturing(false)
    }
  }

  const phoneActive = Boolean(phoneStatus?.active || phoneStatus?.has_frame)
  const previewUrl = source === 'pc'
    ? (pcStreaming && camera ? appendAuthToken(`${getBase()}/remote/camera/stream?device=${encodeURIComponent(camera)}&fps=15&quality=5&t=${streamKey}`) : '')
    : (phoneStatus?.active ? appendAuthToken(`${getBase()}/remote/phone-camera/stream?t=${streamKey}`) : '')

  return (
    <div
      className="phx-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'scan' ? 'Scan document' : 'Take a photo'}
      onMouseDown={(e) => { if (e.target === e.currentTarget) closeCamera?.() }}
    >
      <div className="phx-modal">
        <div className="phx-modal-head">
          <h2>{mode === 'scan' ? 'Scan document' : 'Take a photo'}</h2>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => closeCamera?.()}>
            <Icon name="x" size={14} /> Close
          </button>
        </div>
        <div className="phx-actions-row" style={{ marginTop: 0 }}>
          <div className="phx-sg" role="group" aria-label="Camera source">
            <button
              type="button"
              className={source === 'phone' ? 'is-sel' : ''}
              aria-pressed={source === 'phone'}
              onClick={() => setSource('phone')}
            >
              Phone camera
            </button>
            <button
              type="button"
              className={source === 'pc' ? 'is-sel' : ''}
              aria-pressed={source === 'pc'}
              onClick={() => setSource('pc')}
            >
              PC webcam
            </button>
          </div>
          {source === 'pc' && cameras.length > 0 && (
            <select
              className="phx-inp"
              style={{ width: 200, minHeight: 34, height: 34 }}
              aria-label="PC camera"
              value={camera}
              onChange={(e) => setCamera(e.target.value)}
            >
              {cameras.map((c) => (
                <option key={c.device} value={c.device}>{c.name || c.device}</option>
              ))}
            </select>
          )}
        </div>

        <div className="phx-screen-stage" style={{ minHeight: 240, aspectRatio: '16 / 10' }}>
          {previewUrl && (
            <img
              key={previewUrl}
              src={previewUrl}
              alt={source === 'pc' ? 'PC webcam preview' : 'Phone camera preview'}
              onError={() => {}}
            />
          )}
          {!previewUrl && (
            <div style={{ textAlign: 'center', padding: 18, maxWidth: 360 }}>
              <b>{source === 'pc' ? 'Starting PC webcam…' : 'Phone camera is not streaming'}</b>
              <p className="phx-mut" style={{ margin: '4px 0 10px' }}>
                {source === 'pc'
                  ? (camera ? 'Waiting for camera frames.' : 'No PC camera was detected.')
                  : 'Open Amethyst on your phone and start Webcam, or switch to the PC webcam.'}
              </p>
              {source === 'phone' && (
                <div className="phx-actions-row" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => askPermission('camera', 'Allow camera access in Amethyst to stream phone camera frames.')}
                  >
                    Prompt camera permission
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" onClick={() => { setStreamKey((k) => k + 1); refreshPhone() }}>
                    Refresh status
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {lastShot && (
          <div className="phx-actions-row" style={{ marginTop: 0 }}>
            <img src={lastShot} alt="Last captured image" style={{ width: 84, height: 56, objectFit: 'cover', borderRadius: 'var(--r-lg, 10px)' }} />
            <span className="phx-mut">Saved to Amethyst Transfers</span>
          </div>
        )}

        <div className="phx-actions-row" style={{ justifyContent: 'space-between' }}>
          <span className="phx-mut">
            {activeDevice ? `Saving from ${source === 'pc' ? 'this PC' : activeDevice.name}` : 'Capture works without a phone using the PC webcam.'}
          </span>
          <button
            type="button"
            className="phx-p"
            disabled={capturing || (source === 'phone' && !phoneActive && !phoneStatus?.has_frame)}
            onClick={capture}
          >
            <Icon name="camera" size={15} /> {capturing ? 'Capturing…' : mode === 'scan' ? 'Capture scan' : 'Capture photo'}
          </button>
        </div>
      </div>
    </div>
  )
}
