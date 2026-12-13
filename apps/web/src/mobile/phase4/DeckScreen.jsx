import React, { useEffect, useRef, useState } from 'react'
import {
  AppWindow,
  Bell,
  Camera,
  Clipboard,
  Code2,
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

function getTileIcon(tile, metrics) {
  if (tile.id === 'play') return metrics.pcPlaying ? Pause : Play
  if (tile.id === 'mic') return metrics.pcMicMuted ? MicOff : Mic
  return DECK_ICON_MAP[tile.icon] || Monitor
}

function isTileActive(tile, metrics, mirror, session) {
  if (tile.cmd === 'media.playPause') return Boolean(metrics.pcPlaying)
  if (tile.cmd === 'media.mute') return Boolean(metrics.pcMuted)
  if (tile.cmd === 'media.mic') return Boolean(metrics.pcMicMuted)
  if (tile.cmd === 'capture.record') return Boolean(mirror?.recording)
  if (tile.cmd === 'sys.night') return Boolean(metrics.nightMode)
  if (tile.cmd === 'stream.live') return Boolean(metrics.streaming)
  if (tile.cmd === 'stream.scene') return metrics.streamScene === tile.scene
  if (tile.cmd === 'sys.wake') return session?.state === 'waking'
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
  session,
  metrics,
  mirror,
  deckGroups,
  appWindows,
  onSelectGroup,
  onOpenEditDeck,
  onTileCommand,
  onVolumeChange,
  onStreamSliderChange,
  onBack,
}) {
  const [draftVolume, setDraftVolume] = useState(null)
  const volumeTimerRef = useRef(null)
  const sliderVal = draftVolume ?? metrics.volume

  useEffect(() => {
    return () => {
      if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current)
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

  const handleVolumeInput = (val) => {
    setDraftVolume(val)
    if (volumeTimerRef.current) clearTimeout(volumeTimerRef.current)
    volumeTimerRef.current = setTimeout(() => {
      onVolumeChange?.(val)
      setDraftVolume(null)
    }, 150)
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

      {showGauges && (
        <div className="m4-gauge-grid" aria-label="PC performance gauges">
          {gaugeItems.map((g) => {
            const avail = pcConnected && !metrics.stale
            const scale = avail ? Math.max(0.04, Math.min(1, g.pct / 100)) : 0
            return (
              <div key={g.id} className="m4-gauge-card">
                <span className="m4-gauge-label">{g.label}</span>
                <span className="m4-gauge-val">{avail ? `${g.pct}%` : '-'}</span>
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
        <div className="m2-list-card" style={{ padding: 14, gap: 10 }}>
          <div className="m4-range-head">
            <span>Desktop audio</span>
            <span>{metrics.desktopAudio}%</span>
          </div>
          <Input
            type="range"
            min={0}
            max={100}
            value={metrics.desktopAudio}
            aria-label="Desktop audio level"
            className="m4-range-input"
            onChange={(e) =>
              onStreamSliderChange?.('desktopAudio', Number(e.target.value))
            }
          />
          <div className="m4-range-head">
            <span>Mic</span>
            <span>{metrics.streamMic}%</span>
          </div>
          <Input
            type="range"
            min={0}
            max={100}
            value={metrics.streamMic}
            aria-label="Stream microphone level"
            className="m4-range-input"
            onChange={(e) =>
              onStreamSliderChange?.('streamMic', Number(e.target.value))
            }
          />
          <div className="m4-range-head">
            <span>Music</span>
            <span>{metrics.streamMusic}%</span>
          </div>
          <Input
            type="range"
            min={0}
            max={100}
            value={metrics.streamMusic}
            aria-label="Stream music level"
            className="m4-range-input"
            onChange={(e) =>
              onStreamSliderChange?.('streamMusic', Number(e.target.value))
            }
          />
        </div>
      )}

      {(groupData.sections || []).map((section) => {
        const visibleTiles = section.tiles.filter((t) => t.visible !== false)
        if (!visibleTiles.length) return null
        return (
          <div key={section.id}>
            <div className="m2-section-header">
              <span>{section.title}</span>
            </div>
            <div className="m4-deck-grid">
              {visibleTiles.map((tile) => {
                const Icon = getTileIcon(tile, metrics)
                const active = isTileActive(tile, metrics, mirror, session)
                const matchedApp = tile.appId
                  ? appWindows?.find((w) => w.id === `win-${tile.appId}`)
                  : null
                const isOpen = matchedApp ? matchedApp.open : Boolean(tile.open)

                let label = active && tile.activeLabel ? tile.activeLabel : tile.label
                if (tile.cmd === 'capture.record' && mirror?.recording) {
                  label = formatDurationClock(mirror.recordingSec)
                }

                return (
                  <AppButton
                    key={tile.id}
                    variant="plain"
                    className={`m4-deck-tile ${active ? 'm4-deck-tile--active' : ''} ${
                      !active && isOpen && group === 'apps' ? 'm4-deck-tile--open' : ''
                    }`}
                    aria-pressed={active}
                    onClick={() => onTileCommand(tile)}
                  >
                    <Icon size={20} strokeWidth={2} />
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

      {showVolume && (
        <div className="m4-range-card">
          <div className="m4-range-head">
            <span>Volume</span>
            <span>{pcConnected ? `${sliderVal}%` : '-'}</span>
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
