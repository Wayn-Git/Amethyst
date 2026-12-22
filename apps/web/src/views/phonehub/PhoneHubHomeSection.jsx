import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, NotchSlider } from './PhoneHubChrome.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { Icon, hueFor } from './PhoneHubIcons.jsx'
import { clipKind, formatNotifyTime, formatSecs } from './phonehubUtils.js'

const CLIP_KIND_ICON = {
  Link: 'link',
  OTP: 'shield',
  Code: 'terminal',
  Path: 'folder',
  Text: 'file_text',
}

function mediaAppIconUrl(appIcon) {
  const icon = String(appIcon || '').trim()
  if (!icon) return ''
  return appendAuthToken(`${getBase()}/remote/applications/icon?name=${encodeURIComponent(icon)}`)
}

function mediaSiteIconUrl(siteIconUrl) {
  const raw = String(siteIconUrl || '').trim()
  if (!raw) return ''
  return raw.startsWith('/api/')
    ? appendAuthToken(`${getBase()}${raw.replace(/^\/api/, '')}`)
    : raw
}

function MediaAppIcon({ app = '', appIcon = '', siteIconUrl = '', siteName = '', size = 18, radius = 5, className = '' }) {
  const [failedUrls, setFailedUrls] = useState({})
  const siteUrl = useMemo(() => mediaSiteIconUrl(siteIconUrl), [siteIconUrl])
  const appUrl = useMemo(() => mediaAppIconUrl(appIcon), [appIcon])
  const activeUrl = (siteUrl && !failedUrls[siteUrl])
    ? siteUrl
    : (appUrl && !failedUrls[appUrl] ? appUrl : '')
  if (activeUrl) {
    return (
      <img
        src={activeUrl}
        alt={siteName || app || ''}
        width={size}
        height={size}
        className={className || undefined}
        onError={() => setFailedUrls((prev) => ({ ...prev, [activeUrl]: true }))}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          objectFit: 'contain',
          flexShrink: 0,
          display: 'block',
        }}
      />
    )
  }
  return <AppIconBadge app={siteName || app} size={size} radius={radius} className={className} />
}

function NowPlayingArt({ player }) {
  const [failedSrc, setFailedSrc] = useState('')
  const rawArt = String(player?.artwork_url || '').trim()
  const artSrc = rawArt.startsWith('/api/')
    ? appendAuthToken(`${getBase()}${rawArt.replace(/^\/api/, '')}`)
    : rawArt
  const hasArt = Boolean(artSrc && failedSrc !== artSrc)
  const hasSite = Boolean(player?.site_icon_url)
  return (
    <div className={`phx-art${hasArt ? ' is-thumb' : ''}`} style={{ '--h': hueFor(player?.site_name || player?.app || player?.title) }}>
      {hasArt ? (
        <>
          <img
            src={artSrc}
            alt=""
            className="phx-art-img"
            onError={() => setFailedSrc(artSrc)}
          />
          {hasSite && (
            <span className="phx-art-badge" aria-hidden="true">
              <MediaAppIcon
                app={player?.app}
                appIcon={player?.app_icon}
                siteIconUrl={player?.site_icon_url}
                siteName={player?.site_name}
                size={14}
                radius={3}
              />
            </span>
          )}
        </>
      ) : hasSite ? (
        <MediaAppIcon
          app={player?.app}
          appIcon={player?.app_icon}
          siteIconUrl={player?.site_icon_url}
          siteName={player?.site_name}
          size={30}
          radius={6}
        />
      ) : (
        <MediaAppIcon app={player?.app} appIcon={player?.app_icon} size={30} radius={7} />
      )}
    </div>
  )
}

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
  const [activePlayerId, setActivePlayerId] = useState('')
  const [clipsExpanded, setClipsExpanded] = useState(false)
  const [mediaSource, setMediaSource] = useState('pc')
  const [typeOpen, setTypeOpen] = useState(false)
  const [typeDraft, setTypeDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [copiedId, setCopiedId] = useState('')
  const [mediaVolDraft, setMediaVolDraft] = useState(null)
  const [seekDraft, setSeekDraft] = useState(null)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)
  const [ringerDraft, setRingerDraft] = useState(null)
  const mediaStripRef = useRef(null)
  const typeInputRef = useRef(null)
  const seekReleaseTimerRef = useRef(null)
  const volReleaseTimerRef = useRef(null)

  const previewNotifs = useMemo(
    () => (Array.isArray(visibleNotifications) ? visibleNotifications.slice(0, 25) : []),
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
  const primaryPlayer = activeGroup?.items?.find((p) => p.id === activePlayerId) || activeGroup?.items?.[0] || players[0] || null
  const isPlaying = Boolean(primaryPlayer?.playing)

  useEffect(() => {
    if (!isPlaying) return undefined
    const timer = window.setInterval(() => setNowSec(Date.now() / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [isPlaying])

  useEffect(() => () => {
    if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
    if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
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
  const shownPhotos = Array.isArray(photos) ? photos.slice(0, 3) : []
  const shownClips = Array.isArray(clips) ? clips.slice(0, clipsExpanded ? 12 : 2) : []

  const heroPills = [
    { id: 'dnd', group: 'phone', label: 'DND', icon: 'dnd', on: dndOn, disabled: busy || !online, onClick: () => toggleNativeControl('dnd', !dndOn) },
    { id: 'torch', group: 'phone', label: 'Torch', icon: 'torch', on: torchOn, disabled: busy || !online, onClick: () => toggleNativeControl('flashlight', !torchOn) },
    { id: 'wifi', group: 'phone', label: 'Wi-Fi', icon: 'wifi', locked: true, on: wifiOn, disabled: busy || !online, onClick: () => toggleNativeControl('wifi', !wifiOn) },
    { id: 'bt', group: 'phone', label: 'BT', icon: 'bluetooth', locked: true, on: btOn, disabled: busy || !online, onClick: () => toggleNativeControl('bluetooth', !btOn) },
    { id: 'speaker', group: 'audio', label: 'Phone speaker', title: `Play PC audio on ${activeDevice.name}`, icon: 'speaker', on: speakerOn, disabled: busy || !online, onClick: () => toggleSpeakerBridge(!speakerOn) },
    { id: 'mic', group: 'audio', label: 'Phone mic', title: `Use ${activeDevice.name} microphone on PC`, icon: 'mic', on: micOn, disabled: busy || !online, onClick: () => toggleMicBridge(!micOn) },
    { id: 'sound', group: 'audio', label: 'Notify chime', title: 'Play chime on this PC for phone alerts', icon: 'phone_sound', on: soundOn, disabled: busy, onClick: () => updateSoundPrefs({ enabled: !soundOn }) },
  ]

  const quickActions = [
    { id: 'mirror', label: 'Mirror screen', sub: 'Phone window', icon: 'monitor_phone', primary: true, onClick: startMirror },
    { id: 'send', label: 'Send files', sub: 'Choose or drop', icon: 'folder_input', onClick: triggerUpload },
    { id: 'clipboard', label: 'Send clipboard', sub: `To ${activeDevice.name}`, icon: 'clipboard', onClick: sendPcClipboardToPhone },
    { id: 'ring', label: ringing ? 'Stop ringing' : 'Find phone', sub: ringing ? 'Ringing now' : 'Make it ring', icon: 'bell_ring', active: ringing, onClick: toggleRing },
    { id: 'photo', label: 'Continuity Camera', sub: 'Scan or snap', icon: 'camera', onClick: () => openCamera({ mode: 'photo', source: 'phone' }) },
    { id: 'webcam', label: 'Phone as webcam', sub: 'HD stream', icon: 'webcam', onClick: () => navigate('screen', { screenTab: 'webcam' }) },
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
            <button
              type="button"
              className="phx-hero-btn is-icon"
              onClick={() => navigate('settings')}
              title="Customize Phone Hub"
              aria-label="Customize Phone Hub"
            >
              <Icon name="sliders" size={14} />
            </button>
            <span className="phx-hero-sep" aria-hidden="true" />
            <button type="button" className="phx-hero-btn is-ghost" onClick={() => navigate('pair')}>
              <Icon name="phone" size={13} /> Switch
            </button>
            {online ? (
              <button
                type="button"
                className="phx-hero-btn is-danger-ghost"
                disabled={busy}
                onClick={() => disconnectDevice?.(activeDevice)}
              >
                <Icon name="power" size={13} /> Disconnect
              </button>
            ) : (
              <button
                type="button"
                className="phx-hero-btn is-primary"
                disabled={busy || loading}
                onClick={() => reconnectDevice?.(activeDevice)}
              >
                <Icon name="refresh" size={13} /> Reconnect
              </button>
            )}
          </div>
        </div>

        {/* Grouped Compact Device & Audio Quick Toggles */}
        <div className="phx-hero-pills" role="group" aria-label="Device quick toggles">
          <div className="phx-hpill-group">
            {heroPills.filter((p) => p.group === 'phone').map((pill) => (
              <button
                key={pill.id}
                type="button"
                className={`phx-hpill${pill.on ? ' is-on' : ''}`}
                aria-pressed={pill.on}
                disabled={pill.disabled}
                onClick={pill.onClick}
              >
                <span className="phx-hpill-ico"><Icon name={pill.icon} size={14} strokeWidth={1.9} /></span>
                <span>{pill.label}</span>
                {pill.locked && <Icon name="lock" size={11} className="phx-hpill-lock" />}
              </button>
            ))}
          </div>
          <span className="phx-hpill-div" aria-hidden="true" />
          <div className="phx-hpill-group">
            {heroPills.filter((p) => p.group === 'audio').map((pill) => (
              <button
                key={pill.id}
                type="button"
                title={pill.title || pill.label}
                className={`phx-hpill${pill.on ? ' is-on' : ''}`}
                aria-pressed={pill.on}
                disabled={pill.disabled}
                onClick={pill.onClick}
              >
                <span className="phx-hpill-ico"><Icon name={pill.icon} size={14} strokeWidth={1.9} /></span>
                <span>{pill.label}</span>
              </button>
            ))}
          </div>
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
      <div className="phx-bento-home" style={{ marginTop: 0, gap: 16 }}>
        {/* Left Column (1.4fr): Quick actions, Now playing, Clipboard */}
        <div className="phx-col" style={{ gap: 16 }}>
          <section className="phx-bcard phx-anim phx-anim-d1" aria-label="Quick actions">
            <div className="phx-bcard-head">
              <h2>Quick actions</h2>
              <span className="phx-bcard-meta">{quickActions.length} tools</span>
            </div>
            <div className="phx-qa-grid">
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={`phx-qa-tile${action.primary ? ' is-pri' : ''}${action.active ? ' is-active' : ''}`}
                  onClick={action.onClick}
                  disabled={action.id === 'ring' && (busy || !online)}
                >
                  <span className="phx-qa-ico"><Icon name={action.icon} size={18} strokeWidth={1.85} /></span>
                  <span className="phx-qa-copy">
                    <b>{action.label}</b>
                    <span>{action.sub}</span>
                  </span>
                  <Icon name="chevron_right" size={14} className="phx-qa-trail" />
                </button>
              ))}
            </div>
          </section>

          <section className="phx-bcard phx-anim phx-anim-d2" aria-label="Now playing">
            <div className="phx-bcard-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                <h2>Now playing</h2>
                {primaryPlayer && (
                  <span className="phx-chip-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <MediaAppIcon
                      app={primaryPlayer.app}
                      appIcon={primaryPlayer.app_icon}
                      siteIconUrl={primaryPlayer.site_icon_url}
                      siteName={primaryPlayer.site_name}
                      size={13}
                      radius={3}
                    />
                    {mediaSource === 'phone'
                      ? activeDevice.name
                      : (primaryPlayer.site_domain
                          ? `${primaryPlayer.site_domain} · ${primaryPlayer.app}`
                          : primaryPlayer.app)}
                  </span>
                )}
              </div>
              <div className="phx-sg" role="group" aria-label="Audio output">
                <button type="button" className={mediaSource === 'pc' ? 'is-sel' : ''} aria-pressed={mediaSource === 'pc'} onClick={() => setMediaSource('pc')}>
                  <Icon name="desktop" size={12} /> This PC
                </button>
                <button type="button" className={mediaSource === 'phone' ? 'is-sel' : ''} aria-pressed={mediaSource === 'phone'} onClick={() => setMediaSource('phone')}>
                  <Icon name="phone" size={12} /> Phone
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
                      <NowPlayingArt player={primaryPlayer} />
                      <div className="phx-t" style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{primaryPlayer.title}</b>
                          {primaryPlayer.playing && (
                            <span className="phx-eq" aria-hidden="true"><i /><i /><i /></span>
                          )}
                        </div>
                        <span className="phx-mut">
                          {primaryPlayer.stream_only
                            ? [
                                primaryPlayer.site_name || primaryPlayer.site_domain || primaryPlayer.app,
                                primaryPlayer.muted ? 'Tab muted' : 'Background tab',
                                sinkLabel,
                              ].filter(Boolean).join(' · ')
                            : [
                                primaryPlayer.artist || primaryPlayer.site_name || primaryPlayer.app,
                                primaryPlayer.album || primaryPlayer.site_domain || '',
                                primaryPlayer.playing ? 'Playing' : 'Paused',
                                sinkLabel,
                              ].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
                      {primaryPlayer.stream_only ? (
                        <button
                          type="button"
                          className={`phx-b phx-btn-sm${primaryPlayer.muted ? ' is-on' : ''}`}
                          aria-pressed={Boolean(primaryPlayer.muted)}
                          aria-label={primaryPlayer.muted ? 'Unmute browser tab' : 'Mute browser tab'}
                          onClick={() => mediaAction('toggle-mute', primaryPlayer.id)}
                        >
                          <Icon name={primaryPlayer.muted ? 'mute' : 'sound'} size={14} />
                          {primaryPlayer.muted ? 'Muted' : 'Mute tab'}
                        </button>
                      ) : (
                        <>
                          {primaryPlayer.controls?.previous !== false && (
                            <button
                              type="button"
                              className="phx-ib is-sm"
                              style={{ background: 'var(--phx-card)', borderRadius: 'var(--phx-r-xs)' }}
                              aria-label="Previous"
                              onClick={() => mediaAction('previous', primaryPlayer.id)}
                            >
                              <Icon name="previous" size={16} strokeWidth={1.75} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="phx-p"
                            style={{ width: 38, height: 38, minHeight: 38, padding: 0, borderRadius: 'var(--phx-r-xs)' }}
                            aria-label={primaryPlayer.playing ? 'Pause' : 'Play'}
                            onClick={() => mediaAction(primaryPlayer.playing ? 'pause' : 'play', primaryPlayer.id)}
                          >
                            <Icon name={primaryPlayer.playing ? 'pause' : 'play'} size={18} strokeWidth={1.75} />
                          </button>
                          {primaryPlayer.controls?.next !== false && (
                            <button
                              type="button"
                              className="phx-ib is-sm"
                              style={{ background: 'var(--phx-card)', borderRadius: 'var(--phx-r-xs)' }}
                              aria-label="Next"
                              onClick={() => mediaAction('next', primaryPlayer.id)}
                            >
                              <Icon name="next" size={16} strokeWidth={1.75} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {!primaryPlayer.stream_only && playerDur > 0 && (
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
                            seekReleaseTimerRef.current = window.setTimeout(() => setSeekDraft(null), 500)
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
                          if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
                          setMediaVolDraft(v)
                          pcVolumeChange(v, false)
                        }}
                        onCommit={(v) => {
                          setMediaVolDraft(v)
                          pcVolumeChange(v, true)
                          if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
                          volReleaseTimerRef.current = window.setTimeout(() => setMediaVolDraft(null), 450)
                        }}
                      />
                    </div>
                  </div>
                </div>

                {activeGroup?.items?.length > 1 && (
                  <div className="phx-tab-strip" role="tablist" aria-label="Open media tabs">
                    {activeGroup.items.map((tabItem) => {
                      const isTabOn = primaryPlayer?.id === tabItem.id
                      return (
                        <button
                          key={tabItem.id}
                          type="button"
                          role="tab"
                          aria-selected={isTabOn}
                          className={`phx-tab-pill${isTabOn ? ' is-on' : ''}`}
                          onClick={() => setActivePlayerId(tabItem.id)}
                          title={tabItem.site_domain ? `${tabItem.title} (${tabItem.site_domain})` : tabItem.title}
                        >
                          <MediaAppIcon
                            app={tabItem.app}
                            appIcon={tabItem.app_icon}
                            siteIconUrl={tabItem.site_icon_url}
                            siteName={tabItem.site_name}
                            size={14}
                            radius={3}
                          />
                          <span>{tabItem.title}</span>
                          {tabItem.playing && <span className="phx-tab-live" aria-hidden="true" />}
                        </button>
                      )
                    })}
                  </div>
                )}

                {groups.length > 1 && (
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
                          onClick={() => {
                            setActiveApp(group.app)
                            setActivePlayerId(group.items?.[0]?.id || '')
                          }}
                        >
                          <MediaAppIcon app={group.app} appIcon={group.items?.[0]?.app_icon} size={15} radius={4} />
                          <span>{group.app}</span>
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

          <section className={`phx-bcard phx-anim phx-anim-d3${clipsExpanded ? ' is-expanded' : ''}`} aria-label="Clipboard">
            <div className="phx-bcard-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2>Clipboard</h2>
                {clips.length > 0 && <span className="phx-bd">{clips.length}</span>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {clips.length > 2 && (
                  <button
                    type="button"
                    className={`phx-clip-expand-btn${clipsExpanded ? ' is-on' : ''}`}
                    onClick={() => setClipsExpanded((prev) => !prev)}
                    aria-expanded={clipsExpanded}
                    title={clipsExpanded ? 'Collapse clipboard cards' : `Expand all ${clips.length} clipboard items`}
                  >
                    <Icon name={clipsExpanded ? 'minimize' : 'fullscreen'} size={12} />
                    <span>{clipsExpanded ? 'Collapse' : `${clips.length}`}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="phx-lnk"
                  onClick={() => navigate('share', { shareTab: 'clipboard' })}
                >
                  {clips.length > 0 ? 'See all →' : 'Open →'}
                </button>
              </div>
            </div>
            {shownClips.length === 0 ? (
              <p className="phx-mut">Copy something on this PC or {activeDevice.name} and it appears here.</p>
            ) : (
              <div className={`phx-clip-grid${clipsExpanded ? ' is-expanded' : ''}`}>
                {shownClips.map((clip) => {
                  const kind = clipKind(clip.text)
                  const isCode = kind === 'Code'
                  const kindIcon = CLIP_KIND_ICON[kind] || 'file_text'
                  const age = formatShortAge(clip.time)
                  const src = `${clip.source === 'phone' ? 'Phone' : 'PC'}${age ? ` · ${age}` : ''}`
                  return (
                    <article className="phx-clip-card" key={clip.id}>
                      <div className="phx-clip-top">
                        <span className={`phx-clip-kind${kind === 'Link' ? ' is-accent' : ''}`}>
                          <Icon name={kindIcon} size={12} strokeWidth={1.9} />
                          {kind}
                        </span>
                        <span className="phx-bcard-meta">{src}</span>
                      </div>
                      <p className={`phx-clip-val${isCode ? ' is-code' : ''}`} title={clip.text}>
                        {clip.text}
                      </p>
                      <button
                        type="button"
                        className={`phx-b phx-btn-sm phx-clip-copy${copiedId === clip.id ? ' is-copied' : ''}`}
                        onClick={() => handleCopyClip(clip)}
                      >
                        <Icon name={copiedId === clip.id ? 'copied' : 'copy'} size={12} />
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
        <aside className="phx-col" style={{ gap: 16 }}>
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
              <div className="phx-notif-scroll">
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
                  { id: 'ring', label: 'Ring', icon: 'bell_ring' },
                  { id: 'vibrate', label: 'Vibrate', icon: 'vibrate' },
                  { id: 'silent', label: 'Silent', icon: 'mute' },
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
                    <Icon name={m.icon} size={13} />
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
              <button type="button" className="phx-lnk" onClick={() => navigate('photos')}>
                See all →
              </button>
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
