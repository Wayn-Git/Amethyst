import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronLeft,
  Globe,
  Maximize2,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import NotchSlider from '../components/NotchSlider'
import { fetchRemoteImageUrl, getCachedRemoteImageUrl, getRemoteAppIconUrl } from '../liveBridge'
import { formatDurationClock } from './phase4Data'

export function RemoteThumbImg({ url, className, fallback }) {
  const cachedForUrl = url ? getCachedRemoteImageUrl(url) || '' : ''
  const [resolved, setResolved] = useState(() => ({ url, src: cachedForUrl, failed: false }))

  useEffect(() => {
    let active = true
    if (!url) {
      setResolved({ url: '', src: '', failed: false })
      return undefined
    }
    const cached = getCachedRemoteImageUrl(url)
    if (cached) {
      setResolved({ url, src: cached, failed: false })
      return undefined
    }
    setResolved({ url, src: '', failed: false })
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
  defaultSource = null,
  sources = [],
  sourceOutputs = [],
  onToggleMicMute,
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
  const [pausingAll, setPausingAll] = useState(false)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)
  const [seekDraft, setSeekDraft] = useState(null)
  const seekTimerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current)
    }
  }, [])

  const playersList = useMemo(
    () => (Array.isArray(media?.players) ? media.players : []),
    [media?.players]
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

  const renderMicPanel = () =>
    showMic && (
      <div className={`m4-mic-panel ${pcConnected ? '' : 'm4-skeleton-grey'}`}>
        <div className="m4-mic-head">
          <div className="m4-mic-info">
            <span className={`m4-deck-mic-badge ${micMuted ? 'm4-deck-mic-badge--muted' : ''}`} aria-hidden="true">
              {micMuted ? <MicOff size={18} strokeWidth={2} /> : <Mic size={18} strokeWidth={2} />}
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
          <label className="m4-mic-source-row">
            <span>Default input</span>
            <select
              className="m4-mic-select"
              aria-label="Default PC microphone"
              value={activeSourceName}
              disabled={!pcConnected || !onSelectSource}
              onChange={(e) => {
                const next = e.target.value
                if (next && next !== activeSourceName) onSelectSource?.(next)
              }}
            >
              {sourceList.map((src) => (
                <option key={src.name} value={src.name}>
                  {src.displayName || src.description || src.name}
                </option>
              ))}
            </select>
          </label>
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
              whileTap={{ scale: 0.95 }}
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
          return (
            <div
              key={sess.playerId}
              className={`m4-deck-tab-pill ${isSel ? 'm4-deck-tab-pill--active' : ''}`}
            >
              <button
                type="button"
                className="m4-deck-tab-select"
                aria-pressed={isSel}
                onClick={() => {
                  setSelectedPlayerId(sess.playerId)
                  setLastByApp((prev) => ({ ...prev, [activeAppName]: sess.playerId }))
                }}
              >
                {sess.playing ? (
                  <span className="m4-deck-eq" aria-hidden="true">
                    <span className="m4-deck-eq-bar" />
                    <span className="m4-deck-eq-bar" />
                    <span className="m4-deck-eq-bar" />
                  </span>
                ) : (
                  <Pause size={10} fill="currentColor" strokeWidth={0} />
                )}
                <span className="m4-deck-tab-label">{tabLabel}</span>
              </button>
              {activeAppSessions.length > 1 && (
                <button
                  type="button"
                  className="m4-deck-tab-toggle"
                  aria-label={sess.playing ? `Pause ${tabLabel}` : `Play ${tabLabel}`}
                  onClick={() => onPlayPause?.(sess.playerId, Boolean(sess.playing))}
                >
                  {sess.playing ? (
                    <Pause size={11} fill="currentColor" strokeWidth={0} />
                  ) : (
                    <Play size={11} fill="currentColor" strokeWidth={0} />
                  )}
                </button>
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
              whileTap={{ scale: 0.92 }}
              animate={pausingAll ? { scale: [1, 0.94, 1] } : {}}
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
            whileTap={{ scale: 0.95 }}
            className="m4-deck-media-art-btn"
            aria-label="Open fullscreen media player"
            onClick={() => setMediaModalOpen(true)}
          >
            <RemoteThumbImg
              url={activePlayer?.artworkUrl}
              className="m4-deck-media-art"
              fallback={
                <span className="m4-deck-media-art m4-deck-media-art--wave" aria-hidden="true">
                  <Music size={24} strokeWidth={1.8} />
                </span>
              }
            />
          </motion.button>
          <button
            type="button"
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
          </button>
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
            whileTap={{ scale: 0.9 }}
            disabled={!pcConnected || !hasMediaPlayer}
            className="m4-deck-transport-btn"
            aria-label="Previous"
            onClick={() => onPrev?.(activePlayer?.playerId || null)}
          >
            <SkipBack size={21} fill="currentColor" strokeWidth={1.6} />
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.91 }}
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
            whileTap={{ scale: 0.9 }}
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
              whileTap={{ scale: 0.92 }}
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
                initial={{ opacity: 0, y: 42, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 48, scale: 0.97 }}
                transition={{ type: 'spring', damping: 28, stiffness: 320 }}
                className="m4-full-media"
                role="dialog"
                aria-modal="true"
                aria-label="Media player"
              >
                <div className="m4-full-media-top">
                  <div className="m4-full-media-top-left">
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.92 }}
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
                      whileTap={{ scale: 0.92 }}
                      animate={pausingAll ? { scale: [1, 0.92, 1] } : {}}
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

                <motion.div
                  className="m4-full-media-art-box"
                  animate={{ scale: effectivePlaying ? 1 : 0.95, opacity: effectivePlaying ? 1 : 0.9 }}
                  transition={{ type: 'spring', damping: 24, stiffness: 260 }}
                >
                  <RemoteThumbImg
                    url={activePlayer?.artworkUrl}
                    className="m4-full-media-art"
                    fallback={
                      <div className="m4-full-media-art m4-full-media-art--wave" aria-hidden="true">
                        <Music size={56} strokeWidth={1.6} />
                      </div>
                    }
                  />
                </motion.div>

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
                    whileTap={{ scale: 0.88 }}
                    disabled={!pcConnected || !hasMediaPlayer}
                    className="m4-deck-transport-btn m4-deck-transport-btn--lg"
                    aria-label="Previous"
                    onClick={() => onPrev?.(activePlayer?.playerId || null)}
                  >
                    <SkipBack size={26} fill="currentColor" strokeWidth={1.6} />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.9 }}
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
                    whileTap={{ scale: 0.88 }}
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
                    whileTap={{ scale: 0.9 }}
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

                {renderMicPanel()}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  )
}

