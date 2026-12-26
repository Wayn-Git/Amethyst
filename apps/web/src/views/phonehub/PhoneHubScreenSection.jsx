import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, NotchSlider, Segmented, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import PhoneMirrorPanel from './PhoneScreenMirror.jsx'
import { formatSecs } from './phonehubUtils.js'

function SwitchRow({ icon, title, sub, checked, onChange, disabled }) {
  return (
    <div className="phx-row">
      <span className="phx-ico"><Icon name={icon} size={18} strokeWidth={1.7} /></span>
      <div className="phx-t">
        <b>{title}</b>
        <span className="phx-mut">{sub}</span>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </div>
  )
}

function WebcamPanel() {
  const ctx = usePhoneHub()
  const {
    activeDevice, phonePerms, askPermission, uiPrefs, updateUiPrefs, uploadFiles,
    setNotice, setError,
  } = ctx
  const [source, setSource] = useState('pc')
  const [cameras, setCameras] = useState([])
  const [camera, setCamera] = useState(uiPrefs.defaultCamera || '')
  const [fps, setFps] = useState(15)
  const [pcStreaming, setPcStreaming] = useState(false)
  const [streamKey, setStreamKey] = useState(0)
  const [phoneStatus, setPhoneStatus] = useState(null)
  const [phoneKey, setPhoneKey] = useState(0)
  const [capturing, setCapturing] = useState(false)
  const [lastShot, setLastShot] = useState('')
  const pcStreamingRef = useRef(false)

  useEffect(() => { pcStreamingRef.current = pcStreaming }, [pcStreaming])

  const loadCameras = useCallback(async () => {
    try {
      const res = await api.remoteCameraList()
      const list = Array.isArray(res?.cameras) ? res.cameras : []
      setCameras(list)
      setCamera((cur) => {
        if (cur && list.some((c) => c.device === cur)) return cur
        const preferred = uiPrefs.defaultCamera
        if (preferred && list.some((c) => c.device === preferred)) return preferred
        return list[0]?.device || ''
      })
    } catch (err) {
      setError(err.message || 'Could not list PC cameras')
    }
  }, [setError, uiPrefs.defaultCamera])

  const refreshPhoneStatus = useCallback(async () => {
    try {
      const st = await api.get('/remote/phone-camera/status')
      setPhoneStatus(st)
      return st
    } catch {
      setPhoneStatus(null)
      return null
    }
  }, [])

  useEffect(() => {
    Promise.resolve().then(async () => {
      await loadCameras()
      const st = await refreshPhoneStatus()
      if (st?.active) setSource('phone')
    })
  }, [loadCameras, refreshPhoneStatus])

  useEffect(() => {
    if (source !== 'phone') return undefined
    const timer = window.setInterval(() => {
      refreshPhoneStatus()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [source, refreshPhoneStatus])

  useEffect(() => () => {
    if (pcStreamingRef.current) api.remoteCameraStop().catch(() => {})
  }, [])

  const stopPc = () => {
    setPcStreaming(false)
    api.remoteCameraStop().catch(() => {})
  }

  const capture = async () => {
    if (capturing) return
    setCapturing(true)
    try {
      let dataUrl = ''
      if (source === 'pc') {
        if (!camera) throw new Error('Choose a PC camera first.')
        const res = await api.remoteCameraSnapshot(camera)
        dataUrl = res?.image || ''
      } else {
        const res = await api.get('/remote/phone-camera/snapshot?format=json')
        dataUrl = res?.image || ''
      }
      if (!dataUrl) throw new Error('No camera frame is available yet.')
      setLastShot(dataUrl)
      const blob = await (await fetch(dataUrl)).blob()
      const ext = blob.type.includes('png') ? 'png' : 'jpg'
      const file = new File([blob], `camera-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' })
      await uploadFiles?.([file])
      setNotice?.('Saved camera frame to Transfers')
    } catch (err) {
      setError(err.message || 'Camera capture failed')
    } finally {
      setCapturing(false)
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="camera"
        title="No camera paired"
        text="Pair a phone to preview its camera, or use this PC’s webcam."
        actionLabel="Open PC webcam"
        onAction={() => setSource('pc')}
      />
    )
  }

  const pcUrl = camera
    ? appendAuthToken(`${getBase()}/remote/camera/stream?device=${encodeURIComponent(camera)}&fps=${fps}&quality=5&t=${streamKey}`)
    : ''
  const phoneActive = Boolean(phoneStatus?.active)
  const phoneUrl = phoneActive
    ? appendAuthToken(`${getBase()}/remote/phone-camera/stream?t=${phoneKey}`)
    : ''
  const activeUrl = source === 'pc' ? (pcStreaming ? pcUrl : '') : (phoneActive ? phoneUrl : '')

  return (
    <div className="phx-lay phx-lay--340">
      <section className="phx-bcard" aria-label="Camera preview">
        <div className="phx-bcard-head"><h2>Preview</h2></div>
        <div className="phx-screen-stage">
          {activeUrl ? (
            <img
              key={activeUrl}
              src={activeUrl}
              alt={source === 'pc' ? 'PC webcam preview' : 'Phone camera preview'}
              onError={() => {
                if (source === 'pc') setPcStreaming(false)
              }}
            />
          ) : (
            <div style={{ textAlign: 'center', padding: 20, maxWidth: 340 }}>
              <b>
                {source === 'pc'
                  ? 'PC webcam is off'
                  : phoneActive
                    ? 'Loading phone camera…'
                    : 'Phone camera is not streaming'}
              </b>
              <p className="phx-mut" style={{ margin: '4px 0 12px' }}>
                {source === 'pc'
                  ? (camera ? 'Start the stream below to preview this camera.' : 'No PC camera was detected.')
                  : 'Open Amethyst on your phone and start Webcam to push frames to this PC.'}
              </p>
              {source === 'pc' && camera && !pcStreaming && (
                <button type="button" className="phx-p phx-btn-sm" onClick={() => { setStreamKey((k) => k + 1); setPcStreaming(true) }}>
                  Start PC webcam
                </button>
              )}
              {source === 'phone' && (
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => {
                    setPhoneKey((k) => k + 1)
                    refreshPhoneStatus()
                  }}
                >
                  Refresh status
                </button>
              )}
            </div>
          )}
        </div>
        {lastShot && (
          <div className="phx-row-actions" style={{ marginTop: 8 }}>
            <img src={lastShot} alt="Last captured frame" style={{ width: 64, height: 40, objectFit: 'cover', borderRadius: 8 }} />
            <span className="phx-mut">Last capture saved to Transfers</span>
          </div>
        )}
      </section>

      <aside className="phx-col" aria-label="Camera settings">
        <section className="phx-bcard">
          <div className="phx-bcard-head"><h2>Camera</h2></div>
          <div className="phx-row" style={{ borderTop: 0, paddingTop: 4 }}>
            <div className="phx-t">
              <b>Source</b>
              <span className="phx-mut">Phone camera or this PC</span>
            </div>
            <Segmented
              label="Camera source"
              options={[
                { value: 'phone', label: 'Phone' },
                { value: 'pc', label: 'PC' },
              ]}
              value={source}
              onChange={(next) => {
                setSource(next)
                if (next === 'phone') refreshPhoneStatus()
              }}
            />
          </div>

          {source === 'pc' ? (
            <>
              <div className="phx-row">
                <div className="phx-t">
                  <b>Camera device</b>
                  <span className="phx-mut">{cameras.length} available</span>
                </div>
                <select
                  className="phx-inp"
                  style={{ width: 170, minHeight: 34, height: 34 }}
                  aria-label="PC camera device"
                  value={camera}
                  onChange={(e) => {
                    setCamera(e.target.value)
                    updateUiPrefs({ defaultCamera: e.target.value })
                    if (pcStreaming) setStreamKey((k) => k + 1)
                  }}
                >
                  {cameras.length === 0 && <option value="">No cameras</option>}
                  {cameras.map((c) => (
                    <option key={c.device} value={c.device}>{c.name || c.device}</option>
                  ))}
                </select>
              </div>
              <div className="phx-row">
                <div className="phx-t">
                  <b>Frame rate</b>
                  <span className="phx-mut">Frames per second</span>
                </div>
                <Segmented
                  label="Webcam frame rate"
                  options={[
                    { value: 15, label: '15' },
                    { value: 30, label: '30' },
                  ]}
                  value={fps}
                  onChange={(next) => {
                    setFps(next)
                    if (pcStreaming) setStreamKey((k) => k + 1)
                  }}
                />
              </div>
              <div className="phx-actions-row">
                {pcStreaming ? (
                  <button type="button" className="phx-b phx-btn-sm" onClick={stopPc}>Stop stream</button>
                ) : (
                  <button
                    type="button"
                    className="phx-p phx-btn-sm"
                    disabled={!camera}
                    onClick={() => { setStreamKey((k) => k + 1); setPcStreaming(true) }}
                  >
                    Start stream
                  </button>
                )}
                <button type="button" className="phx-b phx-btn-sm" onClick={loadCameras}>Refresh cameras</button>
              </div>
            </>
          ) : (
            <>
              <div className="phx-row">
                <div className="phx-t">
                  <b>Phone camera stream</b>
                  <span className="phx-mut">{phoneActive ? 'Live' : 'Not streaming'}</span>
                </div>
                <span className={`phx-status-dot${phoneActive ? ' is-on' : ''}`} />
              </div>
              <div className="phx-actions-row">
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={!phonePerms?.camera && false}
                  onClick={() => askPermission('camera', 'Allow camera access in Amethyst to stream phone camera frames.')}
                >
                  Prompt camera permission
                </button>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => { setPhoneKey((k) => k + 1); refreshPhoneStatus() }}
                >
                  Refresh
                </button>
              </div>
              {phoneStatus?.facing && (
                <p className="phx-mut" style={{ marginTop: 8 }}>
                  {phoneStatus.facing} camera{phoneStatus.width && phoneStatus.height ? `, ${phoneStatus.width}×${phoneStatus.height}` : ''}{phoneStatus.fps ? `, ${phoneStatus.fps} fps` : ''}
                </p>
              )}
            </>
          )}

          <div className="phx-actions-row">
            <button
              type="button"
              className="phx-p phx-btn-sm"
              disabled={capturing || (source === 'pc' ? !pcStreaming : !phoneActive)}
              onClick={capture}
            >
              <Icon name="camera" size={15} /> {capturing ? 'Capturing…' : 'Capture frame'}
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

function AudioPanel() {
  const ctx = usePhoneHub()
  const {
    audioState, phoneControls, soundPrefs, media, toggleSpeakerBridge, toggleMicBridge,
    updateSoundPrefs, togglePcMute, pcVolumeChange, togglePcMicMute, mediaAction,
    toggleNativeControl, busy, online, activeDevice, navigate,
  } = ctx
  const speakerOn = Boolean(audioState?.speakerOn || phoneControls?.speakerOn)
  const micOn = Boolean(audioState?.micOn || phoneControls?.micOn)
  const chimeVolume = typeof soundPrefs?.volume === 'number' ? soundPrefs.volume : 100
  const pcVolume = typeof media?.volume === 'number' ? media.volume : 100
  const muted = Boolean(media?.muted)
  const phoneVolPct = Number.isFinite(Number(phoneControls?.volumePercent))
    ? Number(phoneControls.volumePercent)
    : Math.round(((Number(phoneControls?.volume) || 0) / (Number(phoneControls?.volumeMax) || 15)) * 100)
  const players = Array.isArray(media?.players) ? media.players : []
  const activePlayer = players.find((p) => p.id === media?.activePlayer) || players[0] || null
  const [phoneVolDraft, setPhoneVolDraft] = useState(null)
  const [chimeDraft, setChimeDraft] = useState(null)

  if (!activeDevice) {
    return (
      <EmptyState
        icon="sound"
        title="No phone paired"
        text="Pair a phone to route sound between this PC and the phone."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  return (
    <div className="phx-lay phx-lay--2">
      <div className="phx-col" style={{ gap: 16 }}>
        <section className="phx-bcard" aria-label="Sound routing">
          <div className="phx-bcard-head"><h2>Sound routing</h2></div>
          <div className="phx-well">
            <SwitchRow
              icon="speaker"
              title="PC audio to phone"
              sub="Streams this PC’s audio to the phone speaker"
              checked={speakerOn}
              onChange={toggleSpeakerBridge}
            />
            <SwitchRow
              icon="sound"
              title="Phone sound to PC"
              sub="Plays phone notifications and chimes on this PC"
              checked={Boolean(soundPrefs?.enabled)}
              onChange={(next) => updateSoundPrefs({ enabled: next })}
            />
            <SwitchRow
              icon="mic"
              title="Phone as microphone"
              sub="Streams the phone microphone to this PC"
              checked={micOn}
              onChange={toggleMicBridge}
            />
          </div>
        </section>

        <section className="phx-bcard" aria-label="Sound levels">
          <div className="phx-bcard-head">
            <h2>Sound levels</h2>
            <span className="phx-bcard-meta">Synced with {activeDevice.name}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <NotchSlider
              icon="phone"
              title="Phone volume"
              value={phoneVolDraft ?? phoneVolPct}
              ticks
              label="Phone volume"
              disabled={busy || !online}
              onChange={(v) => setPhoneVolDraft(v)}
              onCommit={(v) => {
                setPhoneVolDraft(null)
                toggleNativeControl('volume', v)
              }}
            />
            <div style={{ borderTop: '1px solid var(--phx-line)', paddingTop: 14 }}>
              <NotchSlider
                icon="bell"
                title="Notification chime volume"
                value={chimeDraft ?? chimeVolume}
                ticks
                label="Notification chime volume"
                onChange={(v) => setChimeDraft(v)}
                onCommit={(v) => {
                  setChimeDraft(null)
                  updateSoundPrefs({ volume: v })
                }}
              />
            </div>
            <div style={{ borderTop: '1px solid var(--phx-line)', paddingTop: 14 }}>
              <NotchSlider
                icon="sound"
                title="PC output volume"
                value={muted ? 0 : pcVolume}
                ticks
                label="PC volume"
                formatValue={(v) => (muted ? 'Muted' : `${Math.round(v)}%`)}
                onChange={pcVolumeChange}
              />
            </div>
          </div>
        </section>
      </div>

      <aside className="phx-col" aria-label="PC media">
        <section className="phx-bcard">
          <div className="phx-bcard-head">
            <h2>PC media</h2>
            {activePlayer && (
              <span className="phx-bcard-meta">{activePlayer.playing ? 'Playing' : 'Paused'}</span>
            )}
          </div>
          {activePlayer ? (
            <div>
              <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activePlayer.title}</b>
              <span className="phx-mut">{[activePlayer.app, activePlayer.artist].filter(Boolean).join(' · ')}</span>
              <div className="phx-tr" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="phx-ib"
                  aria-label="Previous"
                  disabled={activePlayer.controls?.previous === false}
                  onClick={() => mediaAction('previous', activePlayer.id)}
                >
                  <Icon name="previous" size={17} />
                </button>
                <button
                  type="button"
                  className="phx-pp"
                  aria-label={activePlayer.playing ? 'Pause' : 'Play'}
                  onClick={() => mediaAction(activePlayer.playing ? 'pause' : 'play', activePlayer.id)}
                >
                  <Icon name={activePlayer.playing ? 'pause' : 'play'} size={18} />
                </button>
                <button
                  type="button"
                  className="phx-ib"
                  aria-label="Next"
                  disabled={activePlayer.controls?.next === false}
                  onClick={() => mediaAction('next', activePlayer.id)}
                >
                  <Icon name="next" size={17} />
                </button>
              </div>
              {activePlayer.duration > 0 && (
                <p className="phx-bcard-meta" style={{ textAlign: 'center', marginTop: 6 }}>
                  {formatSecs(activePlayer.position)} / {formatSecs(activePlayer.duration)}
                </p>
              )}
            </div>
          ) : (
            <p className="phx-mut">Nothing is playing on this PC.</p>
          )}

          <div className="phx-row" style={{ borderTop: '1px solid var(--phx-line)', paddingTop: 10 }}>
            <div className="phx-t">
              <b>PC output mute</b>
              <span className="phx-mut">{media?.default_sink?.description || 'System output'}</span>
            </div>
            <button
              type="button"
              className={`phx-b phx-btn-sm${muted ? ' is-on' : ''}`}
              aria-pressed={muted}
              onClick={togglePcMute}
            >
              <Icon name={muted ? 'mute' : 'sound'} size={14} /> {muted ? 'Unmute' : 'Mute'}
            </button>
          </div>
          <div className="phx-row">
            <div className="phx-t">
              <b>Microphone mute</b>
              <span className="phx-mut">{media?.mic_muted ? 'Muted' : 'Live'}</span>
            </div>
            <Switch
              label="Microphone mute"
              checked={Boolean(media?.mic_muted)}
              onChange={(next) => togglePcMicMute(next)}
            />
          </div>
        </section>
      </aside>
    </div>
  )
}

function RemoteControlPanel() {
  const ctx = usePhoneHub()
  const {
    activeDevice, sendTextToPhone, sendPhoneKey, uploadFiles, setNotice, setError,
    runPowerAction, navigate,
  } = ctx
  const navigateApp = useNavigate()
  const [text, setText] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [shot, setShot] = useState('')
  const [shotBusy, setShotBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    if (!text.trim()) return
    await sendTextToPhone(text.trim())
    setText('')
  }

  const pressKey = async (key) => {
    setBusyKey(key)
    try {
      await sendPhoneKey(key)
    } finally {
      setBusyKey('')
    }
  }

  const takeScreenshot = async () => {
    setShotBusy(true)
    try {
      const res = await api.remoteScreenshot()
      if (!res?.image) throw new Error('No screenshot returned')
      setShot(res.image)
      setNotice?.('PC screenshot captured')
    } catch (err) {
      setError(err.message || 'Could not capture PC screenshot')
    } finally {
      setShotBusy(false)
    }
  }

  const saveShot = async () => {
    if (!shot) return
    try {
      const blob = await (await fetch(shot)).blob()
      const file = new File([blob], `pc-screen-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' })
      await uploadFiles?.([file])
      setNotice?.('Saved PC screenshot to Transfers')
    } catch (err) {
      setError(err.message || 'Could not save screenshot')
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="keyboard"
        title="No phone paired"
        text="Pair a phone to send text and hardware keys to it from this PC."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  const keys = [
    { key: 'back', label: 'Back', icon: 'back' },
    { key: 'home', label: 'Home', icon: 'home' },
    { key: 'enter', label: 'Enter', icon: 'send' },
    { key: 'volume_up', label: 'Vol up', icon: 'sound' },
    { key: 'volume_down', label: 'Vol down', icon: 'sound' },
  ]

  return (
    <div className="phx-lay phx-lay--2">
      <section className="phx-sec" aria-label="Control phone">
        <div className="phx-hd"><h2>PC controls phone</h2></div>
        <div className="phx-well" style={{ padding: 14 }}>
          <form onSubmit={submit} style={{ marginBottom: 12 }}>
            <label className="phx-field">
              <span className="phx-field-label">Type on the phone</span>
              <span className="phx-cmp" style={{ marginTop: 0 }}>
                <input
                  aria-label="Text to type on the phone"
                  placeholder="Send text to the phone"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <button type="submit" className="phx-snd" aria-label="Send text" disabled={!text.trim()}>
                  <Icon name="send" size={17} strokeWidth={1.7} />
                </button>
              </span>
            </label>
            <p className="phx-mut">Uses USB ADB when available, otherwise copies the text to the phone clipboard.</p>
          </form>
          <div className="phx-ckeys" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(86px, 1fr))' }}>
            {keys.map((k) => (
              <button
                key={k.key}
                type="button"
                className="phx-ck"
                disabled={busyKey === k.key}
                onClick={() => pressKey(k.key)}
              >
                <span className="phx-chip"><Icon name={k.icon} size={18} strokeWidth={1.7} /></span>
                {busyKey === k.key ? 'Sending…' : k.label}
              </button>
            ))}
          </div>
          <p className="phx-mut" style={{ marginTop: 10 }}>
            Hardware keys use a USB ADB connection. Touchpad, air mouse, keyboard and gamepad controls live in the Amethyst Android app.
          </p>
        </div>
      </section>

      <aside className="phx-col" aria-label="This PC">
        <section className="phx-well" style={{ padding: 14 }}>
          <div className="phx-hd" style={{ marginBottom: 8 }}>
            <h2>This PC</h2>
            <button type="button" className="phx-b phx-btn-sm" disabled={shotBusy} onClick={takeScreenshot}>
              {shotBusy ? 'Capturing…' : 'Take snapshot'}
            </button>
          </div>
          <div className="phx-screen-stage" style={{ minHeight: 180, aspectRatio: '16 / 9' }}>
            {shot ? (
              <img src={shot} alt="This PC screen snapshot" />
            ) : (
              <p className="phx-mut" style={{ padding: 18, textAlign: 'center' }}>
                Capture this PC screen to check what the phone sees.
              </p>
            )}
          </div>
          <div className="phx-actions-row">
            {shot && (
              <button type="button" className="phx-b phx-btn-sm" onClick={saveShot}>
                <Icon name="download" size={14} /> Save snapshot
              </button>
            )}
            <button type="button" className="phx-b phx-btn-sm" onClick={() => runPowerAction('lock', 'Lock PC')}>
              <Icon name="lock" size={14} /> Lock PC
            </button>
            <button type="button" className="phx-b phx-btn-sm" onClick={() => navigateApp('/remote')}>
              Open full remote view
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

export default function PhoneHubScreenSection() {
  const { screenTab } = usePhoneHub()
  return (
    <div className="phx-view">
      {screenTab === 'mirror' && <PhoneMirrorPanel />}
      {screenTab === 'webcam' && <WebcamPanel />}
      {screenTab === 'audio' && <AudioPanel />}
      {screenTab === 'remote' && <RemoteControlPanel />}
    </div>
  )
}
