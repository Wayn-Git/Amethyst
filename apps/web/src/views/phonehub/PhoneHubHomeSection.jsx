import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, ProgressBar, RangeInput, Switch } from './PhoneHubChrome.jsx'
import { Icon, hueFor } from './PhoneHubIcons.jsx'
import ClipCard from './PhoneHubClipCard.jsx'
import { formatSecs } from './phonehubUtils.js'

function PhoneControlSlider({ icon, title, sub, value, onCommit, min = 0, max = 100, formatValue = (v) => `${v}%`, label, disabled }) {
  const [draft, setDraft] = useState(value)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  useEffect(() => {
    if (!dirtyRef.current) setDraft(value)
  }, [value])

  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current) }, [])

  const handleChange = (next) => {
    setDraft(next)
    dirtyRef.current = true
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      dirtyRef.current = false
      onCommit(next)
    }, 320)
  }

  const shown = draft
  return (
    <>
      <div className="phx-row is-sl">
        <span className="phx-ico"><Icon name={icon} size={18} strokeWidth={1.7} /></span>
        <div className="phx-t">
          <b>{title}</b>
          <span className="phx-mut">{sub}</span>
        </div>
        <b className="phx-val">{formatValue(shown)}</b>
        <RangeInput
          value={shown}
          onChange={handleChange}
          label={label}
          min={min}
          max={max}
          disabled={disabled}
        />
      </div>
    </>
  )
}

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

export default function PhoneHubHomeSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, busy, navigate, phonePerms, askPermission, phoneControls, audioState, soundPrefs,
    media, clips, photos, ringing,
    startMirror, triggerUpload, sendPcClipboardToPhone, toggleRing, toggleNativeControl,
    openCamera, mediaAction, mediaSeek, pcVolumeChange, togglePcMute, toggleSpeakerBridge,
    toggleMicBridge, updateSoundPrefs,
  } = ctx
  const [activeApp, setActiveApp] = useState('')

  const players = useMemo(() => (Array.isArray(media?.players) ? media.players : []), [media?.players])
  const groups = useMemo(() => {
    const map = new Map()
    for (const p of players) {
      if (!p) continue
      const app = p.app || 'Media'
      if (!map.has(app)) map.set(app, [])
      map.get(app).push(p)
    }
    return Array.from(map.entries()).map(([app, items]) => ({ app, items }))
  }, [players])
  const activeGroup = groups.find((g) => g.app === activeApp) || groups[0] || null

  if (!activeDevice) {
    return (
      <EmptyState
        icon="phone"
        title="No phone paired"
        text="Pair a phone to see calls, messages, photos and controls."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  const volumePercent = Number.isFinite(Number(phoneControls?.volumePercent))
    ? Number(phoneControls.volumePercent)
    : Math.round(((Number(phoneControls?.volume) || 0) / (Number(phoneControls?.volumeMax) || 15)) * 100)
  const brightnessMax = Number(phoneControls?.brightnessMax) || 255
  const brightnessPercent = Number.isFinite(Number(phoneControls?.brightness))
    ? Math.max(0, Math.min(100, Math.round((Number(phoneControls.brightness) / brightnessMax) * 100)))
    : 50
  const speakerOn = Boolean(audioState?.speakerOn || phoneControls?.speakerOn)
  const micOn = Boolean(audioState?.micOn || phoneControls?.micOn)
  const soundOn = Boolean(soundPrefs?.enabled)
  const missingPerms = phonePerms
    ? [
        !phonePerms.notificationAccess && 'notifications',
        !phonePerms.media && 'photos',
        !phonePerms.sms && 'messages',
        !phonePerms.contacts && 'contacts',
        !phonePerms.callLog && 'calls',
      ].filter(Boolean)
    : []

  const pcVolume = typeof media?.volume === 'number' ? media.volume : 100
  const muted = Boolean(media?.muted)
  const sinkLabel = media?.default_sink?.description || media?.sink || 'PC Speakers'
  const previewPhotos = Array.isArray(photos) ? photos.slice(0, 6) : []

  const quickActions = [
    {
      id: 'mirror',
      label: 'Mirror screen',
      sub: 'Open the phone window',
      icon: 'screen',
      primary: true,
      onClick: startMirror,
    },
    {
      id: 'send',
      label: 'Send files',
      sub: 'Choose or drop',
      icon: 'files',
      onClick: triggerUpload,
    },
    {
      id: 'clipboard',
      label: 'Send clipboard',
      sub: 'To the phone',
      icon: 'clipboard',
      onClick: sendPcClipboardToPhone,
    },
    {
      id: 'webcam',
      label: 'Use webcam',
      sub: 'Phone as camera',
      icon: 'camera',
      onClick: () => navigate('screen', { screenTab: 'webcam' }),
    },
    {
      id: 'photo',
      label: 'Take a photo',
      sub: 'Pastes to PC',
      icon: 'camera',
      onClick: () => openCamera({ mode: 'photo', source: 'phone' }),
    },
    {
      id: 'ring',
      label: ringing ? 'Stop ringing' : 'Find phone',
      sub: ringing ? 'Ringing now' : 'Make it ring',
      icon: 'bell',
      active: ringing,
      onClick: toggleRing,
    },
  ]

  return (
    <div className="phx-view">
      {missingPerms.length > 0 && (
        <div className="phx-well phx-row" style={{ marginBottom: 14 }}>
          <div className="phx-t is-wrap">
            <b>Phone permissions needed</b>
            <span className="phx-mut">Enable {missingPerms.join(', ')} on your phone for full sync.</span>
          </div>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={busy}
            onClick={() => askPermission('all', 'Enable companion permissions in Amethyst.')}
          >
            Prompt phone
          </button>
        </div>
      )}

      <div className="phx-lay phx-lay--2">
        <div className="phx-col">
          <section className="phx-sec" aria-label="Quick actions">
            <div className="phx-hd"><h2>Quick actions</h2></div>
            <div className="phx-tiles">
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={`phx-tile${action.primary ? ' is-pri' : ''}${action.active ? ' is-yes' : ''}`}
                  onClick={action.onClick}
                  disabled={action.id === 'ring' && busy}
                >
                  <span className="phx-chip"><Icon name={action.icon} size={20} /></span>
                  <span>
                    <b>{action.label}</b>
                    <span className="phx-mut">{action.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="phx-sec" aria-label="Now playing">
            <div className="phx-hd"><h2>Now playing</h2></div>
            <div className="phx-well" style={{ padding: 14 }}>
              {players.length === 0 ? (
                <EmptyState
                  compact
                  icon="sound"
                  title="Nothing playing"
                  text="Media playing on this PC shows up here."
                />
              ) : (
                <>
                  <div className="phx-npt">
                    <span className="phx-mut">Playing on</span>
                    <span className="phx-b" style={{ height: 26, minHeight: 26, padding: '0 10px' }}>PC</span>
                  </div>
                  <div className="phx-appr" role="group" aria-label="Media apps">
                    {groups.map((group) => (
                      <button
                        key={group.app}
                        type="button"
                        className={`phx-app-chip${activeGroup?.app === group.app ? ' is-on' : ''}`}
                        aria-pressed={activeGroup?.app === group.app}
                        onClick={() => setActiveApp(group.app)}
                      >
                        {group.app}
                        <span className="phx-cnt">{group.items.length}</span>
                      </button>
                    ))}
                  </div>
                  {activeGroup && (
                    <>
                      <div
                        className="phx-track"
                        tabIndex={0}
                        role="group"
                        aria-label={`Media in ${activeGroup.app}, scroll sideways to switch`}
                      >
                        {activeGroup.items.map((p) => {
                          const artUrl = p.artwork_url ? appendAuthToken(p.artwork_url) : ''
                          const duration = Number(p.duration) || 0
                          const position = Number(p.position) || 0
                          const pct = duration > 0 ? Math.max(0, Math.min(100, (position / duration) * 100)) : 0
                          const canPrev = p.controls ? p.controls.previous !== false : true
                          const canNext = p.controls ? p.controls.next !== false : true
                          return (
                            <article className="phx-mc" key={p.id || `${p.app}-${p.title}`}>
                              <div className="phx-mh">
                                <div className="phx-art" style={{ '--h': hueFor(p.app || p.title) }}>
                                  {artUrl ? (
                                    <img
                                      src={artUrl}
                                      alt=""
                                      onError={(e) => { e.currentTarget.style.display = 'none' }}
                                    />
                                  ) : (
                                    <Icon name="sound" size={22} strokeWidth={1.7} />
                                  )}
                                </div>
                                <div className="phx-t">
                                  <b>{p.title}</b>
                                  <span className="phx-mut">
                                    {[p.app, p.artist, p.playing ? 'playing' : 'paused'].filter(Boolean).join(', ')}
                                  </span>
                                </div>
                              </div>
                              {duration > 0 ? (
                                <>
                                  <ProgressBar value={pct} label={`${p.title} progress`} />
                                  <div className="phx-tm" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                                    <span>{formatSecs(position)}</span>
                                    <span>{formatSecs(duration)}</span>
                                  </div>
                                </>
                              ) : (
                                <div className="phx-tm" style={{ marginTop: 4 }}>Live stream</div>
                              )}
                              <div className="phx-tr">
                                <button
                                  type="button"
                                  className="phx-ib"
                                  aria-label="Previous"
                                  disabled={!canPrev}
                                  onClick={() => mediaAction('previous', p.id)}
                                >
                                  <Icon name="previous" size={17} strokeWidth={1.7} />
                                </button>
                                <button
                                  type="button"
                                  className="phx-pp"
                                  aria-label={p.playing ? 'Pause' : 'Play'}
                                  onClick={() => mediaAction(p.playing ? 'pause' : 'play', p.id)}
                                >
                                  <Icon name={p.playing ? 'pause' : 'play'} size={18} strokeWidth={1.7} />
                                </button>
                                <button
                                  type="button"
                                  className="phx-ib"
                                  aria-label="Next"
                                  disabled={!canNext}
                                  onClick={() => mediaAction('next', p.id)}
                                >
                                  <Icon name="next" size={17} strokeWidth={1.7} />
                                </button>
                              </div>
                              {duration > 0 && (
                                <label style={{ display: 'block', marginTop: 8 }}>
                                  <span className="phx-mut phx-subtle">Seek</span>
                                  <input
                                    type="range"
                                    className="phx-rng"
                                    min={0}
                                    max={Math.max(1, Math.round(duration))}
                                    step={1}
                                    value={Math.min(Math.round(duration), Math.max(0, Math.round(position)))}
                                    aria-label={`Seek ${p.title}`}
                                    onChange={(e) => mediaSeek(Number(e.target.value), p.id)}
                                    style={{ '--v': `${pct}%`, marginBottom: 2 }}
                                  />
                                </label>
                              )}
                            </article>
                          )
                        })}
                      </div>
                      <p className="phx-hint">
                        {activeGroup.items.length} media {activeGroup.items.length === 1 ? 'item' : 'items'} in {activeGroup.app}. Scroll sideways to switch.
                      </p>
                    </>
                  )}
                  <div className="phx-vrow">
                    <button
                      type="button"
                      className="phx-ib"
                      aria-label={muted ? 'Unmute PC' : 'Mute PC'}
                      aria-pressed={muted}
                      title={muted ? 'Unmute' : 'Mute'}
                      onClick={togglePcMute}
                    >
                      <Icon name={muted ? 'mute' : 'sound'} size={18} strokeWidth={1.7} />
                    </button>
                    <div className="phx-t"><b>PC volume</b></div>
                    <b className="phx-val">{muted ? 'Muted' : `${pcVolume}%`}</b>
                  </div>
                  <RangeInput
                    value={muted ? 0 : pcVolume}
                    onChange={pcVolumeChange}
                    label="PC volume"
                  />
                  <p className="phx-hint" style={{ margin: '0 2px' }}>{sinkLabel}</p>
                </>
              )}
            </div>
          </section>

          <section className="phx-sec" aria-label="Clipboard">
            <div className="phx-hd">
              <h2>Clipboard</h2>
              <button
                type="button"
                className="phx-lnk"
                onClick={() => navigate('share', { shareTab: 'clipboard' })}
              >
                {clips.length > 0 ? `See all ${clips.length}` : 'Open clipboard'}
              </button>
            </div>
            {clips.length === 0 ? (
              <p className="phx-mut">Copy something on this PC or your phone and it appears here.</p>
            ) : (
              <div className="phx-clips">
                {clips.slice(0, 4).map((clip) => <ClipCard key={clip.id} clip={clip} compact />)}
              </div>
            )}
          </section>
        </div>

        <div className="phx-col">
          <section className="phx-sec" aria-label="Phone controls">
            <div className="phx-hd"><h2>Phone controls</h2></div>
            <p className="phx-gh">Quick switches</p>
            <div className="phx-well">
              <SwitchRow
                icon="dnd"
                title="Do not disturb"
                sub="Silences calls and alerts on the phone"
                checked={Boolean(phoneControls?.dnd)}
                onChange={(next) => toggleNativeControl('dnd', next)}
                disabled={busy}
              />
              <SwitchRow
                icon="torch"
                title="Torch"
                sub="Turns the phone flashlight on"
                checked={Boolean(phoneControls?.flashlight)}
                onChange={(next) => toggleNativeControl('flashlight', next)}
                disabled={busy}
              />
              <SwitchRow
                icon="wifi"
                title="Wi-Fi"
                sub="Connects the phone to wireless networks"
                checked={phoneControls?.wifi !== false}
                onChange={(next) => toggleNativeControl('wifi', next)}
                disabled={busy}
              />
              <SwitchRow
                icon="bluetooth"
                title="Bluetooth"
                sub="Lets the phone connect to accessories"
                checked={Boolean(phoneControls?.bluetooth)}
                onChange={(next) => toggleNativeControl('bluetooth', next)}
                disabled={busy}
              />
            </div>

            <p className="phx-gh">Audio and video</p>
            <div className="phx-well">
              <SwitchRow
                icon="speaker"
                title="Speaker"
                sub="Streams this PC’s audio to the phone"
                checked={speakerOn}
                onChange={toggleSpeakerBridge}
                disabled={busy}
              />
              <SwitchRow
                icon="mic"
                title="Phone microphone"
                sub="Streams the phone’s microphone to this PC"
                checked={micOn}
                onChange={toggleMicBridge}
                disabled={busy}
              />
              <SwitchRow
                icon="sound"
                title="Phone sound"
                sub="Plays the phone’s sounds on this PC"
                checked={soundOn}
                onChange={(next) => updateSoundPrefs({ enabled: next })}
                disabled={busy}
              />
            </div>

            <p className="phx-gh">Levels</p>
            <div className="phx-well">
              <PhoneControlSlider
                icon="sound"
                title="Phone volume"
                sub="Media and ringer level"
                value={volumePercent}
                onCommit={(v) => toggleNativeControl('volume', v)}
                label="Phone volume"
                disabled={busy}
              />
              <PhoneControlSlider
                icon="sun"
                title="Brightness"
                sub="Screen brightness"
                value={brightnessPercent}
                onCommit={(v) => toggleNativeControl('brightness', Math.max(1, Math.round(v * 2.55)))}
                label="Phone brightness"
                disabled={busy}
              />
            </div>
          </section>

          <section className="phx-sec" aria-label="Recent photos">
            <div className="phx-hd">
              <h2>Recent photos</h2>
              <button type="button" className="phx-lnk" onClick={() => navigate('photos')}>See all</button>
            </div>
            {previewPhotos.length === 0 ? (
              <p className="phx-mut">Photos from your phone appear here.</p>
            ) : (
              <div className="phx-pics">
                {previewPhotos.map((ph) => (
                  <button
                    key={ph.id || ph.name}
                    type="button"
                    className="phx-pic"
                    style={{ '--h': hueFor(ph.name || ph.id || 'photo') }}
                    aria-label={`Open ${ph.name || 'photo'}`}
                    onClick={() => navigate('photos')}
                  >
                    {ph.thumbUrl ? <img src={ph.thumbUrl} alt="" /> : <Icon name="photos" size={20} />}
                    {ph.kind === 'video' && <span className="phx-pic-badge">Video</span>}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
