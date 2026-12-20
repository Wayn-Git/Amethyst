import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronLeft,
  Globe,
  Heart,
  Maximize2,
  Music,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { fetchRemoteImageUrl, getCachedRemoteImageUrl, getRemoteAppIconUrl } from '../liveBridge'
import { formatDurationClock } from './phase4Data'

export function RemoteThumbImg({ url, className, fallback }) {
  const [src, setSrc] = useState(() => (url ? getCachedRemoteImageUrl(url) || url : ''))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setFailed(false)
    if (!url) {
      setSrc('')
      return
    }
    const cached = getCachedRemoteImageUrl(url)
    if (cached) {
      setSrc(cached)
      return
    }
    setSrc(url)
    fetchRemoteImageUrl(url).then((resolved) => {
      if (active && resolved) setSrc(resolved)
    })
    return () => {
      active = false
    }
  }, [url])

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        className={className}
        onError={() => setFailed(true)}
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
  minimal = false,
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
  const [likedIds, setLikedIds] = useState({})
  const [repeatIds, setRepeatIds] = useState({})
  const [pausingAll, setPausingAll] = useState(false)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)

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
  const progressPct =
    durationSec > 0 ? Math.max(0, Math.min(100, Math.round((positionSec / durationSec) * 100))) : 0

  const safeVol = typeof volume === 'number' && Number.isFinite(volume) ? volume : 0
  const effectiveVol = muted ? 0 : safeVol
  const liveCount = playersList.filter((p) => p.playing).length
  const activeIdKey = activePlayer?.playerId || 'default'
  const isLiked = Boolean(likedIds[activeIdKey])
  const isRepeat = Boolean(repeatIds[activeIdKey])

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
          <AppButton
            variant="plain"
            className={`m4-deck-media-icon-btn ${isLiked ? 'm4-deck-media-icon-btn--liked' : ''}`}
            aria-label="Favourite"
            aria-pressed={isLiked}
            onClick={() => setLikedIds((prev) => ({ ...prev, [activeIdKey]: !isLiked }))}
          >
            <Heart size={18} strokeWidth={2} fill={isLiked ? 'currentColor' : 'none'} />
          </AppButton>
        </div>

        {hasMediaPlayer && (
          <div className="m4-deck-media-prog-wrap">
            <div className="m4-deck-media-prog-track">
              <div className="m4-deck-media-prog-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <div className="m4-deck-media-times">
              <span>{formatDurationClock(positionSec)}</span>
              <span>{durationSec > 0 ? formatDurationClock(durationSec) : 'Live'}</span>
            </div>
          </div>
        )}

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
            <Input
              type="range"
              min={0}
              max={100}
              value={effectiveVol}
              disabled={!pcConnected}
              aria-label="PC volume"
              className="m4-range-input m4-deck-vol-slider"
              style={{
                background: `linear-gradient(to right, #0A5FE0 ${effectiveVol}%, #E5E8F0 ${effectiveVol}%)`,
              }}
              onChange={(e) => onVolumeInput?.(Number(e.target.value))}
              onPointerUp={onVolumeRelease}
              onTouchEnd={onVolumeRelease}
              onBlur={onVolumeRelease}
            />
            <span className="m4-deck-vol-pct">
              {!pcConnected ? '--' : muted ? 'Muted' : `${effectiveVol}%`}
            </span>
          </div>
        )}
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
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.85 }}
                    className={`m4-deck-media-icon-btn ${isLiked ? 'm4-deck-media-icon-btn--liked' : ''}`}
                    aria-label="Favourite"
                    aria-pressed={isLiked}
                    onClick={() => setLikedIds((prev) => ({ ...prev, [activeIdKey]: !isLiked }))}
                  >
                    <Heart size={22} strokeWidth={2} fill={isLiked ? 'currentColor' : 'none'} />
                  </motion.button>
                </div>

                <div className="m4-deck-media-prog-wrap">
                  <div className="m4-deck-media-prog-track">
                    <div className="m4-deck-media-prog-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="m4-deck-media-times">
                    <span>{formatDurationClock(positionSec)}</span>
                    <span>{durationSec > 0 ? formatDurationClock(durationSec) : 'Live'}</span>
                  </div>
                </div>

                <div className="m4-full-media-controls">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.9 }}
                    className={`m4-deck-media-icon-btn ${isRepeat ? 'm4-deck-media-icon-btn--accent' : ''}`}
                    aria-label="Repeat"
                    aria-pressed={isRepeat}
                    onClick={() => setRepeatIds((prev) => ({ ...prev, [activeIdKey]: !isRepeat }))}
                  >
                    <Repeat size={20} strokeWidth={2} />
                  </motion.button>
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
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.9 }}
                    className={`m4-deck-media-icon-btn ${isLiked ? 'm4-deck-media-icon-btn--liked' : ''}`}
                    aria-label="Favourite"
                    aria-pressed={isLiked}
                    onClick={() => setLikedIds((prev) => ({ ...prev, [activeIdKey]: !isLiked }))}
                  >
                    <Heart size={20} strokeWidth={2} fill={isLiked ? 'currentColor' : 'none'} />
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
                  <Input
                    type="range"
                    min={0}
                    max={100}
                    value={effectiveVol}
                    disabled={!pcConnected}
                    aria-label="PC volume"
                    className="m4-range-input m4-deck-vol-slider"
                    style={{
                      background: `linear-gradient(to right, #0A5FE0 ${effectiveVol}%, #E5E8F0 ${effectiveVol}%)`,
                    }}
                    onChange={(e) => onVolumeInput?.(Number(e.target.value))}
                    onPointerUp={onVolumeRelease}
                    onTouchEnd={onVolumeRelease}
                    onBlur={onVolumeRelease}
                  />
                  <span className="m4-deck-vol-pct">
                    {!pcConnected ? '--' : muted ? 'Muted' : `${effectiveVol}%`}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  )
}

