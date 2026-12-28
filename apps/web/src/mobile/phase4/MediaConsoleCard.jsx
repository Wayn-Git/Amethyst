import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Bluetooth,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Globe,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import NotchSlider from '../components/NotchSlider'
import { Phase2Switch } from '../phase2/Phase2Primitives'
import {
  fetchPlayableMediaStream,
  fetchRemoteImageUrl,
  getCachedRemoteImageUrl,
  getRemoteAppIconUrl,
  openExternalMediaUrl,
} from '../liveBridge'
import { formatDurationClock } from './phase4Data'

export function RemoteThumbImg({ url, className, fallback }) {
  const cachedForUrl = url ? getCachedRemoteImageUrl(url) || '' : ''
  const [resolved, setResolved] = useState(() => ({ url, src: cachedForUrl, failed: false }))

  useEffect(() => {
    let active = true
    if (!url || getCachedRemoteImageUrl(url)) {
      return undefined
    }
    fetchRemoteImageUrl(url).then((src) => {
      if (active && src) {
        setResolved({ url, src, failed: false })
      }
    })
    return () => {
      active = false
    }
  }, [url])

  const current =
    resolved.url === url ? resolved : { url, src: cachedForUrl, failed: false }

  if (current.src && !current.failed) {
    return (
      <img
        src={current.src}
        alt=""
        className={className}
        loading="lazy"
        decoding="async"
        onError={() => setResolved((prev) => (prev.url === url ? { ...prev, failed: true } : prev))}
      />
    )
  }
  return fallback
}

function guessAppIconName(appName) {
  const low = String(appName || '').toLowerCase()
  if (low.includes('zen')) return 'zen-browser'
  if (low.includes('firefox')) return 'firefox'
  if (low.includes('spotify')) return 'spotify-client'
  if (low.includes('chrome')) return 'google-chrome'
  if (low.includes('chromium')) return 'chromium'
  if (low.includes('vlc')) return 'vlc'
  if (low.includes('mpv')) return 'mpv'
  if (low.includes('discord')) return 'discord'
  return ''
}

function buildPhoneHandoffUrl(player, positionSec = 0) {
  const rawUrl = String(player?.pageUrl || '').trim()
  const wholeSec = Math.max(0, Math.floor(Number(positionSec) || 0))
  if (/^https?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl)
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
      const isYouTube = host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'music.youtube.com'
      if (isYouTube && wholeSec >= 2 && !parsed.pathname.startsWith('/shorts/')) {
        parsed.searchParams.set('t', `${wholeSec}s`)
      }
      return parsed.toString()
    } catch {
      return rawUrl
    }
  }
  const title = String(player?.title || '').trim()
  if (title && title !== 'Nothing playing') {
    const query = [title, player?.artist].filter(Boolean).join(' ').trim()
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
  }
  return ''
}

export function MediaConsoleCard({
  pcName = 'PC',
  pcConnected = false,
  media = null,
  volume = 0,
  muted = false,
  showVolume = true,
  showMic = true,
  minimal = false,
  micMuted = false,
  speakerOn = false,
  defaultSource = null,
  sources = [],
  sourceOutputs = [],
  onToggleMicMute,
  onToggleSpeaker,
  onSelectSource,
  onSeek,
  onVolumeInput,
  onVolumeRelease,
  onToggleMute,
  onPlayPause,
  onPrev,
  onNext,
  onPauseAll,
  headerLabel = 'Media',
  hideHeader = false,
}) {
  const [selectedPlayerId, setSelectedPlayerId] = useState('')
  const [lastByApp, setLastByApp] = useState({})
  const [mediaModalOpen, setMediaModalOpen] = useState(false)
  const [micSheetOpen, setMicSheetOpen] = useState(false)
  const [pausingAll, setPausingAll] = useState(false)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)
  const [seekDraft, setSeekDraft] = useState(null)
  const seekTimerRef = useRef(null)
  const [phonePlayerOpen, setPhonePlayerOpen] = useState(false)
  const [phonePlayerKey, setPhonePlayerKey] = useState('')
  const [phoneStreamLoading, setPhoneStreamLoading] = useState(false)
  const [phoneStreamError, setPhoneStreamError] = useState('')
  const [phoneStreams, setPhoneStreams] = useState([])
  const [phoneSelectedStreamId, setPhoneSelectedStreamId] = useState('')
  const [phoneYoutubeEmbedId, setPhoneYoutubeEmbedId] = useState('')
  const [phoneVideoPlaying, setPhoneVideoPlaying] = useState(false)
  const [phoneVideoMuted, setPhoneVideoMuted] = useState(false)
  const [phoneVideoRate, setPhoneVideoRate] = useState(1)
  const [phoneVideoLoop, setPhoneVideoLoop] = useState(false)
  const [phoneVideoTime, setPhoneVideoTime] = useState(0)
  const [phoneVideoDuration, setPhoneVideoDuration] = useState(0)
  const [phonePlayerFullscreen, setPhonePlayerFullscreen] = useState(false)
  const [phoneSettingsOpen, setPhoneSettingsOpen] = useState(false)
  const [phoneHudVisible, setPhoneHudVisible] = useState(true)
  const osReducedMotion = useReducedMotion()
  const prefersReduced = Boolean(
    osReducedMotion ||
      (typeof document !== 'undefined' && document.documentElement?.dataset?.mobileReducedMotion === 'on')
  )
  const tapScale = (scale) => (prefersReduced ? undefined : { scale })
  const videoRef = useRef(null)
  const videoShellRef = useRef(null)
  const pendingSeekRef = useRef(0)

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current)
    }
  }, [])

  const rawPlayers = media?.players
  const playersList = useMemo(
    () => (Array.isArray(rawPlayers) ? rawPlayers : []),
    [rawPlayers]
  )
  const hasMediaPlayer = playersList.length > 0

  const appGroups = useMemo(() => {
    const map = new Map()
    for (const p of playersList) {
      const app = p.appName || 'Media'
      if (!map.has(app)) map.set(app, [])
      map.get(app).push(p)
    }
    return Array.from(map.entries()).map(([appName, list]) => {
      const iconName = list.find((s) => s.appIcon)?.appIcon || guessAppIconName(appName)
      return {
        appName,
        iconUrl: iconName ? getRemoteAppIconUrl(iconName) : '',
        sessions: list,
        live: list.some((s) => s.playing),
        kind: /firefox|chrome|zen|brave|edge|opera|browser/i.test(appName)
          ? 'browser'
          : /vlc|mpv|video|showtime|totem/i.test(appName)
            ? 'video'
            : 'music',
      }
    })
  }, [playersList])

  const activePlayer =
    (selectedPlayerId && playersList.find((p) => p.playerId === selectedPlayerId)) ||
    playersList.find((p) => p.playerId === media?.playerId) ||
    playersList[0] ||
    null
  const activeAppName = activePlayer?.appName || appGroups[0]?.appName || ''
  const activeAppSessions = useMemo(
    () => playersList.filter((p) => (p.appName || 'Media') === activeAppName),
    [playersList, activeAppName]
  )
  const activeAppIconUrl = useMemo(
    () => appGroups.find((g) => g.appName === activeAppName)?.iconUrl || '',
    [appGroups, activeAppName]
  )
  const activeAppArtwork = useMemo(
    () => activeAppSessions.find((s) => s.artworkUrl)?.artworkUrl || '',
    [activeAppSessions]
  )
  const effectivePlaying =
    typeof activePlayer?.playing === 'boolean'
      ? activePlayer.playing
      : Boolean(media?.playing)

  useEffect(() => {
    if (!effectivePlaying) return undefined
    const id = setInterval(() => setNowSec(Date.now() / 1000), 1000)
    return () => clearInterval(id)
  }, [effectivePlaying])

  const durationSec =
    typeof activePlayer?.duration === 'number' && activePlayer.duration > 0
      ? activePlayer.duration
      : 0
  const basePos =
    typeof activePlayer?.position === 'number' && activePlayer.position >= 0
      ? activePlayer.position
      : 0
  const positionSec =
    effectivePlaying && activePlayer?.positionTs
      ? Math.min(durationSec || Infinity, Math.floor(basePos + Math.max(0, nowSec - activePlayer.positionTs)))
      : basePos
  const displayPositionSec = seekDraft ?? positionSec
  const canSeek = Boolean(activePlayer?.canSeek && durationSec > 0 && onSeek)

  const safeVol = typeof volume === 'number' && Number.isFinite(volume) ? volume : 0
  const effectiveVol = muted ? 0 : safeVol
  const liveCount = playersList.filter((p) => p.playing).length
  const sourceList = Array.isArray(sources) ? sources.filter((s) => s && s.name) : []
  const activeSourceName = defaultSource?.name || sourceList.find((s) => s.isDefault)?.name || sourceList[0]?.name || ''
  const activeSource = defaultSource || sourceList.find((s) => s.name === activeSourceName) || null
  const micConsumers = Array.isArray(sourceOutputs) ? sourceOutputs : []

  const commitSeek = (value) => {
    if (!canSeek || typeof value !== 'number' || !Number.isFinite(value)) return
    const clamped = Math.max(0, Math.min(durationSec, value))
    setSeekDraft(clamped)
    onSeek(clamped, activePlayer?.playerId || null)
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current)
    seekTimerRef.current = setTimeout(() => setSeekDraft(null), 450)
  }

  const renderProgress = () => (
    <div className="m4-deck-media-prog-wrap">
      <NotchSlider
        variant="scrubber"
        ticks={false}
        showValue={false}
        min={0}
        max={Math.max(1, Math.floor(durationSec || 0))}
        step={1}
        value={Math.max(0, Math.min(Math.floor(durationSec || 0), Math.floor(displayPositionSec)))}
        disabled={!pcConnected || !canSeek}
        label="Seek media position"
        onChange={(v) => setSeekDraft(v)}
        onRelease={(v) => commitSeek(v)}
      />
      <div className="m4-deck-media-times">
        <span>{formatDurationClock(displayPositionSec)}</span>
        <span>{durationSec > 0 ? formatDurationClock(durationSec) : 'Live'}</span>
      </div>
    </div>
  )

  const renderMicIcon = (src, size = 16) => {
    const label = `${src?.displayName || src?.description || src?.name || ''} ${src?.driver || ''}`.toLowerCase()
    if (label.includes('jbl') || label.includes('headset') || label.includes('headphone') || label.includes('buds') || label.includes('airpods')) {
      return <Headphones size={size} strokeWidth={2} />
    }
    if (label.includes('bluez') || label.includes('bluetooth')) {
      return <Bluetooth size={size} strokeWidth={2} />
    }
    if (label.includes('easyeffects') || label.includes('easy effects') || label.includes('virtual')) {
      return <SlidersHorizontal size={size} strokeWidth={2} />
    }
    return <Mic size={size} strokeWidth={2} />
  }

  const renderMicPanel = () =>
    showMic && (
      <div className={`m4-mic-panel ${pcConnected ? '' : 'm4-skeleton-grey'}`}>
        <div className="m4-mic-head">
          <div className="m4-mic-info">
            <span className={`m4-deck-mic-badge ${micMuted ? 'm4-deck-mic-badge--muted' : ''}`} aria-hidden="true">
              {micMuted ? <MicOff size={18} strokeWidth={2} /> : renderMicIcon(activeSource, 18)}
            </span>
            <div className="m4-mic-copy">
              <span className="m4-deck-mic-label">PC Microphone</span>
              <span className="m4-deck-mic-sub">
                {!pcConnected
                  ? `${pcName} offline`
                  : activeSource
                    ? `${activeSource.displayName || activeSource.description || activeSource.name}${micMuted ? ' · Muted' : ''}`
                    : micMuted
                      ? 'Muted on PC'
                      : 'No microphone found'}
              </span>
            </div>
          </div>
          <AppButton
            variant="plain"
            disabled={!pcConnected || !onToggleMicMute}
            className={`m4-deck-mic-pill ${micMuted ? 'm4-deck-mic-pill--muted' : ''}`}
            aria-label={micMuted ? 'Unmute PC microphone' : 'Mute PC microphone'}
            aria-pressed={Boolean(micMuted)}
            onClick={onToggleMicMute}
          >
            {micMuted ? <MicOff size={15} strokeWidth={2} /> : <Mic size={15} strokeWidth={2} />}
            <span>{micMuted ? 'Unmute' : 'Mute'}</span>
          </AppButton>
        </div>

        {sourceList.length > 0 && (
          <AppButton
            variant="plain"
            className="m4-mic-picker-btn"
            disabled={!pcConnected || !onSelectSource}
            aria-label="Choose default PC microphone"
            onClick={() => setMicSheetOpen(true)}
          >
            <span className="m4-mic-picker-left">
              <span className="m4-mic-picker-ico" aria-hidden="true">
                {renderMicIcon(activeSource, 16)}
              </span>
              <span className="m4-mic-picker-copy">
                <span className="m4-mic-picker-kicker">Default input</span>
                <span className="m4-mic-picker-val">
                  {activeSource?.displayName || activeSource?.description || activeSource?.name || 'Select input'}
                </span>
              </span>
            </span>
            <ChevronRight size={17} strokeWidth={2} className="m4-mic-picker-chev" aria-hidden="true" />
          </AppButton>
        )}

        <div className="m4-mic-apps">
          <span className="m4-mic-apps-title">Apps using microphone</span>
          {micConsumers.length > 0 ? (
            <ul className="m4-mic-app-list">
              {micConsumers.map((out) => {
                const iconUrl = out.appIcon ? getRemoteAppIconUrl(out.appIcon) : ''
                return (
                  <li key={out.id || `${out.appName}-${out.sourceName}`} className="m4-mic-app-row">
                    <RemoteThumbImg
                      url={iconUrl}
                      className="m4-mic-app-icon-img"
                      fallback={<Mic size={14} strokeWidth={2} />}
                    />
                    <span className="m4-mic-app-copy">
                      <b>{out.appName || 'App'}</b>
                      <span>
                        {out.sourceDisplayName || out.sourceName || 'Unknown microphone'}
                        {out.muted ? ' · Muted' : ''}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <span className="m4-mic-empty">
              {pcConnected ? 'No apps are using a microphone' : `${pcName} offline`}
            </span>
          )}
        </div>
      </div>
    )

  const handlePauseAllClick = () => {
    if (!pcConnected || liveCount === 0 || !onPauseAll) return
    setPausingAll(true)
    onPauseAll()
    setTimeout(() => setPausingAll(false), 450)
  }

  const renderAppChips = (large = false) =>
    appGroups.length > 0 && (
      <div className="m4-deck-media-players" role="tablist" aria-label="Media apps">
        {appGroups.map((grp) => {
          const isSel = grp.appName === activeAppName
          const AppKindIcon =
            grp.kind === 'browser' ? Globe : grp.kind === 'video' ? Video : Music
          return (
            <motion.button
              key={grp.appName}
              type="button"
              whileTap={tapScale(0.95)}
              aria-pressed={isSel}
              className={`m4-deck-app-chip ${large ? 'm4-deck-app-chip--lg' : ''} ${
                isSel ? 'm4-deck-app-chip--active' : ''
              }`}
              onClick={() => {
                const target =
                  grp.sessions.find((s) => s.playerId === lastByApp[grp.appName]) ||
                  grp.sessions.find((s) => s.playing) ||
                  grp.sessions[0]
                if (target) setSelectedPlayerId(target.playerId)
              }}
            >
              <RemoteThumbImg
                url={grp.iconUrl}
                className="m4-deck-chip-app-icon"
                fallback={
                  <AppKindIcon
                    size={large ? 18 : 16}
                    strokeWidth={2}
                    className={grp.live ? 'm4-deck-chip-live-icon' : ''}
                  />
                }
              />
              <span>{grp.appName}</span>
              {grp.sessions.length > 1 && (
                <span className="m4-deck-chip-count">{grp.sessions.length}</span>
              )}
            </motion.button>
          )
        })}
      </div>
    )

  const renderSessionTabs = () =>
    activeAppSessions.length > 0 && (
      <div className="m4-deck-media-players m4-deck-streams-scroll" role="tablist" aria-label="App audio sessions">
        {activeAppSessions.map((sess, idx) => {
          const isSel = activePlayer?.playerId === sess.playerId
          const tabLabel = sess.title ? sess.title : `Stream ${idx + 1}`
          const tabIsIcon = Boolean(sess.siteIconUrl || (!sess.artworkUrl && activeAppIconUrl))
          const tabThumbUrl = sess.siteIconUrl || activeAppIconUrl || sess.artworkUrl || activeAppArtwork
          return (
            <div
              key={sess.playerId}
              className={`m4-deck-tab-pill ${isSel ? 'm4-deck-tab-pill--active' : ''}`}
            >
              <AppButton
                variant="plain"
                className="m4-deck-tab-select"
                aria-pressed={isSel}
                onClick={() => {
                  setSelectedPlayerId(sess.playerId)
                  setLastByApp((prev) => ({ ...prev, [activeAppName]: sess.playerId }))
                }}
              >
                <RemoteThumbImg
                  url={tabThumbUrl}
                  className={`m4-deck-tab-thumb ${tabIsIcon ? 'm4-deck-tab-thumb--icon' : ''}`}
                  fallback={
                    sess.playing ? (
                      <span className="m4-deck-eq" aria-hidden="true">
                        <span className="m4-deck-eq-bar" />
                        <span className="m4-deck-eq-bar" />
                        <span className="m4-deck-eq-bar" />
                      </span>
                    ) : (
                      <Pause size={10} fill="currentColor" strokeWidth={0} />
                    )
                  }
                />
                <span className="m4-deck-tab-label">{tabLabel}</span>
              </AppButton>
              {activeAppSessions.length > 1 && (
                <AppButton
                  variant="plain"
                  className="m4-deck-tab-toggle"
                  aria-label={sess.playing ? `Pause ${tabLabel}` : `Play ${tabLabel}`}
                  onClick={() => onPlayPause?.(sess.playerId, Boolean(sess.playing))}
                >
                  {sess.playing ? (
                    <Pause size={11} fill="currentColor" strokeWidth={0} />
                  ) : (
                    <Play size={11} fill="currentColor" strokeWidth={0} />
                  )}
                </AppButton>
              )}
            </div>
          )
        })}
      </div>
    )

  return (
    <>
      {!hideHeader && (
        <div className="m2-section-header m4-deck-section-head">
          <span>{headerLabel}</span>
          {hasMediaPlayer && onPauseAll && (
            <motion.button
              type="button"
              whileTap={tapScale(0.92)}
              animate={prefersReduced || !pausingAll ? {} : { scale: [1, 0.94, 1] }}
              className={`m4-deck-pause-all ${pausingAll ? 'm4-deck-pause-all--pulsing' : ''}`}
              disabled={!pcConnected || liveCount === 0}
              onClick={handlePauseAllClick}
            >
              <Pause size={11} fill="currentColor" strokeWidth={0} />
              <span>Pause all</span>
            </motion.button>
          )}
        </div>
      )}

      <div className={`m4-deck-media-card ${minimal ? 'm4-deck-media-card--minimal' : ''} ${pcConnected ? '' : 'm4-skeleton-grey'}`}>
        {renderAppChips(false)}
        {renderSessionTabs()}

        <div className="m4-deck-media-row">
          <motion.button
            type="button"
            whileTap={tapScale(0.95)}
            className="m4-deck-media-art-btn"
            aria-label="Open fullscreen media player"
            onClick={() => setMediaModalOpen(true)}
          >
            <RemoteThumbImg
              url={activePlayer?.artworkUrl || activePlayer?.siteIconUrl || activeAppArtwork || activeAppIconUrl}
              className="m4-deck-media-art"
              fallback={
                <span className="m4-deck-media-art m4-deck-media-art--wave" aria-hidden="true">
                  <Music size={24} strokeWidth={1.8} />
                </span>
              }
            />
          </motion.button>
          <AppButton
            variant="plain"
            className="m4-deck-media-copy-btn"
            onClick={() => setMediaModalOpen(true)}
          >
            <p className="m4-deck-media-title">
              {hasMediaPlayer ? activePlayer?.title || media?.title || 'Media active' : 'Nothing playing'}
            </p>
            <p className="m4-deck-media-sub">
              {!pcConnected
                ? `${pcName} offline`
                : hasMediaPlayer
                  ? `${activePlayer?.artist || activePlayer?.appName || 'Player'} · ${effectivePlaying ? 'Playing' : 'Paused'}`
                  : 'Open a player on PC'}
            </p>
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-deck-media-icon-btn"
            aria-label="Open fullscreen media"
            onClick={() => setMediaModalOpen(true)}
          >
            <Maximize2 size={16} strokeWidth={2} />
          </AppButton>
        </div>

        {hasMediaPlayer && renderProgress()}

        <div className="m4-deck-transport-row m4-deck-transport-row--native">
          <motion.button
            type="button"
            whileTap={tapScale(0.9)}
            disabled={!pcConnected || !hasMediaPlayer}
            className="m4-deck-transport-btn"
            aria-label="Previous"
            onClick={() => onPrev?.(activePlayer?.playerId || null)}
          >
            <SkipBack size={21} fill="currentColor" strokeWidth={1.6} />
          </motion.button>
          <motion.button
            type="button"
            whileTap={tapScale(0.91)}
            disabled={!pcConnected || !hasMediaPlayer}
            className="m4-deck-play-fab"
            aria-label={effectivePlaying ? 'Pause' : 'Play'}
            aria-pressed={effectivePlaying}
            onClick={() => onPlayPause?.(activePlayer?.playerId || null, effectivePlaying)}
          >
            {effectivePlaying ? (
              <Pause size={22} fill="currentColor" strokeWidth={0} />
            ) : (
              <Play size={22} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
            )}
          </motion.button>
          <motion.button
            type="button"
            whileTap={tapScale(0.9)}
            disabled={!pcConnected || !hasMediaPlayer}
            className="m4-deck-transport-btn"
            aria-label="Next"
            onClick={() => onNext?.(activePlayer?.playerId || null)}
          >
            <SkipForward size={21} fill="currentColor" strokeWidth={1.6} />
          </motion.button>
        </div>

        {showVolume && (
          <div className="m4-deck-vol-row">
            <motion.button
              type="button"
              whileTap={tapScale(0.92)}
              disabled={!pcConnected}
              className={`m4-deck-round-btn ${muted ? 'm4-deck-round-btn--muted' : ''}`}
              aria-label={muted ? 'Unmute' : 'Mute'}
              aria-pressed={Boolean(muted)}
              onClick={onToggleMute}
            >
              {muted ? <VolumeX size={18} strokeWidth={2} /> : <Volume2 size={18} strokeWidth={2} />}
            </motion.button>
            <div style={{ flex: 1, minWidth: 0 }}>
              <NotchSlider
                inline
                variant="compact"
                ticks
                min={0}
                max={100}
                value={effectiveVol}
                disabled={!pcConnected}
                label="PC volume"
                formatValue={() => (!pcConnected ? '--' : muted ? 'Muted' : `${effectiveVol}%`)}
                onChange={(v) => onVolumeInput?.(v)}
                onRelease={onVolumeRelease}
              />
            </div>
          </div>
        )}

        {renderMicPanel()}
      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {mediaModalOpen && (
              <motion.div
                key="fullscreen-media"
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 42, scale: 0.97 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 48, scale: 0.97 }}
                transition={prefersReduced ? { duration: 0.01 } : { type: 'spring', damping: 28, stiffness: 320 }}
                className="m4-full-media"
                role="dialog"
                aria-modal="true"
                aria-label="Media player"
              >
                <div className="m4-full-media-top">
                  <div className="m4-full-media-top-left">
                    <motion.button
                      type="button"
                      whileTap={tapScale(0.92)}
                      className="m4-full-media-back"
                      aria-label="Close media player"
                      onClick={() => setMediaModalOpen(false)}
                    >
                      <ChevronLeft size={20} strokeWidth={2.2} />
                    </motion.button>
                    <div>
                      <h2 className="m4-full-media-h1">Media</h2>
                      <p className="m4-full-media-sub">
                        {!hasMediaPlayer
                          ? 'Nothing playing'
                          : liveCount === 0
                            ? `${playersList.length} ${playersList.length === 1 ? 'stream' : 'streams'} paused`
                            : `${liveCount} of ${playersList.length} streams playing`}
                      </p>
                    </div>
                  </div>
                  {hasMediaPlayer && onPauseAll && (
                    <motion.button
                      type="button"
                      whileTap={tapScale(0.92)}
                      animate={prefersReduced || !pausingAll ? {} : { scale: [1, 0.92, 1] }}
                      className={`m4-deck-pause-all m4-deck-pause-all--lg ${
                        pausingAll ? 'm4-deck-pause-all--pulsing' : ''
                      }`}
                      disabled={!pcConnected || liveCount === 0}
                      onClick={handlePauseAllClick}
                    >
                      <Pause size={12} fill="currentColor" strokeWidth={0} />
                      <span>Pause all</span>
                    </motion.button>
                  )}
                </div>

                {renderAppChips(true)}
                {renderSessionTabs()}

                {(() => {
                  const thumbUrl =
                    activePlayer?.artworkUrl ||
                    activePlayer?.siteIconUrl ||
                    activeAppArtwork ||
                    activeAppIconUrl
                  const currentStream =
                    phoneStreams.find((s) => s.id === phoneSelectedStreamId) ||
                    phoneStreams[0] ||
                    null
                  const isPhoneVideoForThis =
                    phonePlayerOpen && phonePlayerKey === (activePlayer?.playerId || activePlayer?.title || 'active')

                  const closePhoneVideo = () => {
                    setPhonePlayerOpen(false)
                    setPhonePlayerFullscreen(false)
                    setPhoneSettingsOpen(false)
                    setPhoneVideoPlaying(false)
                    try {
                      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
                    } catch {}
                    try {
                      window.screen?.orientation?.unlock?.()
                    } catch {}
                  }

                  const toggleVideoFullscreen = () => {
                    const next = !phonePlayerFullscreen
                    setPhonePlayerFullscreen(next)
                    if (next) {
                      try {
                        videoShellRef.current?.requestFullscreen?.().catch(() => {})
                      } catch {}
                      try {
                        window.screen?.orientation?.lock?.('landscape').catch(() => {})
                      } catch {}
                    } else {
                      try {
                        if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
                      } catch {}
                      try {
                        window.screen?.orientation?.unlock?.()
                      } catch {}
                    }
                  }

                  const skipVideoBy = (delta) => {
                    const vid = videoRef.current
                    if (!vid) return
                    const target = Math.max(
                      0,
                      Math.min(Number.isFinite(vid.duration) ? vid.duration : Infinity, (vid.currentTime || 0) + delta)
                    )
                    vid.currentTime = target
                    setPhoneVideoTime(target)
                  }

                  if (isPhoneVideoForThis) {
                    const activeSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2]
                    const totalDur = phoneVideoDuration || durationSec || 0
                    return (
                      <div
                        ref={videoShellRef}
                        className={`m4-phone-player-shell ${phonePlayerFullscreen ? 'is-fullscreen' : ''}`}
                      >
                        {phoneStreamLoading ? (
                          <div className="m4-phone-player-loading">
                            <RemoteThumbImg
                              url={thumbUrl}
                              className="m4-full-media-art m4-phone-player-poster"
                              fallback={
                                <div className="m4-full-media-art m4-full-media-art--wave" aria-hidden="true">
                                  <Music size={56} strokeWidth={1.6} />
                                </div>
                              }
                            />
                            <div className="m4-phone-player-status-pill">Loading native player…</div>
                          </div>
                        ) : currentStream?.url ? (
                          <div
                            className="m4-phone-player-stage"
                            onClick={() => setPhoneHudVisible((v) => !v)}
                          >
                            <video
                              ref={videoRef}
                              src={currentStream.url}
                              poster={thumbUrl || undefined}
                              className="m4-phone-player-video"
                              playsInline
                              autoPlay
                              muted={phoneVideoMuted}
                              loop={phoneVideoLoop}
                              onLoadedMetadata={(e) => {
                                const vid = e.currentTarget
                                if (pendingSeekRef.current > 0 && Number.isFinite(vid.duration)) {
                                  vid.currentTime = Math.min(vid.duration - 0.5, pendingSeekRef.current)
                                  pendingSeekRef.current = 0
                                }
                                vid.playbackRate = phoneVideoRate
                                setPhoneVideoDuration(Math.floor(vid.duration || 0))
                                setPhoneVideoTime(Math.floor(vid.currentTime || 0))
                                vid.play().catch(() => {})
                              }}
                              onTimeUpdate={(e) => {
                                setPhoneVideoTime(Math.floor(e.currentTarget.currentTime || 0))
                              }}
                              onPlay={() => setPhoneVideoPlaying(true)}
                              onPause={() => setPhoneVideoPlaying(false)}
                              onEnded={() => setPhoneVideoPlaying(false)}
                            />
                            <div
                              className={`m4-phone-player-hud ${phoneHudVisible || !phoneVideoPlaying ? 'is-visible' : ''}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="m4-phone-player-top">
                                <AppButton
                                  variant="plain"
                                  className="m4-phone-player-chip"
                                  aria-label="Close phone video player"
                                  onClick={closePhoneVideo}
                                >
                                  <X size={14} strokeWidth={2.2} />
                                  <span>Phone</span>
                                </AppButton>
                                <div className="m4-phone-player-top-actions">
                                  <AppButton
                                    variant="plain"
                                    className={`m4-phone-player-ico-btn ${phoneSettingsOpen ? 'is-active' : ''}`}
                                    aria-label="Video player settings"
                                    onClick={() => setPhoneSettingsOpen((o) => !o)}
                                  >
                                    <Settings size={16} strokeWidth={2} />
                                  </AppButton>
                                  <AppButton
                                    variant="plain"
                                    className="m4-phone-player-ico-btn"
                                    aria-label={phonePlayerFullscreen ? 'Exit fullscreen' : 'Fullscreen video'}
                                    onClick={toggleVideoFullscreen}
                                  >
                                    {phonePlayerFullscreen ? <Minimize2 size={16} strokeWidth={2} /> : <Maximize2 size={16} strokeWidth={2} />}
                                  </AppButton>
                                </div>
                              </div>

                              <div className="m4-phone-player-center">
                                <AppButton
                                  variant="plain"
                                  className="m4-phone-player-skip"
                                  aria-label="Rewind 10 seconds"
                                  onClick={() => skipVideoBy(-10)}
                                >
                                  <RotateCcw size={18} strokeWidth={2} />
                                </AppButton>
                                <AppButton
                                  variant="plain"
                                  className="m4-phone-player-play"
                                  aria-label={phoneVideoPlaying ? 'Pause video' : 'Play video'}
                                  onClick={() => {
                                    const vid = videoRef.current
                                    if (!vid) return
                                    if (vid.paused) vid.play().catch(() => {})
                                    else vid.pause()
                                  }}
                                >
                                  {phoneVideoPlaying ? (
                                    <Pause size={22} fill="currentColor" strokeWidth={0} />
                                  ) : (
                                    <Play size={22} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
                                  )}
                                </AppButton>
                                <AppButton
                                  variant="plain"
                                  className="m4-phone-player-skip"
                                  aria-label="Forward 10 seconds"
                                  onClick={() => skipVideoBy(10)}
                                >
                                  <RotateCw size={18} strokeWidth={2} />
                                </AppButton>
                              </div>

                              <div className="m4-phone-player-bottom">
                                <span className="m4-phone-player-time">
                                  {formatDurationClock(phoneVideoTime)} / {totalDur > 0 ? formatDurationClock(totalDur) : '--:--'}
                                </span>
                                {/* oxlint-disable-next-line amethyst-ui/no-raw-controls */}
                                <input
                                  type="range"
                                  min={0}
                                  max={Math.max(1, totalDur)}
                                  value={Math.min(Math.max(1, totalDur), phoneVideoTime)}
                                  aria-label="Video playback progress"
                                  className="m4-phone-player-scrub"
                                  onChange={(e) => {
                                    const next = Number(e.target.value)
                                    setPhoneVideoTime(next)
                                    if (videoRef.current) videoRef.current.currentTime = next
                                  }}
                                />
                                <AppButton
                                  variant="plain"
                                  className="m4-phone-player-ico-btn"
                                  aria-label={phoneVideoMuted ? 'Unmute video' : 'Mute video'}
                                  onClick={() => setPhoneVideoMuted((m) => !m)}
                                >
                                  {phoneVideoMuted ? <VolumeX size={16} strokeWidth={2} /> : <Volume2 size={16} strokeWidth={2} />}
                                </AppButton>
                              </div>
                            </div>

                            {phoneSettingsOpen && (
                              <div className="m4-phone-player-settings" onClick={(e) => e.stopPropagation()}>
                                <div className="m4-phone-settings-row">
                                  <span>Speed</span>
                                  <div className="m4-phone-settings-pills">
                                    {activeSpeeds.map((rate) => (
                                      <AppButton
                                        key={rate}
                                        variant="plain"
                                        className={`m4-phone-set-pill ${phoneVideoRate === rate ? 'is-active' : ''}`}
                                        onClick={() => {
                                          setPhoneVideoRate(rate)
                                          if (videoRef.current) videoRef.current.playbackRate = rate
                                        }}
                                      >
                                        {rate}x
                                      </AppButton>
                                    ))}
                                  </div>
                                </div>
                                {phoneStreams.length > 0 && (
                                  <div className="m4-phone-settings-row">
                                    <span>Quality</span>
                                    <div className="m4-phone-settings-pills">
                                      {phoneStreams.map((s) => (
                                        <AppButton
                                          key={s.id}
                                          variant="plain"
                                          className={`m4-phone-set-pill ${currentStream?.id === s.id ? 'is-active' : ''}`}
                                          onClick={() => {
                                            pendingSeekRef.current = videoRef.current?.currentTime || 0
                                            setPhoneSelectedStreamId(s.id)
                                            setPhoneSettingsOpen(false)
                                          }}
                                        >
                                          {s.label}
                                        </AppButton>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                <div className="m4-phone-settings-actions">
                                  <AppButton
                                    variant="plain"
                                    className={`m4-phone-set-pill ${phoneVideoLoop ? 'is-active' : ''}`}
                                    onClick={() => setPhoneVideoLoop((l) => !l)}
                                  >
                                    Loop {phoneVideoLoop ? 'On' : 'Off'}
                                  </AppButton>
                                  {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                                    <AppButton
                                      variant="plain"
                                      className="m4-phone-set-pill"
                                      onClick={() => {
                                        videoRef.current?.requestPictureInPicture?.().catch(() => {})
                                        setPhoneSettingsOpen(false)
                                      }}
                                    >
                                      <PictureInPicture2 size={12} /> PiP
                                    </AppButton>
                                  )}
                                  {activePlayer?.pageUrl && (
                                    <AppButton
                                      variant="plain"
                                      className="m4-phone-set-pill"
                                      onClick={() => openExternalMediaUrl(activePlayer.pageUrl).catch(() => {})}
                                    >
                                      <ExternalLink size={12} /> YouTube app
                                    </AppButton>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : phoneYoutubeEmbedId ? (
                          <div className="m4-phone-player-stage">
                            <iframe
                              title={activePlayer?.title || 'YouTube player'}
                              src={`https://www.youtube-nocookie.com/embed/${phoneYoutubeEmbedId}?autoplay=1&start=${Math.max(0, Math.floor(displayPositionSec || 0))}&playsinline=1&rel=0&fs=1`}
                              className="m4-phone-player-video"
                              allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                              allowFullScreen
                            />
                            <div className="m4-phone-player-top" style={{ position: 'absolute', top: 10, left: 10, right: 10 }}>
                              <AppButton
                                variant="plain"
                                className="m4-phone-player-chip"
                                aria-label="Close phone video player"
                                onClick={closePhoneVideo}
                              >
                                <X size={14} strokeWidth={2.2} />
                                <span>Close</span>
                              </AppButton>
                              <AppButton
                                variant="plain"
                                className="m4-phone-player-ico-btn"
                                aria-label={phonePlayerFullscreen ? 'Exit fullscreen' : 'Fullscreen video'}
                                onClick={toggleVideoFullscreen}
                              >
                                {phonePlayerFullscreen ? <Minimize2 size={16} strokeWidth={2} /> : <Maximize2 size={16} strokeWidth={2} />}
                              </AppButton>
                            </div>
                          </div>
                        ) : (
                          <div className="m4-phone-player-loading">
                            <RemoteThumbImg
                              url={thumbUrl}
                              className="m4-full-media-art m4-phone-player-poster"
                              fallback={
                                <div className="m4-full-media-art m4-full-media-art--wave" aria-hidden="true">
                                  <Music size={56} strokeWidth={1.6} />
                                </div>
                              }
                            />
                            <div className="m4-phone-player-error-bar">
                              <span>{phoneStreamError || 'Video stream unavailable'}</span>
                              <AppButton variant="plain" className="m4-phone-set-pill" onClick={closePhoneVideo}>
                                Back
                              </AppButton>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  }

                  return (
                    <motion.div
                      className="m4-full-media-art-box"
                      animate={
                        prefersReduced
                          ? { opacity: 1 }
                          : { scale: effectivePlaying ? 1 : 0.96, opacity: effectivePlaying ? 1 : 0.92 }
                      }
                      transition={prefersReduced ? { duration: 0.01 } : { type: 'spring', damping: 24, stiffness: 260 }}
                    >
                      <RemoteThumbImg
                        url={thumbUrl}
                        className="m4-full-media-art"
                        fallback={
                          <div className="m4-full-media-art m4-full-media-art--wave" aria-hidden="true">
                            <Music size={56} strokeWidth={1.6} />
                          </div>
                        }
                      />
                    </motion.div>
                  )
                })()}

                <div className="m4-full-media-meta">
                  <div className="m4-full-media-meta-text">
                    <p className="m4-full-media-title">
                      {hasMediaPlayer
                        ? activePlayer?.title || media?.title || 'Media active'
                        : 'Nothing playing'}
                    </p>
                    <p className="m4-full-media-artist">
                      {!pcConnected
                        ? `${pcName} offline`
                        : hasMediaPlayer
                          ? `${activePlayer?.artist || activePlayer?.appName || 'Player'} · ${
                              effectivePlaying ? 'Playing' : 'Paused'
                            }`
                          : 'Open a player on PC'}
                    </p>
                  </div>
                </div>

                {renderProgress()}

                <div className="m4-full-media-controls">
                  <motion.button
                    type="button"
                    whileTap={tapScale(0.88)}
                    disabled={!pcConnected || !hasMediaPlayer}
                    className="m4-deck-transport-btn m4-deck-transport-btn--lg"
                    aria-label="Previous"
                    onClick={() => onPrev?.(activePlayer?.playerId || null)}
                  >
                    <SkipBack size={26} fill="currentColor" strokeWidth={1.6} />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={tapScale(0.9)}
                    disabled={!pcConnected || !hasMediaPlayer}
                    className="m4-deck-play-fab m4-deck-play-fab--lg"
                    aria-label={effectivePlaying ? 'Pause' : 'Play'}
                    aria-pressed={effectivePlaying}
                    onClick={() => onPlayPause?.(activePlayer?.playerId || null, effectivePlaying)}
                  >
                    {effectivePlaying ? (
                      <Pause size={26} fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play size={26} fill="currentColor" strokeWidth={0} style={{ marginLeft: 3 }} />
                    )}
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={tapScale(0.88)}
                    disabled={!pcConnected || !hasMediaPlayer}
                    className="m4-deck-transport-btn m4-deck-transport-btn--lg"
                    aria-label="Next"
                    onClick={() => onNext?.(activePlayer?.playerId || null)}
                  >
                    <SkipForward size={26} fill="currentColor" strokeWidth={1.6} />
                  </motion.button>
                </div>

                <div className="m4-deck-vol-row">
                  <motion.button
                    type="button"
                    whileTap={tapScale(0.9)}
                    disabled={!pcConnected}
                    className={`m4-deck-round-btn ${muted ? 'm4-deck-round-btn--muted' : ''}`}
                    aria-label={muted ? 'Unmute' : 'Mute'}
                    aria-pressed={Boolean(muted)}
                    onClick={onToggleMute}
                  >
                    {muted ? <VolumeX size={20} strokeWidth={2} /> : <Volume2 size={20} strokeWidth={2} />}
                  </motion.button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <NotchSlider
                      inline
                      variant="compact"
                      ticks
                      min={0}
                      max={100}
                      value={effectiveVol}
                      disabled={!pcConnected}
                      label="PC volume"
                      formatValue={() => (!pcConnected ? '--' : muted ? 'Muted' : `${effectiveVol}%`)}
                      onChange={(v) => onVolumeInput?.(v)}
                      onRelease={onVolumeRelease}
                    />
                  </div>
                </div>

                {(() => {
                  const handoffUrl = hasMediaPlayer ? buildPhoneHandoffUrl(activePlayer, displayPositionSec) : ''
                  const hasDirectUrl = Boolean(activePlayer?.pageUrl && /^https?:\/\//i.test(activePlayer.pageUrl))
                  const isYt = hasDirectUrl && /youtube\.com|youtu\.be/i.test(handoffUrl)
                  const secFloor = Math.floor(Number(displayPositionSec) || 0)
                  const currentKey = activePlayer?.playerId || activePlayer?.title || 'active'
                  const isActiveHere = phonePlayerOpen && phonePlayerKey === currentKey
                  const playSub = isActiveHere
                    ? 'Playing in the player above · tap to return to thumbnail'
                    : !hasMediaPlayer || (!handoffUrl && !activePlayer?.title)
                      ? 'Start a video on PC to play in phone player'
                      : isYt && secFloor >= 2
                        ? `Play natively above at ${formatDurationClock(secFloor)} with fullscreen`
                        : hasDirectUrl && activePlayer?.siteDomain
                          ? `Stream ${activePlayer.siteDomain} in player above`
                          : 'Play natively in the thumbnail slot above'

                  const handlePlayOnPhone = async () => {
                    if (!hasMediaPlayer) return
                    if (isActiveHere) {
                      setPhonePlayerOpen(false)
                      setPhonePlayerFullscreen(false)
                      setPhoneSettingsOpen(false)
                      return
                    }
                    if (pcConnected && effectivePlaying) {
                      onPlayPause?.(activePlayer?.playerId || null, true)
                    }
                    if (speakerOn && onToggleSpeaker) {
                      onToggleSpeaker(false)
                    }
                    pendingSeekRef.current = secFloor >= 2 ? secFloor : 0
                    setPhonePlayerKey(currentKey)
                    setPhonePlayerOpen(true)
                    setPhoneStreamLoading(true)
                    setPhoneStreamError('')
                    setPhoneStreams([])
                    setPhoneSelectedStreamId('')
                    setPhoneYoutubeEmbedId('')
                    setPhoneSettingsOpen(false)
                    setPhoneHudVisible(true)
                    const streamRes = await fetchPlayableMediaStream({
                      pageUrl: activePlayer?.pageUrl || '',
                      title: activePlayer?.title || '',
                    })
                    setPhoneStreamLoading(false)
                    if (streamRes.ok && streamRes.streams.length > 0) {
                      setPhoneStreams(streamRes.streams)
                      setPhoneSelectedStreamId(streamRes.streams[0].id)
                    } else if (streamRes.youtubeEmbedId) {
                      setPhoneYoutubeEmbedId(streamRes.youtubeEmbedId)
                    } else {
                      setPhoneStreamError(streamRes.error || 'Could not extract playable stream')
                    }
                  }

                  return (
                    <div className="m4-handoff-panel">
                      <AppButton
                        variant="plain"
                        className="m4-handoff-btn"
                        disabled={!hasMediaPlayer || (!activePlayer?.pageUrl && !activePlayer?.title)}
                        aria-label="Play on this phone"
                        onClick={handlePlayOnPhone}
                      >
                        <span
                          className={`m4-handoff-badge ${isActiveHere ? 'm4-handoff-badge--active' : 'm4-handoff-badge--primary'}`}
                          aria-hidden="true"
                        >
                          <Smartphone size={18} strokeWidth={2} />
                        </span>
                        <span className="m4-handoff-copy">
                          <b>{isActiveHere ? 'Stop playing on this phone' : 'Play on this phone'}</b>
                          <span>{playSub}</span>
                        </span>
                        <ChevronRight size={17} strokeWidth={2} className="m4-handoff-chev" aria-hidden="true" />
                      </AppButton>
                      {onToggleSpeaker && (
                        <>
                          <div className="m4-handoff-divider" aria-hidden="true" />
                          <div className="m4-handoff-row">
                            <span className="m4-handoff-row-left">
                              <span
                                className={`m4-handoff-badge ${speakerOn ? 'm4-handoff-badge--active' : ''}`}
                                aria-hidden="true"
                              >
                                <Volume2 size={18} strokeWidth={2} />
                              </span>
                              <span className="m4-handoff-copy">
                                <b>Play audio on phone</b>
                                <span>
                                  {!pcConnected
                                    ? `${pcName} offline`
                                    : speakerOn
                                      ? `Streaming ${pcName} audio here`
                                      : `Stream ${pcName} audio to phone speaker`}
                                </span>
                              </span>
                            </span>
                            <Phase2Switch
                              label="Play audio on phone"
                              checked={Boolean(speakerOn)}
                              disabled={!pcConnected}
                              onToggle={(v) => onToggleSpeaker(v)}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )
                })()}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {typeof document !== 'undefined' &&
        micSheetOpen &&
        createPortal(
          <div
            className="m4-sheet-backdrop"
            style={{ zIndex: 250 }}
            onClick={() => setMicSheetOpen(false)}
          >
            <div
              className="m4-sheet-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="m4-sheet-head">
                <h2 className="m4-sheet-title">Default input</h2>
                <AppButton
                  variant="plain"
                  className="m3-header-btn"
                  aria-label="Close"
                  onClick={() => setMicSheetOpen(false)}
                >
                  <X size={18} strokeWidth={2} />
                </AppButton>
              </div>
              <div className="m4-mic-sheet-list" role="radiogroup" aria-label="Choose microphone">
                {sourceList.map((src) => {
                  const isSel = src.name === activeSourceName
                  return (
                    <AppButton
                      key={src.name}
                      variant="plain"
                      role="radio"
                      aria-checked={isSel}
                      className={`m4-mic-sheet-item ${isSel ? 'is-active' : ''}`}
                      onClick={() => {
                        if (src.name !== activeSourceName) onSelectSource?.(src.name)
                        setMicSheetOpen(false)
                      }}
                    >
                      <span className="m4-mic-picker-ico" aria-hidden="true">
                        {renderMicIcon(src, 17)}
                      </span>
                      <span className="m4-mic-sheet-name">
                        {src.displayName || src.description || src.name}
                      </span>
                      {isSel && <Check size={17} strokeWidth={2.5} className="m4-mic-sheet-check" />}
                    </AppButton>
                  )
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}

