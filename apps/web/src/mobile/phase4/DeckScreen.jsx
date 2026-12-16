import React, { useEffect, useRef, useState } from 'react'
import {
  AppWindow,
  Bell,
  Camera,
  Clipboard,
  Code2,
  Eye,
  EyeOff,
  FileText,
  Folder,
  Globe,
  Image,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Music,
  Pause,
  Play,
  Power,
  Presentation,
  Radio,
  RotateCcw,
  Scissors,
  Settings,
  SkipBack,
  SkipForward,
  Sun,
  Terminal,
  Timer,
  Video,
  Volume1,
  Volume2,
  VolumeX,
  Clock,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { getRemoteAppIconUrl } from '../liveBridge'
import { MediaConsoleCard, RemoteThumbImg } from './MediaConsoleCard'
import { formatDurationClock } from './phase4Data'

const DECK_ICON_MAP = {
  play: Play,
  pause: Pause,
  next: SkipForward,
  prev: SkipBack,
  mute: VolumeX,
  volup: Volume2,
  voldown: Volume1,
  mic: Mic,
  micoff: MicOff,
  editor: Code2,
  browser: Globe,
  terminal: Terminal,
  files: Folder,
  record: Video,
  screenshot: Scissors,
  webcam: Camera,
  clip: Clipboard,
  lock: Lock,
  sleep: Moon,
  restart: RotateCcw,
  shutdown: Power,
  power: Power,
  ring: Bell,
  wake: Sun,
  mail: Mail,
  chat: MessageSquare,
  notes: FileText,
  music: Music,
  gallery: Image,
  video: Video,
  monitor: Monitor,
  layers: Layers,
  timer: Timer,
  radio: Radio,
  moon: Moon,
  present: Presentation,
  clock: Clock,
  apps: AppWindow,
}

function getTileIcon(tile, metrics, effectivePlaying) {
  if (tile.id === 'play') return effectivePlaying ? Pause : Play
  if (tile.id === 'mic') return metrics.pcMicMuted ? MicOff : Mic
  return DECK_ICON_MAP[tile.icon] || Monitor
}

function isTileActive(tile, metrics, mirror, session, effectivePlaying) {
  if (tile.cmd === 'media.playPause') return Boolean(effectivePlaying)
  if (tile.cmd === 'media.mute') return Boolean(metrics.pcMuted)
  if (tile.cmd === 'media.mic') return Boolean(metrics.pcMicMuted)
  if (tile.cmd === 'capture.record') return Boolean(mirror?.recording)
  if (tile.cmd === 'sys.night') return Boolean(metrics.nightMode)
  if (tile.cmd === 'stream.live') return Boolean(metrics.streaming)
  if (tile.cmd === 'stream.scene') return metrics.streamScene === tile.scene
  if (tile.cmd === 'sys.wake') return session?.state === 'waking'
  return false
}

function DeckTileVisual({ iconUrl, FallbackIcon }) {
  return (
    <RemoteThumbImg
      url={iconUrl}
      className="m4-deck-app-icon"
      fallback={<FallbackIcon size={24} strokeWidth={2} />}
    />
  )
}

function isTileUnavailable(tile, pcConnected, hasMediaPlayer, streamConnected) {
  if (!pcConnected) return tile.cmd !== 'sys.wake'
  if (tile.cmd === 'media.playPause' || tile.cmd === 'media.next' || tile.cmd === 'media.prev') {
    return !hasMediaPlayer
  }
  if (tile.cmd === 'stream.live' || tile.cmd === 'stream.scene') {
    return !streamConnected
  }
  return false
}

/**
 * Shared macro Deck view for Main (/pc/deck), Apps (/pc/deck/apps),
 * Stream (/pc/deck/stream), and System (/pc/deck/system).
 */
export function DeckScreen({
  group = 'main',
  pcName,
  pcConnected,
  hasMediaPlayer = false,
  media = null,
  onPauseAllMedia,
  session,
  metrics,
  mirror,
  deckGroups,
  appWindows,
  onSelectGroup,
  onOpenEditDeck,
  onToggleGauges,
  onTileCommand,
  onVolumeChange,
  onStreamSliderChange,
  onBack,
}) {
  const [draftVolume, setDraftVolume] = useState(null)
  const [tappedTileId, setTappedTileId] = useState(null)
  const tapTimerRef = useRef(null)
  const volumeSettleTimerRef = useRef(null)
  const lastVolSentAtRef = useRef(0)
  const pendingVolRef = useRef(null)
  const rawVol = typeof metrics.volume === 'number' && Number.isFinite(metrics.volume) ? metrics.volume : 0
  const sliderVal = draftVolume ?? rawVol

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
      if (volumeSettleTimerRef.current) clearTimeout(volumeSettleTimerRef.current)
    }
  }, [])

  const screenIdMap = {
    main: 'deck',
    apps: 'deck-apps',
    stream: 'deck-stream',
    system: 'deck-system',
  }

  const groupData = deckGroups?.[group] || { sections: [] }
  const showGauges = group === 'main' && groupData.showGauges !== false
  const showVolume = group === 'main' && groupData.showVolume !== false
  const streamConnected = Boolean(metrics.streamConnected)
  const effectivePlaying =
    typeof media?.playing === 'boolean' ? media.playing : Boolean(metrics.pcPlaying)

  const handleVolumeInput = (val) => {
    setDraftVolume(val)
    pendingVolRef.current = val
    if (volumeSettleTimerRef.current) clearTimeout(volumeSettleTimerRef.current)
    const now = Date.now()
    if (now - lastVolSentAtRef.current >= 60) {
      lastVolSentAtRef.current = now
      pendingVolRef.current = null
      onVolumeChange?.(val)
    }
    volumeSettleTimerRef.current = setTimeout(() => {
      if (pendingVolRef.current !== null) {
        lastVolSentAtRef.current = Date.now()
        onVolumeChange?.(pendingVolRef.current)
        pendingVolRef.current = null
      }
      setDraftVolume(null)
    }, 220)
  }

  const flushVolumeRelease = () => {
    if (pendingVolRef.current !== null) {
      lastVolSentAtRef.current = Date.now()
      onVolumeChange?.(pendingVolRef.current)
      pendingVolRef.current = null
    }
    if (volumeSettleTimerRef.current) clearTimeout(volumeSettleTimerRef.current)
    volumeSettleTimerRef.current = setTimeout(() => {
      setDraftVolume(null)
    }, 220)
  }

  const gaugeItems = [
    { id: 'cpu', label: 'CPU', pct: metrics.cpu },
    { id: 'mem', label: 'Memory', pct: metrics.memory },
    { id: 'gpu', label: 'GPU', pct: metrics.gpu },
  ]

  return (
    <Phase3SkyShell
      screenName={screenIdMap[group] || 'deck'}
      title="Deck"
      subtitle={pcConnected ? `Shortcuts on ${pcName}` : `${pcName} offline`}
      onBack={onBack}
      rightAction={
        <AppButton
          variant="plain"
          className="m3-header-btn"
          aria-label="Edit deck"
          onClick={() => onOpenEditDeck(group)}
        >
          <Settings size={18} strokeWidth={2} />
        </AppButton>
      }
    >
      <Phase3Segmented
        label="Deck groups"
        value={group}
        options={[
          { id: 'main', label: 'Main' },
          { id: 'apps', label: 'Apps' },
          { id: 'stream', label: 'Stream' },
          { id: 'system', label: 'System' },
        ]}
        onChange={onSelectGroup}
      />

      {!pcConnected && (
        <div className="m4-status-card m4-status-card--warn">
          <div>
            <p className="m4-status-title">PC offline</p>
            <p className="m4-status-sub">
              Live gauges paused. Wake stays available when configured.
            </p>
          </div>
        </div>
      )}

      {group === 'main' && (
        <div className="m2-section-header m4-deck-stats-head">
          <span>PC stats</span>
          {onToggleGauges && (
            <AppButton
              variant="plain"
              className="m4-deck-stats-toggle"
              aria-label={showGauges ? 'Hide PC stats' : 'Show PC stats'}
              onClick={onToggleGauges}
            >
              {showGauges ? <EyeOff size={13} strokeWidth={2} /> : <Eye size={13} strokeWidth={2} />}
              <span>{showGauges ? 'Hide' : 'Show'}</span>
            </AppButton>
          )}
        </div>
      )}

      {showGauges && (
        <div className="m4-gauge-grid" aria-label="PC performance gauges">
          {gaugeItems.map((g) => {
            const avail = pcConnected && !metrics.stale && typeof g.pct === 'number' && Number.isFinite(g.pct)
            const scale = avail ? Math.max(0.04, Math.min(1, g.pct / 100)) : 0
            return (
              <div
                key={g.id}
                className={`m4-gauge-card ${avail ? '' : 'm4-skeleton-grey'}`}
              >
                <span className="m4-gauge-label">{g.label}</span>
                <span className="m4-gauge-val">{avail ? `${g.pct}%` : '--'}</span>
                <div className="m4-gauge-track">
                  <div
                    className="m4-gauge-fill"
                    style={{ transform: `scaleX(${scale})` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {group === 'stream' && (
        <>
          {!streamConnected && (
            <div className="m4-status-card m4-skeleton-grey">
              <div>
                <p className="m4-status-title">Stream app not connected</p>
                <p className="m4-status-sub">
                  Connect a streaming host on {pcName} to enable scenes and audio mix.
                </p>
              </div>
            </div>
          )}
          <div
            className={`m2-list-card ${streamConnected ? '' : 'm4-skeleton-grey'}`}
            style={{ padding: 14, gap: 10 }}
          >
            <div className="m4-range-head">
              <span>Desktop audio</span>
              <span>{streamConnected && typeof metrics.desktopAudio === 'number' ? `${metrics.desktopAudio}%` : '--'}</span>
            </div>
            <Input
              type="range"
              min={0}
              max={100}
              value={typeof metrics.desktopAudio === 'number' ? metrics.desktopAudio : 0}
              disabled={!streamConnected}
              aria-label="Desktop audio level"
              className="m4-range-input"
              onChange={(e) =>
                onStreamSliderChange?.('desktopAudio', Number(e.target.value))
              }
            />
            <div className="m4-range-head">
              <span>Mic</span>
              <span>{streamConnected && typeof metrics.streamMic === 'number' ? `${metrics.streamMic}%` : '--'}</span>
            </div>
            <Input
              type="range"
              min={0}
              max={100}
              value={typeof metrics.streamMic === 'number' ? metrics.streamMic : 0}
              disabled={!streamConnected}
              aria-label="Stream microphone level"
              className="m4-range-input"
              onChange={(e) =>
                onStreamSliderChange?.('streamMic', Number(e.target.value))
              }
            />
            <div className="m4-range-head">
              <span>Music</span>
              <span>{streamConnected && typeof metrics.streamMusic === 'number' ? `${metrics.streamMusic}%` : '--'}</span>
            </div>
            <Input
              type="range"
              min={0}
              max={100}
              value={typeof metrics.streamMusic === 'number' ? metrics.streamMusic : 0}
              disabled={!streamConnected}
              aria-label="Stream music level"
              className="m4-range-input"
              onChange={(e) =>
                onStreamSliderChange?.('streamMusic', Number(e.target.value))
              }
            />
          </div>
        </>
      )}

      {(groupData.sections || []).map((section) => {
        const visibleTiles = section.tiles.filter((t) => t.visible !== false)
        if (!visibleTiles.length) return null
        if (section.id === 'media') {
          return (
            <div key={section.id}>
              <MediaConsoleCard
                headerLabel={section.title}
                pcName={pcName}
                pcConnected={pcConnected}
                media={media}
                volume={sliderVal}
                muted={Boolean(metrics.pcMuted)}
                showVolume={showVolume}
                onVolumeInput={handleVolumeInput}
                onVolumeRelease={flushVolumeRelease}
                onToggleMute={() => onTileCommand({ id: 'mute', cmd: 'media.mute' })}
                onPlayPause={(pid, isPl) =>
                  onTileCommand({ id: 'play', cmd: 'media.playPause', playerId: pid, playing: isPl })
                }
                onPrev={(pid) => onTileCommand({ id: 'prev', cmd: 'media.prev', playerId: pid })}
                onNext={(pid) => onTileCommand({ id: 'next', cmd: 'media.next', playerId: pid })}
                onPauseAll={onPauseAllMedia}
              />
              <div className="m4-deck-mic-strip">
                <div className="m4-deck-mic-info">
                  <span className={`m4-deck-mic-badge ${metrics.pcMicMuted ? 'm4-deck-mic-badge--muted' : ''}`} aria-hidden="true">
                    {metrics.pcMicMuted ? <MicOff size={18} strokeWidth={2} /> : <Mic size={18} strokeWidth={2} />}
                  </span>
                  <div>
                    <span className="m4-deck-mic-label">PC Microphone</span>
                    <span className="m4-deck-mic-sub">{metrics.pcMicMuted ? 'Muted on PC' : 'Live input'}</span>
                  </div>
                </div>
                <AppButton
                  variant="plain"
                  disabled={!pcConnected}
                  className={`m4-deck-mic-pill ${metrics.pcMicMuted ? 'm4-deck-mic-pill--muted' : ''}`}
                  aria-pressed={Boolean(metrics.pcMicMuted)}
                  onClick={() => onTileCommand({ id: 'mic', cmd: 'media.mic' })}
                >
                  {metrics.pcMicMuted ? 'Unmute' : 'Mute'}
                </AppButton>
              </div>
            </div>
          )
        }
        return (
          <div key={section.id}>
            <div className="m2-section-header m4-deck-section-head">
              <span>{section.title}</span>
            </div>
            <div className="m4-deck-grid">
              {visibleTiles.map((tile) => {
                const Icon = getTileIcon(tile, metrics, effectivePlaying)
                const unavailable = isTileUnavailable(tile, pcConnected, hasMediaPlayer, streamConnected)
                const active = !unavailable && isTileActive(tile, metrics, mirror, session, effectivePlaying)
                const matchedApp = tile.appId
                  ? appWindows?.find((w) => w.id === `win-${tile.appId}`)
                  : null
                const isOpen = matchedApp
                  ? matchedApp.open
                  : Boolean(pcConnected && tile.appId && metrics.runningApps?.[tile.appId])

                const resolvedApp =
                  tile.cmd === 'app.focus'
                    ? (tile.targetDesktopId
                        ? { id: tile.targetDesktopId, name: tile.targetName, icon: tile.targetIcon || metrics.appDefaults?.[tile.appId]?.icon }
                        : metrics.appDefaults?.[tile.appId] || null)
                    : null
                const appIconUrl = resolvedApp?.icon ? getRemoteAppIconUrl(resolvedApp.icon) : ''

                let label = active && tile.activeLabel ? tile.activeLabel : tile.label
                if (tile.cmd === 'capture.record' && mirror?.recording) {
                  label = formatDurationClock(mirror.recordingSec)
                }

                return (
                  <AppButton
                    key={tile.id}
                    variant="plain"
                    disabled={unavailable}
                    className={`m4-deck-tile ${active ? 'm4-deck-tile--active' : ''} ${
                      !active && isOpen && group === 'apps' && !unavailable ? 'm4-deck-tile--open' : ''
                    } ${tappedTileId === tile.id ? 'm4-deck-tile--tapped' : ''} ${unavailable ? 'm4-skeleton-grey' : ''}`}
                    aria-pressed={active}
                    onClick={() => {
                      setTappedTileId(tile.id)
                      if (tapTimerRef.current) clearTimeout(tapTimerRef.current)
                      tapTimerRef.current = setTimeout(() => setTappedTileId(null), 280)
                      onTileCommand({
                        ...tile,
                        ...(resolvedApp?.id ? { targetDesktopId: resolvedApp.id } : {}),
                        ...(tile.cmd.startsWith('media.')
                          ? { playerId: activePlayer?.playerId || null, playing: effectivePlaying }
                          : {}),
                      })
                    }}
                  >
                    <DeckTileVisual key={appIconUrl || tile.id} iconUrl={appIconUrl} FallbackIcon={Icon} />
                    <span className="m4-deck-tile-label">{label}</span>
                    {group === 'apps' && (
                      <span className="m4-deck-tile-badge">
                        {isOpen ? 'Open' : 'Launch'}
                      </span>
                    )}
                  </AppButton>
                )
              })}
            </div>
          </div>
        )
      })}

      {showVolume && !(groupData.sections || []).some((s) => s.id === 'media' && s.tiles?.some((t) => t.visible !== false)) && (
        <div className={`m4-range-card ${pcConnected ? '' : 'm4-skeleton-grey'}`}>
          <div className="m4-range-head">
            <span>Volume</span>
            <span>{pcConnected ? `${sliderVal}%` : '--'}</span>
          </div>
          <Input
            type="range"
            min={0}
            max={100}
            value={sliderVal}
            disabled={!pcConnected}
            aria-label="PC volume"
            className="m4-range-input"
            onChange={(e) => handleVolumeInput(Number(e.target.value))}
            onPointerUp={flushVolumeRelease}
            onTouchEnd={flushVolumeRelease}
            onBlur={flushVolumeRelease}
          />
        </div>
      )}

      <AppButton
        variant="plain"
        className="m3-btn m3-btn--ghost"
        onClick={() => onOpenEditDeck(group)}
      >
        <Settings size={16} strokeWidth={2} />
        <span>Edit deck</span>
      </AppButton>
    </Phase3SkyShell>
  )
}
