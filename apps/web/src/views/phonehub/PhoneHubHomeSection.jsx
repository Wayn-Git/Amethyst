import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, NotchSlider } from './PhoneHubChrome.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { Icon, hueFor } from './PhoneHubIcons.jsx'
import { clipKind, formatNotifyTime, formatSecs } from './phonehubUtils.js'

function ControlSlider({ icon, title, value, onCommit, min = 0, max = 100, label, disabled, ticks = true }) {
  const [draft, setDraft] = useState(value)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  useEffect(() => {
    if (!dirtyRef.current) setDraft(value)
  }, [value])

  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current) }, [])

  const scheduleCommit = (next) => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      dirtyRef.current = false
      onCommit(next)
    }, 260)
  }

  const handleChange = (next) => {
    setDraft(next)
    dirtyRef.current = true
    scheduleCommit(next)
  }

  return (
    <NotchSlider
      icon={icon}
      title={title}
      value={draft}
      min={min}
      max={max}
      ticks={ticks}
      label={label}
      disabled={disabled}
      onChange={handleChange}
      onCommit={(next) => {
        if (timerRef.current) window.clearTimeout(timerRef.current)
        dirtyRef.current = false
        onCommit(next)
      }}
    />
  )
}

function formatShortAge(ts) {
  const val = Number(ts)
  if (!val) return ''
  const sec = Math.max(0, Math.floor((Date.now() - val) / 1000))
  if (sec < 60) return 'now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  return `${Math.floor(hr / 24)}d`
}

export default function PhoneHubHomeSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phoneStatus, phoneControls, audioState, soundPrefs,
    pingMs, pcHostname, busy, loading, navigate, openSearch,
    phonePerms, askPermission, media, clips, photos, shared, ringing,
    visibleNotifications, unreadNotifications, copyText,
    startMirror, triggerUpload, sendPcClipboardToPhone, toggleRing, toggleNativeControl,
    openCamera, mediaAction, mediaSeek, pcVolumeChange, togglePcMute,
    toggleSpeakerBridge, toggleMicBridge, updateSoundPrefs,
    sendTextToPhone, disconnectDevice, reconnectDevice,
  } = ctx

  const nativeId = activeDevice?.nativeDevice?.id
  const [activeApp, setActiveApp] = useState('')
  const [mediaSource, setMediaSource] = useState('pc')
  const [typeOpen, setTypeOpen] = useState(false)
  const [typeDraft, setTypeDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [clipsExpanded, setClipsExpanded] = useState(false)
  const [photosExpanded, setPhotosExpanded] = useState(false)
  const [copiedId, setCopiedId] = useState('')
  const [mediaVolDraft, setMediaVolDraft] = useState(null)
  const [seekDraft, setSeekDraft] = useState(null)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)
  const [ringerDraft, setRingerDraft] = useState(null)
  const mediaStripRef = useRef(null)
  const typeInputRef = useRef(null)
  const seekReleaseTimerRef = useRef(null)

  const previewNotifs = useMemo(
    () => (Array.isArray(visibleNotifications) ? visibleNotifications.slice(0, 3) : []),
    [visibleNotifications],
  )
  const notifPackages = useMemo(
    () => previewNotifs.map((n) => n.package).filter(Boolean),
    [previewNotifs],
  )
  const appIcons = usePhoneAppIcons(nativeId, online, notifPackages)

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
  const primaryPlayer = activeGroup?.items?.[0] || players[0] || null
  const isPlaying = Boolean(primaryPlayer?.playing)

  useEffect(() => {
    if (!isPlaying) return undefined
    const timer = window.setInterval(() => setNowSec(Date.now() / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [isPlaying])

  useEffect(() => () => {
    if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
  }, [])

  const latestShared = useMemo(() => {
    const files = Array.isArray(shared?.files) ? shared.files : []
    const notes = Array.isArray(shared?.notes) ? shared.notes : []
    if (notes.length > 0) {
      return {
        icon: 'messages',
        title: notes[0].text,
        sub: `Shared note · ${formatNotifyTime(notes[0].created_at || Date.now())}`,
        tab: 'chat',
      }
    }
    if (files.length > 0) {
      return {
        icon: 'attach',
        title: files[0].name,
        sub: `Shared file · ${files[0].source || activeDevice?.name || 'Phone'}`,
        tab: 'transfers',
      }
    }
    return null
  }, [shared?.files, shared?.notes, activeDevice?.name])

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

  const batteryLevel = Number(phoneStatus?.battery?.level)
  const batteryText = Number.isFinite(batteryLevel) ? `${Math.round(batteryLevel)}%` : '—'
  const charging = Boolean(phoneStatus?.battery?.charging)
  const osLabel = phoneStatus?.device?.androidVersion
    ? `Android ${phoneStatus.device.androidVersion}`
    : phoneStatus?.os || 'Android'
  const connType = phoneStatus?.connectivity?.wifi || String(phoneStatus?.connectivity?.type || '').toUpperCase().includes('WIFI')
    ? 'Wi-Fi'
    : (phoneStatus?.connectivity?.type ? String(phoneStatus.connectivity.type) : 'Direct LAN')
  const signalBars = !online ? 0 : (pingMs && pingMs > 80 ? 2 : 3)
  const linkQuality = !online ? 'Offline' : (pingMs && pingMs > 80 ? 'Fair link' : 'Strong link')

  const volumePercent = Number.isFinite(Number(phoneControls?.volumePercent))
    ? Number(phoneControls.volumePercent)
    : Math.round(((Number(phoneControls?.volume) || 0) / (Number(phoneControls?.volumeMax) || 15)) * 100)
  const brightnessMax = Number(phoneControls?.brightnessMax) || 255
  const rawBrightness = Number(phoneControls?.brightness)
  const brightnessPercent = Number.isFinite(rawBrightness) && rawBrightness >= 0
    ? Math.max(0, Math.min(100, Math.round((rawBrightness / brightnessMax) * 100)))
    : 50

  const dndOn = Boolean(phoneControls?.dnd)
  const torchOn = Boolean(phoneControls?.flashlight)
  const wifiOn = phoneControls?.wifi !== false
  const btOn = Boolean(phoneControls?.bluetooth)
  const speakerOn = Boolean(audioState?.speakerOn || phoneControls?.speakerOn)
  const micOn = Boolean(audioState?.micOn || phoneControls?.micOn)
  const soundOn = Boolean(soundPrefs?.enabled)
  const ringerChoice = ringerDraft ?? phoneControls?.ringerMode ?? (dndOn ? 'vibrate' : volumePercent === 0 ? 'silent' : 'ring')

  const playerDur = Math.max(0, Math.round(Number(primaryPlayer?.duration) || 0))
  const playerBasePos = Math.max(0, Number(primaryPlayer?.position) || 0)
  const elapsedSinceSnap = primaryPlayer?.playing
    ? Math.max(0, nowSec - (Number(primaryPlayer?.position_ts) || nowSec))
    : 0
  const livePos = playerDur > 0
    ? Math.min(playerDur, Math.round(playerBasePos + elapsedSinceSnap))
    : Math.round(playerBasePos)
  const displayPos = seekDraft !== null ? Math.min(playerDur || seekDraft, Math.max(0, Math.round(seekDraft))) : livePos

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
  const effectivePcVolume = mediaVolDraft ?? (media?.muted ? 0 : pcVolume)
  const muted = Boolean(media?.muted)
  const sinkLabel = media?.default_sink?.description || media?.sink || 'PC Speakers'
  const shownPhotos = Array.isArray(photos) ? photos.slice(0, photosExpanded ? 6 : 3) : []
  const shownClips = Array.isArray(clips) ? clips.slice(0, clipsExpanded ? 4 : 2) : []

  const heroPills = [
    { id: 'dnd', label: 'DND', icon: 'dnd', on: dndOn, disabled: busy || !online, onClick: () => toggleNativeControl('dnd', !dndOn) },
    { id: 'torch', label: 'Torch', icon: 'torch', on: torchOn, disabled: busy || !online, onClick: () => toggleNativeControl('flashlight', !torchOn) },
    { id: 'wifi', label: 'Wi-Fi', icon: 'wifi', locked: true, on: wifiOn, disabled: busy || !online, onClick: () => toggleNativeControl('wifi', !wifiOn) },
    { id: 'bt', label: 'BT', icon: 'bluetooth', locked: true, on: btOn, disabled: busy || !online, onClick: () => toggleNativeControl('bluetooth', !btOn) },
    { id: 'ring', label: ringing ? 'Ringing' : 'Find phone', icon: 'bell', on: ringing, disabled: busy || !online, onClick: toggleRing },
    { id: 'speaker', label: 'Speaker', icon: 'speaker', on: speakerOn, disabled: busy, onClick: () => toggleSpeakerBridge(!speakerOn) },
    { id: 'mic', label: 'Phone mic', icon: 'mic', on: micOn, disabled: busy, onClick: () => toggleMicBridge(!micOn) },
    { id: 'sound', label: 'Phone sound', icon: 'sound', on: soundOn, disabled: busy, onClick: () => updateSoundPrefs({ enabled: !soundOn }) },
  ]

  const quickActions = [
    { id: 'mirror', label: 'Mirror screen', sub: 'Phone window', icon: 'screen', trail: 'apps', primary: true, onClick: startMirror },
    { id: 'send', label: 'Send files', sub: 'Choose or drop', icon: 'send', trail: 'folder', onClick: triggerUpload },
    { id: 'clipboard', label: 'Send clipboard', sub: `To ${activeDevice.name}`, icon: 'clipboard', trail: 'file_text', onClick: sendPcClipboardToPhone },
    { id: 'ring', label: ringing ? 'Stop ringing' : 'Find phone', sub: ringing ? 'Ringing now' : 'Make it ring', icon: 'bell_ring', active: ringing, onClick: toggleRing },
    { id: 'photo', label: 'Continuity Camera', sub: 'Scan or snap', icon: 'camera', trail: 'scan', onClick: () => openCamera({ mode: 'photo', source: 'phone' }) },
    { id: 'webcam', label: 'Phone as webcam', sub: 'HD stream', icon: 'webcam', trail: 'external', onClick: () => navigate('screen', { screenTab: 'webcam' }) },
  ]

  const handleTypeToggle = () => {
    const next = !typeOpen
    setTypeOpen(next)
    if (next) window.setTimeout(() => typeInputRef.current?.focus(), 40)
  }

  const handleTypeSubmit = async (e) => {
    e.preventDefault()
    const clean = typeDraft.trim()
    if (!clean || typing || !online) return
    setTyping(true)
    try {
      await sendTextToPhone?.(clean)
      setTypeDraft('')
    } finally {
      setTyping(false)
    }
  }

  const handleRingerMode = async (mode) => {
    setRingerDraft(mode)
    try {
      await toggleNativeControl('ringerMode', mode)
    } finally {
      setRingerDraft(null)
    }
  }

  const handleCopyClip = (clip) => {
    copyText?.(clip.text, 'Copied clipboard item')
    setCopiedId(clip.id)
    window.setTimeout(() => setCopiedId((cur) => (cur === clip.id ? '' : cur)), 1200)
  }

  const scrollMediaStrip = (dir) => {
    mediaStripRef.current?.scrollBy({ left: dir * 200, behavior: 'smooth' })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Cobalt Device Hero Card */}
      <section className="phx-hero phx-anim" aria-label="Connected device">
        <div className="phx-hero-top">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, minWidth: 0 }}>
            <div className="phx-hero-id">
              <div className="phx-hero-icon" aria-hidden="true">
                <Icon name="phone" size={22} strokeWidth={1.85} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="phx-hero-name-row">
                  <h1>{activeDevice.name}</h1>
                  <span className="phx-hero-bat">
                    {charging ? <Icon name="bolt" size={14} strokeWidth={2.2} /> : <Icon name="battery" size={14} strokeWidth={1.85} />}
                    {batteryText}
                  </span>
                </div>
                <div className="phx-hero-sub">
                  {osLabel} · {online ? 'Connected' : 'Offline'}
                </div>
              </div>
            </div>

            <div className="phx-hero-link">
              <span className={`phx-sig-bars is-${signalBars}`} aria-hidden="true">
                <i /><i /><i />
              </span>
              <div className="phx-hero-link-text">
                <b>{online ? `Direct ${connType}` : 'Not reachable'}</b>
                <span>{pcHostname} · {linkQuality}</span>
              </div>
              {online && pingMs ? <span className="phx-hero-lat">{pingMs} ms</span> : null}
            </div>
          </div>

          <div className="phx-hero-acts">
            <button type="button" className="phx-hero-btn" onClick={openSearch}>
              <Icon name="search" size={14} /> Commands
            </button>
            <button type="button" className="phx-hero-btn" onClick={() => navigate('share', { shareTab: 'timeline' })}>
              <Icon name="history" size={14} /> Timeline
            </button>
            <button type="button" className="phx-hero-btn" onClick={() => navigate('settings')}>
              <Icon name="edit" size={14} /> Customize
            </button>
            <span style={{ width: 1, height: 18, background: 'var(--phx-hero-line)', margin: '0 2px' }} aria-hidden="true" />
            <button type="button" className="phx-hero-btn is-ghost" onClick={() => navigate('pair')}>
              Switch device
            </button>
            {online ? (
              <button
                type="button"
                className="phx-hero-btn"
                style={{ background: 'var(--phx-hero-well-dark)', borderColor: 'transparent' }}
                disabled={busy}
                onClick={() => disconnectDevice?.(activeDevice)}
              >
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                className="phx-hero-btn"
                disabled={busy || loading}
                onClick={() => reconnectDevice?.(activeDevice)}
              >
                <Icon name="refresh" size={14} /> Reconnect
              </button>
            )}
          </div>
        </div>

        {/* 8-Across Vertical Quick Toggles */}
        <div className="phx-hero-pills" role="group" aria-label="Device quick toggles">
          {heroPills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              className={`phx-hpill${pill.on ? ' is-on' : ''}`}
              aria-pressed={pill.on}
              disabled={pill.disabled}
              onClick={pill.onClick}
            >
              {pill.locked && <Icon name="lock" size={12} className="phx-hpill-lock" />}
              <Icon name={pill.icon} size={18} strokeWidth={1.85} />
              <span>{pill.label}</span>
            </button>
          ))}
        </div>
      </section>

      {missingPerms.length > 0 && (
        <div className="phx-bcard phx-anim phx-anim-d1" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 'var(--phx-fs-md)' }}>Phone permissions needed</b>
            <span className="phx-mut">Enable {missingPerms.join(', ')} on {activeDevice.name} for full sync.</span>
          </div>
          <button
            type="button"
            className="phx-p phx-btn-sm"
            disabled={busy || !online}
            onClick={() => askPermission('all', 'Enable companion permissions in Amethyst.')}
          >
            Prompt phone
          </button>
        </div>
      )}

      {/* 2-Column Asymmetric Bento Workspace */}
      <div className="phx-bento-home" style={{ marginTop: 0, gap: 14 }}>
        {/* Left Column (1.4fr): Quick actions, Now playing, Clipboard */}
        <div className="phx-col" style={{ gap: 14 }}>
          <section className="phx-bcard phx-anim phx-anim-d1" aria-label="Quick actions">
            <div className="phx-bcard-head">
              <h2>Quick actions</h2>
              <span className="phx-bcard-meta">{quickActions.length} tools ready</span>
            </div>
            <div className="phx-qa-grid">
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={`phx-qa-tile${action.primary ? ' is-pri' : ''}${action.active ? ' is-pri' : ''}`}
                  onClick={action.onClick}
                  disabled={action.id === 'ring' && (busy || !online)}
                >
                  <span className="phx-qa-ico"><Icon name={action.icon} size={19} strokeWidth={1.8} /></span>
                  <span className="phx-qa-copy">
                    <b>{action.label}</b>
                    <span>{action.sub}</span>
                  </span>
                  {action.trail ? <Icon name={action.trail} size={15} className="phx-qa-trail" /> : null}
                </button>
              ))}
            </div>
          </section>

          <section className="phx-bcard phx-anim phx-anim-d2" aria-label="Now playing">
            <div className="phx-bcard-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                <h2>Now playing</h2>
                {primaryPlayer && (
                  <span className="phx-chip-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Icon name={mediaSource === 'phone' ? 'phone' : 'desktop'} size={12} />
                    {mediaSource === 'phone' ? activeDevice.name : 'This PC'} · {primaryPlayer.app}
                  </span>
                )}
              </div>
              <div className="phx-sg" role="group" aria-label="Audio output">
                <button type="button" className={mediaSource === 'pc' ? 'is-sel' : ''} aria-pressed={mediaSource === 'pc'} onClick={() => setMediaSource('pc')}>
                  This PC
                </button>
                <button type="button" className={mediaSource === 'phone' ? 'is-sel' : ''} aria-pressed={mediaSource === 'phone'} onClick={() => setMediaSource('phone')}>
                  Phone
                </button>
              </div>
            </div>

            {mediaSource === 'phone' ? (
              <EmptyState
                compact
                icon="phone"
                title="Phone audio controls"
                text="Phone playback sync appears here when audio is active on your phone."
                actionLabel="Open Audio"
                onAction={() => navigate('screen', { screenTab: 'audio' })}
              />
            ) : !primaryPlayer ? (
              <EmptyState
                compact
                icon="sound"
                title="Nothing playing"
                text="Media playing on this PC shows up here."
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ padding: 14, borderRadius: 'var(--phx-r-sm)', background: 'var(--phx-card-low)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                      <div className="phx-art" style={{ '--h': hueFor(primaryPlayer.app || primaryPlayer.title) }}>
                        {primaryPlayer.artwork_url ? (
                          <img
                            src={appendAuthToken(primaryPlayer.artwork_url)}
                            alt=""
                            onError={(e) => { e.currentTarget.style.display = 'none' }}
                          />
                        ) : (
                          <Icon name="sound" size={20} strokeWidth={1.75} />
                        )}
                      </div>
                      <div className="phx-t" style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{primaryPlayer.title}</b>
                          {primaryPlayer.playing && (
                            <span className="phx-eq" aria-hidden="true"><i /><i /><i /></span>
                          )}
                        </div>
                        <span className="phx-mut">
                          {[primaryPlayer.artist || primaryPlayer.app, sinkLabel].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                      <button
                        type="button"
                        className="phx-ib is-sm"
                        style={{ background: 'var(--phx-card)', borderRadius: 'var(--phx-r-xs)' }}
                        aria-label="Previous"
                        disabled={primaryPlayer.controls?.previous === false}
                        onClick={() => mediaAction('previous', primaryPlayer.id)}
                      >
                        <Icon name="previous" size={16} strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        className="phx-p"
                        style={{ width: 38, height: 38, minHeight: 38, padding: 0, borderRadius: 'var(--phx-r-xs)' }}
                        aria-label={primaryPlayer.playing ? 'Pause' : 'Play'}
                        onClick={() => mediaAction(primaryPlayer.playing ? 'pause' : 'play', primaryPlayer.id)}
                      >
                        <Icon name={primaryPlayer.playing ? 'pause' : 'play'} size={18} strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        className="phx-ib is-sm"
                        style={{ background: 'var(--phx-card)', borderRadius: 'var(--phx-r-xs)' }}
                        aria-label="Next"
                        disabled={primaryPlayer.controls?.next === false}
                        onClick={() => mediaAction('next', primaryPlayer.id)}
                      >
                        <Icon name="next" size={16} strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  {playerDur > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="phx-bcard-meta">{formatSecs(displayPos)}</span>
                      <div style={{ flex: 1 }}>
                        <NotchSlider
                          variant="scrubber"
                          min={0}
                          max={Math.max(1, playerDur)}
                          value={displayPos}
                          label={`Seek ${primaryPlayer.title}`}
                          showValue={false}
                          previewTooltip
                          formatPreview={(v) => `${formatSecs(v)} / ${formatSecs(playerDur)}`}
                          onChange={(v) => {
                            if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
                            setSeekDraft(v)
                          }}
                          onCommit={(v) => {
                            setSeekDraft(v)
                            mediaSeek(v, primaryPlayer.id)
                            if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
                            seekReleaseTimerRef.current = window.setTimeout(() => setSeekDraft(null), 450)
                          }}
                        />
                      </div>
                      <span className="phx-bcard-meta">-{formatSecs(Math.max(0, playerDur - displayPos))}</span>
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 10, borderTop: '1px solid var(--phx-line)' }}>
                    <button
                      type="button"
                      className="phx-ib is-sm"
                      aria-label={muted ? 'Unmute PC' : 'Mute PC'}
                      aria-pressed={muted}
                      onClick={togglePcMute}
                    >
                      <Icon name={muted ? 'mute' : 'sound'} size={16} strokeWidth={1.75} />
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <NotchSlider
                        inline
                        variant="compact"
                        value={effectivePcVolume}
                        label="Media volume"
                        formatValue={() => (muted ? 'Muted' : `${effectivePcVolume}%`)}
                        onChange={(v) => {
                          setMediaVolDraft(v)
                          pcVolumeChange(v)
                        }}
                        onCommit={() => setMediaVolDraft(null)}
                      />
                    </div>
                  </div>
                </div>

                {players.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button type="button" className="phx-ib is-sm" aria-label="Scroll media left" onClick={() => scrollMediaStrip(-1)}>
                      <Icon name="chevron_left" size={15} />
                    </button>
                    <div ref={mediaStripRef} className="phx-appr" style={{ flex: 1, overflowX: 'auto', flexWrap: 'nowrap', marginBottom: 0 }}>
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
                    <button type="button" className="phx-ib is-sm" aria-label="Scroll media right" onClick={() => scrollMediaStrip(1)}>
                      <Icon name="chevron_right" size={15} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="phx-bcard phx-anim phx-anim-d3" aria-label="Clipboard">
            <div className="phx-bcard-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2>Clipboard</h2>
                {clips.length > 0 && <span className="phx-bd">{clips.length}</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {clips.length > 2 && (
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => setClipsExpanded((prev) => !prev)}
                    aria-expanded={clipsExpanded}
                  >
                    {clipsExpanded ? 'Collapse' : 'Expand'}
                  </button>
                )}
                <button
                  type="button"
                  className="phx-lnk"
                  onClick={() => navigate('share', { shareTab: 'clipboard' })}
                >
                  {clips.length > 0 ? `See all ${clips.length} →` : 'Open →'}
                </button>
              </div>
            </div>
            {shownClips.length === 0 ? (
              <p className="phx-mut">Copy something on this PC or {activeDevice.name} and it appears here.</p>
            ) : (
              <div className="phx-clip-grid">
                {shownClips.map((clip) => {
                  const kind = clipKind(clip.text)
                  const isCode = kind === 'Code'
                  const age = formatShortAge(clip.time)
                  const src = `${clip.source === 'phone' ? 'Phone' : 'PC'}${age ? `, ${age}` : ''}`
                  return (
                    <article className="phx-clip-card" key={clip.id}>
                      <div className="phx-clip-top">
                        <span className={`phx-clip-kind${kind === 'Link' ? ' is-accent' : ''}`}>{kind}</span>
                        <span className="phx-bcard-meta">{src}</span>
                      </div>
                      <p className={`phx-clip-val${isCode ? ' is-code' : ''}`} title={clip.text}>
                        {clip.text}
                      </p>
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        style={{ alignSelf: 'flex-end' }}
                        onClick={() => handleCopyClip(clip)}
                      >
                        {copiedId === clip.id ? 'Copied' : 'Copy'}
                      </button>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column (1fr): Type on phone, Chat, Notifications, Phone controls, Recent photos */}
        <aside className="phx-col" style={{ gap: 14 }}>
          <section className="phx-bcard phx-anim phx-anim-d1" aria-label="Type on phone">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span className="phx-qa-ico" style={{ background: 'var(--phx-accent-soft)', color: 'var(--phx-accent-ink)', width: 36, height: 36 }}>
                  <Icon name="keyboard" size={18} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <h2 style={{ fontSize: 'var(--phx-fs-md)', fontWeight: 600 }}>Type on phone</h2>
                  <span className="phx-mut" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Use PC keyboard on {activeDevice.name}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                aria-expanded={typeOpen}
                onClick={handleTypeToggle}
              >
                {typeOpen ? 'Close' : 'Start'}
              </button>
            </div>
            <div className={`phx-accordion${typeOpen ? ' is-open' : ''}`}>
              <div className="phx-accordion-inner">
                <form className="phx-type-form" style={{ paddingTop: 10, borderTop: '1px solid var(--phx-line)' }} onSubmit={handleTypeSubmit}>
                  <input
                    ref={typeInputRef}
                    type="text"
                    placeholder={`Type text to send to ${activeDevice.name}…`}
                    aria-label="Text to type on phone"
                    value={typeDraft}
                    onChange={(e) => setTypeDraft(e.target.value)}
                    disabled={!online || typing}
                  />
                  <button
                    type="submit"
                    className="phx-p phx-btn-sm"
                    disabled={!online || typing || !typeDraft.trim()}
                  >
                    Send
                  </button>
                </form>
              </div>
            </div>
          </section>

          <section className="phx-bcard phx-anim phx-anim-d2" aria-label="Chat">
            <div className="phx-bcard-head">
              <h2>Chat</h2>
              <button type="button" className="phx-lnk" onClick={() => navigate('share', { shareTab: 'chat' })}>
                Open
              </button>
            </div>
            {latestShared ? (
              <button
                type="button"
                className="phx-notif-mini"
                onClick={() => navigate('share', { shareTab: latestShared.tab })}
              >
                <span className="phx-qa-ico" style={{ background: 'var(--phx-accent-soft)', color: 'var(--phx-accent-ink)', width: 36, height: 36 }}>
                  <Icon name={latestShared.icon} size={17} />
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <b style={{ display: 'block', fontSize: 'var(--phx-fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {latestShared.title}
                  </b>
                  <span className="phx-mut" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {latestShared.sub}
                  </span>
                </div>
              </button>
            ) : (
              <p className="phx-mut">Shared notes and files between PC and {activeDevice.name} appear here.</p>
            )}
          </section>

          <section className="phx-bcard phx-anim phx-anim-d2" aria-label="Notifications">
            <div className="phx-bcard-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2>Notifications</h2>
                {unreadNotifications > 0 && <span className="phx-bd">{unreadNotifications}</span>}
              </div>
              <button type="button" className="phx-lnk" onClick={() => navigate('notifications')}>
                Open all →
              </button>
            </div>
            {previewNotifs.length === 0 ? (
              <p className="phx-mut">
                {online ? 'All caught up on phone notifications.' : 'Connect your phone to see notifications.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {previewNotifs.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="phx-notif-mini"
                    onClick={() => navigate('notifications')}
                  >
                    <AppIconBadge app={n.app} pkg={n.package} icons={appIcons} size={34} radius={8} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <b style={{ fontSize: 'var(--phx-fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {n.app && n.title && n.app !== n.title ? `${n.app}, ${n.title}` : (n.title || n.app)}
                        </b>
                        <span className="phx-bcard-meta">{formatShortAge(n.postTime) || formatNotifyTime(n.postTime)}</span>
                      </div>
                      {n.body ? (
                        <p className="phx-mut" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                          {n.body}
                        </p>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="phx-bcard phx-anim phx-anim-d3" aria-label="Phone controls">
            <div className="phx-bcard-head">
              <h2>Phone controls</h2>
              <button type="button" className="phx-lnk" onClick={() => navigate('screen', { screenTab: 'audio' })}>
                Sound &amp; display
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 'var(--phx-fs-xs)', fontWeight: 600, color: 'var(--phx-text-dim)' }}>Sound mode</span>
              <div className="phx-sg" role="group" aria-label="Sound mode" style={{ width: '100%' }}>
                {[
                  { id: 'ring', label: 'Ring' },
                  { id: 'vibrate', label: 'Vibrate' },
                  { id: 'silent', label: 'Silent' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    style={{ flex: 1 }}
                    className={ringerChoice === m.id ? 'is-sel' : ''}
                    aria-pressed={ringerChoice === m.id}
                    disabled={busy || !online}
                    onClick={() => handleRingerMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 'var(--phx-fs-xs)', fontWeight: 600, color: 'var(--phx-text-dim)' }}>Levels</span>
              <div style={{ padding: 12, borderRadius: 'var(--phx-r-sm)', background: 'var(--phx-card-low)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <ControlSlider
                  icon="sound"
                  title="Phone volume"
                  value={volumePercent}
                  onCommit={(v) => toggleNativeControl('volume', v)}
                  label="Phone volume"
                  disabled={busy || !online}
                />
                <div style={{ borderTop: '1px solid var(--phx-line)', paddingTop: 12 }}>
                  <ControlSlider
                    icon="sun"
                    title="Brightness"
                    value={brightnessPercent}
                    onCommit={(v) => toggleNativeControl('brightness', Math.max(1, Math.round(v * 2.55)))}
                    label="Phone brightness"
                    disabled={busy || !online}
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="phx-bcard phx-anim phx-anim-d4" aria-label="Recent photos">
            <div className="phx-bcard-head">
              <h2>Recent photos</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {photos.length > 3 && (
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => setPhotosExpanded((prev) => !prev)}
                    aria-expanded={photosExpanded}
                  >
                    {photosExpanded ? 'Collapse' : 'Expand'}
                  </button>
                )}
                <button type="button" className="phx-lnk" onClick={() => navigate('photos')}>
                  See all →
                </button>
              </div>
            </div>
            {shownPhotos.length === 0 ? (
              <p className="phx-mut">Photos from {activeDevice.name} appear here.</p>
            ) : (
              <div className="phx-photo-3">
                {shownPhotos.map((ph) => (
                  <button
                    key={ph.id || ph.name}
                    type="button"
                    className="phx-photo-tile"
                    aria-label={`Open ${ph.name || 'photo'}`}
                    onClick={() => navigate('photos')}
                  >
                    {ph.thumbUrl ? (
                      <img src={ph.thumbUrl} alt="" />
                    ) : (
                      <>
                        <Icon name="photos" size={22} />
                        <span className="phx-photo-tile-name">{ph.name || 'Photo'}</span>
                      </>
                    )}
                    {ph.kind === 'video' && <span className="phx-pic-badge">Video</span>}
                  </button>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
